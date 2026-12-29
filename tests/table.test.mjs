import assert from "node:assert/strict";
import { test } from "node:test";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
const a = "hitstergame.com/nl/90001",
  b = "hitstergame.com/nl/90002";
const host = { host: true },
  one = { host: false },
  other = { host: false },
  two = { host: false },
  observer = { host: false };
const config = { teams: ["A", "B"], rotate: true, duration: 15, extra: null };
const rules = {
  style: "timeline",
  paper: true, // These fixtures include physical starter cards and free-entry gaps.
  target: 3,
  reveal: "together",
  pass: false,
  letters: true,
  guard: true,
};
async function setup(t, options = {}, game = {}) {
  const data = { tracks: demoCards, room: { id: "lounge", mode: "cards" } };
  const store = { read: (k, d) => data[k] ?? d, save: (k, v) => (data[k] = v) };
  const create = () =>
    new Room({
      player: new Demo(),
      cards: new CardLibrary({ store, online: false }),
      demo: true,
      store,
    });
  const room = create();
  for (const phone of [host, one, other, two, observer])
    room.connectPlayer(phone);
  const state = (user = host, screen = false) => room.snapshot(user, screen);
  const send = (user, action, body = {}) =>
    room.run(user, action, {
      round: state().round,
      attempt: state().board.attempt,
      ...body,
    });
  const join = (user, team) => send(user, "join-team", { team });
  await send(host, "game", {
    ...config,
    ...game,
    rules: { ...rules, ...options },
  });
  await join(one, "A");
  await join(other, "A");
  await join(two, "B");
  t.after(() => room.clock?.close());
  return { room, state, send, create, data, join };
}

test("Timeline opponents can privately peek without a spoiler in any snapshot", async (t) => {
  const { room, state, send, join } = await setup(t, { reveal: "opponents" });
  await assert.rejects(send(two, "scan", { code: a }), { status: 403 });
  await assert.rejects(
    send(one, "scan", { code: "hitstergame.com/nl/90003" }),
    { status: 409 },
  );
  await send(one, "scan", { code: a });
  for (const user of [one, other, observer, host]) {
    assert.doesNotMatch(JSON.stringify(state(user)), /Waterloo|ABBA|1974/);
    await assert.rejects(send(user, "reveal"), { status: 403 });
  }
  assert.equal(state(two).board.answer, undefined);
  assert(state(two).board.peek);
  assert.equal((await send(two, "reveal")).title, "Waterloo");
  assert.equal(state(two).board.answer, undefined);
  assert.equal(state(two, true).board.answer, undefined);
  assert.equal(state(host, true).host, undefined);
  await assert.rejects(join(one, "B"), { status: 409 });
  await assert.rejects(join(observer, "B"), { status: 409 });
  await assert.rejects(send(other, "release"), { status: 403 });
  for (const user of [one, host, two]) {
    await assert.rejects(send(user, "scan", { code: b }), { status: 409 });
    await assert.rejects(send(user, "draw"), { status: 409 });
  }
  await send(other, "guess", { guess: "Dancing Queen" });
  await assert.rejects(send(one, "guess", { guess: "duplicate" }), {
    status: 409,
  });
  assert.equal(state(one).board.guess, "Dancing Queen");
  await send(one, "letter", { field: "title" });
  assert.deepEqual(state(other).board.letters, { title: "W" });
  await assert.rejects(send(other, "letter", { field: "title" }), {
    status: 409,
  });
  await assert.rejects(send(two, "letter", { field: "artist" }), {
    status: 403,
  });
  assert.equal(state(one, true).board.letters, undefined);
  await send(host, "release");
  for (const u of [one, two, observer, host])
    assert.equal(state(u).board.answer.title, "Waterloo");
  assert.equal(state(host, true).board.answer.year, 1974);
  await send(host, "end-turn", { won: true, year: 1974 });
  assert.equal(state().board.scores[0].count, 2);
  await assert.rejects(send(host, "end-turn", { won: true, year: 1974 }), {
    status: 409,
  });
  await send(two, "scan", { code: b });
  assert.equal(state(one).board.answer, undefined);
  assert.equal((await send(one, "reveal")).artist, "Billie Eilish");
  assert.equal(state(two).board.answer, undefined);
  assert.equal(state(host, true).board.answer, undefined);
  const prev = state().round;
  await send(host, "end-turn", { redraw: true });
  assert.equal(state().nextTeam, "B");
  await send(two, "scan", { code: b });
  assert.notEqual(prev, state().round);
  assert.equal(state().team, "B");
  assert.equal(room.player.current.title, "Bad Guy");
});

test("a rematch counts only on its first card, without recounting teams or scoreboard viewers", async (t) => {
  const { room, send, state } = await setup(
    t,
    {},
    { rotate: false, starters: [{ year: 1988 }, { year: 2001 }] },
  );
  const totals = () => {
    const { sessions, games, teams } = room.analytics.report().rooms[0];
    return [sessions, games, teams];
  };
  for (let turn = 0; turn < 2; turn++) {
    await send(host, "scan", { code: a });
    state(one, true);
    await send(host, "release");
    await send(host, "end-turn", { won: true });
  }
  assert(state().board.winner);
  assert.deepEqual(totals(), [1, 1, 2]);
  await send(host, "rematch");
  assert.deepEqual(totals(), [1, 1, 2]);
  await send(host, "scan", { code: b });
  assert.deepEqual(totals(), [1, 2, 2]);
});

test("starters, digital and paper placements, score target, handoff and a fresh game", async (t) => {
  const { state, send } = await setup(
    t,
    { pass: true },
    { starters: [{ title: "Blue", year: 1988 }, { year: 2001 }] },
  );
  await send(host, "scan", { code: a });
  await send(host, "place", { index: 0 });
  assert.deepEqual(state().board.gap, { before: null, after: 1988 });
  assert.equal(state(observer).board.canRelease, false);
  await assert.rejects(send(observer, "release"), { status: 403 });
  await assert.rejects(send(host, "place", { index: 1 }), { status: 409 });
  await assert.rejects(send(host, "end-turn", { won: true, year: 1974 }), {
    status: 409,
  });
  await send(host, "release");
  assert.equal(state().board.result, "won");
  assert.equal(state().board.answer.year, 1974);
  assert.equal(state().board.handoff, "ready");
  assert.equal(state(other).board.handoff, "waiting");
  await assert.rejects(send(host, "end-turn", { won: false }), { status: 409 });
  await assert.rejects(send(host, "draw"), { status: 409 });
  await assert.rejects(send(other, "handoff"), { status: 403 });
  await send(host, "handoff");
  await assert.rejects(send(host, "handoff"), { status: 409 });
  assert.equal(state().board.answer, undefined);
  assert.equal(state(host, true).board.answer.year, 1974);
  assert.deepEqual(
    state().board.scores[0].cards.map((x) => x.year),
    [1974, 1988],
  );
  assert.equal(state().nextTeam, "B");
  await send(two, "scan", { code: b });
  await assert.rejects(send(host, "place", { before: 2003, after: 2001 }));
  await send(host, "place", { after: 2001 });
  await send(host, "release");
  assert.equal(state().board.result, "missed");
  assert.equal(state(two).board.handoff, "ready");
  await send(two, "handoff");
  assert.equal(state().board.scores[1].count, 1);
  await send(host, "scan", { code: a });
  await send(host, "release");
  await send(host, "end-turn", { won: true });
  assert.equal(state().board.winner, "A");
  await assert.rejects(send(host, "draw"), { status: 409 });
  await send(host, "game", { ...config, rules, restart: true });
  assert.equal(state().board.winner, undefined);
  assert.equal(state().round, undefined);
  assert.equal(state(one).board.mine, undefined);
  assert.equal(state().board.scores[0].count, 1);
});

test("Timeline scores both sides of 1994 and both ends of a closed gap inclusively", async (t) => {
  for (const [date, placement, correct] of [
    [2014, { index: 1 }, true],
    [2014, { index: 0 }, false],
    [1994, { index: 0 }, true],
    [1994, { index: 1 }, true],
    [1994, { before: 1994, after: 1994 }, true],
    [1994, { before: 1994, after: 2000 }, true],
    [2000, { before: 1994, after: 2000 }, true],
    [1995, { before: 1994, after: 2000 }, true],
    [1993, { before: 1994, after: 2000 }, false],
    [2001, { before: 1994, after: 2000 }, false],
  ]) {
    const { state, send, room } = await setup(
      t,
      { target: 2 },
      { starters: [{ year: 1994 }, { year: 2001 }] },
    );
    await send(one, "scan", { code: a });
    room.library.years[room.card.key] = { year: date, verified: true };
    await send(one, "place", placement);
    assert.equal(state().board.result, undefined);
    assert.equal(state(one).board.answer, undefined);
    assert.equal(state().board.scores[0].count, 1);
    await send(host, "release", { year: 1900, won: !correct });
    const board = state().board;
    assert.equal(board.result, correct ? "won" : "missed");
    assert.equal(board.winner, correct ? "A" : undefined);
    assert.equal(board.scores[0].count, correct ? 2 : 1);
    assert.equal(board.scores[1].count, 1);
    assert.equal(state(one, true).board.answer.year, date);
    assert.equal(room.player.state, "paused");
    await assert.rejects(send(host, "release"), { status: 409 });
    await assert.rejects(send(host, "end-turn", { won: !correct }), {
      status: 409,
    });
    room.library.years[room.card.key].year = 1985;
    assert.equal(state(two).board.answer.year, date);
    assert.deepEqual(state(two).board.scores, board.scores);
  }
});

