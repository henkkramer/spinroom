import { randomBytes } from "node:crypto";
import { createConnection } from "node:net";
import { WebSocketServer, WebSocket } from "ws";
import { check } from "./util.mjs";
import { Roon } from "./roon.mjs";
import { Room } from "./room.mjs";

const opaque = () => randomBytes(24).toString("hex");
const running = (z) => ["loading", "playing"].includes(z.state);
const single = (z, id) =>
  z?.outputs?.length === 1 && z.outputs[0].output_id === id;
const authorized = (user) => !!user?.host && user.expires > Date.now();
const audioName = "Spinroom Remote";

// The Roon SDK owns one connection and one zone subscription. This view has
// its own target, queue window, session keys and lifetime. It never dials.
function deviceView(source, valid, reset) {
  const view = new Roon({});
  Object.assign(view, {
    core: source.core,
    transport: source.transport,
    zones: source.zones,
    slotPrefix: "device-",
    valid,
  });
  view.ensureReady = () =>
    check(valid(), "Device playback ended. Reconnect on the host.", 409);
  view.select = async (track, kind, immediate, beforePlay) => {
    view.ensureReady();
    if (kind === "now") reset();
    return Roon.prototype.select.call(view, track, kind, immediate, beforePlay);
  };
  view.control = async (action) => {
    view.ensureReady();
    reset();
    return Roon.prototype.control.call(view, action);
  };
  return view;
}

