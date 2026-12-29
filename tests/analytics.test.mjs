import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Analytics } from "../server/analytics.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { Room } from "../server/room.mjs";
import { Demo, demoCards, sample } from "../server/demo.mjs";
import { web } from "../server/http.mjs";

function setup() {
  let now = 100000;
  const data = { tracks: demoCards, room: { id: "lounge", mode: "cards" } };
  const store = {
    read: (key, fallback) => data[key] ?? fallback,
    save: (key, value) => {
      data[key] = structuredClone(value);
    },
  };
  const clock = () => now;
  const advance = (ms) => {
    now += ms;
  };
  const log = new Analytics(store, clock);
  return { store, log, data, clock, advance };
}
const values = (r) => [r.sessions, r.games, r.teams, r.gameMs, r.musicMs];

test("three teams playing two games count once, with guessing time separate from music", () => {
  const { log, advance, store, data, clock } = setup();
  const a = log.track();
  const read = () => values(log.report().rooms[0]);
  const roster = ["Blue", "Orange", "Green"];
  a.record();
  a.music(true);
  assert.deepEqual(read(), [0, 0, 0, 0, 0]);
  a.card(roster);
  a.music(true);
  advance(9000);
  assert.deepEqual(read(), [1, 1, 3, 9000, 9000]);
  assert.deepEqual(read(), [1, 1, 3, 9000, 9000]);
  a.music(false);
  advance(6000);
  a.record();
  a.card(roster);
  a.music(true);
  advance(2500);
  a.music(false);
  advance(2500);
  a.finish();
  assert.deepEqual(read(), [1, 1, 3, 20000, 11500]);
  advance(10000);
  a.card(["blue", "ORANGE", "Green"]);
  advance(3000);
  a.finish();
  assert.deepEqual(read(), [1, 2, 3, 23000, 11500]);
  a.close();
  assert(!JSON.stringify(data["game-analytics"]).includes("Blue"));
  assert.deepEqual(
    values(new Analytics(store, clock).report().rooms[0]),
    read(),
  );
});

test("inactivity never accrues playback and closing a room starts a fresh session", () => {
  const { log, advance } = setup();
  const a = log.track();
  a.card(["A", "B"]);
  a.music(true);
  advance(3000);
  a.music(false);
  advance(1800000);
  a.card(["A", "B"]);
  a.music(true);
  advance(2000);
  a.music(false);
  assert.deepEqual(values(log.report().rooms[0]), [2, 1, 4, 5000, 5000]);
  a.close();
  a.card(["C"]);
  a.music(true);
  const reopened = log.track();
  reopened.card(["A"]);
  advance(300);
  reopened.finish();
  reopened.close();
  assert.deepEqual(values(log.report().rooms[0]), [3, 2, 5, 5300, 5000]);
});

test("independent room totals survive renaming, archiving and identical invitation labels", () => {
  const { log, advance, store, clock } = setup();
  const permanent = { id: "stable", kind: "permanent", name: "Quiz" };
  const a = log.track(),
    b = log.track(permanent);
  a.card(["A"]);
  a.music(true);
  advance(5000);
  b.card(["A"]);
  b.music(true);
  advance(10000);
  b.close();
  a.close();
  for (let i = 0; i < 2; i++) {
    const c = log.track({ kind: "invitation", name: "Quiz" });
    c.card([]);
    advance(200);
    c.finish();
    c.close();
  }
  const reloaded = new Analytics(store, clock);
  const report = reloaded.report([
    { ...permanent, name: "New label", hosts: ["hidden"] },
    { id: "idle", name: "Not played" },
  ]);
  assert.equal(report.rooms.length, 5);
  assert.equal(report.rooms[1].name, "New label");
  assert.deepEqual(report.rooms.map(values), [
    [1, 1, 1, 15000, 15000],
    [1, 1, 1, 10000, 10000],
    [0, 0, 0, 0, 0],
    [1, 1, 0, 200, 0],
    [1, 1, 0, 200, 0],
  ]);
  assert(!/hidden|stable/.test(JSON.stringify(report)));
  assert(reloaded.report().rooms[1].archived);
});

