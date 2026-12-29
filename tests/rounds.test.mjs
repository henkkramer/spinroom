import { test } from "node:test";
import assert from "node:assert/strict";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
const track = "hitstergame.com/nl/90001",
  second = "hitstergame.com/nl/90002";
const rejected = (cmd, status = 409) => assert.rejects(cmd, { status });
async function game(
  t,
  settings = {},
  starters = [{ year: 1994 }, { year: 1994 }],
) {
  const data = {
    room: { mode: "cards", id: "lounge" },
    tracks: structuredClone(demoCards),
  };
  const store = {
    read: (key, d) => data[key] ?? d,
    save: (key, value) => (data[key] = structuredClone(value)),
  };
  const player = new Demo(),
    cards = new CardLibrary({ store, online: false });
  const room = new Room({ player, cards, store, demo: true });
  const host = { host: true },
    a = {},
    b = {},
    guest = {};
  const phone = (person) => room.connectPlayer(person);
  phone(host);
  const state = (user = host) => room.snapshot(user);
  const send = (user, action, body = {}) =>
    room.run(user, action, {
      round: state().round,
      attempt: state().board.attempt,
      ...body,
    });
  const join = async (user, team, watch = false) => {
    const leave = phone(user);
    await send(user, "join-team", { team, watch });
    return leave;
  };
  const rules = {
    style: "buzz",
    pass: false,
    target: 2,
    letters: false,
    guard: true,
    reveal: "together",
    answerSeconds: 5,
    ...settings,
  };
  await send(host, "game", {
    teams: ["Blue", "Gold"],
    duration: 30,
    extra: null,
    rotate: true,
    rules,
    starters: rules.style === "timeline" ? starters : undefined,
  });
  t.after(() => room.clock?.close());
  const deal = (user = host, code = track) => send(user, "scan", { code });
  const tv = () => room.snapshot(guest, true).board;
  return {
    state,
    room,
    player,
    host,
    a,
    b,
    guest,
    send,
    join,
    phone,
    deal,
    tv,
  };
}

test("A shared flip shows the song on TV before scoring and Incorrect ends like End & reveal", async (t) => {
  const { state, host, a, b, send, deal, tv } = await game(t, { shared: true });
  await deal(a);
  await send(a, "buzz");
  assert(!tv().answer && !state(host).board.answer);
  await rejected(send(host, "judge"), 403);
  await send(a, "judge");
  for (const board of [
    tv(),
    state(host).board,
    state(a).board,
    state(b).board,
  ]) {
    assert.equal(board.answer.title, "Waterloo");
    assert.equal(board.answer.artist, "ABBA");
    assert.equal(board.contest.phase, "check");
    assert(board.released && !board.result);
    assert(board.scores.every((s) => s.count === 0));
  }
  assert(!tv().contest.canDecide);
  assert(!state(host).board.canDeal);
  await rejected(send(host, "verdict", { correct: true }), 403);
  await rejected(send(a, "buzz"));
  await send(a, "verdict", { correct: false });
  assert.equal(state().state, "paused");
  assert(!state().timer.running && !state().timer.canBuy);
  assert.equal(state().board.result, "missed");
  assert(
    !state().board.canBuzz && !state().board.contest && state(a).board.canDeal,
  );
  assert.equal(tv().answer.title, "Waterloo");
  await rejected(send(a, "verdict", { correct: true }));
  await rejected(send(a, "assign-buzz", { team: "Blue" }));
  const finished = ({
    result,
    released,
    answer,
    scores,
    out,
    buzz,
    contest,
  }) => ({ result, released, answer, scores, out, buzz, contest });
  const direct = await game(t, { shared: true });
  await direct.deal();
  await direct.send(direct.host, "release");
  assert.deepEqual(finished(tv()), finished(direct.tv()));
  await deal(a, second);
  assert(!tv().answer && !tv().released);
  await send(a, "buzz");
  await send(a, "judge");
  assert.equal(tv().answer.title, "Bad Guy");
  await send(a, "verdict", { correct: true });
  assert.equal(tv().contest.phase, "assign");
  assert(tv().scores.every((s) => s.count === 0));
  await send(a, "assign-buzz", { team: "Blue" });
  assert.deepEqual(
    tv().scores.map((s) => s.count),
    [1, 0],
  );
});

