import { test } from "node:test";
import assert from "node:assert/strict";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary, sameRecording } from "../server/cards.mjs";
import { fixture, song } from "./device-fixture.mjs";

const host = { host: true };
const guest = { host: false };
const config = {
  teams: ["Blue", "Orange"],
  rotate: true,
  duration: 5,
  extra: null,
};
const a = "hitstergame.com/nl/90001";
const b = "hitstergame.com/nl/90002";
const c = "hitstergame.com/nl/90003";

test("a mapped recording with a distinct lead act starts the clock and pauses without revealing its credits", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const credits = "Producer & DJ, New Order, Writer";
  const f = fixture("/unused", "https://room.test", {
    room: { mode: "cards", id: "home", game: { ...config, duration: 15 } },
    cards: {
      "nl/aaaa0001/00001": {
        title: song,
        artist: credits,
        performer: "New Order",
        query: song,
      },
    },
  });
  t.after(() => f.server.close());
  const load = f.browse.load;
  f.browse.load = (body, cb) =>
    load(body, (err, page) =>
      cb(err, {
        items: page.items.map((row) =>
          row.item_key === "track"
            ? { ...row, subtitle: credits, image_key: "recording-art" }
            : row,
        ),
      }),
    );
  const { round } = await f.home.run(guest, "scan", {
    code: "hitstergame.com/nl/00001",
  });
  const status = () => f.home.snapshot(guest);
  assert(status().timer.starting);
  f.local.now_playing = {
    three_line: { line1: song, line2: "Producer & DJ" },
    image_key: "recording-art",
  };
  f.local.state = "loading";
  f.player.emit("change");
  t.mock.timers.tick(8000);
  f.local.state = "playing";
  f.player.emit("change");
  assert(status().active && status().timer.running);
  assert(!/recording-art|Producer|New Order/.test(JSON.stringify(status())));
  t.mock.timers.tick(15000);
  assert.equal(f.local.state, "paused");
  assert.deepEqual(f.logs.at(-1), { id: "home", action: "pause" });
  assert.equal(
    (await f.home.run(guest, "reveal", { round })).artist,
    "New Order",
  );
  const card = f.home.card;
  const displayed = { title: song, artist: "Producer & DJ" };
  assert(!sameRecording(card, displayed, "other-art"));
  assert(
    !sameRecording(
      card,
      { ...displayed, title: "Another song" },
      "recording-art",
    ),
  );
  assert(
    !sameRecording(card, { ...displayed, artist: "Writer" }, "recording-art"),
  );
});