test("failed writes do not stop play and invalid data is never overwritten", () => {
  const { log, store } = setup();
  const save = store.save;
  store.save = () => {
    throw Error("disk");
  };
  const a = log.track();
  a.card([]);
  a.close();
  assert(log.report().unsaved);
  store.save = save;
  log.flush();
  assert(!log.report().unsaved);
  const broken = new Analytics({
    read: () => ({ version: 9 }),
    save: () => assert.fail(),
  });
  const b = broken.track();
  b.card(["A"]);
  b.close();
  assert(broken.report().unavailable);
});

function table(t) {
  const { store, clock, advance } = setup();
  const player = new Demo();
  const room = new Room({
    store,
    player,
    cards: new CardLibrary({ store, online: false }),
    demo: true,
  });
  room.analytics.now = clock;
  t.after(() => {
    room.clock?.close();
    room.activity.close();
  });
  const run = (action, body) => room.run({ host: true }, action, body);
  return { room, player, advance, run };
}
test("a real card, pause, scoring action and restart use the game clock, excluding unrelated Roon work", async (t) => {
  const { room, advance, run, player } = table(t);
  const game = {
    teams: ["A", "B", "C"],
    rotate: true,
    duration: 0,
    extra: null,
  };
  await run("game", game);
  const read = () => values(room.analytics.report().rooms[0]);
  player.emit("change");
  advance(5000);
  assert.deepEqual(read(), [0, 0, 0, 0, 0]);
  await assert.rejects(run("scan", { code: "bad" }));
  assert.deepEqual(read(), [0, 0, 0, 0, 0]);
  const { round } = await run("scan", { code: sample });
  advance(3000);
  player.emit("change");
  await run("control", { round, action: "pause" });
  advance(4000);
  await run("reveal", { round });
  assert.deepEqual(read(), [1, 1, 3, 7000, 3000]);
  await run("game", { ...game, restart: true, round });
  assert.equal(read()[1], 1);
  advance(16000);
  await run("scan", { code: sample });
  advance(1000);
  await player.select(
    { title: "Another track", artist: "Elsewhere", duration: 20 },
    "now",
  );
  advance(4000);
  assert.deepEqual(read(), [1, 2, 3, 8000, 4000]);
});

test("only an unlocked Home owner can request analytics, never guests, screens or a remote route", async (t) => {
  const { room } = table(t);
  room.demo = false;
  const app = web({ room, hostCode: "12345678" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const url = "http://127.0.0.1:" + app.address().port;
  const client = () => {
    let cookie = "";
    return async (action, body = {}, status = 200, origin = url) => {
      const res = await fetch(url + "/api/" + action, {
        method: "POST",
        headers: {
          cookie,
          origin,
          "x-spinroom": "1",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, status, action);
      if (res.headers.has("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      if (status === 200 && action === "analytics")
        assert.match(res.headers.get("cache-control"), /no-store/);
      return res.json();
    };
  };
  const owner = client(),
    guest = client(),
    screen = client();
  await guest("analytics", {}, 403);
  assert(!(await guest("join", { guest: true })).canViewAnalytics);
  await guest("analytics", { host: true }, 403);
  assert(!(await screen("join", { tv: true })).canViewAnalytics);
  await screen("analytics", {}, 403);
  await owner("join");
  assert((await owner("unlock", { code: "12345678" })).canViewAnalytics);
  const report = await owner("analytics");
  assert.equal(report.rooms[0].name, "Home");
  await owner("analytics", {}, 403, "https://wrong.test");
  await owner("remote/" + "a".repeat(48) + "/analytics", {}, 403);
  await owner("lock");
  await owner("analytics", {}, 403);
});