test("On one phone a timeout keeps the song in play until somebody answers in time", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { state, host, a, send, deal, tv } = await game(t, {
    shared: true,
    oneBuzz: true,
  });
  await deal();
  const round = state().round;
  t.mock.timers.tick(2500);
  await send(host, "buzz");
  t.mock.timers.tick(5001);
  assert.equal(tv().contest.phase, "confirm");
  assert(!tv().answer);
  await rejected(send(a, "timely", { onTime: false }), 403);
  await send(host, "timely", { onTime: false });
  assert.equal(state().round, round);
  assert.equal(state().state, "playing");
  assert.equal(state().timer.remainingMs, 27500);
  assert(state().timer.running && state().board.canBuzz);
  assert(!tv().contest && !tv().result && !tv().released && !tv().answer);
  assert(!state(a).board.answer && !state().board.answer);
  assert(!state().board.canDeal && !state().timer.canBuy);
  assert.equal(state().board.attempt, 1);
  t.mock.timers.tick(1000);
  await send(host, "buzz");
  t.mock.timers.tick(5001);
  await rejected(send(host, "timely", { onTime: false, attempt: 0 }));
  await send(host, "timely", { onTime: true });
  assert.equal(tv().answer.title, "Waterloo");
  assert.equal(tv().contest.phase, "check");
  assert.equal(state().board.contest.verdictDelayMs, 1000);
  await rejected(send(host, "verdict", { correct: true }));
  t.mock.timers.tick(10000);
  assert.equal(state().state, "paused");
  assert.equal(state().timer.remainingMs, 26500);
  assert(!state().timer.running && !state().board.canBuzz && !tv().result);
  await send(host, "verdict", { correct: false });
  assert.equal(tv().result, "missed");
  assert(tv().scores.every((s) => !s.count));
  assert.equal(state().state, "paused");
});

test("With one buzz and separate phones, only the team out of time sits out", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { state, host, a, b, send, deal, join, tv } = await game(t, {
    oneBuzz: true,
    answerSeconds: 10,
  });
  await join(a, "Blue");
  await join(b, "Gold");
  await deal();
  await send(a, "buzz");
  t.mock.timers.tick(10000);
  await send(b, "timely", { onTime: false });
  assert.deepEqual(tv().out, ["Blue"]);
  assert(!state(a).board.canBuzz && state(b).board.canBuzz);
  await rejected(send(a, "buzz"), 403);
  assert(!tv().answer && !tv().released && !tv().result);
  for (const phone of [a, b, host]) assert(!state(phone).board.answer);
  assert.equal(state().state, "playing");
  await send(b, "buzz");
  t.mock.timers.tick(9999);
  await send(b, "judge");
  t.mock.timers.tick(10001);
  assert.equal(state().state, "paused");
  assert.equal(tv().contest.phase, "check");
  assert.equal(tv().answer.title, "Waterloo");
  await send(b, "verdict", { correct: true });
  await send(a, "vote", { correct: true });
  assert.equal(tv().awarded, "Gold");

  await deal(host, second);
  for (const phone of [a, b]) {
    await send(phone, "buzz");
    t.mock.timers.tick(10000);
    await send(host, "timely", { onTime: false });
  }
  assert.equal(tv().result, "missed");
  assert.equal(tv().answer.title, "Bad Guy");
  assert.equal(state().state, "paused");
  assert.deepEqual(
    tv().scores.map((s) => s.count),
    [0, 1],
  );
});

test("Separate phones can opt into a single buzz with voting or trust", async (t) => {
  for (const voting of [true, false]) {
    const { state, room, host, a, b, guest, send, join, deal, tv } = await game(
      t,
      { oneBuzz: true, voting },
    );
    await join(a, "Blue");
    await join(b, "Gold");
    await join(guest, "", true);
    await deal();
    await send(a, "buzz");
    assert(!tv().answer && !state(b).board.answer);
    await send(a, "judge");
    assert.equal(tv().answer.title, "Waterloo");
    assert.equal(state(b).board.answer.title, "Waterloo");
    await rejected(send(guest, "verdict", { correct: true }), 403);
    if (voting) await rejected(send(b, "verdict", { correct: false }), 403);
    await rejected(
      send(host, "game", {
        ...room.game,
        rules: { ...room.game.rules, oneBuzz: false },
      }),
    );
    await send(voting ? a : b, "verdict", { correct: false });
    assert.equal(state().state, "paused");
    assert.equal(tv().result, "missed");
    assert(!state(b).board.canBuzz);
    await deal(host, second);
    await send(b, "buzz");
    await send(b, "judge");
    await send(b, "verdict", { correct: true });
    if (voting) {
      assert.equal(tv().contest.phase, "vote");
      await send(a, "vote", { correct: true });
    }
    assert.equal(tv().awarded, "Gold");
    assert.deepEqual(
      tv().scores.map((s) => s.count),
      [0, 1],
    );
  }
});