test("Timeline waits only for missing years and ignores manual verdicts for locked placements", async (t) => {
  const { state, send, room } = await setup(t);
  room.library.yearHints = {};
  await send(one, "scan", { code: a });
  await send(one, "place", { before: 1994 });
  await send(host, "release");
  assert.equal(state().board.result, undefined);
  assert.equal(state().board.answer.year, undefined);
  assert.equal(state().state, "paused");
  await assert.rejects(send(host, "end-turn", { won: false }));
  await assert.rejects(send(one, "end-turn", { year: 2014 }), { status: 403 });
  await assert.rejects(send(host, "end-turn", { year: 99 }));
  await send(host, "end-turn", { year: 2014, won: false });
  assert.equal(state().board.awarded, "A");
  assert.equal(state().board.answer.year, 2014);
  await send(two, "scan", { code: b });
  await send(two, "place", { after: 1994 });
  await send(host, "release");
  await send(host, "end-turn", { year: 2014, won: true });
  assert.equal(state().board.result, "missed");
  assert.equal(state().board.answer.year, 2014);
  assert.equal(state().board.scores[1].count, 1);
});

test("first buzz holds the exact remaining time and blocks simultaneous, late and eliminated teams", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { state, send, room } = await setup(t, { style: "buzz" });
  await send(host, "scan", { code: a });
  t.mock.timers.tick(3382);
  const answers = await Promise.allSettled([
    send(one, "buzz"),
    send(two, "buzz"),
    send(other, "buzz"),
  ]);
  assert.deepEqual(
    answers.map((x) => x.status),
    ["fulfilled", "rejected", "rejected"],
  );
  assert.equal(state().board.buzz, "A");
  assert.equal(state().state, "paused");
  t.mock.timers.tick(9999);
  assert.equal(state(one).board.contest.phase, "answer");
  await assert.rejects(send(one, "timely", { onTime: true }), { status: 409 });
  t.mock.timers.tick(15001);
  assert.equal(state().timer.remainingMs, 11618);
  assert.equal(state().timer.running, false);
  assert.equal(state(one).board.contest.phase, "confirm");
  assert.equal(state().state, "paused");
  for (const p of [host, other, two, observer]) {
    assert.equal(state(p).board.contest.own, false);
    assert.equal(state(p).board.contest.canDecide, p !== observer);
    if (p === observer)
      await assert.rejects(send(p, "timely", { onTime: true }), {
        status: 403,
      });
    await assert.rejects(send(p, "judge"), { status: 403 });
    assert.equal(state(p).board.answer, undefined);
  }
  await assert.rejects(send(one, "judge"), { status: 409 });
  await assert.rejects(send(host, "control", { action: "play" }), {
    status: 409,
  });
  await assert.rejects(send(host, "release"), { status: 409 });
  const timing = await Promise.allSettled([
    send(two, "timely", { onTime: false }),
    send(one, "timely", { onTime: true }),
  ]);
  assert.deepEqual(
    timing.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(room.player.state, "playing");
  assert(!state(two).board.answer);
  for (const p of [one, other])
    await assert.rejects(send(p, "buzz"), { status: 403 });
  await assert.rejects(send(two, "buzz", { attempt: 0 }), { status: 409 });
  await assert.rejects(send(host, "end-turn", { redraw: true }), {
    status: 409,
  });
  await assert.rejects(send(host, "redraw"), { status: 403 });
  t.mock.timers.tick(2000);
  await send(two, "buzz");
  assert.equal(state().timer.remainingMs, 9618);
  await assert.rejects(send(two, "verdict", { correct: true }), {
    status: 409,
  });
  await send(two, "judge");
  assert.equal(state(two).board.answer.title, "Waterloo");
  for (const p of [host, one, observer])
    assert.equal(state(p).board.answer, undefined);
  assert.equal(state(two, true).board.answer, undefined);
  for (const p of [host, one, observer]) {
    assert(!state(p).board.contest.canDecide);
    await assert.rejects(send(p, "verdict", { correct: true }), {
      status: 403,
    });
  }
  await send(two, "verdict", { correct: true });
  assert.equal(state(one, true).board.answer.title, "Waterloo");
  assert.equal(state().board.scores[1].count, 0);
  await assert.rejects(send(two, "vote", { correct: true }), { status: 403 });
  await send(one, "vote", { correct: true });
  assert.equal(state().board.scores[1].count, 1);
  assert.equal(state().state, "paused");
  await send(host, "scan", { code: b });
  assert.deepEqual(state().board.out, []);
  for (const p of [two, one]) {
    await send(p, "buzz");
    await send(p, "judge");
    await send(p, "verdict", { correct: false });
  }
  assert.equal(state().state, "paused");
  assert.equal(state().board.result, "missed");
  assert.equal(state().board.scores[0].count, 0);
});
test("buzzer full tracks and a changed output never resume an unrelated song", async (t) => {
  const { state, send, room } = await setup(
    t,
    { style: "buzz" },
    { duration: 0 },
  );
  await send(one, "draw");
  await send(two, "buzz");
  room.player.current = {
    title: "Another record",
    artist: "Somebody",
    duration: 200,
  };
  room.player.emit("change");
  await send(two, "judge");
  await send(two, "verdict", { correct: false });
  assert.equal(state().state, "paused");
  assert(!state().active);
});
test("draws respect saved mappings, year availability, guest switch and exhaustion", async (t) => {
  const { send, state, room } = await setup(t, { paper: false });
  const old = room.player.current;
  await send(host, "deal-starters");
  const starts = state().board.scores.map((s) => s.cards[0]);
  assert(starts.every((s) => s.year));
  assert.equal(room.player.current, old);
  const seen = new Set(starts.map((s) => s.title));
  for (let i = 0; i < 2; i++) {
    const result = await send(one, "draw");
    assert.deepEqual(Object.keys(result).sort(), ["ok", "round"]);
    assert(!seen.has(room.player.current.title));
    seen.add(room.player.current.title);
    await send(host, "end-turn", { redraw: true });
  }
  await send(host, "guest-scans", { enabled: false });
  await assert.rejects(send(one, "draw"), { status: 403 });
  await send(host, "draw");
  assert.equal(state().team, "A");
});
test("card year suggestions, approval, override, stale changes, restore and release visibility", async (t) => {
  const { state, send, create, room } = await setup(t);
  const key = room.cards.parse(a).key;
  assert.equal(room.library.row(key).date.year, 1974);
  await assert.rejects(send(one, "year-match"), { status: 403 });
  await assert.rejects(
    send(two, "year-save", { key, version: 0, year: 2001 }),
    { status: 403 },
  );
  await assert.rejects(send(host, "year-save", { key, version: 0, year: 44 }));
  await send(host, "year-save", { key, version: 0, year: 1975 });
  await assert.rejects(
    send(host, "year-save", { key, version: 0, year: 1999 }),
    { status: 409 },
  );
  await send(host, "year-match");
  assert.equal(create().library.row(key).date.year, 1975);
  await send(one, "scan", { code: a });
  assert(!JSON.stringify(state()).includes("1975"));
  await send(host, "release");
  assert.equal(state(one).board.answer.year, 1975);
  await send(host, "year-save", {
    key,
    version: room.library.row(key).version,
    remove: true,
  });
  assert.equal(create().library.date(key).year, 1974);
});
test("classic guard is opt-in. Closing a guarded turn never auto-reveals the answer", async (t) => {
  const { send, state } = await setup(t, {
    style: "classic",
    reveal: "private",
  });
  await send(host, "scan", { code: a });
  assert.deepEqual(await send(other, "reveal"), { tapped: true });
  await assert.rejects(send(host, "draw"), { status: 409 });
  await send(host, "end-turn");
  assert.equal(state(host, true).board.answer, undefined);
  await send(one, "draw");
  assert.equal(state(one).team, "B");
});

