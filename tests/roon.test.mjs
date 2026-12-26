import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import { once } from "node:events";
import { Roon, Session } from "../server/roon.mjs";
import { Room } from "../server/room.mjs";
import { CardLibrary } from "../server/cards.mjs";

// Speak the SDK's wire format on an ephemeral loopback socket. Nothing is discovered on the LAN.
const name = "Blue Monday";
const artist = "New Order";
const zone = {
  zone_id: "zone-1",
  display_name: "Test room",
  state: "playing",
  is_play_allowed: true,
  is_pause_allowed: true,
  is_next_allowed: true,
  now_playing: {
    length: 130,
    seek_position: 40,
    three_line: { line1: "First", line2: "Group" },
  },
};
const track = {
  title: name,
  subtitle: artist,
  item_key: "track",
  hint: "action_list",
};
const pages = {
  root: [{ title: "Library", hint: "list", item_key: "lib" }],
  lib: [{ title: "Search", input_prompt: "Search", item_key: "search" }],
  search: [
    { title: "Artists", hint: "list", item_key: "artists" },
    { title: "Tracks", hint: "list", item_key: "songs" },
  ],
  songs: [{ ...track, subtitle: "Tribute Band", item_key: "wrong" }, track],
  track: [{ title: "Play", hint: "action_list", item_key: "detail" }],
  detail: [
    { title: "Play Now", hint: "action", item_key: "play" },
    { title: "Queue", hint: "action", item_key: "append" },
  ],
};
const mock = async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const log = [],
    positions = new Map();
  let zones, queue;
  server.on("connection", (ws) =>
    ws.on("message", (raw) => {
      const [header, json] = raw.toString().split("\n\n");
      const path = header.split("\n")[0].split(" ")[2];
      const reqId = header.match(/Request-Id: (\d+)/)[1];
      const body = JSON.parse(json || "{}");
      const cmd = path.split("/")[1];
      log.push({ path, cmd, body });
      const send = (status, value, verb = "COMPLETE") => {
        const text = JSON.stringify(value);
        ws.send(
          Buffer.from(
            "MOO/1 " +
              verb +
              " " +
              status +
              "\nRequest-Id: " +
              reqId +
              "\nContent-Type: application/json\nContent-Length: " +
              Buffer.byteLength(text) +
              "\n\n" +
              text,
          ),
        );
      };
      function subscribe(key, value) {
        send("Subscribed", { [key]: value }, "CONTINUE");
        return (data) => send("Changed", data, "CONTINUE");
      }
      switch (cmd) {
        case "info":
          return send("Success", { core_id: "virtual-core" });
        case "register":
          return send(
            "Registered",
            {
              core_id: "virtual-core",
              token: "paired",
              display_name: "Mock Core",
              provided_services: body.required_services,
            },
            "CONTINUE",
          );
        case "subscribe_zones":
          zones = subscribe("zones", [zone]);
          return;
        case "subscribe_queue":
          queue = subscribe("items", [
            zone.now_playing,
            { three_line: { line1: "Second", line2: "Someone" } },
          ]);
          return;
        case "browse": {
          // A successful command can refresh the browse list or have no UI instruction.
          if (body.item_key === "play")
            return send("Success", { action: "list", list: { count: 2 } });
          if (body.item_key === "append") return send("Success", {});
          const page = body.pop_all ? "root" : body.item_key;
          positions.set(body.multi_session_key, page);
          return send("Success", {
            action: "list",
            list: { count: pages[page]?.length },
          });
        }
        case "load":
          return send("Success", {
            items: pages[positions.get(body.multi_session_key)] || [],
          });
        case "control":
        case "unsubscribe_queue":
          return send("Success", {});
        default:
          return send("InvalidRequest", {});
      }
    }),
  );
  return {
    server,
    log,
    sendZones: (data) => zones(data),
    sendQueue: (data) => queue(data),
  };
};
async function wait(check) {
  const limit = Date.now() + 2500;
  while (!check()) {
    assert(Date.now() < limit, "Timed out waiting for SDK event");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("official Roon SDK pairs, handles deltas and sends scoped Queue then Play Now without history or retries", async (t) => {
  const { server, log, sendQueue, sendZones } = await mock();
  const state = { cards: { "nl/aaaa0001/00001": { title: name, artist } } };
  const store = {
    read: (key, or) => state[key] ?? or,
    save: (key, data) => (state[key] = data),
  };
  const player = new Roon({
    store,
    host: "127.0.0.1",
    port: server.address().port,
  });
  t.after(() => {
    player.close();
    server.close();
  });
  const room = new Room({
    player,
    store,
    cards: new CardLibrary({ store, online: false }),
  });
  const host = { host: true },
    guest = { host: false };
  player.connect();
  await wait(() => player.status().zones.length);
  assert.equal(state.pairing.tokens["virtual-core"], "paired");
  assert.equal(player.status().zone, "");
  assert.deepEqual(
    log.map((r) => r.cmd),
    ["info", "register", "subscribe_zones"],
  );
  await room.run(host, "zone", { id: "zone-1" });
  await room.run(host, "open", { open: true });
  await wait(() => player.status().upNext.length);
  assert.equal(player.status().upNext[0].title, "Second");
  assert.equal(log.at(-1).body.max_item_count, 13);
  sendQueue({
    changes: [
      { operation: "remove", index: 1, count: 1 },
      {
        operation: "insert",
        index: 1,
        items: [{ two_line: { line1: "Third", line2: "Person" } }],
      },
    ],
  });
  await wait(() => player.status().upNext[0]?.title === "Third");
  let events = 0;
  room.on("change", () => events++);
  sendZones({ zones_seek_changed: [{ zone_id: "zone-1", seek_position: 43 }] });
  await wait(() => player.status().now.position === 43);
  assert.equal(events, 0);
  const { results } = await room.run(guest, "search", { query: name });
  assert.equal(results.length, 2);
  assert.equal(results[1].key, undefined);
  await room.run(guest, "queue", results[1]);
  assert.equal(log.at(-1).body.item_key, "append");
  assert.equal(room.snapshot(host).requests[0].title, name);
  assert.equal(log.filter((r) => r.body.item_key === "append").length, 1);
  await room.run(host, "control", { action: "pause" });
  assert.equal(log.at(-1).body.control, "pause");
  await room.run(host, "mode", { mode: "cards" });
  const before = log.length;
  const check = await room.run(host, "check", {
    code: "www.hitstergame.com/nl/00001",
  });
  assert.deepEqual(check, { title: name, artist, play: true, queue: true });
  assert.equal(room.snapshot(host).played, false);
  assert(!JSON.stringify(room.snapshot(guest)).includes(name));
  assert(
    log
      .slice(before)
      .every(
        (r) =>
          ["browse", "load", "unsubscribe_queue"].includes(r.cmd) &&
          !["play", "append"].includes(r.body.item_key),
      ),
  );
  const start = performance.now();
  const { round } = await room.run(guest, "scan", {
    code: "www.hitstergame.com/nl/00001",
  });
  t.diagnostic(
    "Cached scan to mock Play Now response " +
      (performance.now() - start).toFixed(1) +
      "ms, no audio",
  );
  assert.ok(round);
  assert.equal(room.snapshot(guest).round, round);
  assert.equal((await room.run(guest, "reveal", { round })).title, name);
  assert.equal(log.at(-1).body.item_key, "play");
  assert.equal(log.filter((r) => r.body.item_key === "play").length, 1);
  assert.equal(log.filter((r) => r.cmd === "unsubscribe_queue").length, 1);
  assert.equal(log.filter((r) => r.cmd === "subscribe_queue").length, 1);
  assert.equal(player.status().upNext.length, 0);
  assert.equal(log.filter((r) => r.body.input).length, 3);
  for (const entry of log) {
    if (entry.cmd === "load") assert(entry.body.count <= 24);
    if (entry.cmd === "browse")
      assert.equal(entry.body.zone_or_output_id, "zone-1");
    assert(!entry.path.includes("history"));
    assert.notEqual(entry.body.item_key, "wrong");
  }
  assert(!JSON.stringify(room.snapshot(guest)).includes(name));
  sendZones({ zones_removed: ["zone-1"] });
  await wait(() => !player.status().zone);
  await assert.rejects(room.run(host, "control", { action: "pause" }));
  assert.equal(player.status().upNext.length, 0);
  for (const ws of server.clients) ws.close();
  await wait(() => !player.status().paired);
  assert.equal(player.status().zones.length, 0);
});
test("final action accepts successful browse replies and never retries a rejection", async () => {
  const replies = [
    { action: "list", list: { count: 1 } },
    { action: "replace_item" },
    { action: "remove_item" },
    { action: "message", is_error: false },
    { action: "none" },
    {},
    undefined,
  ];
  for (const kind of ["now", "queue"]) {
    let reply, error;
    const sent = [];
    const service = {
      browse({ item_key }, cb) {
        if (item_key === "track") return cb(false, { action: "list" });
        sent.push(item_key);
        cb(error, reply);
      },
      load(_, cb) {
        cb(false, { items: pages.detail });
      },
    };
    const session = new Session(service, "zone", "test", () => true);
    for (reply of replies) await session.select("track", kind);
    reply = { action: "message", is_error: true };
    await assert.rejects(session.select("track", kind), /declined/);
    error = "InvalidRequest";
    reply = { action: "none" };
    await assert.rejects(session.select("track", kind), /declined/);
    assert.deepEqual(
      sent,
      Array(replies.length + 2).fill(kind === "now" ? "play" : "append"),
    );
  }
});

test("Dutch labels work and unknown action menus never fall back to list position", async () => {
  const called = [];
  let page,
    current = true;
  const dutch = {
    ...pages,
    root: [{ title: "Bibliotheek", hint: "list", item_key: "lib" }],
    search: [{ title: "Nummers", hint: "list", item_key: "songs" }],
    detail: [
      { hint: "action", item_key: "nu", title: "Nu afspelen" },
      { hint: "action", item_key: "toevoegen", title: "Wachtrij" },
    ],
  };
  const service = {
    browse: (opts, cb) => {
      page = opts.pop_all ? "root" : opts.item_key;
      called.push(page);
      cb(false, { action: dutch[page] ? "list" : "none" });
    },
    load: (_, cb) => cb(false, { items: dutch[page] }),
  };
  const session = new Session(service, "zone", 0, () => current);
  const tracks = await session.search("test");
  await session.select(tracks[1].key, "now");
  assert.equal(called.at(-1), "nu");
  await session.select(tracks[1].key, "queue");
  assert.equal(called.at(-1), "toevoegen");
  dutch.detail[0].title = "Something else";
  await assert.rejects(session.select(tracks[1].key, "now"), /identify/);
  assert.equal(called.at(-1), "detail");
  current = false;
  await assert.rejects(session.search("next"), /changed/);
});
test("profile lookup, selection, confirmation and playback stay in the same Roon browse session", async () => {
  const calls = [];
  let current = "Alex",
    position,
    confirm = true;
  const items = {
    ...pages,
    root: [
      ...pages.root,
      { title: "Instellingen", hint: "list", item_key: "settings" },
    ],
    profiles: [
      { title: "Sam", item_key: "not-a-profile", hint: "list" },
      { title: "Sam", item_key: "sam", hint: "action" },
      { title: "Alex", item_key: "alex", hint: "action" },
    ],
  };
  const service = {
    browse: (opts, cb) => {
      assert.equal(opts.multi_session_key, "spinroom-cards");
      assert.equal(opts.hierarchy, "browse");
      assert.equal(opts.zone_or_output_id, "zone");
      position = opts.pop_all ? "root" : opts.item_key;
      calls.push(position);
      if (position === "sam" || position === "alex") {
        if (confirm) current = position === "sam" ? "Sam" : "Alex";
        position = "settings";
      }
      cb(false, { action: position === "play" ? "none" : "list" });
    },
    load: (opts, cb) => {
      assert.equal(opts.multi_session_key, "spinroom-cards");
      assert.equal(opts.hierarchy, "browse");
      const rows =
        position === "settings"
          ? [
              {
                title: "Profiel",
                subtitle: current,
                hint: "list",
                item_key: "profiles",
              },
            ]
          : items[position];
      cb(false, { items: rows });
    },
  };
  const session = new Session(service, "zone", "cards", () => true);
  assert.deepEqual(await session.profiles(), {
    names: ["Sam", "Alex"],
    current: "Alex",
  });
  assert(!calls.includes("alex") && !calls.includes("sam"));
  const tracks = await session.search("Blue Monday", "Sam");
  assert.equal(current, "Sam");
  assert(calls.indexOf("sam") < calls.indexOf("search"));
  assert.equal(calls.filter((r) => r === "sam").length, 1);
  await session.select(tracks[1].key, "now");
  assert.equal(calls.at(-1), "play");
  assert(!calls.includes("not-a-profile"));
  calls.length = 0;
  await session.search("Blue Monday", "Sam");
  assert(!calls.includes("sam"));
  calls.length = 0;
  confirm = false;
  await assert.rejects(
    session.search("Blue Monday", "Alex"),
    /could not confirm/,
  );
  assert(!calls.includes("search") && !calls.includes("play"));
  await assert.rejects(session.search("Blue Monday", "Unknown"), /unique/);
  items.profiles.push({ title: "Sam", hint: "action", item_key: "duplicate" });
  await assert.rejects(session.search("Blue Monday", "Sam"), /unique/);
  assert(!calls.includes("duplicate") && !calls.includes("sam"));
});