test("One buzz validates and remembers an explicit preference for Buzzer alone", async (t) => {
  const { room, state, host, send } = await game(t, {
    shared: true,
    oneBuzz: false,
  });
  const setup = room.game;
  for (const oneBuzz of [null, 1, "false"]) {
    await rejected(
      send(host, "game", { ...setup, rules: { ...setup.rules, oneBuzz } }),
      400,
    );
  }
  assert.equal(room.game.rules.oneBuzz, false);
  await send(host, "game", {
    ...setup,
    rules: {
      ...setup.rules,
      style: "classic",
      reveal: "private",
      oneBuzz: true,
    },
  });
  assert(!("oneBuzz" in room.game.rules));
  assert.equal(state().gameDefaults.buzz.rules.oneBuzz, false);
  assert.equal(room.store.read("room").gameDefaults.buzz.rules.oneBuzz, false);
});

test("One phone can start alone, keep a missed answer private and assign a correct point exactly once", async (t) => {
  const { state, room, host, a, send, deal, tv } = await game(t, {
    shared: true,
    oneBuzz: false,
  });
  assert.equal(room.game.rules.voting, false);
  assert(!state().board.needsTeam);
  await deal();
  await rejected(send(a, "buzz"), 403);
  await send(host, "buzz");
  await send(host, "judge");
  assert.equal(state().board.answer.title, "Waterloo");
  assert(!tv().answer && !state(a).board.answer);
  await send(host, "verdict", { correct: false });
  assert.equal(state().state, "playing");
  assert(!tv().answer && !state().board.answer);
  assert(!state().board.canRedraw && !state().timer.canBuy);
  assert.deepEqual(state().board.out, []);
  await rejected(send(host, "end-turn", { redraw: true }));
  await send(host, "buzz");
  await send(host, "judge");
  await send(host, "verdict", { correct: true });
  assert.equal(state().board.contest.phase, "assign");
  assert.equal(tv().answer.title, "Waterloo");
  assert.equal(state().board.scores[1].count, 0);
  await rejected(send(a, "assign-buzz", { team: "Gold" }), 403);
  await rejected(send(host, "assign-buzz", { team: "Invalid" }));
  const results = await Promise.allSettled(
    ["Gold", "Blue"].map((team) => send(host, "assign-buzz", { team })),
  );
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [0, 1],
  );
  assert.equal(state().board.awarded, "Gold");
  assert.equal(state().state, "paused");
});

test("Shared buzzer expiry still asks the tapping phone and No resumes without team entry", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { state, host, a, send, deal } = await game(t, {
    shared: true,
    oneBuzz: false,
  });
  await deal(a);
  await send(a, "buzz");
  t.mock.timers.tick(5001);
  assert.equal(state(a).board.contest.phase, "confirm");
  await rejected(send(host, "timely", { onTime: false }), 403);
  await send(a, "timely", { onTime: false });
  assert(state(a).timer.running && state(a).board.canBuzz);
  assert.equal(state(a).board.attempt, 1);
  t.mock.timers.tick(30001);
  await Promise.resolve();
  assert(!state(a).timer.canBuy);
  await rejected(send(a, "buy-time", { purchases: 0 }));
});

test("Multi-phone trust skips voting and keeps seats on a rematch", async (t) => {
  const { state, host, a, b, send, deal, join } = await game(t, {
    voting: false,
  });
  await join(a, "Blue");
  assert(!state().board.canDeal);
  await rejected(deal());
  const leave = await join(b, "Gold");
  assert(state().board.canDeal);
  leave();
  assert(!state().board.canDeal);
  await join(b, "Gold");
  for (const code of [track, second]) {
    await deal(host, code);
    await send(a, "buzz");
    await send(a, "judge");
    assert(state(b).board.contest.canDecide);
    assert(!state(b).board.answer);
    await send(code === track ? b : host, "verdict", { correct: true });
    assert(!state().board.contest);
    assert.equal(state().board.awarded, "Blue");
    await rejected(send(b, "vote", { correct: true }));
  }
  assert.equal(state().board.winner, "Blue");
  await rejected(send(a, "rematch"), 403);
  await send(host, "rematch");
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [0, 0],
  );
  assert(!state().board.winner && !state().played);
  assert.equal(state(a).board.mine, "Blue");
  assert.equal(state(b).board.mine, "Gold");
  assert.equal(state().game.rules.voting, false);
  await deal();
});