test("guarded Classic needs every playing phone exactly once and locks the tapper immediately", async (t) => {
  const { room, state, send, join } = await setup(t, {
    style: "classic",
    reveal: "private",
  });
  const closeCopy = room.connectPlayer(one);
  await send(one, "scan", { code: a });
  const round = state().round;
  assert.deepEqual(state(one).board.readiness, {
    ready: 0,
    total: 3,
    playing: true,
  });
  assert.equal(state(host).board.readiness.playing, false);
  assert.equal(state(observer).board.readiness.playing, false);
  assert.equal(state(one, true).board.readiness, undefined);
  await assert.rejects(send(host, "release"), { status: 409 });
  await assert.rejects(send(observer, "reveal"), { status: 403 });
  await assert.rejects(send(host, "reveal"), { status: 403 });
  for (const result of await Promise.all([
    send(one, "reveal"),
    send(one, "reveal"),
  ])) {
    assert.deepEqual(result, { tapped: true });
  }
  assert.equal(state(one).board.readiness.ready, 1);
  assert(!state(one).board.canAnswer);
  assert(state(other).board.canAnswer);
  await assert.rejects(send(one, "guess", { guess: "too late" }), {
    status: 403,
  });
  await assert.rejects(send(one, "letter", { field: "artist" }), {
    status: 403,
  });
  await assert.rejects(join(one, "B"), { status: 409 });
  closeCopy();
  room.connectPlayer({});
  assert.equal(state().board.readiness.total, 3);
  await send(other, "guess", { guess: "a teammate" });
  await send(two, "reveal");
  for (const u of [one, two, other, host, observer]) {
    assert.doesNotMatch(JSON.stringify(state(u)), /Waterloo|ABBA|1974/);
    assert.equal(state(u).board.released, false);
  }
  await assert.rejects(send(host, "release"), { status: 409 });
  await send(other, "reveal");
  for (const u of [one, two, other, host, observer]) {
    assert.equal(state(u).board.answer.title, "Waterloo");
    assert(!state(u).board.canAnswer);
  }
  assert.equal(state(host, true).board.answer.title, "Waterloo");
  await assert.rejects(send(one, "scan", { code: b }), { status: 409 });
  await send(host, "end-turn");
  await join(host, "B");
  await send(two, "scan", { code: b });
  assert.deepEqual(state(host).board.readiness, {
    ready: 0,
    total: 4,
    playing: true,
  });
  assert(!state(one).board.tapped);
  await assert.rejects(send(two, "reveal", { round }), { status: 409 });
  for (const u of [one, two, other]) await send(u, "reveal");
  assert(!state(host).board.released);
  await send(host, "reveal");
  assert.equal(state(host).board.answer.title, "Bad Guy");
});

test("Classic private peeks stay local until one active teammate flips for the room", async (t) => {
  const { send, state } = await setup(t, {
    style: "classic",
    reveal: "opponents",
  });
  await send(one, "scan", { code: a });
  assert.equal(state(two).board.peek, true);
  assert.equal(state(one).board.peek, false);
  assert.equal(state(observer).board.peek, false);
  assert(!JSON.stringify(state(two)).includes("Waterloo"));
  await assert.rejects(send(host, "release"), { status: 409 });
  await assert.rejects(send(observer, "reveal"), { status: 403 });
  await assert.rejects(send(host, "reveal"), { status: 403 });
  const song = { title: "Waterloo", artist: "ABBA" };
  assert.deepEqual(await send(two, "reveal"), song);
  assert.deepEqual(await send(two, "reveal"), song);
  assert.equal(state(two).board.readiness, undefined);
  for (const phone of [host, observer, one, other, two]) {
    assert.equal(state(phone).board.answer, undefined);
    assert.equal(
      state(phone).board.canFlipForAll,
      [one, other].includes(phone),
    );
  }
  assert(state(one).board.canAnswer);
  assert(state(other).board.canAnswer);
  assert.equal(state(host, true).board.answer, undefined);
  assert.deepEqual(await send(other, "reveal"), { tapped: true });
  for (const phone of [host, observer, one, other, two]) {
    const board = state(phone).board;
    assert.deepEqual(board.answer, song);
    assert(board.released);
    assert(!board.peek && !board.canAnswer && !board.canFlipForAll);
  }
  assert.deepEqual(state(host, true).board.answer, song);
  await assert.rejects(send(one, "guess", { guess: "too late" }), {
    status: 403,
  });
  await assert.rejects(send(one, "letter", { field: "artist" }), {
    status: 403,
  });
  await assert.rejects(send(one, "draw"), { status: 409 });
  await send(host, "end-turn");
  await send(two, "scan", { code: b });
  assert(!state(one).board.answer && state(one).board.peek);
  await send(two, "reveal");
  assert.deepEqual(state(one).board.answer, {
    title: "Bad Guy",
    artist: "Billie Eilish",
  });
});

test("an opposing host can only peek and a Classic random draw has no year", async (t) => {
  const { send, state, join } = await setup(t, {
    style: "classic",
    reveal: "opponents",
  });
  await join(host, "B");
  await send(one, "draw");
  const song = await send(host, "reveal");
  assert.deepEqual(Object.keys(song).sort(), ["artist", "title"]);
  assert.equal(state().state, "playing");
  assert(!state().board.released);
  await assert.rejects(send(host, "release"), { status: 409 });
  await send(one, "guess", { guess: "My guess" });
  assert(state(one).board.canFlipForAll);
  await send(one, "reveal");
  assert.deepEqual(state(two).board.answer, song);
  assert.deepEqual(state(host, true).board.answer, song);
  assert.equal(state().state, "paused");
});

test("host-controlled Classic requires everyone's taps, including on random draws, and redraws reset readiness", async (t) => {
  const { send, state } = await setup(t, {
    style: "classic",
    reveal: "together",
  });
  await send(one, "draw");
  await send(one, "reveal");
  await send(host, "end-turn", { redraw: true });
  await send(one, "draw");
  assert.equal(state().board.readiness.ready, 0);
  assert(state(one).board.canAnswer);
  for (const u of [one, other]) await send(u, "reveal");
  await assert.rejects(send(host, "release"), { status: 409 });
  await send(two, "reveal");
  assert.equal(state().board.answer, undefined);
  assert.equal(state().board.readiness.ready, 3);
  await send(host, "release");
  assert(state(one).board.answer.title);
  assert.equal(state(one).board.answer.year, undefined);
  assert.equal(state(host, true).board.answer.year, undefined);
});

test("Classic private flips without a guard still lock answers even after changing seats", async (t) => {
  const { send, state, join } = await setup(t, {
    style: "classic",
    reveal: "private",
    guard: false,
  });
  await send(one, "scan", { code: a });
  assert.equal((await send(one, "reveal")).title, "Waterloo");
  await join(one, "B");
  await join(one, "A");
  assert(!state(one).board.canAnswer);
  await assert.rejects(send(one, "guess", { guess: "Waterloo" }), {
    status: 403,
  });
  assert(state(other).board.canAnswer);
  assert.equal(state(other).board.answer, undefined);
  await send(host, "draw");
  assert.deepEqual(Object.keys(await send(two, "reveal")).sort(), [
    "artist",
    "title",
  ]);
});

test("passing one phone needs only the scanner while a teamless game counts every game session", async (t) => {
  const { send, state, room } = await setup(t, {
    style: "classic",
    reveal: "private",
    pass: true,
  });
  await send(host, "scan", { code: a });
  assert.deepEqual(state().board.readiness, {
    ready: 0,
    total: 1,
    playing: true,
  });
  await send(host, "reveal");
  assert.equal(state(one).board.answer.title, "Waterloo");
  await send(host, "game", {
    ...config,
    teams: [],
    rules: { ...rules, style: "classic", reveal: "private" },
    restart: true,
  });
  const gone = { host: false };
  const close = room.connectPlayer(gone);
  close();
  await send(host, "draw");
  assert.equal(state().board.readiness.total, 5);
  await assert.rejects(send(gone, "reveal"), { status: 403 });
  for (const u of [one, two, other, observer, host]) await send(u, "reveal");
  assert(state().board.released);
});

test("one token discards the song once, preserves the team and DJ and resets the listen", async (t) => {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.UTC(2026, 0, 1),
  });
  const { room, state, send, join } = await setup(
    t,
    { reveal: "opponents" },
    {
      djs: ["Kim", "Jo", "Pat"],
      extra: 5,
    },
  );
  const turns = () => [state().board.dj, state().board.nextDj];
  assert.deepEqual(turns(), ["Kim", "Jo"]);
  await send(one, "scan", { code: a });
  const old = state().round;
  assert(state(one).board.canRedraw && state(other).board.canRedraw);
  assert(!state(two).board.canRedraw && !state(observer).board.canRedraw);
  assert.equal(state(host, true).board.canRedraw, undefined);
  await assert.rejects(send(two, "redraw"), { status: 403 });
  await assert.rejects(send(observer, "redraw"), { status: 403 });
  await send(one, "guess", { guess: "A guess" });
  await send(one, "letter", { field: "title" });
  await send(one, "place", { before: 1980 });
  t.mock.timers.tick(15000);
  await Promise.resolve();
  await Promise.resolve();
  await send(one, "buy-time", { purchases: 0 });
  t.mock.timers.tick(2200);
  assert.equal(state().timer.remainingMs, 2800);
  const attempts = await Promise.allSettled([
    send(one, "redraw"),
    send(other, "redraw"),
  ]);
  assert.deepEqual(
    attempts.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(state().state, "paused");
  assert.equal(state().board.result, "redraw");
  assert.equal(state().board.redraws, 1);
  assert.equal(state().nextTeam, "A");
  assert.deepEqual(turns(), ["Kim", "Jo"]);
  assert.equal(state().timer.running, false);
  assert.equal(state().timer.canBuy, false);
  assert.equal(state(two).board.answer, undefined);
  assert(!JSON.stringify(state(two)).includes("A guess"));
  await assert.rejects(join(other, "B"), { status: 409 });
  await assert.rejects(send(one, "scan", { code: a }), /discarded card/);
  await assert.rejects(
    send(one, "scan", { code: "hitstergame.com/nl/90003" }),
    { status: 409 },
  );
  assert.equal(state().board.redraws, 1);
  await send(one, "scan", { code: b });
  assert.notEqual(state().round, old);
  assert.equal(state().team, "A");
  assert.deepEqual(turns(), ["Kim", "Jo"]);
  assert.equal(state(host, true).board.dj, "Kim");
  assert.equal(state().board.guess, undefined);
  assert.deepEqual(state().board.letters, {});
  assert.equal(state().board.gap, undefined);
  assert.equal(state().board.redraws, 1);
  assert.equal(state().timer.purchases, 0);
  assert.equal(state().timer.remainingMs, 15000);
  assert.equal(state().timer.running, true);
  assert.equal(state().board.scores[0].count, 1);
  await assert.rejects(send(other, "redraw", { round: old }), { status: 409 });
  t.mock.timers.tick(3000);
  assert.equal(room.player.state, "playing");
  await send(host, "release");
  await assert.rejects(send(one, "redraw"), { status: 403 });
  await send(host, "end-turn", { won: false });
  assert.deepEqual(turns(), ["Jo", "Pat"]);
  await send(two, "scan", { code: a });
  assert.equal(state().team, "B");
  assert.equal(state().board.redraws, 0);
});

