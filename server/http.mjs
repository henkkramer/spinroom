import { clockDay } from "./clock-scores.mjs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { makeCredential, validPin, verifyPin } from "./pin.mjs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { Problem, check } from "./util.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const lifetime = 12 * 3600;
function reply(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}
async function readJson(req) {
  check(
    req.headers["content-type"]?.split(";")[0] === "application/json",
    "Use JSON.",
    415,
  );
  let length = 0,
    chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    check(length < 4096, "Request too large.", 413);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {}
  check(
    body && typeof body === "object" && !Array.isArray(body),
    "Expected a JSON object.",
  );
  return body;
}

function limit(bucket, max) {
  const now = Date.now();
  if (!bucket.until || bucket.until < now) {
    bucket.until = now + 60000;
    bucket.count = 0;
  }
  check(++bucket.count <= max, "Too many requests. Please wait a minute.", 429);
}

export function web({ room, hostCode, origin, device }) {
  const sessions = new Map(),
    streams = new Map(),
    loginAttempts = {},
    searches = {};
  const secure = origin?.startsWith("https:");
  const host = origin && new URL(origin).host;
  const owner = (user, privateRoute) =>
    !!user?.host && !user.screenOnly && (!device || !!privateRoute);
  const findUser = (req) => {
    const cookie = req.headers.cookie?.match(
      /(?:^|;\s*)spinroom=([a-f0-9]{48})(?:;|$)/,
    )?.[1];
    const user = sessions.get(cookie);
    return user?.expires > Date.now() ? user : undefined;
  };
  const snapshot = (target, user, privateRoute, screen = false) => ({
    ...target.snapshot(user, screen),
    ...(target === room && !screen && owner(user, privateRoute)
      ? { canViewAnalytics: true }
      : {}),
    ...(target === room
      ? user.host && privateRoute && !screen
        ? { canListen: true }
        : {}
      : { onDevice: true }),
  });
  const send = (stream, { user, id, privateRoute, screen }) => {
    if (stream.writableNeedDrain) {
      stream.end();
      return;
    }
    const target = id ? device?.roomFor(user, id) : room;
    if (!target) {
      streams.delete(stream);
      stream.end("event: ended\ndata: {}\n\n");
      return;
    }
    const data = JSON.stringify(
      snapshot(target, user, privateRoute, screen || user.screenOnly),
    );
    if (stream.previous !== data) {
      stream.write("data: " + data + "\n\n");
      stream.previous = data;
    }
  };
  function broadcast() {
    for (const [stream, user] of streams) send(stream, user);
  }
  room.on("change", broadcast);
  let day = clockDay();
  const pulse = setInterval(() => {
    const today = clockDay();
    for (const [id, user] of sessions)
      if (Date.now() > user.expires) sessions.delete(id);
    for (const [stream, { user }] of streams) {
      if (Date.now() > user.expires) {
        stream.end("event: expired\ndata: {}\n\n");
        continue;
      }
      stream.write(": ping\n\n");
      // A paused TV can cross midnight without another game event.
      const entry = streams.get(stream);
      if (today !== day && (entry.screen || user.screenOnly))
        send(stream, entry);
    }
    day = today;
  }, 20000).unref();

  async function handle(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(), geolocation=()",
    );
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'" +
        (device ? "; connect-src 'self' wss://" + host : ""),
    );
    res.setHeader("Cache-Control", "no-store");
    let path = req.url.split("?")[0];
    if (path === "/healthz") return reply(res, { ok: true });
    check(!host || req.headers.host === host, "Unknown host.", 403);
    if (!path.startsWith("/api/")) {
      check(["GET", "HEAD"].includes(req.method), "Unsupported method.", 405);
      const asset = path === "/" ? "/index.html" : path;
      check(
        /^\/(?:index\.html|icon\.svg|apple-touch-icon(?:-120)?\.png|icon-(?:192|512)\.png|receiver\.js|app\.webmanifest|assets\/[\w.-]+)$/.test(
          asset,
        ) && types[extname(asset)],
        "Not found.",
        404,
      );
      const data = await readFile(
        new URL("../dist" + asset, import.meta.url),
      ).catch(() => {
        throw new Problem("Build the app first.", 404);
      });
      if (asset.startsWith("/assets/"))
        res.setHeader("Cache-Control", "public,max-age=31536000,immutable");
      res.writeHead(200, {
        "Content-Type": types[extname(asset)],
        "Content-Length": data.length,
      });
      return res.end(data);
    }
    const source = req.headers.origin;
    check(
      !source ||
        (origin
          ? source === origin
          : ["http://", "https://"].some(
              (s) => s + req.headers.host === source,
            )),
      "Wrong origin.",
      403,
    );
    let user = findUser(req);
    const roomId = path.match(/^\/api\/remote\/([a-f0-9]{48})\//)?.[1];
    if (roomId) path = path.replace("/remote/" + roomId, "");
    const privateRoute = device?.privateRoute(req);
    if (req.method === "GET" && path === "/api/events") {
      check(user, "Rejoin the room.", 401);
      check(streams.size < 128, "Room is full.", 503);
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
        "Cache-Control": "no-cache, no-transform",
      });
      const params = new URLSearchParams(req.url.split("?")[1]);
      const entry = {
        user,
        id: roomId,
        privateRoute,
        screen: params.has("tv") || user.screenOnly,
      };
      if (!entry.screen && !params.has("library")) {
        const target = roomId ? device?.roomFor(user, roomId) : room;
        if (target) res.once("close", target.connectPlayer(user));
      }
      streams.set(res, entry);
      res.once("close", () => streams.delete(res));
      send(res, entry);
      return;
    }
    check(
      req.method === "POST" && req.headers["x-spinroom"] === "1",
      "Use the Spinroom app.",
      403,
    );
    const body = await readJson(req);
    const action = path.slice(5);
    if (action === "analytics") {
      check(
        !roomId &&
          owner(user, privateRoute) &&
          source &&
          (!origin || source === origin),
        "Use private Home owner access.",
        403,
      );
      limit(user.commands, 60);
      res.setHeader("Cache-Control", "private, no-store");
      return reply(res, room.analytics.report());
    }
    if (action === "join" && !user) {
      check(sessions.size < 512, "Room is full.", 503);
      const id = randomBytes(24).toString("hex");
      user = {
        host: room.demo && !body.guest && !body.tv,
        screenOnly: body.tv === true,
        expires: Date.now() + lifetime * 1000,
        search: {},
        add: {},
        commands: {},
      };
      sessions.set(id, user);
      res.setHeader(
        "Set-Cookie",
        "spinroom=" +
          id +
          "; Max-Age=" +
          lifetime +
          "; HttpOnly; SameSite=Lax; Path=/" +
          (secure ? "; Secure" : ""),
      );
    }
    check(user, "Session expired. Reload to rejoin.", 401);
    // A new TV session only has the scoreboard projection. A separate
    // ordinary join can turn that browser back into a guest.
    if (action === "join" && !body.tv) user.screenOnly = false;
    check(
      !user.screenOnly || action === "join",
      "The TV scoreboard is read-only.",
      403,
    );
    limit(user.commands, 90);
    const target = roomId
      ? device?.roomFor(
          user,
          roomId,
          action === "join" ? body.invite : undefined,
        )
      : room;
    check(
      target,
      "This device session has ended. Ask the host for a new invitation.",
      410,
    );
    if (action === "join")
      return reply(res, snapshot(target, user, privateRoute, body.tv === true));
    if (action === "listen" && device && !roomId)
      return reply(res, device.ticket(req, user, origin));
    if (action === "unlock" || action === "change-pin") {
      const changing = action === "change-pin";
      if (changing) check(user.host, "Unlock host controls first.", 403);
      limit(loginAttempts, 10);
      const current = hostCode;
      const attempt = changing ? body.currentPin : body.code;
      check(await verifyPin(current, attempt), "Incorrect host PIN.", 403);
      let replacement;
      if (changing) {
        check(validPin(body.newPin), "Use 4 to 8 digits for the new PIN.");
        check(body.newPin === body.confirmPin, "The new PINs don’t match.");
        check(body.newPin !== attempt, "Choose a different PIN.");
        replacement = await makeCredential(body.newPin);
      }
      // Another browser could change the PIN while scrypt is running.
      check(
        hostCode === current && findUser(req) === user,
        "Host access changed. Sign in again.",
        403,
      );
      if (changing) {
        check(user.host, "Unlock host controls first.", 403);
        // The root store owns the credential, including during a device game.
        // Commit first so a failed write leaves every session untouched.
        room.store.save("host", replacement);
        hostCode = replacement;
        const revoked = [...sessions.values()].filter(
          (other) => other !== user && other.host,
        );
        for (const other of revoked) other.host = false;
        for (const other of revoked) device?.revoke(other);
        broadcast();
        return reply(res, { ok: true });
      }
    }
    if (action === "unlock" || action === "lock") {
      if (action === "lock") device?.revoke(user);
      user.host = action === "unlock";
      broadcast();
      return reply(res, snapshot(target, user, privateRoute));
    }
    if (action === "match-play") limit(user.add, 24);
    if (
      action === "search" ||
      action === "check" ||
      (action === "move" && body.op === "find")
    ) {
      limit(user.search, 16);
      limit(searches, 60);
    }
    if (action === "queue") limit(user.add, 6);
    if (
      action === "scan" ||
      action === "draw" ||
      action === "redraw" ||
      action === "link" ||
      action === "buy-time"
    )
      limit(user.add, 24);
    const start = performance.now();
    const result = await target.run(user, action, body);
    res.setHeader(
      "Server-Timing",
      "app;dur=" + Math.round(performance.now() - start),
    );
    reply(res, result);
  }
  const server = createServer(
    { requestTimeout: 12000, headersTimeout: 10000 },
    (req, res) =>
      handle(req, res).catch((e) => {
        if (res.headersSent) return res.end();
        if (!(e instanceof Problem))
          console.error("Request failed", e.code || e.name);
        reply(
          res,
          {
            error:
              e instanceof Problem
                ? e.message
                : "The server could not complete the request.",
          },
          e.status || 500,
        );
      }),
  );
  device?.attach(server, origin, findUser);
  server.once("close", () => {
    clearInterval(pulse);
    room.off("change", broadcast);
  });
  return server;
}
