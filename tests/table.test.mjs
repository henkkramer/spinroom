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
    await assert.rejects(send(p, "timely", { onTime: true }), { status: 403 });
    await assert.rejects(send(p, "judge"), { status: 403 });
    assert.equal(state(p).board.answer, undefined);
  }
  await assert.rejects(send(one, "judge"), { status: 409 });
  await assert.rejects(send(host, "control", { action: "play" }), {
    status: 409,
  });
  await assert.rejects(send(host, "release"), { status: 409 });
  await send(one, "timely", { onTime: false });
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