test("simultaneous teammates share one locked answer, opponents cannot submit", async (t) => {
  const { send, state } = await setup(t);
  await send(one, "scan", { code: a });
  await assert.rejects(send(two, "guess", { guess: "wrong team" }), {
    status: 403,
  });
  const attempts = await Promise.allSettled([
    send(one, "guess", { guess: "first" }),
    send(other, "guess", { guess: "second" }),
  ]);
  assert.deepEqual(
    attempts.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  for (const u of [one, other, host])
    assert.equal(state(u).board.guess, "first");
  assert.equal(state(two).board.guess, undefined);
  assert.equal(state(host, true).board.guess, undefined);
});

test("redraw on pause failure or a different recording never discards the turn or stops other audio", async (t) => {
  const { room, state, send } = await setup(t);
  await send(one, "scan", { code: a });
  let pauses = 0;
  room.player.control = async () => {
    pauses++;
    throw Error("pause failed");
  };
  await assert.rejects(send(one, "redraw"), /Keep your token/);
  assert.equal(state().board.redraws, 0);
  assert.equal(state().board.result, undefined);
  assert.equal(state().timer.running, true);
  room.player.current = {
    title: "Another song",
    artist: "Somebody",
    duration: 300,
  };
  room.player.emit("change");
  await assert.rejects(send(one, "redraw"), { status: 409 });
  assert.equal(pauses, 1);
  assert.equal(state().board.redraws, 0);
});

test("redraw can be disabled or used until the first buzz", async (t) => {
  const { state, send, join } = await setup(t, { redraw: false });
  await send(host, "scan", { code: a });
  await assert.rejects(send(one, "redraw"), { status: 403 });
  await send(host, "end-turn", { redraw: true });
  assert.equal(state().board.redraws, 0);
  await send(host, "game", {
    ...config,
    rules: { ...rules, style: "buzz" },
    restart: true,
  });
  await assert.rejects(send(host, "scan", { code: b }), { status: 409 });
  await join(one, "A");
  await join(two, "B");
  await send(host, "scan", { code: b });
  await send(two, "redraw");
  await send(host, "scan", { code: a });
  await send(two, "buzz");
  await assert.rejects(send(host, "redraw"), { status: 403 });
  assert.equal(state().state, "paused");
});

test("DJ order follows completed turns independently of team rotation and honors a queued DJ after a redraw", async (t) => {
  const game = { djs: ["Ali", "Kim", "Jo"], nextDj: "Kim", rotate: false };
  const { send, state, create } = await setup(t, {}, game);
  assert.deepEqual(create().game.djs, game.djs);
  const pair = () => [state().board.dj, state().board.nextDj];
  assert.deepEqual(pair(), ["Kim", "Jo"]);
  await send(one, "scan", { code: a });
  await send(host, "game", { ...config, rules, ...game, nextDj: "Ali" });
  assert.deepEqual(pair(), ["Kim", "Ali"]);
  await send(one, "redraw");
  await send(other, "draw");
  assert.deepEqual(pair(), ["Kim", "Ali"]);
  assert.equal(state().team, "A");
  await send(host, "release");
  await send(host, "end-turn", { won: false });
  assert.deepEqual(pair(), ["Ali", "Kim"]);
  await send(host, "draw");
  assert.deepEqual(pair(), ["Ali", "Kim"]);
  assert.equal(state().team, "A");
  await send(host, "end-turn", { redraw: true });
  await send(one, "scan", { code: b });
  assert.deepEqual(pair(), ["Ali", "Kim"]);
  assert.equal(state().board.redraws, 0);
  await send(host, "game", { ...config, rules, djs: game.djs, restart: true });
  assert.deepEqual(pair(), ["Ali", "Kim"]);
  assert.equal(state().round, undefined);
});

test("a classic DJ advances only on a successful new song, including hand-linked cards", async (t) => {
  const { room, send, state } = await setup(
    t,
    { style: "classic", reveal: "private", guard: false },
    { djs: ["Jo", "Ali", "Kim"] },
  );
  await send(one, "scan", { code: a });
  assert.equal(state().board.dj, "Jo");
  assert((await send(one, "scan", { code: a })).duplicate);
  const code = "hitstergame.com/nl/90003";
  const { choices } = await send(one, "scan", { code });
  assert.equal(state().board.dj, "Jo");
  await send(one, "link", { code, token: choices.results[0].token });
  assert.equal(state().board.dj, "Ali");
  room.player.select = async () => {
    throw Error("failed");
  };
  await assert.rejects(send(host, "scan", { code: b }), /failed/);
  assert.equal(state().board.dj, "Ali");
  assert.equal(state().board.nextDj, "Kim");
});

test("only hosts can configure valid DJ names and token settings", async (t) => {
  const { send } = await setup(t);
  await assert.rejects(send(one, "game", { ...config, rules, djs: ["Pat"] }), {
    status: 403,
  });
  for (const change of [
    { djs: "Pat" },
    { djs: [""] },
    { djs: ["Pat", " pAt "] },
    { djs: [42] },
    { djs: ["X".repeat(25)] },
    { djs: Array.from({ length: 17 }, (_, i) => "DJ" + i) },
    { djs: ["Pat"], nextDj: "Ben" },
    { rules: { ...rules, redraw: "yes" } },
  ])
    await assert.rejects(send(host, "game", { ...config, rules, ...change }), {
      status: 400,
    });
});

test("Only a buzzing guest confirms at five seconds. Other teams each vote once and host breaks ties", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { send, state, join, create } = await setup(
    t,
    { style: "buzz", answerSeconds: 5 },
    { teams: ["A", "B", "C"] },
  );
  await join(observer, "C");
  assert.equal(create().game.rules.answerSeconds, 5);
  await assert.rejects(
    send(host, "game", {
      ...config,
      rules: { ...rules, style: "buzz", answerSeconds: 3 },
    }),
  );
  await send(one, "scan", { code: a });
  await send(one, "buzz");
  t.mock.timers.tick(5000);
  assert.equal(state().board.contest.phase, "confirm");
  await send(one, "timely", { onTime: true });
  assert.equal(state(one).board.answer.title, "Waterloo");
  assert.equal(state(other).board.answer, undefined);
  assert.equal(state(one, true).board.answer, undefined);
  await assert.rejects(send(other, "verdict", { correct: true }), {
    status: 403,
  });
  await assert.rejects(send(one, "verdict", { correct: true }), {
    status: 409,
  });
  t.mock.timers.tick(1000);
  await send(one, "verdict", { correct: true });
  assert.equal(state().board.contest.total, 2);
  await assert.rejects(send(other, "vote", { correct: true }), { status: 403 });
  await assert.rejects(send(host, "tie", { correct: true }), { status: 409 });
  await send(two, "vote", { correct: true });
  await assert.rejects(send(two, "vote", { correct: false }), { status: 409 });
  await send(observer, "vote", { correct: false });
  assert.equal(state().board.contest.phase, "tie");
  await assert.rejects(send(one, "tie", { correct: true }), { status: 403 });
  await send(host, "tie", { correct: false });
  assert.equal(state().board.result, "missed");
  assert.equal(state().board.scores[0].count, 0);
  assert.equal(state().state, "paused");
});
test("A private miss never leaks the answer and locks purchases for the remaining listening time", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { send, state } = await setup(t, { style: "buzz" });
  await send(host, "scan", { code: a });
  t.mock.timers.tick(5000);
  await send(one, "buzz");
  await send(one, "judge");
  await send(one, "verdict", { correct: false });
  assert.equal(state().state, "playing");
  assert.equal(state(two).board.answer, undefined);
  assert.equal(state().timer.remainingMs, 10000);
  t.mock.timers.tick(10000);
  await Promise.resolve();
  assert.equal(state().timer.canBuy, false);
  await assert.rejects(send(two, "buy-time", { purchases: 0 }), {
    status: 409,
  });
  await send(host, "release");
  assert.equal(state().board.result, "missed");
});
test("Room layout persists independently and changing it cannot disclose or reset a live turn", async (t) => {
  const { send, state, create } = await setup(t);
  await send(one, "scan", { code: a });
  const before = state(one);
  await assert.rejects(send(one, "layout", { layout: "sleeve" }), {
    status: 403,
  });
  await assert.rejects(send(host, "layout", { layout: "evil" }));
  await send(host, "layout", { layout: "sleeve" });
  assert.equal(create().settings.layout, "sleeve");
  assert.equal(state(one).layout, "sleeve");
  assert.equal(state(one).round, before.round);
  assert.deepEqual(state(one).board, before.board);
  await assert.rejects(send(other, "release"), { status: 403 });
  await send(one, "place", { before: 1974 });
  await assert.rejects(send(two, "release"), { status: 403 });
  await send(other, "release");
  assert.equal(state().board.awarded, "A");
});