test("the listening timer pauses a verified playlist song when Now Playing omits the writer", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const entry = {
    title: "Test recording",
    artist: "Songwriter, Performer",
    offset: 11,
    artwork: "selected-cover",
    year: 1971,
  };
  const f = fixture("/unused", "https://room.test", {
    room: {
      mode: "cards",
      id: "home",
      game: {
        ...config,
        duration: 15,
        rules: {
          style: "buzz",
          guard: true,
          target: 10,
          shared: true,
          reveal: "together",
          completeOnly: true,
        },
      },
    },
    playlists: {
      mode: "playlists",
      version: 1,
      enabled: ["list"],
      lists: [{ id: "list", tracks: [entry] }],
    },
  });
  t.after(() => {
    f.home.clock?.close();
    f.home.audition.clear();
    f.server.close();
  });
  f.player.playlistTrack = async (expected) => {
    assert.equal(expected.offset, 11);
    return {
      title: entry.title,
      artist: entry.artist,
      imageKey: entry.artwork,
      key: "track",
      session: f.player.session("playlist-play"),
    };
  };
  const status = () => f.home.snapshot(guest);
  const transport = (state, image_key = entry.artwork) => {
    f.local.now_playing = {
      three_line: { line1: entry.title, line2: "Performer" },
      image_key,
      queue_item_id: 726,
      length: 269,
    };
    f.local.state = state;
    f.player.emit("change");
  };
  await f.home.run(host, "draw", {});
  transport("loading");
  t.mock.timers.tick(1000);
  assert(status().timer.starting);
  transport("playing", "other-cover");
  t.mock.timers.tick(2000);
  assert(status().timer.starting);
  transport("playing");
  assert(status().active && status().timer.running);
  for (const view of [
    status(),
    f.home.snapshot(host),
    f.home.snapshot(guest, true),
  ]) {
    assert(
      !/Test recording|Songwriter|Performer|selected-cover/.test(
        JSON.stringify(view),
      ),
    );
  }
  t.mock.timers.tick(14999);
  assert.equal(f.local.state, "playing");
  assert.equal(status().timer.remainingMs, 1);
  t.mock.timers.tick(1);
  assert.equal(f.local.state, "paused");
  assert.equal(status().timer.issue, "");
  assert.deepEqual(
    f.logs.filter((r) => r.action === "pause"),
    [{ id: "home", action: "pause" }],
  );
  assert.equal(f.home.table.answer().artist, "Performer");
  assert.equal(entry.artist, "Songwriter, Performer");
  await new Promise(setImmediate);
  await f.home.run(host, "buy-time", { round: status().round, purchases: 0 });
  assert(status().timer.running);
  f.local.now_playing.queue_item_id++;
  f.player.emit("change");
  t.mock.timers.tick(15000);
  assert(!status().active);
  assert.equal(f.local.state, "playing");
  assert.equal(f.logs.filter((r) => r.action === "pause").length, 1);
});

async function setup(t, game = config) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const data = { tracks: demoCards, room: { id: "lounge", mode: "cards" } };
  const store = { read: (k, d) => data[k] ?? d, save: (k, v) => (data[k] = v) };
  const create = () =>
    new Room({
      store,
      player: new Demo(),
      cards: new CardLibrary({ store, online: false }),
      demo: true,
    });
  const room = create();
  const status = () => room.snapshot(guest);
  const run = (action, body = {}, user = host) => room.run(user, action, body);
  const scan = (code) => run("scan", { code, round: status().round }, guest);
  const buy = () =>
    run(
      "buy-time",
      { round: status().round, purchases: status().timer.purchases },
      guest,
    );
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
  };
  if (game) await run("game", game);
  return { room, player: room.player, create, run, scan, buy, advance, status };
}

