import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { fixture, key, song } from "./device-fixture.mjs";

const origin = "https://room.test";
const wait = async (fn) => {
  const limit = Date.now() + 3000;
  while (!fn()) {
    assert(Date.now() < limit, "Timed out waiting for listener");
    await delay(8);
  }
};
async function setup(t, initial) {
  const directory = mkdtempSync(join(tmpdir(), "spinroom-"));
  const socket = join(directory, "listener");
  const f = fixture(socket, origin, initial);
  let boots = 0,
    pipe;
  const worker = createServer((s) => {
    s.on("error", () => {});
    s.once("data", (format) => {
      assert.equal(format.toString(), "opus");
      boots++;
      pipe = s;
      s.write(Buffer.from([0, 0]));
      f.show(true);
      s.once("close", () => f.show(false));
    });
  });
  worker.listen(socket);
  await once(worker, "listening");
  f.server.listen(0, "127.0.0.1");
  await once(f.server, "listening");
  const url = "127.0.0.1:" + f.server.address().port;
  const request =
    (cookie = "", priv = true) =>
    async (path, body = {}, site = origin) => {
      const h = {
        "x-spinroom": "1",
        host: "room.test",
        origin: site,
        "content-type": "application/json",
        cookie,
      };
      if (priv) h["x-spinroom-route"] = key;
      // node:http sets Host explicitly, as the private reverse proxy does.
      const { request } = await import("node:http");
      return new Promise((resolve, reject) => {
        const req = request(
          "http://" + url + "/api/" + path,
          { method: "POST", headers: h },
          (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () =>
              resolve({
                code: res.statusCode,
                body: JSON.parse(data),
                cookie: res.headers["set-cookie"]?.[0].split(";")[0],
              }),
            );
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(body));
      });
    };
  const { cookie } = await request()("join");
  const post = request(cookie);
  assert.equal((await post("unlock", { code: "12345678" })).code, 200);
  const sockets = [];
  const launch = async (ticket, headers = {}) => {
    const ws = new WebSocket("ws://" + url + "/api/device", {
      headers: {
        host: "room.test",
        origin,
        cookie,
        "x-spinroom-route": key,
        ...headers,
      },
    });
    sockets.push(ws);
    const packets = [],
      messages = [];
    ws.on("message", (data, bytes) =>
      bytes ? packets.push(data) : messages.push(JSON.parse(data)),
    );
    ws.on("error", () => {});
    await once(ws, "open");
    ws.send(JSON.stringify({ ticket, codec: "opus" }));
    return { ws, messages, packets };
  };
  const listen = async () => {
    const response = await post("listen");
    assert.equal(response.code, 200, response.body.error);
    const { ticket } = response.body;
    const c = await launch(ticket);
    await wait(() => c.messages.some((m) => m.ready));
    const { ready, invite } = c.messages.find((m) => m.ready);
    return { ...c, ticket, ready, invite, path: "remote/" + ready + "/" };
  };
  t.after(() => {
    f.device.end();
    for (const ws of sockets) ws.terminate();
    pipe?.destroy();
    f.server.closeAllConnections();
    f.server.close();
    worker.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    ...f,
    post,
    request,
    launch,
    listen,
    cookie,
    boots: () => boots,
    send: () => pipe.write(Buffer.from([0, 3, 1, 2, 3])),
  };
}
test("private listener requires current host, trusted ingress, origin and single-use tab ticket", async (t) => {
  const f = await setup(t);
  const guest = await f.request()("join");
  assert.equal((await f.request(guest.cookie)("listen")).code, 403);
  assert.equal((await f.request(f.cookie, false)("listen")).code, 403);
  assert.equal((await f.post("listen", {}, "https://other.invalid")).code, 403);
  const ticket = (await f.post("listen")).body.ticket;
  await assert.rejects(
    f.launch(ticket, { "x-spinroom-route": "spoof" }),
    /403/,
  );
  const bad = await f.launch(ticket + "bad");
  await wait(() => bad.ws.readyState === 3);
  assert.equal(f.boots(), 0);
  await assert.rejects(f.launch(ticket), /403/);
  const good = await f.listen();
  assert.equal((await f.post("listen")).code, 409);
  assert.equal(f.boots(), 2);
  assert.deepEqual(f.data.device, { id: "phone", core: "core" });
  await f.post("lock");
  await wait(() => good.ws.readyState === 3);
  assert.equal(f.device.live, null);
  assert.equal(f.home.deviceRoom, null);
});
test("remote invite, guest scan, hidden answer, pause, replay and disconnect leave home controls untouched", async (t) => {
  const f = await setup(t);
  f.home.requests = [{ name: "Home" }];
  const c = await f.listen();
  const saved = { ...f.data.room };
  const guest = f.request((await f.request()("join")).cookie);
  assert.equal((await guest(c.path + "join")).code, 410);
  assert.equal(
    (await guest(c.path + "join", { invite: c.invite })).body.onDevice,
    true,
  );
  assert.equal((await guest(c.path + "listen")).code, 403);
  assert.equal((await f.post(c.path + "zone", { id: "home" })).code, 409);
  assert.deepEqual((await f.post("join")).body.zones, [
    { id: "home", name: "Home system" },
  ]);
  const result = await guest(c.path + "scan", {
    code: "https://www.hitstergame.com/nl/00001",
  });
  assert.equal(result.code, 200, JSON.stringify(result.body));
  assert.equal(result.body.ok, true);
  f.send();
  await wait(() => c.packets.length === 1);
  assert.deepEqual([...c.packets[0].subarray(5)], [1, 2, 3]);
  assert(!JSON.stringify(c.messages).includes(song));
  assert(!JSON.stringify((await f.post(c.path + "join")).body).includes(song));
  assert.equal(
    (await guest(c.path + "reveal", { round: result.body.round })).body.title,
    song,
  );
  for (const a of ["pause", "play"]) {
    assert.equal(
      (
        await f.post(c.path + "control", {
          action: a,
          round: result.body.round,
        })
      ).code,
      200,
    );
  }
  assert.equal(f.local.state, "paused");
  c.ws.close();
  await wait(() => !f.device.live);
  assert(
    f.logs.every((x) => x.zone_or_output_id === "remote" || x.id === "remote"),
  );
  assert.deepEqual(f.data.room, saved);
  assert.equal(f.home.requests[0].name, "Home");
  assert.equal(
    (await guest(c.path + "scan", { code: "www.hitstergame.com/nl/00001" }))
      .code,
    410,
  );
  assert(!f.home.card);
});
test("a private scan times a collaboration even when Transport omits the writers", async (t) => {
  const artist = "Writer, Producer, Singer, Guest, Duo & Friends";
  const f = await setup(t, {
    room: {
      mode: "cards",
      id: "home",
      game: { teams: [], rotate: true, duration: 5, extra: null },
    },
    cards: {
      "nl/aaaa0001/00001": { title: song, artist, performer: "Singer" },
    },
  });
  const c = await f.listen();
  const { browse, load } = f.browse;
  f.browse.load = (req, cb) =>
    load(req, (err, page) =>
      cb(err, {
        items: page.items.map((row) =>
          row.item_key === "track"
            ? { ...row, subtitle: artist, image_key: "cover" }
            : row,
        ),
      }),
    );
  // Play Now succeeds before the receiver sends the playback update.
  f.browse.browse = (req, cb) =>
    req.item_key === "play" ? cb(false, {}) : browse(req, cb);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const { body } = await f.post(c.path + "scan", {
    code: "hitstergame.com/nl/00001",
  });
  assert(body.round);
  const room = f.device.live.room;
  const status = () => room.snapshot({ host: false });
  f.virtual.now_playing = {
    three_line: { line1: song, line2: "Singer / Duo & Friends / Guest" },
    image_key: "cover",
  };
  f.virtual.state = "loading";
  f.player.emit("change");
  t.mock.timers.tick(1000);
  assert.equal(status().timer.remainingMs, 5000);
  f.virtual.state = "playing";
  f.player.emit("change");
  assert(status().active && status().timer.running);
  assert(
    !/Blue Monday|Singer|Guest|Writer|cover/.test(JSON.stringify(status())),
  );
  t.mock.timers.tick(4999);
  assert.equal(f.virtual.state, "playing");
  t.mock.timers.tick(1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(f.virtual.state, "paused");
  assert.equal(status().timer.remainingMs, 0);
  assert(!status().timer.issue);
  assert.deepEqual(
    f.logs.filter((x) => x.action),
    [{ id: "remote", action: "pause" }],
  );
  assert.equal(f.local.state, "paused");
});
test("home priority and dynamic output grouping fail closed, including mid-search", async (t) => {
  const f = await setup(t, { device: { core: "core", id: "phone" } });
  f.local.state = "playing";
  assert.equal((await f.post("listen")).code, 409);
  f.local.state = "paused";
  const c = await f.listen();
  assert.equal(f.boots(), 1);
  const before = f.browse.load;
  f.browse.load = (opts, cb) => {
    f.virtual.outputs.push({ output_id: "hifi" });
    f.player.emit("change");
    before(opts, cb);
  };
  const response = await f.post(c.path + "scan", {
    code: "www.hitstergame.com/nl/00001",
  });
  assert.equal(response.code, 409);
  assert.equal(f.device.live, null);
  assert(!f.logs.some((x) => x.action || x.item_key === "play"));
});
test("an existing receiver or wrong paired Core cannot be taken over", async (t) => {
  const f = await setup(t, { device: { core: "other", id: "phone" } });
  assert.equal((await f.post("listen")).code, 409);
  f.device.saved.core = "core";
  f.show(true);
  assert.equal((await f.post("listen")).code, 409);
  assert.equal(f.boots(), 0);
});
test("an idle listener releases the worker and expired invites never rejoin the home room", async (t) => {
  const f = await setup(t, { device: { core: "core", id: "phone" } });
  const c = await f.listen();
  f.device.live.idle = Date.now() - 301000;
  await wait(() => !f.device.live);
  assert.equal((await f.post(c.path + "join", { invite: c.invite })).code, 410);
  assert.equal(f.home.player.target, "home");
  assert.equal(f.logs.length, 0);
});
test("queueing a request uses a dedicated browse session and remote-only history", async (t) => {
  const f = await setup(t);
  const c = await f.listen();
  const post = (path, body) => f.post(c.path + path, body);
  assert.equal((await post("mode", { mode: "party" })).code, 200);
  assert.equal((await post("open", { open: true })).code, 200);
  const request = f.request((await f.request()("join")).cookie);
  await request(c.path + "join", { invite: c.invite });
  const results = await request(c.path + "search", { query: "Blue Monday" });
  const token = results.body.results[0].token;
  assert.equal(
    (await request(c.path + "queue", { token, name: "Rita" })).code,
    200,
  );
  assert(
    f.logs.every(
      (x) =>
        x.zone_or_output_id === "remote" &&
        x.multi_session_key.startsWith("spinroom-device-"),
    ),
  );
  assert.equal(f.home.requests.length, 0);
  assert.equal(f.home.settings.mode, "cards");
  assert.equal(f.device.live.room.requests.length, 1);
});

test("A spectator can unlock and save game settings without joining a team", async (t) => {
  const f = await setup(t);
  const settings = {
    teams: ["Blue", "Gold"],
    duration: 30,
    rotate: true,
    extra: null,
  };
  assert.equal((await f.post("game", settings)).code, 200);
  const phone = f.request((await f.request()("join")).cookie);
  assert.equal((await phone("join-team", { team: "", watch: true })).code, 200);
  const proposed = { ...settings, duration: 15 };
  assert.equal((await phone("game", proposed)).code, 403);
  assert.equal((await phone("draw")).code, 403);
  assert.equal((await phone("unlock", { code: "12345000" })).code, 403);
  assert((await phone("join")).body.board.watching);

  const unlocked = await phone("unlock", { code: "12345678" });
  assert.equal(unlocked.code, 200);
  const saved = await phone("game", proposed);
  assert.equal(saved.code, 200, JSON.stringify(saved.body));
  assert.equal(unlocked.body.board.watching, false);
  assert.equal(unlocked.body.board.mine, undefined);
  assert.equal(unlocked.body.board.canDeal, true);
  assert.equal(f.data.room.gameDefaults.classic.duration, 15);
  assert.equal((await f.post("join")).body.game.duration, 15);

  const locked = await phone("lock");
  assert(locked.body.board.watching);
  assert.equal(locked.body.board.canDeal, false);
  assert.equal((await phone("game", settings)).code, 403);
  assert.equal((await phone("draw")).code, 403);
  assert.equal((await phone("join-team", { team: "Gold" })).code, 200);
  const playing = await phone("unlock", { code: "12345678" });
  assert.equal(playing.body.board.mine, "Gold");
  assert.equal(playing.body.board.watching, false);
});

test("changing the PIN requires current host proof, validates both fields and signs out other hosts", async (t) => {
  const f = await setup(t);
  const guest = f.request((await f.request()("join")).cookie);
  const update = { currentPin: "12345678", newPin: "0004", confirmPin: "0004" };
  const change = (override = {}) =>
    f.post("change-pin", { ...update, ...override });
  assert.equal((await guest("change-pin", update)).code, 403);
  assert.equal((await change({ currentPin: "0000" })).code, 403);
  for (const pin of ["123", "123456789", "five", 1234])
    assert.equal((await change({ newPin: pin, confirmPin: pin })).code, 400);
  assert.equal((await change({ confirmPin: "1111" })).code, 400);
  assert.equal(
    (await change({ newPin: update.currentPin, confirmPin: update.currentPin }))
      .code,
    400,
  );
  assert.equal(f.data.host, undefined);
  assert.equal((await guest("unlock", { code: update.currentPin })).code, 200);
  const result = await change();
  assert.equal(result.code, 200);
  assert.deepEqual(result.body, { ok: true });
  assert.equal(f.data.host.format, "scrypt-v1");
  assert.equal((await f.post("join")).body.host, true);
  assert.equal((await guest("join")).body.host, false);
  assert.equal((await guest("mappings")).code, 403);
  assert.equal((await guest("unlock", { code: update.currentPin })).code, 429);
});
test("a failed PIN write preserves access and a stale update cannot overwrite a new PIN", async (t) => {
  const f = await setup(t);
  const log = t.mock.method(console, "error", () => {});
  const save = f.home.store.save;
  f.home.store.save = () => {
    throw Object.assign(Error("failed"), { code: "ENOSPC" });
  };
  const rotate = (pin) =>
    f.post("change-pin", {
      currentPin: "12345678",
      newPin: pin,
      confirmPin: pin,
    });
  assert.equal((await rotate("0001")).code, 500);
  assert.equal(log.mock.calls.length, 1);
  f.home.store.save = save;
  const results = await Promise.all([rotate("0001"), rotate("12345679")]);
  assert.deepEqual(results.map((r) => r.code).sort(), [200, 403]);
  const pin = results[0].code === 200 ? "0001" : "12345679";
  assert.equal((await f.post("lock")).code, 200);
  assert.equal((await f.post("unlock", { code: "12345678" })).code, 403);
  assert.equal((await f.post("unlock", { code: pin })).code, 200);
  const prior = f.data.host;
  assert.equal(
    (
      await f.post("change-pin", {
        currentPin: pin,
        newPin: "00123456",
        confirmPin: "00123456",
      })
    ).code,
    200,
  );
  assert.notEqual(f.data.host.salt, prior.salt);
  assert.equal((await f.post("unlock", { code: pin })).code, 403);
  assert.equal((await f.post("unlock", { code: "00123456" })).code, 200);
});
test("a device owner can change the global PIN without losing their own listener", async (t) => {
  const f = await setup(t);
  const c = await f.listen();
  const result = await f.post(c.path + "change-pin", {
    currentPin: "12345678",
    newPin: "05670",
    confirmPin: "05670",
  });
  assert.equal(result.code, 200);
  assert.equal(f.device.live.id, c.ready);
  const other = f.request((await f.request()("join")).cookie);
  assert.equal((await other("unlock", { code: "05670" })).code, 200);
  assert.equal(
    (
      await other("change-pin", {
        currentPin: "05670",
        newPin: "5678",
        confirmPin: "5678",
      })
    ).code,
    200,
  );
  assert.equal(f.device.live, null);
  assert.equal((await f.post("join")).body.host, false);
  assert.equal(f.logs.length, 0);
});

test("A listening host can audition and save in the virtual zone without routing a match to home", async (t) => {
  const f = await setup(t);
  const c = await f.listen();
  const key = "nl/aaaa0001/00001";
  const guest = f.request((await f.request()("join")).cookie);
  await guest(c.path + "join", { invite: c.invite });
  const action = { key, zone: "remote", version: 0, keep: true };
  assert.equal((await guest(c.path + "library")).code, 403);
  assert.equal((await guest(c.path + "match-play", action)).code, 403);
  assert.equal((await f.post(c.path + "match-start")).code, 409);
  assert.equal(
    (await f.post("match-play", { ...action, zone: "home" })).code,
    409,
  );
  assert.equal((await f.post(c.path + "library")).code, 200);
  const played = await f.post(c.path + "match-play", action);
  assert.equal(played.code, 200, JSON.stringify(played.body));
  assert.equal(f.virtual.state, "playing");
  assert.equal(
    (
      await f.post(c.path + "match-control", {
        id: played.body.id,
        action: "pause",
      })
    ).code,
    200,
  );
  assert.equal(f.virtual.state, "paused");
  const { results } = (
    await f.post(c.path + "search", { libraryKey: key, query: "New Order" })
  ).body;
  const choice = { ...action, keep: false, token: results[0].token };
  assert.equal((await f.post(c.path + "match-play", choice)).code, 200);
  assert.equal((await f.post(c.path + "match-save", choice)).code, 200);
  assert.equal(f.home.library.row(key).status, "manual");
  assert(
    !f.logs.some((x) => x.zone_or_output_id === "home" || x.id === "home"),
  );
  assert.equal(f.local.state, "paused");
  f.device.end();
  assert.equal((await f.post(c.path + "match-play", choice)).code, 410);
});

test("Device game defaults survive reconnect and never replace the home game", async (t) => {
  const f = await setup(t);
  const c = await f.listen();
  const game = {
    teams: ["Blue", "Gold"],
    duration: 5,
    extra: 10,
    rotate: true,
  };
  assert.equal((await f.post(c.path + "game", game)).code, 200);
  const preset = { duration: 5, extra: 10, rotate: true };
  assert.deepEqual(f.data["device-games"], {
    game,
    gameDefaults: { classic: preset },
  });
  assert(!f.data.room.game);
  c.ws.close();
  // Closing the listener and removing the simulated Roon output are
  // separate events. The receiver is intentionally reserved until both.
  await wait(() => !f.device.live && !f.player.zones.has(f.virtual.zone_id));
  const next = await f.listen();
  const snapshot = (await f.post(next.path + "join")).body;
  assert.deepEqual(snapshot.game, game);
  assert.deepEqual(snapshot.gameDefaults.classic, preset);
  assert.equal(f.home.settings.id, "home");
  assert(!f.home.settings.gameDefaults);
});