test("A recording change leaves the answering phone in control without resuming another track", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { send, state, room } = await setup(t, {
    style: "buzz",
    answerSeconds: 5,
  });
  await send(host, "scan", { code: a });
  await send(one, "buzz");
  const status = room.player.status();
  room.player.status = () => ({ ...status, outputKey: "a different output" });
  room.clock.sync();
  assert.equal(state().active, false);
  t.mock.timers.tick(5001);
  assert.equal(state(one).board.contest.phase, "confirm");
  await send(one, "timely", { onTime: false });
  assert.equal(room.player.state, "paused");
  assert.equal(state(two).board.answer, undefined);
  assert.deepEqual(state(two).board.out, ["A"]);
});
test("A rejected claim ends the song without awarding a point or resuming audio", async (t) => {
  const { send, state } = await setup(t, { style: "buzz" });
  await send(host, "scan", { code: b });
  await send(one, "buzz");
  await send(one, "judge");
  await send(one, "verdict", { correct: true });
  await send(two, "vote", { correct: false });
  assert.equal(state().state, "paused");
  assert.equal(state().board.result, "missed");
  assert.equal(state().board.answer.title, "Bad Guy");
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [0, 0],
  );
  assert.equal(state(one).board.canDeal, true);
  await assert.rejects(send(two, "buzz"), { status: 409 });
});

test("The active team's first tap holds Classic while opponents peek silently", async (t) => {
  const { room, state, send } = await setup(t, {
    style: "classic",
    reveal: "opponents",
  });
  const transport = room.player.control.bind(room.player);
  let pauses = 0;
  room.player.control = async (action) => {
    if (action === "pause") pauses++;
    return transport(action);
  };
  await send(one, "scan", { code: a });
  for (let i = 0; i < 2; i++)
    assert.equal((await send(two, "reveal")).title, "Waterloo");
  assert.equal(state().state, "playing");
  assert.equal(pauses, 0);
  assert(state().timer.running);
  await send(one, "reveal");
  assert.equal(pauses, 1);
  assert.equal(state().state, "paused");
  assert(!state().timer.running);
  assert.equal(state(one).board.answer.title, "Waterloo");
  assert(!state(one).board.canAnswer);
  assert.equal(state(one).board.readiness, undefined);
  await send(one, "reveal");
  await send(other, "reveal");
  assert.equal(state(one).board.answer.title, "Waterloo");
  assert.equal(pauses, 1);
});

test("A playing host's one Classic tap also approves a shared reveal in either order", async (t) => {
  for (const hostFirst of [true, false]) {
    const { state, send, join } = await setup(t, {
      style: "classic",
      reveal: "together",
    });
    await join(host, "A");
    await send(host, "scan", { code: a });
    const order = hostFirst ? [host, one, two, other] : [two, one, other, host];
    for (const [i, user] of order.entries()) {
      await send(user, "reveal");
      assert.equal(
        state().state,
        i === 0 && user === two ? "playing" : "paused",
      );
      if (i < 3) {
        assert(!state(host).board.answer);
        assert.equal(state(one).board.readiness.ready, i + 1);
        assert(!state(host, true).board.answer);
      }
    }
    assert.equal(state(host).board.answer.title, "Waterloo");
    assert.equal(state(host, true).board.answer.title, "Waterloo");
  }
});

test("An opposing host can flip privately without pausing the active guest's card", async (t) => {
  const { state, send, join } = await setup(t, {
    style: "classic",
    reveal: "private",
    guard: false,
  });
  await join(host, "B");
  await send(host, "scan", { code: a });
  assert.equal((await send(host, "reveal")).title, "Waterloo");
  assert.equal(state().state, "playing");
  assert(!state(one).board.answer);
  assert.equal((await send(one, "reveal")).title, "Waterloo");
  assert.equal(state().state, "paused");
  assert(!state(one).timer.running);
  assert(!state(other).board.answer);
});

test("Timeline peeks never pause, but a paper reveal holds the song during scoring", async (t) => {
  const { state, send } = await setup(t, { reveal: "opponents" });
  await send(one, "scan", { code: a });
  await send(two, "reveal");
  assert.equal(state().state, "playing");
  await send(host, "release");
  assert.equal(state().state, "paused");
  assert(!state().timer.running);
  assert.equal(state(one).board.answer.title, "Waterloo");
});