test("Host can void a lost buzzer or outstanding vote without disclosing a private answer or losing scores", async (t) => {
  const { state, host, a, b, send, deal, join, phone, tv } = await game(t);
  let leaveA = await join(a, "Blue");
  const leaveB = await join(b, "Gold");
  await deal();
  await send(a, "buzz");
  await send(a, "judge");
  await send(a, "verdict", { correct: true });
  await send(b, "vote", { correct: true });
  for (const phase of ["answer", "private", "vote"]) {
    await deal(host, second);
    await send(a, "buzz");
    if (phase !== "answer") await send(a, "judge");
    if (phase === "vote") {
      await send(a, "verdict", { correct: true });
      leaveB();
      assert.deepEqual(state().board.contest.waiting, ["Gold"]);
    } else {
      leaveA();
      assert(!tv().answer);
      leaveA = phone(a);
      assert(state(a).board.contest.own);
    }
    await rejected(send(b, "void-song", { phase }), 403);
    await rejected(send(host, "void-song", { phase: "stale" }));
    await send(host, "void-song", { phase });
    assert.equal(state().board.result, "void");
    assert.equal(state().state, "paused");
    assert.equal(!!tv().answer, phase === "vote");
    assert.equal(state().board.scores[0].count, 1);
    assert.equal(state(a).board.mine, "Blue");
    await rejected(send(b, "vote", { correct: true }));
  }
});

test("Digital needs years, accepts only adjacent gaps, allows a change until the flip and rechecks wins", async (t) => {
  const { state, host, a, b, send, deal, join, room, tv } = await game(t, {
    style: "timeline",
  });
  await join(a, "Blue");
  await join(b, "Gold");
  await deal(a);
  await rejected(send(a, "place", { before: 1000, after: 2026 }));
  await rejected(send(host, "release"));
  await send(a, "place", { index: 1 });
  await rejected(send(a, "place", { index: 0, change: true, gapVersion: 0 }));
  await send(a, "place", { index: 0, change: true, gapVersion: 1 });
  await send(a, "release");
  await rejected(send(a, "place", { index: 1, change: true, gapVersion: 2 }));
  assert.equal(state().board.winner, "Blue");
  assert(state().board.canCorrect);
  await rejected(send(a, "correct-year", { year: 2014 }), 403);
  await rejected(send(host, "correct-year", { year: 99 }), 400);
  await send(host, "correct-year", { year: 2014 });
  assert.equal(state().board.scores[0].count, 1);
  assert(!state().board.winner);
  assert.equal(state().board.result, "missed");
  assert.equal(tv().answer.year, 2014);
  await rejected(send(host, "correct-year", { year: 1974 }));
  const previous = state().round;
  await deal(b, second);
  await send(b, "place", { index: 0 });
  await send(b, "release");
  assert.equal(state().board.result, "missed");
  await rejected(send(host, "correct-year", { round: previous, year: 1994 }));
  await send(host, "correct-year", { year: 1994 });
  assert.equal(state().board.winner, "Gold");
  assert.equal(state().board.scores[1].cards[1].year, 1994);
  await send(host, "rematch", { deal: true });
  assert.equal(state().board.scores[1].count, 1);
  assert(state().board.scores.every((s) => s.cards[0].year));
  assert.equal(room.table.drawn.size, 2);
  assert.equal(state(b).board.mine, "Gold");
});
test("Blank digital starts block scans and draws until starters are set. Paper play accepts printed borders", async (t) => {
  const blank = [{ year: null }, { year: null }];
  const { state, host, send, deal } = await game(
    t,
    { style: "timeline" },
    blank,
  );
  assert(!state().board.canDeal);
  await rejected(deal());
  await rejected(send(host, "draw"));
  await send(host, "deal-starters");
  assert(state().board.canDeal);
  const paper = await game(t, { style: "timeline", paper: true }, blank);
  await paper.deal();
  await paper.send(paper.host, "place", { before: 1974 });
  await paper.send(paper.host, "release");
  assert.equal(paper.state().board.winner, "Blue");
});
test("Playlist exit and speaker changes check the current card, protect answers and leave other tracks alone", async (t) => {
  const { state, host, a, b, send, deal, join, room, player } = await game(t, {
    style: "timeline",
    target: 10,
  });
  await join(a, "Blue");
  await join(b, "Gold");
  await deal();
  await send(a, "place", { index: 0 });
  await send(a, "release");
  await deal(host, second);
  await rejected(send(host, "mode", { mode: "party" }));
  await rejected(send(host, "zone", { id: "kitchen" }));
  assert.equal(state().state, "playing");
  assert(!state(a).now);
  await send(host, "zone", { id: "kitchen", confirm: true });
  assert.equal(state().board.result, "redraw");
  assert.equal(state(a).board.mine, "Blue");
  assert.equal(state().nextTeam, "Gold");
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [2, 1],
  );
  assert.equal(state().state, "paused");
  await deal(b, second);
  room.open = true;
  await rejected(
    send(host, "mode", { mode: "party", round: "stale", confirm: true }),
  );
  await player.select(
    { title: "Another song", artist: "Another artist", duration: 200 },
    "now",
  );
  await send(host, "mode", { mode: "party", confirm: true });
  assert.equal(state().state, "playing");
  assert(!state(a).now && !state(a).open);
});
test("Watching is read-only and helping to scan is an explicit choice", async (t) => {
  const { host, a, b, guest, state, send, deal, join } = await game(t, {
    style: "classic",
    reveal: "private",
    guard: false,
  });
  await join(a, "Blue");
  await join(b, "Gold");
  await join(guest, "", true);
  await deal(host);
  assert(!state(guest).board.canDeal);
  await rejected(deal(guest, second), 403);
  await rejected(send(guest, "reveal"), 403);
  await rejected(send(guest, "buy-time"), 403);
  await send(guest, "join-team", { team: "" });
  await deal(guest, second);
  assert.equal(state().team, "Gold");
});
test("Guarded Classic names outstanding teams, and completed votes survive a disconnection", async (t) => {
  const { host, a, b, state, send, deal, join } = await game(t, {
    style: "classic",
    reveal: "private",
  });
  await join(a, "Blue");
  const leave = await join(b, "Gold");
  await deal(host);
  await send(a, "reveal");
  leave();
  assert.deepEqual(state().board.waitingTeams, ["Gold"]);
  assert(!state().board.released);
  await send(b, "reveal");
  assert(state().board.released);
});
test("An explicit library year edit corrects the last placement only and never rewrites older turns", async (t) => {
  const { room, state, host, send, deal } = await game(t, {
    style: "timeline",
  });
  await deal();
  await send(host, "place", { index: 0 });
  await send(host, "release");
  const key = room.card.key;
  const save = (year, confirmRound) =>
    send(host, "year-save", {
      confirmRound,
      key,
      version: room.library.row(key).version,
      year,
    });
  const prompt = await save(2014);
  assert.equal(prompt.confirmation.team, room.card.team);
  assert.notEqual(state().board.answer.year, 2014);
  await rejected(save(2014, "old-round"), 409);
  await save(2014, prompt.confirmation.round);
  assert.equal(state().board.answer.year, 2014);
  assert(!state().board.winner);
  assert.equal(state().board.scores[0].count, 1);
  await deal(host, second);
  await save(1974);
  assert.equal(state().board.scores[0].count, 1);
  assert(!state().board.answer);
});