test("game configuration is host-only, bounded and persistent, with a 30s default", async (t) => {
  const { create, status, run } = await setup(t, null);
  assert.deepEqual(status().game, {
    teams: [],
    rotate: true,
    duration: 30,
    extra: null,
  });
  await assert.rejects(run("game", config, guest), { status: 403 });
  for (const change of [
    { duration: 4 },
    { extra: 8 },
    { duration: "30" },
    { teams: ["A", " a "] },
    { teams: [""] },
    { teams: ["a".repeat(25)] },
    { nextTeam: "Absent" },
    { rotate: "false" },
  ])
    await assert.rejects(run("game", { ...config, ...change }), {
      status: 400,
    });
  for (const s of [5, 10, 15, 20, 30, 45, 60, 0]) {
    const settings = { ...config, duration: s, extra: s };
    await run("game", settings);
    assert.deepEqual(create().snapshot(guest).game, settings);
  }
});
test("turns advance only on successful new cards, including resolved choices", async (t) => {
  const { status, run, scan, advance, player } = await setup(t);
  assert.equal(status().nextTeam, "Blue");
  const { round } = await scan(a);
  assert.equal(status().team, "Blue");
  assert.equal(status().nextTeam, "Orange");
  await advance(5100);
  assert.equal((await scan(a)).duplicate, true);
  assert.equal(status().round, round);
  const { choices } = await scan(c);
  assert.equal(status().team, "Blue");
  assert.equal(status().nextTeam, "Orange");
  await run("link", { round, code: c, token: choices.results[0].token }, guest);
  assert.equal(status().team, "Orange");
  assert.equal(status().nextTeam, "Blue");
  await scan(b);
  assert.equal(status().team, "Blue");
  const current = status().round;
  await run("game", { ...config, round: current, rotate: false });
  assert.equal(status().nextTeam, "Blue");
  await run("game", {
    ...config,
    round: current,
    nextTeam: "Orange",
    rotate: false,
  });
  assert.equal(status().nextTeam, "Orange");
  player.select = async () => {
    throw Error("rejected");
  };
  await assert.rejects(scan(a), /rejected/);
  assert.equal(status().team, "Blue");
  assert.equal(status().nextTeam, "Orange");
});
test("clock spends only playing time and duplicate token taps resume once from the pause point", async (t) => {
  const { status, run, scan, advance, player, buy } = await setup(t);
  const { round } = await scan(a);
  assert.equal(status().timer.remainingMs, 5000);
  await advance(1600);
  await run("control", { round, action: "pause" });
  await advance(45000);
  assert.equal(status().timer.remainingMs, 3400);
  await assert.rejects(buy(), { status: 409 });
  await run("control", { round, action: "play" });
  await advance(3399);
  assert.equal(player.state, "playing");
  await advance(1);
  assert.equal(player.state, "paused");
  assert.equal(status().timer.remainingMs, 0);
  assert.equal(status().timer.canBuy, true);
  const position = player.position;
  await assert.rejects(run("control", { round, action: "play" }), {
    status: 409,
  });
  const purchases = await Promise.allSettled([buy(), buy()]);
  assert.deepEqual(
    purchases.map((p) => p.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(player.state, "playing");
  assert.equal(player.status().now.position, position);
  assert.equal(status().timer.remainingMs, 5000);
  assert.equal(status().team, "Blue");
  assert.equal(status().round, round);
  assert.equal(status().timer.purchases, 1);
  assert(!JSON.stringify(status()).includes("Waterloo"));
  await advance(5000);
  assert.equal(player.state, "paused");
  await assert.rejects(run("buy-time", { round, purchases: 0 }, guest), {
    status: 409,
  });
  await buy();
  assert.equal(status().timer.purchases, 2);
});
test("variable extra time, full song and failed purchases never consume another turn", async (t) => {
  const { status, run, scan, advance, player, buy } = await setup(t, {
    ...config,
    extra: 15,
  });
  const { round } = await scan(a);
  await advance(5000);
  const play = player.control;
  player.control = async () => {
    throw Error("failed");
  };
  await assert.rejects(buy(), /failed/);
  assert(status().timer.canBuy);
  assert.equal(status().timer.purchases, 0);
  player.control = play;
  await buy();
  await advance(14999);
  assert.equal(status().timer.remainingMs, 1);
  await advance(1);
  await run("game", { ...config, round, extra: 0, duration: 0 });
  await buy();
  await advance(65000);
  assert.equal(player.state, "playing");
  assert.equal(status().timer.seconds, 0);
  await scan(b);
  await advance(65000);
  assert.equal(player.state, "playing");
  assert(!status().timer.running);
  assert.equal(status().team, "Orange");
});
test("late Roon metadata defers a startup Pause without touching the old recording", async (t) => {
  const { player, status, run, scan, advance } = await setup(t);
  let picked;
  player.select = async (track) => {
    picked = track;
  };
  const { round } = await scan(a);
  assert(status().timer.starting);
  assert(!status().active);
  await run("control", { round, action: "pause" });
  await advance(6000);
  assert.equal(player.state, "playing");
  assert.equal(status().timer.remainingMs, 5000);
  player.state = "loading";
  player.current = picked;
  player.emit("change");
  await advance(6000);
  assert.equal(player.state, "loading");
  player.state = "playing";
  player.emit("change");
  await advance(0);
  assert.equal(player.state, "paused");
  assert.equal(status().timer.remainingMs, 5000);
  await run("control", { action: "play", round });
  await advance(5000);
  assert(status().timer.canBuy);
});
test("old clocks cannot pause a new card, an unrelated track or a different mode", async (t) => {
  const { player, status, run, scan, advance } = await setup(t);
  const { round } = await scan(a);
  await advance(4100);
  await scan(b);
  await advance(1100);
  assert.equal(player.state, "playing");
  assert.equal(status().timer.remainingMs, 3900);
  await assert.rejects(run("control", { round, action: "pause" }), {
    status: 409,
  });
  await player.select(
    { title: "Other", artist: "Somebody", duration: 100 },
    "now",
  );
  await advance(5500);
  assert.equal(player.state, "playing");
  assert(!status().active);
  await scan(a);
  await assert.rejects(run("mode", { mode: "party" }), { status: 409 });
  await run("mode", { mode: "party", confirm: true, round: status().round });
  assert.equal(player.state, "paused");
  await player.control("play");
  await advance(5500);
  assert.equal(player.state, "playing");
  assert(!status().timer);
});
test("a collaboration survives different display separators and order without matching a composer", () => {
  const card = { title: "Song", artist: "A, B", credits: "A, Writer, B" };
  assert(sameRecording(card, { title: "Song", artist: "B & A" }));
  assert(!sameRecording(card, { title: "Song", artist: "Writer" }));
});

test("regrouping, queue replacement or late unrelated playback cancel the old pause", async (t) => {
  const { player, status, run, scan, advance } = await setup(t);
  const original = player.status.bind(player);
  let outputKey = "one",
    itemId = 1;
  player.status = () => ({ ...original(), outputKey, itemId });
  const first = await scan(a);
  await advance(3000);
  outputKey = "one-and-two";
  player.emit("change");
  await advance(2100);
  assert(!status().active);
  assert.equal(player.state, "playing");
  await assert.rejects(
    run("control", { round: first.round, action: "pause" }),
    { status: 409 },
  );
  await scan(b);
  itemId++;
  await advance(5000);
  assert.equal(player.state, "playing");
  assert(!status().active);
  const select = player.select;
  let queued;
  player.select = async (track) => {
    queued = track;
  };
  const { round } = await scan(a);
  await run("control", { round, action: "pause" });
  await advance(16000);
  await select.call(player, queued, "now");
  await advance(5000);
  assert.equal(player.state, "playing");
  assert(!status().active);
});
test("buffering preserves the clock, paused purchases expire with the room and old controls are rejected", async (t) => {
  const { run, status, player, scan, advance } = await setup(t);
  const { round } = await scan(a);
  await advance(1500);
  player.state = "loading";
  player.emit("change");
  await advance(10000);
  assert.equal(status().timer.remainingMs, 3500);
  player.state = "playing";
  player.emit("change");
  await advance(3500);
  assert(status().timer.canBuy);
  await run("guest-scans", { enabled: false });
  await assert.rejects(run("buy-time", { round, purchases: 0 }, guest), {
    status: 403,
  });
  await run("zone", { id: "kitchen", confirm: true, round });
  await assert.rejects(run("buy-time", { round, purchases: 0 }), {
    status: 409,
  });
  assert.equal(player.state, "paused");
  assert.equal(status().nextTeam, "Blue");
});

test("The scanning phone's first flip pauses immediately, even during startup", async (t) => {
  const { room, player, status, run, scan, advance } = await setup(t, null);
  let picked;
  player.select = async (track) => {
    picked = track;
  };
  const { round } = await scan(a);
  await run("reveal", { round }, guest);
  assert.equal(player.state, "playing");
  assert.notEqual(player.current, picked);
  assert(status().timer.pending);
  player.current = picked;
  player.state = "playing";
  player.emit("change");
  await advance(0);
  assert.equal(player.state, "paused");
  assert.equal(status().timer.remainingMs, 30000);
  assert.equal(room.clock.pending, false);
});

test("A flip freezes the timer before a slow pause reply and never sends duplicate pauses", async (t) => {
  const { player, status, run, scan, advance } = await setup(t, null);
  const { round } = await scan(a);
  await advance(1350);
  const latch = Promise.withResolvers();
  let calls = 0;
  const control = player.control.bind(player);
  player.control = async (action) => {
    calls++;
    await latch.promise;
    await control(action);
  };
  await run("reveal", { round }, host);
  assert.equal(calls, 0);
  const answer = await run("reveal", { round }, guest);
  assert.equal(answer.artist, "ABBA");
  assert.equal(calls, 1);
  assert(!status().timer.running);
  player.emit("change");
  await advance(3500);
  await run("reveal", { round }, guest);
  assert.equal(calls, 1);
  assert.equal(status().timer.remainingMs, 28650);
  latch.resolve();
  await advance(0);
  assert.equal(player.state, "paused");
});

test("A flip cannot stop a replacement recording or a later card", async (t) => {
  const { player, run, scan } = await setup(t, null);
  const { round } = await scan(a);
  await player.select(
    { title: "Other", artist: "Somebody", duration: 70 },
    "now",
  );
  await run("reveal", { round }, guest);
  assert.equal(player.state, "playing");
  await scan(b);
  await assert.rejects(run("reveal", { round }, guest), { status: 409 });
  assert.equal(player.state, "playing");
});

test("A flip during an extra listen request holds the resumed track without another purchase", async (t) => {
  const { player, status, run, scan, advance, buy } = await setup(t);
  const { round } = await scan(a);
  await advance(5000);
  assert(status().timer.canBuy);
  const gate = Promise.withResolvers();
  const playing = Promise.withResolvers();
  const original = player.control.bind(player);
  player.control = async (action) => {
    if (action === "play") {
      playing.resolve();
      await gate.promise;
    }
    await original(action);
  };
  const purchase = buy();
  await playing.promise;
  await run("reveal", { round }, guest);
  gate.resolve();
  await purchase;
  await advance(0);
  assert.equal(player.state, "paused");
  assert(!status().timer.running);
  assert(!status().timer.pending);
  assert.equal(status().timer.purchases, 1);
});

test("after a lost Buzzer start the host can flip without a point, but only pause the original item and output", async (t) => {
  const x = await setup(t, {
    ...config,
    rules: {
      style: "buzz",
      target: 10,
      guard: true,
      reveal: "together",
      shared: true,
      letters: false,
      pass: false,
    },
  });
  const search = x.player.search.bind(x.player),
    status = x.player.status.bind(x.player);
  x.player.search = async (...args) =>
    (await search(...args)).map((t) => ({ ...t, imageKey: "cover" }));
  let stamp;
  x.player.status = () => ({ ...status(), ...stamp });
  for (const change of [
    null,
    { imageKey: "different" },
    { outputKey: "different" },
    { itemId: 11 },
    { now: { title: "Different", artist: "Unknown" } },
  ]) {
    stamp = {
      outputKey: "hifi",
      itemId: 10,
      imageKey: "cover",
      now: { title: "Waterloo", artist: "Unknown" },
    };
    const { round } = await x.run("scan", { code: a, round: x.status().round });
    assert(x.status().timer.starting);
    await x.advance(15001);
    assert.equal(x.status().timer.recovery, "pause");
    assert.equal(x.player.state, "playing");
    assert(!x.status().board.answer);
    await assert.rejects(x.run("release", { round }, guest), { status: 403 });
    await assert.rejects(x.run("control", { round, action: "pause" }, guest), {
      status: 403,
    });
    if (change) {
      Object.assign(stamp, change);
      assert.equal(x.status().timer.recovery, "reveal");
      await assert.rejects(x.run("control", { round, action: "pause" }), {
        status: 409,
      });
    }
    await x.run("release", { round });
    assert.equal(x.player.state, change ? "playing" : "paused");
    assert.equal(x.status().board.answer.title, "Waterloo");
    assert.equal(x.status().board.result, "missed");
    assert(x.status().board.scores.every((s) => s.count === 0));
    assert.equal(x.status().timer.recovery, undefined);
    await assert.rejects(x.run("release", { round }), { status: 409 });
  }
});