async function challenges(t, rules = {}, { starters, ...opts } = {}) {
  const x = await setup(
    t,
    { challenges: true, paper: false, ...rules },
    {
      teams: ["A", "B", "C"],
      starters: starters ?? [{ year: 1994 }, { year: 1970 }, { year: 1988 }],
      ...opts,
    },
  );
  const third = {};
  x.room.connectPlayer(third);
  await x.join(third, "C");
  await x.join(observer, "");
  if (!rules.pass) await x.join(host, "A");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const elapse = (ms = 10_000) => {
    now += ms;
  };
  await x.send(one, "scan", { code: a });
  return { ...x, third, elapse };
}
test("Timeline keeps points and song tokens independent and locks the verdict across phones", async (t) => {
  const { send, state, create } = await setup(
    t,
    { tokens: true, paper: false },
    { starters: [{ year: 1994 }, { year: 1970 }] },
  );
  const scores = (user = host, screen = false) =>
    state(user, screen).board.scores.map((s) => [s.count, s.tokens]);
  assert.deepEqual(scores(), [
    [1, 2],
    [1, 2],
  ]);
  assert.equal(state().gameDefaults.timeline.rules.tokens, true);
  await send(one, "scan", { code: a });
  await assert.rejects(send(one, "check-song", { correct: true }), {
    status: 409,
  });
  await assert.rejects(send(one, "joker", { gapVersion: 0 }), { status: 403 });
  await send(one, "place", { index: 1 });
  await send(one, "release");
  const old = state().round;
  assert.equal(state().state, "paused");
  assert.equal(state().board.songCheck, "pending");
  assert.equal(state(observer, true).board.answer.title, "Waterloo");
  assert(!state(observer, true).board.canCheckSong);
  assert(
    !state(one).board.canDeal &&
      !state().board.canRedraw &&
      !state().timer.canBuy,
  );
  assert(
    state(one).board.canCheckSong &&
      state(other).board.canCheckSong &&
      state(host).board.canCheckSong,
  );
  for (const user of [two, observer]) {
    assert(!state(user).board.canCheckSong);
    await assert.rejects(send(user, "check-song", { correct: true }), {
      status: 403,
    });
  }
  await assert.rejects(send(host, "draw"), { status: 409 });
  await assert.rejects(send(host, "end-turn", { won: true }), { status: 409 });
  await assert.rejects(send(one, "check-song", { correct: 1 }));
  await assert.rejects(
    send(host, "game", {
      ...state().game,
      rules: { ...state().game.rules, tokens: false },
    }),
    { status: 409 },
  );
  const both = await Promise.allSettled([
    send(one, "check-song", { correct: true, team: "B", year: 2001 }),
    send(other, "check-song", { correct: false }),
  ]);
  assert.deepEqual(
    both.map((v) => v.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(state().board.songCheck, "earned");
  assert.equal(state().board.result, "missed");
  assert.deepEqual(scores(), [
    [1, 3],
    [1, 2],
  ]);
  assert.deepEqual(scores(observer, true), scores());
  assert(!state(observer, true).board.scores[0].cards);
  await send(host, "correct-year", { year: 2000 });
  assert.deepEqual(scores(), [
    [2, 3],
    [1, 2],
  ]);
  await send(two, "scan", { code: b });
  await send(two, "place", { index: 1 });
  await send(host, "release");
  await assert.rejects(
    send(host, "check-song", { correct: true, round: old }),
    { status: 409 },
  );
  await send(two, "check-song", { correct: false });
  assert.equal(state().board.result, "won");
  assert.deepEqual(scores(), [
    [2, 3],
    [2, 2],
  ]);
  await send(host, "game", { ...state().game, duration: 5 });
  assert.deepEqual(scores(), [
    [2, 3],
    [2, 2],
  ]);
  const fresh = create().snapshot(host);
  assert(fresh.game.rules.tokens);
  assert.deepEqual(
    fresh.board.scores.map((s) => s.tokens),
    [2, 2],
  );
});

test("Timeline caps team tokens at five, keeps them across settings and resets them for rematches", async (t) => {
  const { state, send } = await setup(
    t,
    { tokens: true, paper: false, target: 5 },
    { rotate: false, starters: [{ year: 1974 }, { year: 2000 }] },
  );
  for (let i = 1; i <= 4; i++) {
    await send(host, "scan", { code: a });
    await send(host, "place", { index: 0 });
    await send(host, "release");
    await send(host, "check-song", { correct: true });
    assert.equal(state().board.scores[0].tokens, Math.min(5, 2 + i));
    assert.equal(state().board.songCheck, i === 4 ? "full" : "earned");
    if (i === 2) {
      const game = state().game;
      await send(host, "game", {
        ...game,
        rules: { ...game.rules, tokens: false },
      });
      assert.equal(state().board.scores[0].tokens, undefined);
      await send(host, "game", game);
      assert.equal(state().board.scores[0].tokens, 4);
    }
  }
  assert.equal(state().board.winner, "A");
  await send(host, "rematch");
  assert.deepEqual(
    state().board.scores.map((s) => s.tokens),
    [2, 2],
  );
  assert.equal(state(one).board.mine, "A");
  await assert.rejects(
    send(host, "game", { ...config, rules: { ...rules, tokens: "yes" } }),
  );
});

test("A Joker hides the gap until the reveal, cannot be challenged and stays correct after year correction", async (t) => {
  const { state, send, elapse } = await challenges(
    t,
    { tokens: true, target: 5 },
    { rotate: false },
  );
  await send(one, "place", { index: 1 });
  elapse();
  await send(one, "release");
  await send(one, "check-song", { correct: true });
  await send(one, "scan", { code: b });
  assert(state(one).board.canJoker);
  assert(!state(two).board.canJoker);
  await assert.rejects(send(two, "joker", { gapVersion: 0 }), { status: 403 });
  await assert.rejects(send(one, "joker", { gapVersion: 1 }), { status: 409 });
  await send(one, "joker", { gapVersion: 0 });
  for (const s of [state(), state(two), state(host, true)]) {
    assert.equal(s.board.scores[0].tokens, 0);
    assert(
      s.board.joker &&
        !s.board.gap &&
        !s.board.challenge &&
        !s.board.answer &&
        !s.board.canRedraw,
    );
    assert.doesNotMatch(JSON.stringify(s.board), /Billie|Bad Guy|2019/);
  }
  await assert.rejects(send(one, "place", { index: 0 }));
  await assert.rejects(send(host, "redraw"));
  await assert.rejects(send(one, "joker", { gapVersion: 0 }));
  await assert.rejects(send(two, "challenge", { team: "B", index: 0 }));
  await send(one, "release");
  await send(other, "check-song", { correct: false });
  assert.equal(state().board.result, "won");
  assert.equal(state().board.inserted.index, 1);
  assert.equal(state().board.gap.before, 1994);
  await send(host, "correct-year", { year: 1988 });
  assert.equal(state().board.gap.after, 1994);
  assert.equal(state().board.inserted.index, 0);
  assert.equal(state().board.result, "won");
  assert.equal(state().board.scores[0].tokens, 0);
});

test("Challenges spend only a valid rival claim and a successful steal leaves the song bonus with the active team", async (t) => {
  const { state, send, elapse, third } = await challenges(t, { tokens: true });
  await send(one, "place", { index: 1 });
  await assert.rejects(send(two, "challenge", { team: "B", index: 1 }));
  await send(two, "challenge", { team: "B", index: 0 });
  await assert.rejects(send(two, "challenge", { team: "B", index: 0 }));
  await assert.rejects(send(third, "challenge", { team: "C", index: 0 }));
  const scores = () => state().board.scores.map((s) => [s.count, s.tokens]);
  assert.deepEqual(scores(), [
    [1, 2],
    [1, 1],
    [1, 2],
  ]);
  elapse();
  await send(host, "release");
  await assert.rejects(send(host, "award-steal", { team: "B", year: 1974 }));
  await send(one, "check-song", { correct: true });
  assert.equal(state().board.challenge.phase, "award");
  await assert.rejects(send(one, "check-song", { correct: true }));
  await send(host, "award-steal", { team: "B", year: 1974 });
  assert.deepEqual(scores(), [
    [1, 3],
    [2, 1],
    [1, 2],
  ]);
  assert.equal(state().nextTeam, "B");
  await send(host, "correct-year", { year: 1994 });
  assert.deepEqual(scores(), [
    [2, 3],
    [1, 1],
    [1, 2],
  ]);
  assert(state().board.challenge.claims[0].valid);
});

test("Only a successful redraw charges the active team, and extra time remains available at zero tokens", async (t) => {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.UTC(2026, 0, 1),
  });
  const { room, state, send } = await setup(t, { tokens: true }, { extra: 10 });
  const balances = () => state().board.scores.map((s) => s.tokens);
  await send(one, "scan", { code: a });
  const control = room.player.control;
  room.player.control = async () => {
    throw Error("pause failed");
  };
  await assert.rejects(send(one, "redraw"), /Keep your token/);
  assert.deepEqual(balances(), [2, 2]);
  room.player.control = control;
  await assert.rejects(send(host, "end-turn", { redraw: true }), {
    status: 409,
  });
  await assert.rejects(send(two, "redraw"), { status: 403 });
  const paid = await Promise.allSettled([
    send(one, "redraw"),
    send(other, "redraw"),
  ]);
  assert.deepEqual(
    paid.map((v) => v.status),
    ["fulfilled", "rejected"],
  );
  assert.deepEqual(balances(), [1, 2]);
  await assert.rejects(send(host, "scan", { code: a }), /discarded card/);
  await send(one, "scan", { code: b });
  await send(host, "redraw");
  assert.deepEqual(balances(), [0, 2]);
  await send(one, "scan", { code: a });
  assert.equal(state().team, "A");
  assert(!state().board.canRedraw && !state(one).board.canJoker);
  await assert.rejects(send(host, "redraw"), { status: 403 });
  t.mock.timers.tick(15000);
  await Promise.resolve();
  await Promise.resolve();
  assert(state(one).timer.canBuy);
  await send(one, "buy-time", { purchases: 0 });
  assert.equal(state().timer.remainingMs, 10000);
  assert(state().timer.running);
  assert.deepEqual(balances(), [0, 2]);
  await send(host, "place", { before: 1970 });
  await send(host, "release");
  await send(host, "check-song", { correct: true });
  assert.deepEqual(balances(), [1, 2]);
});

test("Timeline hints are free even after a team spends both tokens", async (t) => {
  const { state, send } = await setup(t, { tokens: true, letters: true });
  await send(one, "scan", { code: a });
  await send(one, "letter", { field: "title" });
  await assert.rejects(send(other, "letter", { field: "title" }), {
    status: 409,
  });
  assert.equal(state().board.scores[0].tokens, 2);
  await send(other, "redraw");
  await send(one, "scan", { code: b });
  await send(other, "redraw");
  await send(one, "scan", { code: a });
  assert.equal(state().board.scores[0].tokens, 0);
  await send(one, "letter", { field: "artist" });
  await send(other, "letter", { field: "title" });
  assert.deepEqual(state().board.letters, { artist: "A", title: "W" });
  assert.equal(state().board.scores[0].tokens, 0);
});

test("Rivals with no tokens cannot reserve a gap, even through the shared phone", async (t) => {
  const { room, state, send } = await challenges(t, {
    tokens: true,
    pass: true,
  });
  room.table.balances.set("B", 0);
  await send(one, "place", { index: 1 });
  assert.deepEqual(state(one).board.challenge.teams, ["C"]);
  await assert.rejects(send(one, "challenge", { team: "B", index: 0 }), {
    status: 403,
  });
  await assert.rejects(send(host, "challenge", { team: "B", index: 0 }), {
    status: 403,
  });
  await send(one, "challenge", { team: "C", index: 0 });
  assert.deepEqual(
    state().board.scores.map((s) => s.tokens),
    [2, 0, 1],
  );
});

