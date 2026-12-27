import assert from "node:assert/strict";
import { test } from "node:test";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { gameSettings } from "../server/game.mjs";
const qr = (n) => "hitstergame.com/nl/" + (90000 + n);
const base = { teams: ["A", "B"], rotate: true, duration: 15, extra: null };
const standard = {
  target: 10,
  reveal: "together",
  pass: false,
  letters: false,
  guard: true,
};
async function setup(t, style, rules = {}, n = 2, game = {}) {
  const data = { tracks: demoCards, room: { id: "lounge", mode: "cards" } },
    store = { read: (k, d) => data[k] ?? d, save: (k, v) => (data[k] = v) };
  const player = new Demo(),
    room = new Room({
      player,
      cards: new CardLibrary({ store, online: false }),
      demo: true,
      store,
    });
  const host = { host: true },
    teams = ["A", "B", "C", "D", "E", "F", "G", "H"].slice(0, n),
    phones = teams.map(() => ({ host: false }));
  const [a, b, c, d] = phones;
  const state = (user = host, tv = false) => room.snapshot(user, tv).board;
  const tv = () => state(host, true);
  const send = (action, body = {}, user = host) =>
    room.run(user, action, { round: room.card?.round, ...body });
  const move = (op, body = {}, user = host) =>
    send("move", { phase: room.table.session.phase, op, ...body }, user);
  const tool = (op, body = {}, user = host) =>
    send("table-tool", { op, ...body }, user);
  const scan = (num = 1, user = host) => send("scan", { code: qr(num) }, user);
  await send("game", {
    ...base,
    teams,
    rules: { ...standard, style, ...rules },
    ...game,
  });
  for (const [i, user] of phones.entries()) {
    room.connectPlayer(user);
    if (!rules.shared) await send("join-team", { team: teams[i] }, user);
  }
  const expire = async () => {
    room.clock.left = 0;
    room.clock.since = Date.now();
    room.clock.expire();
    await new Promise((resolve) => setImmediate(resolve));
  };
  t.after(() => {
    room.clock?.close();
    room.table.session?.clear();
  });
  return {
    state,
    send,
    move,
    tool,
    scan,
    room,
    player,
    tv,
    a,
    b,
    c,
    d,
    host,
    phones,
    data,
    expire,
    s: room.table.session,
  };
}
test("Beat the Clock accepts 18 independent setups and rejects unlisted levels", () => {
  const rules = { style: "clock" };
  for (const credits of ["title", "artist", "both"])
    for (const level of [1, 3, 5])
      for (const clockMode of ["fixed", "earn"]) {
        const g = gameSettings({
          ...base,
          rules: { ...rules, credits, clockMode, minutes: level, bonus: level },
        });
        assert.equal(g.rules.credits, credits);
        assert.equal(g.rules.clockMode, clockMode);
      }
  assert.throws(() =>
    gameSettings({ ...base, rules: { ...rules, minutes: 2 } }),
  );
  assert.throws(() => gameSettings({ ...base, rules: { style: "selectors" } }));
});
test("shared clock locks once, carries earned seconds, rotates and refuses late answers", async (t) => {
  const { room, move, scan, s, a, b, tv, expire, data } = await setup(
    t,
    "clock",
    { clockMode: "earn", bonus: 5, rotateWord: true },
  );
  await scan();
  assert.equal(room.clock.seconds, 60);
  await assert.rejects(move("lock", {}, b));
  const both = await Promise.allSettled([
    move("lock", {}, a),
    move("lock", {}, a),
  ]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(tv().answer.title, "Waterloo");
  await move("mark", { correct: true }, a);
  await assert.rejects(move("mark", { correct: true }, a));
  assert(s.remaining > 60000);
  await scan(2);
  await move("pass", {}, b);
  assert.equal(s.current, "A");
  await scan();
  await assert.rejects(move("pass", {}, a));
  await expire();
  await assert.rejects(move("lock", {}, a));
  assert.equal(tv().scores[0].count, 1);
  assert.equal(data["clock-records"][0].score, 1);
  assert.doesNotMatch(JSON.stringify(data["clock-records"]), /Waterloo/);
});
test("Close Call hides guesses until lock, pays inclusive margins, restores doubles and resolves ties", async (t) => {
  const { move, scan, a, b, s, tv, send } = await setup(t, "close");
  await scan();
  const guess = (user, year, margin, double = false) =>
    move("seal", { year, margin, double }, user);
  await guess(a, 1979, 5, true);
  assert.doesNotMatch(JSON.stringify(tv()), /1979|Waterloo|double/);
  await assert.rejects(guess(a, 1974, 0));
  await guess(b, 1972, 2);
  assert.equal(s.phase, "suspense");
  assert(!tv().answer);
  assert.equal(tv().session.lines.length, 2);
  await new Promise((resolve) => setTimeout(resolve, 3100));
  assert.deepEqual(
    tv().scores.map((x) => x.count),
    [2, 2],
  );
  await move("dispute");
  await assert.rejects(send("draw"));
  await move("date", { year: 1971 });
  assert.deepEqual(
    tv().scores.map((x) => x.count),
    [0, 2],
  );
  await move("void");
  assert.equal(s.used.size, 0);
  s.done = 7;
  await scan(2);
  await guess(a, 2019, 0, true);
  await guess(b, 2020, 0);
  s.scoreClose(2019);
  assert.equal(tv().scores[0].count, 8);
  await move("date", { year: 2000 });
  assert(!tv().winner);
  await scan();
  await guess(a, 1970, 0);
  await guess(b, 1978, 0);
  s.scoreClose(1974);
  assert.equal(tv().winner, "A & B");
});
test("Title Bluff rejects duplicates, real variants and self voting and keeps authors off the TV", async (t) => {
  const { move, scan, a, b, c, s, tv, state } = await setup(
    t,
    "bluff",
    { readAloud: true },
    3,
  );
  await scan();
  await move("write");
  await assert.rejects(move("invent", { title: "Waterloo! (Radio Edit)" }, a));
  await move("invent", { title: "Disco Road" }, a);
  await assert.rejects(move("invent", { title: "disco road!" }, b));
  await move("invent", { title: "Ferry" }, b);
  await move("skip", {}, c);
  assert.equal(tv().session.titles.length, 1);
  assert.equal(state().session.titleCount, 3);
  for (let slide = 0; slide < 3; slide++) {
    assert.equal(state().session.slide, slide);
    await move("slide", { slide });
    await assert.rejects(move("slide", { slide }));
  }
  assert(!tv().session.own && !tv().answer);
  const own = state(a).session.own.indexOf("A"),
    real = tv().session.titles.indexOf("Waterloo");
  await assert.rejects(move("vote", { choice: own }, a));
  await move("vote", { choice: real }, a);
  await move("vote", { choice: own }, b);
  await move("vote", { choice: own }, c);
  assert.equal(s.points.get("A"), 4);
  await scan(2);
  await move("write");
  for (const phone of [a, b, c]) await move("skip", {}, phone);
  assert.equal(s.phase, "void");
  assert.equal(s.done, 1);
});
test("Seconds for Sale plays only price differences, withholds losing answers and voids changed playback", async (t) => {
  const { send, move, scan, s, tv, state, a, b, c, d, expire, room, player } =
    await setup(t, "sale", { seller: true }, 4);
  await move("era", { era: "pre80" }, a);
  await send("draw");
  assert.equal(room.card.answer, "Waterloo");
  assert.equal(room.clock.seconds, 3);
  await expire();
  for (const [i, user] of [a, b, c, d].entries())
    await move("bid", { bid: [0, 3, 7, 12][i] }, user);
  for (const [i, user] of [a, b, c, d].entries()) {
    if (i) {
      assert.equal(room.clock.seconds, [0, 3, 4, 5][i]);
      await expire();
    }
    assert.equal(s.phase, "answer");
    await move("answer", { answer: "Private answer" }, user);
    assert(state().session.judge);
    assert.doesNotMatch(JSON.stringify(tv()), /Private answer|Waterloo/);
    assert.doesNotMatch(JSON.stringify(state(b)), /Private answer|Waterloo/);
    await move("judge", { team: s.group[0], correct: i === 3 });
  }
  assert.equal(s.points.get("D"), 2);
  await scan(2);
  await player.select(
    { title: "Changed", artist: "Somebody", duration: 30 },
    "now",
  );
  assert.equal(s.phase, "void");
  assert.equal(player.state, "playing");
});
test("Risk the Stack permits the seated team only, rescoring and banking once", async (t) => {
  const { move, scan, s, tv, a, b } = await setup(t, "stack", {
    finalCredits: true,
  });
  await scan();
  await move("guess", { decade: 1970 }, a);
  await assert.rejects(move("bank", {}, b));
  await move("risk", {}, a);
  await assert.rejects(scan(1));
  await scan(2);
  await move("guess", { decade: 1990 }, a);
  assert.equal(s.current, "B");
  await move("date", { year: 1999 });
  assert.equal(s.stack.length, 2);
  assert.equal(tv().result, undefined);
  assert.equal(tv().session.summary, undefined);
  assert.equal(tv().session.phase, "bank");
  await move("risk", {}, a);
  await scan(4);
  await move("guess", {}, a);
  await move("mark", { correct: true }, a);
  assert.equal(tv().scores[0].count, 6);
  assert.equal(s.current, "B");
  await scan();
  await move("guess", { decade: 1970 }, b);
  await move("bank", {}, b);
  assert.equal(tv().scores[1].count, 1);
  await assert.rejects(move("bank", {}, b));
});
test("Secret Selectors rejects repeat nominations and self votes, seals the finale and erases owners", async (t) => {
  const { move, send, phones, s, tv, state, a, b } = await setup(
    t,
    "selectors",
    {},
    4,
  );
  const titles = [
    "Waterloo",
    "Midnight City",
    "Tadow",
    "Pink",
    "Instant Crush",
    "Feel Good",
    "September",
    "Bad Guy",
  ];
  const pick = async (user, query) => {
    const { options } = await move("find", { query }, user);
    assert(options.length);
    await move("pick", { token: options[0].token }, user);
  };
  await pick(a, titles[0]);
  await assert.rejects(pick(b, titles[0]));
  assert.doesNotMatch(JSON.stringify(tv()), /Waterloo/);
  for (let i = 1; i < 8; i++) await pick(phones[Math.floor(i / 2)], titles[i]);
  for (let i = 0; i < 8; i++) {
    await send("draw");
    await assert.rejects(move("vote", { choice: "A" }, a));
    for (const [j, user] of phones.entries())
      await move("vote", { choice: s.active[(j + 1) % 4] }, user);
    if (i < 4 || i === 7) {
      assert.equal(s.phase, "split");
      assert(!tv().session.lines.some((x) => x.team));
      await move("identify");
    } else {
      assert.equal(s.phase, "sealed");
      assert(!tv().answer);
      assert(!state(a).session.lines);
    }
  }
  assert.equal(s.phase, "finale");
  assert.equal(s.lines.length, 4);
  await move("finish");
  assert(tv().winner);
  assert(!s.owner && !s.picks.length && !s.finale.length);
  assert(!tv().session.lines);
});

const starters = [{ year: 1990 }, { year: 2000 }];
test("temporary oldest draw and separate generation piles are silent and retain their labels", async (t) => {
  const { room, send, tool, tv, player, state } = await setup(t, "timeline", {
    piles: true,
    pileNames: ["Vinyl", "CD"],
  });
  const start = player.current;
  for (const [n, pile] of [
    [1, "Vinyl"],
    [2, "Vinyl"],
    [4, "CD"],
    [6, "CD"],
  ])
    await tool("label", { code: qr(n), pile });
  await tool("oldest", { code: qr(2) });
  await assert.rejects(send("draw"));
  await tool("oldest", { code: qr(1) });
  assert.equal(room.nextTeam, "B");
  assert.equal(room.table.drawn.size, 0);
  await send("deal-starters");
  assert.equal(player.current, start);
  assert([1974, 2019].includes(state().scores[0].cards[0].year));
  assert.equal(tv().tools.pile, "CD");
  await assert.rejects(send("scan", { code: qr(1) }));
  assert(state().tools.uncertain);
  assert(!tv().tools.uncertain);
  assert.equal(start, player.current);
  await send("draw");
  assert([90004, 90006].some((n) => room.card.key.endsWith(n)));
});
test("challenge pass, token corrections, receipts, and undo are settled once", async (t) => {
  const { room, send, tool, scan, state, b, tv, player } = await setup(
    t,
    "timeline",
    { challenges: true, tokens: true },
    2,
    { starters, djs: ["DJ1", "DJ2"] },
  );
  room.table.balances.set("A", 5);
  await scan();
  await send("place", { index: 0 });
  await tool("pass", { team: "B" }, b);
  assert.equal(tv().challenge.phase, "closed");
  await send("release");
  await send("check-song", { correct: true });
  assert.equal(state().songCheck, "full");
  assert.equal(state().scores[0].count, 2);
  await tool("fix", { previous: "full", correct: false });
  assert.equal(state().scores[0].tokens, 5);
  await tool("fix", { previous: "incorrect", correct: true });
  assert.equal(state().scores[0].tokens, 5);
  assert.equal(state().tools.receipt[0].lines.length, 1);
  assert(!tv().tools.undo);
  assert.equal(state().tools.undo.removed.title, "Waterloo");
  await tool("undo", { confirm: true });
  assert.equal(room.nextTeam, "A");
  assert.equal(room.table.scanDj, "DJ1");
  assert.equal(player.state, "paused");
  assert.equal(state().scores[0].count, 1);
  await assert.rejects(tool("undo", { confirm: true }));
  await assert.rejects(scan(1));
  await scan(2);
});
test("physical mode logs claims but never charges digital balances", async (t) => {
  const { room, send, scan, state, b } = await setup(
    t,
    "timeline",
    { physical: true, tokens: true, challenges: true },
    2,
    { starters },
  );
  await scan();
  await send("place", { index: 1 });
  await send("challenge", { index: 0, team: "B" }, b);
  await send("release");
  await send("check-song", { correct: true });
  assert.equal(room.table.balances.get("B"), 2);
  assert.equal(state().tools.receipt[1].lines[0].amount, -1);
  assert.equal(state().tools.receipt[0].close, undefined);
  await send("award-steal", { team: "B", year: 1974 });
  assert.equal(state().scores[1].count, 2);
});
test("bet, trade, and recording quarantine restore the original turn", async (t) => {
  const { room, send, scan, tool, state, b, tv, player, data } = await setup(
    t,
    "timeline",
    { tokens: true, wager: true, trade: true },
    2,
    { starters },
  );
  room.table.balances.set("B", 3);
  await tool("wager");
  await scan();
  assert.equal(room.clock.seconds, 5);
  assert.equal(state().scores[0].tokens, 1);
  await tool("trade", { team: "B" }, b);
  assert.equal(state().scores[1].tokens, 3);
  await send("place", { index: 0 });
  await send("release");
  await send("check-song", { correct: true });
  assert.equal(state().scores[0].tokens, 3);
  assert.equal(room.nextTeam, "B");
  await tool("trade", { team: "B" }, b);
  assert.equal(state().scores[1].tokens, 0);
  assert.equal(state().scores[1].count, 2);
  assert.equal(room.nextTeam, "B");
  assert.equal(player.current.title, "Waterloo");
  await tool("hold", { confirm: true, note: "Wrong cover" });
  assert.equal(state().scores[0].tokens, 2);
  assert.equal(state().scores[1].tokens, 3);
  assert.equal(state().tools.holds.length, 1);
  assert.doesNotMatch(JSON.stringify(tv()), /Wrong cover|Waterloo/);
  assert.doesNotMatch(JSON.stringify(state(b)), /Wrong cover/);
  assert.equal(Object.keys(data["held-recordings"]).length, 1);
  await assert.rejects(scan());
  await send("draw");
  assert(!room.table.tools.exposed.has(room.card.key));
  assert.equal(room.card.team, "A");
});
test("five shared lives, one starter, common score and rotation", async (t) => {
  const { room, scan, send, tv } = await setup(
    t,
    "timeline",
    { coop: true },
    2,
    { starters },
  );
  assert.equal(room.table.records.get("A"), room.table.records.get("B"));
  for (let i = 0; i < 5; i++) {
    await scan();
    assert.equal(room.card.team, i % 2 ? "B" : "A");
    await send("place", { index: 1 });
    await send("release");
    assert.equal(tv().tools.lives, 4 - i);
  }
  assert.equal(tv().winner, "Out of lives");
  await assert.rejects(scan());
});
test("intro replay checks recording, restarts once at the original duration", async (t) => {
  const { room, scan, expire, state, tool, player } = await setup(
    t,
    "classic",
    { replay: true },
  );
  await scan();
  await expire();
  assert(state().tools.replay);
  const track = player.current;
  await tool("replay");
  assert.equal(room.clock.seconds, 15);
  assert.equal(player.current, track);
  await expire();
  await assert.rejects(tool("replay"));
  assert.equal(player.state, "paused");
});
test("afterparty preview is private, requires the original speaker and appends once", async (t) => {
  const { room, send, tool, scan, player, tv, state } = await setup(
    t,
    "timeline",
    {},
    2,
    { starters },
  );
  await scan();
  const q = player.queue.length;
  await assert.rejects(tool("heart"));
  await send("place", { index: 0 });
  await send("release");
  await tool("heart");
  await tool("heart");
  assert.equal(state().tools.hearts, 1);
  assert(!tv().tools.hearts);
  const { id, tracks } = await tool("preview");
  assert.equal(tracks.length, 1);
  assert.equal(player.queue.length, q);
  player.selectZone("kitchen");
  await assert.rejects(tool("append", { id }));
  assert.equal(player.queue.length, q);
  player.selectZone("lounge");
  const p = await tool("preview");
  await tool("append", { id: p.id });
  await assert.rejects(tool("append", { id: p.id }));
  assert.equal(player.queue.length, q + 1);
  assert.equal(room.player.state, "paused");
  assert(!state().tools.undo);
  await scan(2);
  await send("place", { index: 0 });
  await send("release");
  assert(state().tools.undo);
  await tool("undo", { confirm: true });
  assert.equal(player.queue.length, q + 1);
});

test("A corrected verdict preserves later trades and cannot spend a reserved token", async (t) => {
  const { room, scan, send, tool, state } = await setup(
    t,
    "timeline",
    { trade: true, tokens: true, wager: true },
    2,
    { starters },
  );
  room.table.balances.set("A", 3);
  await tool("wager");
  await assert.rejects(tool("trade", { team: "A" }), /reserved/);
  await tool("cancel-bet");
  await scan();
  await send("place", { index: 0 });
  await send("release");
  await send("check-song", { correct: true });
  await tool("trade", { team: "A" });
  assert.equal(state().scores[0].tokens, 1);
  await tool("fix", { previous: "earned", correct: false });
  assert.equal(state().scores[0].tokens, 0);
  await tool("fix", { previous: "incorrect", correct: true });
  assert.equal(state().scores[0].tokens, 1);
  assert.deepEqual(
    state().tools.receipt[0].lines.map((x) => x.amount),
    [1, -3],
  );
});

test("Reversing a bonus after it was spent cannot create a negative balance", async (t) => {
  const { scan, send, tool, state } = await setup(
    t,
    "timeline",
    { trade: true, tokens: true },
    2,
    { starters },
  );
  await scan();
  await send("place", { index: 0 });
  await send("release");
  await send("check-song", { correct: true });
  await tool("trade", { team: "A" });
  await assert.rejects(
    tool("fix", { previous: "earned", correct: false }),
    /already traded/,
  );
  assert.equal(state().scores[0].tokens, 0);
  assert.equal(state().songCheck, "earned");
  await tool("undo", { confirm: true });
  assert.equal(state().scores[0].tokens, 2);
});

test("An overrun voids the auction and restores the seller's one choice", async (t) => {
  const { room, move, send, player, state, a, s } = await setup(t, "sale", {
    seller: true,
  });
  await move("era", { era: "modern" }, a);
  await send("draw");
  room.clock.since = Date.now() - 4000;
  room.clock.expire();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.phase, "void");
  assert.equal(player.state, "paused");
  assert.equal(s.done, 0);
  assert(!state().answer);
  assert(state(a).session.sellers.includes("A"));
});
test("Sealed paper bids retain a tie, award both lowest correct bidders, then undo once", async (t) => {
  const { room, move, tool, scan, state, expire, tv } = await setup(
    t,
    "sale",
    { shared: true },
    3,
  );
  await scan();
  await expire();
  await move("bids", { bids: [3, 3, 7] });
  assert.equal(room.clock.seconds, 3);
  await expire();
  for (const team of ["A", "B"])
    await move("answer", { team, answer: "ABBA Waterloo" });
  await move("judge", { team: "A", correct: true });
  assert(!tv().answer);
  await move("judge", { team: "B", correct: true });
  assert.deepEqual(
    tv().scores.map((x) => x.count),
    [2, 2, 0],
  );
  assert.deepEqual(
    state().tools.undo.scores.map((x) => x.count),
    [0, 0, 0],
  );
  await tool("undo", { confirm: true });
  assert.deepEqual(
    tv().scores.map((x) => x.count),
    [0, 0, 0],
  );
  await assert.rejects(tool("undo", { confirm: true }));
});
test("a departing selector cannot score or leave unplayed nominations", async (t) => {
  const { s, send, move, room, tv, phones } = await setup(
    t,
    "selectors",
    {},
    4,
  );
  const titles = [
    "Waterloo",
    "Midnight City",
    "Tadow",
    "Pink",
    "Instant Crush",
    "Feel Good",
    "September",
    "Bad Guy",
  ];
  for (let i = 0; i < titles.length; i++) {
    const u = phones[Math.floor(i / 2)],
      { options } = await move("find", { query: titles[i] }, u);
    await move("pick", { token: options[0].token }, u);
  }
  await send("draw");
  const left = s.owner;
  await move("leave", { team: left });
  assert(!s.picks.some((v) => v.team === left));
  assert(!tv().answer);
  assert(!s.active.includes(left));
  assert.equal(s.points.get(left), 0);
  assert.equal(room.player.state, "paused");
  await send("draw");
  const owner = s.owner,
    others = s.active.filter((n) => n !== owner);
  for (const team of s.active) {
    const u = phones[room.game.teams.indexOf(team)];
    await move("vote", { choice: team === others[0] ? owner : others[0] }, u);
  }
  await move("identify");
  assert.equal(s.points.get(owner), 1);
  assert.equal(s.points.get(others[0]), 1);
  assert.equal(s.points.get(others[1]), 0);
});
test("A five-second wager is returned when the player loses the recording before confirmation", async (t) => {
  const { room, player, state, tool, scan } = await setup(
    t,
    "timeline",
    { tokens: true, wager: true },
    2,
    { starters },
  );
  await tool("wager");
  player.select = async () => {
    player.state = "loading";
  };
  await scan();
  assert.equal(state().scores[0].tokens, 1);
  player.selectZone("invalid");
  player.emit("change");
  assert(!room.clock.confirmed);
  assert.equal(state().scores[0].tokens, 2);
  assert(!room.table.tools.wagers.has("A"));
});
test("Free time after a bet requires a declared answer and cannot revive a miss", async (t) => {
  const { room, scan, send, tool, state, expire } = await setup(
    t,
    "timeline",
    { tokens: true, wager: true },
    2,
    { starters },
  );
  await tool("wager");
  await scan();
  await expire();
  await assert.rejects(send("buy-time", { purchases: 0 }));
  await tool("bet-call", { answered: false });
  await send("buy-time", { purchases: 0 });
  assert.equal(room.clock.seconds, 15);
  await send("place", { index: 0 });
  await send("release");
  await send("check-song", { correct: true });
  assert.equal(state().scores[0].tokens, 1);
  assert.equal(state().scores[0].count, 2);
});
test("A clock record belongs to the group, level and duration, without title history", async (t) => {
  const { room, scan, move, expire, state } = await setup(t, "clock", {
    minutes: 3,
    credits: "artist",
  });
  await scan();
  room.clock.left = 130000;
  await move("lock");
  await move("mark", { correct: true });
  await scan(2);
  await expire();
  await room.run({ host: true }, "rematch", { round: room.card.round });
  assert.equal(state().session.best, 1);
  assert(state().session.pace[0] >= 50000);
});