test("Trust accepts the first table decision, keeps wrong answers private and rejects spectators", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { host, a, b, guest, state, send, deal, join, tv } = await game(t, {
    voting: false,
  });
  await join(a, "Blue");
  await join(b, "Gold");
  await send(guest, "join-team", { team: "", watch: true });
  await deal();
  await send(a, "buzz");
  t.mock.timers.tick(5001);
  assert(!tv().contest.canDecide);
  assert(!state(guest).board.contest.canDecide);
  await rejected(send(guest, "timely", { onTime: false }), 403);
  await send(host, "timely", { onTime: true });
  await rejected(send(a, "timely", { onTime: false }));
  assert(state(a).board.answer);
  for (const phone of [host, b, guest]) assert(!state(phone).board.answer);
  await rejected(send(guest, "verdict", { correct: true }), 403);
  assert.equal(state(a).board.contest.verdictDelayMs, 1000);
  await rejected(send(host, "verdict", { correct: true }), 409);
  t.mock.timers.tick(999);
  await rejected(send(b, "verdict", { correct: true }), 409);
  await rejected(send(a, "verdict", { correct: false }), 409);
  assert(!tv().answer);
  assert(state().board.scores.every((team) => team.count === 0));
  t.mock.timers.tick(1);
  const decisions = await Promise.allSettled([
    send(b, "verdict", { correct: false }),
    send(a, "verdict", { correct: true }),
  ]);
  assert.deepEqual(
    decisions.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  assert.deepEqual(state().board.out, ["Blue"]);
  assert.equal(state().state, "playing");
  assert(!tv().answer);
  await send(b, "buzz");
  await send(b, "judge");
  await send(a, "verdict", { correct: true });
  assert.equal(state().board.awarded, "Gold");
  assert.equal(tv().answer.title, "Waterloo");
  assert.deepEqual(
    state().board.scores.map((s) => s.count),
    [0, 1],
  );
});