test("A shared paper Joker waits for the printed year and never charges twice", async (t) => {
  const { state, send, room } = await setup(
    t,
    { tokens: true, pass: true },
    { rotate: false },
  );
  await send(one, "scan", { code: a });
  await send(host, "release");
  await assert.rejects(send(two, "check-song", { correct: true }), {
    status: 403,
  });
  await send(one, "check-song", { correct: true });
  await assert.rejects(send(one, "check-song", { correct: true }), {
    status: 409,
  });
  await send(host, "end-turn", { won: false });
  assert.equal(state().board.scores[0].tokens, 3);
  room.library.yearHints = {};
  assert.equal(state(one).board.handoff, "ready");
  await send(one, "handoff");
  await send(one, "scan", { code: b });
  await send(one, "joker", { gapVersion: 0 });
  await send(one, "release");
  await send(one, "check-song", { correct: true });
  assert.equal(state().board.scores[0].tokens, 1);
  assert(!state().board.result);
  await assert.rejects(send(host, "end-turn", { won: false }));
  await send(host, "end-turn", { year: 2019, won: false });
  assert.equal(state().board.result, "won");
  assert.equal(state().board.scores[0].tokens, 1);
  assert.equal(state(one).board.handoff, "ready");
  await send(one, "handoff");
  assert(!state().board.answer);
});

test("Token actions never unlock in other games or a physical-token Timeline", async (t) => {
  for (const style of ["timeline", "classic", "buzz"]) {
    const { state, send } = await setup(t, {
      style,
      tokens: style !== "timeline",
    });
    await send(host, "scan", { code: a });
    assert.equal(state().game.rules.tokens, undefined);
    assert(!state().board.canJoker);
    assert.equal(state().board.scores[0].tokens, undefined);
    await assert.rejects(send(one, "joker", { gapVersion: 0 }), {
      status: 403,
    });
    await assert.rejects(send(host, "check-song", { correct: true }), {
      status: 409,
    });
  }
});

test("Challenges lock listening, claims and the public answer to a single ten-second window", async (t) => {
  const { room, state, send, elapse, third } = await challenges(t);
  const tv = () => state(observer, true).board;
  const claim = { team: "B", index: 0 };
  await assert.rejects(send(two, "challenge", claim), { status: 409 });
  await send(one, "place", { index: 1 });
  assert.equal(state().state, "paused");
  assert.equal(state().timer.running, false);
  assert.equal(tv().challenge.remainingMs, 10000);
  assert.equal(tv().challenge.phase, "open");
  assert.deepEqual(tv().timelineYears, [1994]);
  assert.equal(tv().gapIndex, 1);
  assert(!tv().challenge.teams);
  assert(
    !state().board.canRelease &&
      !state().board.canRedraw &&
      !state().timer.canBuy,
  );
  assert(!state(one).board.canAnswer);
  for (const [user, action, body] of [
    [host, "release"],
    [one, "release"],
    [host, "control", { action: "play" }],
    [host, "end-turn", { redraw: true }],
    [host, "redraw"],
    [one, "place", { index: 0, change: true, gapVersion: 1 }],
    [one, "guess", { guess: "Change my guess" }],
    [host, "scan", { code: b }],
    [two, "reveal"],
    [two, "challenge", { team: "B", index: 1 }],
    [two, "challenge", { team: "C", index: 0 }],
    [one, "challenge", claim],
    [observer, "challenge", claim],
    [two, "challenge", { team: "B", before: 1900, after: 2001 }],
    [two, "challenge", { team: "B", index: -1 }],
    [two, "challenge", { ...claim, round: "old" }],
    [host, "challenge", claim],
    [host, "award-steal", { team: "B", year: 1974 }],
  ])
    await assert.rejects(
      send(user, action, body),
      (e) => e.status === 400 || e.status === 403 || e.status === 409,
    );
  elapse(9999);
  assert.equal(tv().challenge.remainingMs, 1);
  await assert.rejects(send(host, "release"), { status: 409 });
  const results = await Promise.allSettled([
    send(two, "challenge", claim),
    send(third, "challenge", { team: "C", index: 0 }),
  ]);
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(tv().challenge.claims.length, 1);
  assert.equal(tv().challenge.remainingMs, 0); // Last free gap was claimed.
  assert(!tv().challenge.claims[0].valid);
  assert.doesNotMatch(JSON.stringify(tv()), /Waterloo|ABBA|1974/);
  elapse(1);
  assert.equal(tv().challenge.phase, "closed");
  assert(state(one).board.canRelease && state().board.canRelease);
  await assert.rejects(
    send(third, "challenge", { team: "C", index: 0 }),
    /closed/,
  );
  assert(!tv().answer);
  await assert.rejects(send(two, "release"), { status: 403 });
  await send(other, "release");
  assert.equal(tv().challenge.phase, "award");
  assert.equal(tv().answer.year, 1974);
  assert.equal(tv().challenge.claims[0].valid, true);
  assert.equal(state().board.canDeal, false);
  assert(!state().board.result);
  await assert.rejects(send(host, "scan", { code: b }), { status: 409 });
  await assert.rejects(send(host, "end-turn", { year: 1974, won: true }), {
    status: 409,
  });
  await assert.rejects(send(two, "award-steal", { ...claim, year: 1974 }), {
    status: 403,
  });
  await assert.rejects(send(host, "award-steal", { team: "C", year: 1974 }), {
    status: 409,
  });
  await assert.rejects(send(host, "award-steal", { ...claim, year: 1988 }), {
    status: 409,
  });
  await send(host, "award-steal", { team: "B", year: 1974 });
  await assert.rejects(send(host, "award-steal", { team: "B", year: 1974 }), {
    status: 409,
  });
  assert.equal(tv().result, "stolen");
  assert.equal(tv().awarded, "B");
  assert.deepEqual(
    tv().scores.map((s) => s.count),
    [1, 2, 1],
  );
  assert.deepEqual(tv().timelineYears, [1970, 1974]);
  assert.deepEqual(tv().inserted, { index: 1, before: 1970, after: null });
  assert.equal(state().nextTeam, "B");
  await send(two, "scan", { code: b });
  assert.equal(room.card.team, "B");
  assert(!tv().challenge && !tv().answer && !tv().inserted);
  assert.equal(tv().songNumber, 2);
});
test("A same-year tie always belongs to the original team and keeps the spent token visible", async (t) => {
  const { state, send, elapse } = await challenges(
    t,
    { target: 2 },
    { starters: [{ year: 1974 }, { year: 1994 }, { year: 1994 }] },
  );
  await send(one, "place", { index: 0 });
  await send(two, "challenge", { team: "B", index: 1 });
  elapse();
  await send(host, "release");
  const board = state(observer, true).board;
  assert.equal(board.winner, "A");
  assert.equal(board.result, "won");
  assert.equal(board.challenge.phase, "settled");
  assert.equal(board.challenge.claims[0].valid, true);
  assert.equal(board.awarded, "A");
  assert.deepEqual(
    board.scores.map((s) => s.count),
    [2, 1, 1],
  );
  await assert.rejects(send(host, "award-steal", { team: "B", year: 1974 }), {
    status: 409,
  });
  await send(host, "correct-year", { year: 2001 });
  assert.equal(state().board.winner, undefined);
  assert.equal(state().board.challenge.phase, "award");
  await send(host, "award-steal", { team: "B", year: 2001 });
  assert.equal(state().board.winner, "B");
  assert.equal(state().board.answer.year, 2001);
  await send(host, "rematch");
  assert(!state().board.challenge && !state().played);
  assert.equal(state().game.rules.challenges, true);
});
test("Only a fitting rival can win. Rechecking a stolen year removes that award and restores the turn order", async (t) => {
  const { room, state, send, elapse, third } = await challenges(t, {
    target: 3,
  });
  room.table.records.get("A").push({ year: 1980, title: "Start" });
  await send(one, "place", { index: 2 });
  await send(two, "challenge", { team: "B", index: 1 });
  await assert.rejects(send(two, "challenge", { team: "B", index: 0 }), {
    status: 403,
  });
  await send(third, "challenge", { team: "C", index: 0 });
  elapse();
  await send(host, "release");
  await assert.rejects(send(host, "award-steal", { team: "B", year: 1974 }), {
    status: 409,
  });
  await send(host, "award-steal", { team: "C", year: 1974 });
  assert.equal(state().nextTeam, "B");
  assert.equal(state().board.scores[2].count, 2);
  assert.equal(state().board.inserted.after, 1988);
  await send(host, "correct-year", { year: 1994 });
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [3, 1, 1],
  );
  assert.equal(state().board.winner, "A");
  assert.equal(state().board.result, "won");
});
test("Shared paper play checks physical borders and allows only one host award before handoff", async (t) => {
  const { send, state, elapse } = await challenges(t, {
    pass: true,
    paper: true,
  });
  await assert.rejects(send(host, "release"), { status: 409 });
  await send(one, "place", { before: 1980, after: 1990 });
  await assert.rejects(
    send(one, "challenge", { team: "B", before: 1970, after: 1990 }),
    { status: 409 },
  );
  await send(one, "challenge", { team: "B", after: 1980 });
  await assert.rejects(send(one, "challenge", { team: "C", after: 1980 }), {
    status: 409,
  });
  await send(host, "challenge", { team: "C", before: 1990 });
  elapse();
  await send(one, "release");
  assert(!state().board.handoff);
  await send(host, "award-steal", { team: "B", year: 1974 });
  assert.equal(state().board.handoff, "ready");
  await send(one, "handoff");
  assert(!state().board.answer);
  assert(state().board.canDeal);
});
test("No valid rival resolves a miss automatically, without allowing a redraw or an early flip", async (t) => {
  const { send, state, elapse } = await challenges(t);
  await send(one, "place", { index: 1 });
  elapse();
  await send(host, "release");
  assert.equal(state().board.result, "missed");
  assert.equal(state().board.challenge.phase, "settled");
  assert(state().board.canDeal);
  assert.equal(state().nextTeam, "B");
  await assert.rejects(send(host, "award-steal", { team: "B", year: 1974 }), {
    status: 409,
  });
});
test("Challenges cannot run alongside opponent peeks or without a rival", async (t) => {
  await assert.rejects(setup(t, { challenges: true, reveal: "opponents" }), {
    status: 400,
  });
  await assert.rejects(setup(t, { challenges: true }, { teams: ["A"] }), {
    status: 400,
  });
});