export class DeviceAudio {
  constructor(home, { socket, routeKey, name = audioName }) {
    check(
      socket?.startsWith("/") && /^[a-f0-9]{64}$/.test(routeKey),
      "Invalid private receiver configuration",
    );
    this.home = home;
    this.source = home.player;
    this.path = socket;
    this.routeKey = routeKey;
    this.name = name;
    this.saved = home.store.read("device", null);
    this.source.reserved = (z) =>
      this.named(z) ||
      z.outputs?.some(
        (o) =>
          (this.saved && o.output_id === this.saved.id) ||
          (this.live && !this.live.room && !this.live.known.has(o.output_id)),
      );
    this.tickets = new WeakMap();
  }
  named(z) {
    return (
      z.display_name === this.name ||
      z.outputs?.some((o) => o.display_name === this.name)
    );
  }
  privateRoute(req) {
    return req.headers["x-spinroom-route"] === this.routeKey;
  }
  authorize(req, user, origin) {
    check(
      authorized(user) &&
        this.privateRoute(req) &&
        req.headers.origin === origin &&
        req.headers.host === new URL(origin).host,
      "Use host access over the private connection.",
      403,
    );
  }
  ticket(req, user, origin) {
    this.authorize(req, user, origin);
    this.checkStart();
    const ticket = opaque();
    this.tickets.set(user, { ticket, until: Date.now() + 15000 });
    return { ticket };
  }
  checkStart() {
    check(!this.live, "Another device is already listening.", 409);
    check(this.source.core?.core_id, "Connect to Roon first.", 409);
    check(
      !this.saved || this.saved.core === this.source.core.core_id,
      "The receiver belongs to a different Roon Server.",
      409,
    );
    check(
      !this.source.playing(),
      "Another Roon zone is playing. Home playback has priority.",
      409,
    );
    check(
      !Array.from(this.source.zones.values()).some((z) =>
        this.source.reserved(z),
      ),
      "The receiver is already in use or disconnecting. Try again shortly.",
      409,
    );
  }
  attach(server, origin, findUser) {
    check(/^https:\/\//.test(origin), "Device playback requires HTTPS");
    const wss = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      maxPayload: 512,
    });
    server.on("upgrade", (req, socket, head) => {
      const user = findUser(req);
      try {
        this.authorize(req, user, origin);
        check(
          req.url === "/api/device" &&
            this.tickets.has(user) &&
            !this.live &&
            !user.authenticating,
          "Unavailable",
          403,
        );
      } catch {
        socket.end(
          "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        user.authenticating = true;
        const timer = setTimeout(() => ws.terminate(), 4000);
        const clear = () => {
          clearTimeout(timer);
          user.authenticating = false;
        };
        ws.on("error", () => ws.terminate());
        ws.once("close", clear);
        ws.once("message", (data, binary) => {
          clear();
          ws.off("close", clear);
          const expected = this.tickets.get(user);
          this.tickets.delete(user);
          try {
            const { ticket, codec } = JSON.parse(data.toString());
            this.authorize(req, user, origin);
            check(
              !binary &&
                expected &&
                expected.until > Date.now() &&
                ticket === expected.ticket &&
                ["s16l", "opus"].includes(codec),
              "Invalid listener",
            );
            this.checkStart();
            this.start(ws, user, codec);
          } catch {
            if (this.live?.ws === ws) this.end("The receiver could not start.");
            ws.close(1008, "Listener unavailable");
          }
        });
      });
    });
  }
  revoke(user) {
    this.tickets.delete(user);
    if (this.live?.owner === user) this.end("Host access ended.");
  }
  roomFor(user, id, invite) {
    const live = this.live;
    if (!live?.room || live.id !== id) return;
    if (invite === live.invite) user.invited = id;
    return user === live.owner || user.invited === id ? live.room : undefined;
  }
  start(ws, user, codec) {
    const source = this.source;
    const live = (this.live = {
      ws,
      owner: user,
      codec,
      core: source.core,
      id: opaque(),
      invite: opaque(),
      known: new Set(
        [...source.zones.values()].flatMap(
          (z) => z.outputs?.map((o) => o.output_id) ?? [],
        ),
      ),
      phase: "connecting",
      since: Date.now(),
      heartbeat: Date.now(),
      idle: Date.now(),
      generation: 0,
    });
    live.changed = () => {
      this.inspect(live);
      // The private view shares the zone map. Forward transport events so
      // its card clock sees playback and pause before broadcasting the room.
      if (this.live === live && live.room) live.view.emit("change");
    };
    source.prependListener("change", live.changed);
    const close = () => {
      if (this.live === live) this.end("Device disconnected.");
    };
    ws.on("close", close);
    ws.on("error", close);
    ws.on("message", (msg, binary) => {
      if (binary || msg.toString() !== "alive") return close();
      live.heartbeat = Date.now();
    });
    live.timer = setInterval(() => {
      const now = Date.now();
      if (now - live.heartbeat > 12500 || !authorized(user))
        return this.end("Listener disconnected.");
      if (!live.room && now - live.since > 180000)
        return this.end("Enable the named output in Roon, then reconnect.");
      if (live.room) {
        if (running(source.zones.get(live.zone) ?? {})) live.idle = now;
        if (now - live.idle > 300000)
          return this.end("Paused for five minutes. Tap to reconnect.");
      }
      this.inspect(live);
    }, 1000).unref();
    this.connect(live);
  }
  connect(live) {
    const socket = (live.socket = createConnection({ path: this.path }));
    live.piped = false;
    const current = () => this.live === live && live.socket === socket;
    const lost = () => {
      if (current()) this.end("Audio receiver disconnected. Try again.");
    };
    socket.on("error", lost);
    socket.on("close", lost);
    socket.setTimeout(5200, lost);
    socket.once("connect", () => socket.write(live.codec));
    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      if (!current()) return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= 2 && current()) {
        const length = buf.readUInt16BE();
        if (length > 3840) return lost();
        if (buf.length < 2 + length) return;
        const packet = buf.subarray(2, 2 + length);
        buf = buf.subarray(2 + length);
        if (!live.piped) {
          live.piped = true;
          this.inspect(live);
        }
        if (!length || !live.room || !live.playing || !this.valid(live))
          continue;
        if (live.ws.bufferedAmount > (live.codec === "opus" ? 7200 : 57600))
          return this.end("Slow connection. Reconnect to hear live audio.");
        const frame = Buffer.allocUnsafe(5 + length);
        frame.writeUInt8(live.generation);
        frame.writeUInt32BE(live.sequence++ >>> 0, 1);
        packet.copy(frame, 5);
        live.ws.send(frame);
      }
    });
  }
  valid(live) {
    return (
      this.live === live &&
      !!live.room &&
      authorized(live.owner) &&
      live.ws.readyState === WebSocket.OPEN &&
      Date.now() - live.heartbeat <= 12500 &&
      this.source.core === live.core &&
      single(this.source.zones.get(live.zone), live.output) &&
      ![...this.source.zones.values()].some(
        (z) => z.zone_id !== live.zone && running(z),
      )
    );
  }
  signal(live, info) {
    if (live.ws.readyState === WebSocket.OPEN)
      live.ws.send(JSON.stringify(info));
  }
  reset(live) {
    if (live !== this.live) return;
    live.sequence = 0;
    live.generation = (live.generation + 1) & 255;
    this.signal(live, { reset: live.generation });
  }
  inspect(live) {
    if (this.live !== live) return;
    const source = this.source;
    if (source.core !== live.core) return this.end("Roon disconnected.");
    if (live.room) {
      if (!this.valid(live))
        return this.end("Home playback or the Roon output changed.");
      const playing = running(source.zones.get(live.zone));
      if (live.playing !== playing) {
        if (!playing) this.reset(live);
        live.idle = Date.now();
        live.playing = playing;
      }
      return;
    }
    const zones = [...source.zones.values()];
    if (zones.some(running)) return this.end("Another Roon zone is playing.");
    const found = zones.filter((z) =>
      this.saved
        ? z.outputs?.some((o) => o.output_id === this.saved.id)
        : this.named(z),
    );
    if (live.phase === "unplug") {
      if (
        found.length ||
        zones.some((z) => z.outputs?.some((o) => o.output_id === live.output))
      )
        return;
      live.phase = "verify";
      this.connect(live);
      return;
    }
    if (!live.piped) return;
    if (!found.length) {
      if (!live.hint && !this.saved) {
        live.hint = true;
        this.signal(live, { setup: this.name });
      }
      return;
    }
    const z = found[0],
      id = z.outputs?.[0]?.output_id;
    if (
      found.length !== 1 ||
      !id ||
      !single(z, id) ||
      !z.zone_id ||
      live.known.has(id) ||
      (live.output && id !== live.output) ||
      z.zone_id === this.home.settings.id
    )
      return this.end("Cannot verify a dedicated, ungrouped receiver.");
    if (!this.saved && live.phase === "connecting") {
      // A name alone is never permission to play. Confirm this exact new
      // output follows our worker off and back on before persisting its ID.
      live.output = id;
      live.phase = "unplug";
      this.signal(live, { verifying: true });
      const old = live.socket;
      live.socket = null;
      old.destroy();
      return;
    }
    try {
      if (!this.saved) {
        const pin = { core: live.core.core_id, id };
        this.home.store.save("device", pin);
        this.saved = pin;
      }
      live.output = id;
      live.zone = z.zone_id;
      const view = deviceView(
        source,
        () => this.valid(live),
        () => this.reset(live),
      );
      live.view = view;
      // Remember device game preferences across listening sessions without
      // changing the home game, speaker, guest access or playback mode.
      const saved = this.home.store.read("device-games", {});
      let settings = {
        ...this.home.settings,
        id: z.zone_id,
        ...(saved.game
          ? { game: saved.game, gameDefaults: saved.gameDefaults }
          : {}),
      };
      const store = {
        read: (key, fallback) => (key === "room" ? settings : fallback),
        save: (key, value) => {
          if (key !== "room") return;
          if (value.game && value.game !== settings.game) {
            this.home.store.save("device-games", {
              game: value.game,
              gameDefaults: value.gameDefaults,
            });
          }
          settings = value;
        },
      };
      const room = (live.room = new Room({
        home: this.home,
        store,
        player: view,
        cards: this.home.cards,
      }));
      this.home.deviceRoom = room;
      live.idle = Date.now();
      live.playing = false;
      room.on("change", () => this.home.changed());
      this.reset(live);
      this.signal(live, { ready: live.id, invite: live.invite });
      this.home.changed();
    } catch {
      this.end("Could not save or initialize the receiver.");
    }
  }
  end(reason = "Device playback ended.") {
    const live = this.live;
    if (!live) return;
    const z = this.source.zones.get(live.zone);
    const canPause =
      live.room &&
      this.source.core === live.core &&
      single(z, live.output) &&
      running(z);
    this.live = null;
    clearInterval(live.timer);
    this.source.off("change", live.changed);
    this.home.deviceRoom = null;
    if (live.room) {
      live.room.audition.clear();
      live.room.clock?.close();
      live.room.activity.close();
      live.room.revision++;
      live.view.generation++;
      live.view.setQueueVisible(false);
      if (canPause && z.is_pause_allowed !== false) {
        // Use the verified zone only. If grouping changed, just drop our sink.
        // A transport closing under us must never prevent revocation.
        try {
          this.source.transport.control(z, "pause", () => {});
        } catch {}
      }
      live.room.removeAllListeners();
    }
    this.signal(live, { ended: reason });
    live.socket?.destroy();
    live.ws.close(1000);
    this.home.changed();
  }
}