test("Only hosts see the saved setup for each game, without turns, seats or starters", async (t) => {
  const { create, data, state, send } = await setup(
    t,
    {},
    { djs: ["DJ One"], starters: [{ year: 1994 }, { year: 2001 }] },
  );
  const first = state().game;
  delete data.room.gameDefaults; // existing installation
  await send(host, "game", {
    ...config,
    duration: 5,
    extra: 45,
    teams: ["Red", "Green"],
    djs: ["DJ Two"],
    nextTeam: "Green",
    nextDj: "DJ Two",
    rules: { ...rules, style: "buzz", voting: false, answerSeconds: 5 },
  });
  const second = state().game;
  await send(host, "game", {
    ...config,
    duration: 0,
    rules: { ...rules, style: "classic", reveal: "opponents" },
  });
  const preferences = ({ rules, rotate, duration, extra }) => ({
    rules,
    rotate,
    duration,
    extra,
  });
  const expected = {
    timeline: preferences(first),
    buzz: preferences(second),
    classic: preferences(state().game),
  };
  const fresh = create();
  assert.deepEqual(fresh.snapshot(host).gameDefaults, expected);
  assert(!JSON.stringify(expected).includes("1994"));
  assert.equal(fresh.snapshot(one).gameDefaults, undefined);
  assert.equal(fresh.snapshot(host, true).gameDefaults, undefined);
  assert.equal(fresh.snapshot(host).round, undefined);
  await assert.rejects(
    send(host, "game", { ...config, rules: { ...rules, target: 1 } }),
  );
  assert.deepEqual(state().gameDefaults, expected);
  await send(host, "game", { ...second, duration: 10 });
  assert.deepEqual(create().snapshot(host).gameDefaults, {
    ...expected,
    buzz: { ...expected.buzz, duration: 10 },
  });
});

const completeClassic = {
  ...rules,
  style: "classic",
  guard: false,
  reveal: "private",
  completeOnly: true,
};
test("Complete cards only rejects incomplete scans without revealing, linking or taking a turn", async (t) => {
  const { room, state, send, create } = await setup(t, completeClassic);
  assert.equal(create().game.rules.completeOnly, true);
  assert.equal(state().board.completeCards, 4);
  assert.equal(state(one).board.completeCards, undefined);
  assert.equal(state(host, true).board.completeCards, undefined);
  const old = room.player.current;
  const code = "hitstergame.com/nl/90003";
  const key = room.cards.parse(code).key;
  const search = t.mock.method(room.player, "search");
  const resolve = t.mock.method(room.cards, "resolve");
  for (const user of [host, one]) {
    for (const scan of [
      code,
      "hitstergame.com/nl/90005",
      "hitstergame.com/nl/12345",
    ])
      await assert.rejects(send(user, "scan", { code: scan }), {
        status: 409,
        message: "This card isn’t complete. Scan another card.",
      });
    await assert.rejects(send(user, "search", { code, query: "ABBA" }), {
      status: 403,
    });
    await assert.rejects(send(user, "link", { code, token: "old" }), {
      status: 403,
    });
  }
  assert.equal(resolve.mock.callCount(), 0);
  assert.equal(search.mock.callCount(), 0);
  assert.equal(room.player.current, old);
  assert.equal(state().played, false);
  assert.equal(state().nextTeam, "A");
  assert.equal(state().busy, false);
  assert((await send(host, "library")).rows.some((r) => r.key === key));
  // Disabling restores ordinary unguarded Classic, including guest linking.
  await send(host, "game", {
    ...config,
    rules: { ...completeClassic, completeOnly: false },
  });
  assert((await send(one, "scan", { code })).choices);
  await assert.rejects(
    send(host, "game", {
      ...config,
      rules: { ...completeClassic, completeOnly: "true" },
    }),
    /game options/,
  );
});

test("The first review suggestion plays without approval and a saved override still wins", async (t) => {
  const { room, state, send } = await setup(t, completeClassic);
  const code = "hitstergame.com/nl/90003",
    key = room.cards.parse(code).key;
  const options = [
    { title: "One More Time", artist: "Daft Punk", query: "Daft Punk" },
    { title: "Waterloo", artist: "ABBA" },
  ];
  room.cards.matches[key] = { options };
  room.library.yearHints = {
    ...room.library.yearHints,
    [key]: { year: 2000, source: "Release date" },
  };
  room.library.touch(key);
  assert.equal(room.library.row(key).date.review, true);
  assert.equal(state(one).board.readyCards, 5);
  assert(room.table.pool().some((x) => x.track === options[0]));
  await send(one, "scan", { code });
  assert.equal(room.player.current.title, options[0].title);
  assert.equal(room.library.row(key).status, "review");
  assert.equal(room.cards.overrides[key], undefined);
  for (const snap of [state(two), state(host, true)]) {
    assert(!JSON.stringify(snap).includes(options[0].title));
    assert(!JSON.stringify(snap).includes(options[0].artist));
  }
  room.updateMapping(key, options[1]);
  assert.equal(room.table.completeTrack(key).title, "Waterloo");
  room.updateMapping(key);
  room.cards.matches[key] = { options, error: "Lookup failed" };
  room.library.touch(key);
  assert.equal(state().board.readyCards, 4);
  assert(!room.table.completeTrack(key));
});

test("Complete draws and scans reject missing details, a missing year and a vanished recording", async (t) => {
  const { room, state, send } = await setup(t, completeClassic);
  const key = room.cards.parse(a).key;
  room.library.yearHints = {};
  room.library.touch(key);
  assert.equal(state().board.readyCards, 0);
  await assert.rejects(send(host, "draw"), /songs and years/);
  await assert.rejects(send(one, "scan", { code: a }), /isn’t complete/);
  const { row } = await send(host, "year-save", {
    key,
    version: room.library.row(key).version,
    year: 1974,
  });
  assert.equal(state(one).board.readyCards, 1);
  const real = { title: "Waterloo", artist: "ABBA" };
  for (const broken of [
    { title: " " },
    { artist: " " },
    { title: null },
    { artist: null },
    { performer: " " },
  ]) {
    room.cards.matches[key] = { match: { ...real, ...broken } };
    room.library.touch(key);
    assert.equal(state(one).board.readyCards, 0);
  }
  room.cards.matches[key] = { match: real };
  room.library.touch(key);
  assert.equal(state(one).board.readyCards, 1);
  const search = t.mock.method(room.player, "search", async () => [
    demoCards[room.cards.parse(b).key],
  ]);
  await assert.rejects(send(one, "scan", { code: a }), {
    status: 409,
    message: "Recording unavailable. Scan another card.",
  });
  assert.equal(state().played, false);
  search.mock.restore();
  await send(one, "draw");
  assert.equal(room.card.key, key);
  assert.equal(state().team, "A");
  const round = room.card.round;
  await send(host, "year-save", {
    key,
    version: room.library.row(key).version,
    remove: true,
  });
  assert.equal(row.date.verified, true);
  assert.equal(state().board.readyCards, 0);
  await assert.rejects(send(host, "scan", { code: b }), /isn’t complete/);
  assert.equal(room.card.round, round);
  assert.equal(room.player.current.title, "Waterloo");
});

test("Timeline starters and Buzzer redraws use complete recordings and the saved rule for each game", async (t) => {
  const { room, state, send, create } = await setup(t, {
    completeOnly: true,
    paper: false,
  });
  const key = room.cards.parse(a).key;
  room.library.yearHints = { ...room.library.yearHints };
  delete room.library.yearHints[key];
  room.library.touch(key);
  await send(host, "deal-starters");
  assert(!room.table.drawn.has(key));
  assert.equal(room.table.drawn.size, 2);
  await assert.rejects(send(one, "scan", { code: a }), /isn’t complete/);
  await send(host, "game", {
    ...config,
    rules: { ...rules, style: "buzz", shared: true, completeOnly: true },
  });
  await send(host, "scan", { code: b });
  await send(host, "redraw");
  await assert.rejects(send(host, "scan", { code: a }), /isn’t complete/);
  assert.equal(state().board.result, "redraw");
  await send(host, "draw");
  assert.notEqual(room.card.key, key);
  const defaults = create().snapshot(host).gameDefaults;
  assert.equal(defaults.buzz.rules.completeOnly, true);
  assert.equal(defaults.timeline.rules.completeOnly, true);
});
