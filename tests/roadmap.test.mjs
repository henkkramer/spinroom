import assert from "node:assert/strict";
import { test } from "node:test";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import {
  clockSelection,
  clockCharts,
  clockDay,
} from "../server/clock-scores.mjs";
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
          rules: {
            ...rules,
            credits,
            clockMode,
            minutes: level,
            bonus: { 1: 3, 3: 5, 5: 8 }[level],
          },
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
  assert.equal(tv().session.phase, "speaking");
  assert.equal(room.player.state, "paused");
  assert(!tv().answer && !tv().released);
  await assert.rejects(move("mark", { correct: true }, a));
  await assert.rejects(move("answer", {}, b));
  await move("answer", {}, a);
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
  assert(!tv().winner);
  await scan(2);
  await guess(a, 2000, 0);
  await guess(b, 2001, 0);
  s.scoreClose(2005);
  assert.equal(tv().winner, "B");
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
  assert.equal(s.atRisk, 6);
  assert.equal(s.phase, "bank");
  assert.equal(tv().scores[0].count, 0);
  await move("bank", {}, a);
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
      assert(!tv().session.lines.some((x) => x.team || x.guessers || x.bonus));
      for (const row of tv().session.lines)
        assert.equal(
          row.tally.reduce((n, x) => n + x.count, 0),
          4,
        );
      await move("identify");
    } else {
      assert.equal(s.phase, "sealed");
      assert(!tv().answer);
      assert(!state(a).session.lines);
    }
  }
  assert.equal(s.phase, "finale");
  assert.equal(s.lines.length, 4);
  assert(
    tv().session.lines.every(
      (x) =>
        x.team && Array.isArray(x.guessers) && typeof x.bonus === "boolean",
    ),
  );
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
  await move("answer");
  await move("mark", { correct: true });
  await scan(2);
  await expire();
  await room.run({ host: true }, "rematch", { round: room.card.round });
  assert.equal(state().session.best, 1);
  assert(state().session.pace[0] >= 50000);
  // Retain a pace trace when a rematch ties the best score.
  await scan();
  await move("lock");
  await move("answer");
  await move("mark", { correct: true });
  await scan(2);
  await expire();
  await room.run({ host: true }, "rematch", { round: room.card.round });
  assert.equal(state().session.pace.length, 1);
});

test("Clock freezes the exact listening time, keeps the answer secret and confirms a spoken answer once", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const { room, host, a, b, send, scan, move, state, tv, s } = await setup(
    t,
    "clock",
    { clockMode: "fixed", credits: "title" },
  );
  await scan();
  t.mock.timers.tick(1675);
  await assert.rejects(move("answer", {}, a));
  await move("lock", {}, a);
  assert.equal(s.remaining, 58325);
  assert.equal(tv().session.remainingMs, 10000);
  assert.equal(tv().session.bank, 58325);
  assert.equal(room.player.state, "paused");
  await assert.rejects(send("control", { action: "play" }));
  await assert.rejects(move("pass"));
  t.mock.timers.tick(9999);
  assert.equal(state().session.remainingMs, 1);
  assert.equal(tv().session.bank, 58325);
  await assert.rejects(move("answer", { onTime: true }, a));
  t.mock.timers.tick(1);
  assert.equal(s.phase, "confirm");
  for (const board of [state(host), state(a), state(b), tv()]) {
    assert(!board.answer && !board.released);
    assert.doesNotMatch(JSON.stringify(board), /Waterloo|ABBA/);
  }
  await assert.rejects(move("answer", {}, a));
  await assert.rejects(move("answer", { onTime: "yes" }, a));
  await move("answer", { onTime: true }, b);
  assert.equal(tv().answer.title, "Waterloo");
  assert.equal(tv().session.phase, "checking");
  assert.equal(tv().scores[0].count, 0);
  await assert.rejects(move("mark", { correct: true }, a));
  t.mock.timers.tick(15000);
  await move("mark", { correct: true }, a);
  assert.equal(s.remaining, 58325);
  assert.equal(tv().scores[0].count, 1);
  await scan(2);
  assert.equal(room.clock.remaining(), 58325);
  t.mock.timers.tick(425);
  await move("lock");
  t.mock.timers.tick(11000);
  await move("answer", { onTime: false }, b);
  assert.equal(tv().session.phase, "result");
  assert.equal(tv().scores[0].count, 1);
  assert.equal(tv().session.bank, 57900);
  assert.equal(tv().answer.title, "Bad Guy");
  assert.equal(room.player.state, "paused");
  await assert.rejects(move("mark", { correct: true }));
  await scan(4);
  await move("lock");
  t.mock.timers.tick(9999);
  await move("answer");
  t.mock.timers.tick(15001);
  assert.equal(s.phase, "checking");
  assert.equal(s.remaining, 57900);
  await move("mark", { correct: false });
  assert.equal(s.remaining, 57900);
});

test("Clock stores every finished run with only its real sources, preserves earlier bests and filters privately", async (t) => {
  const { room, player, data, send, move, scan, expire, state, tv, a } =
    await setup(t, "clock", { clockTeam: "The Tones", credits: "artist" });
  const old = {
    key: JSON.stringify([["A", "B"], "both", "earn", 3]),
    score: 7,
    pace: [2000],
  };
  data["clock-records"] = [old];
  const lists = room.library.playlists;
  const { tracks } = await (await player.playlistReader("sample-pop"))();
  lists.saved = {
    mode: "playlists",
    enabled: ["sample-pop"],
    lists: [
      { id: "sample-pop", name: "Dance floor", tracks },
      { id: "unplayed", name: "Unused list", tracks: [] },
    ],
  };
  lists.index();
  room.library.reindex();
  await scan();
  await move("lock");
  await move("answer");
  await move("mark", { correct: true });
  await send("draw");
  await expire();
  assert.equal(state().winner, "The Tones");
  assert(!tv().session.canSeeScores && !state(a).session.canSeeScores);
  assert.doesNotMatch(JSON.stringify(tv()), /Dance floor/);
  await assert.rejects(send("clock-scores", {}, a), { status: 403 });
  lists.saved.lists[0].name = "Edited later";
  const first = await send("clock-scores");
  assert.equal(first.total, 2);
  assert.equal(first.rows[0].team, "A + B");
  assert.equal(first.rows[0].date, null);
  assert.equal(first.rows[1].team, "The Tones");
  assert.equal(first.rows[1].score, 1);
  assert(first.rows[1].date > 0);
  assert.deepEqual(first.rows[1].sources, [
    "Deck · Sample cards (DEMO)",
    "Playlist · Dance floor",
  ]);
  assert.doesNotMatch(
    JSON.stringify(first),
    /Waterloo|ABBA|Unused list|sample-pop|Edited later|pace/,
  );
  await send("rematch");
  assert.equal(state().session.best, 1);
  await scan();
  await expire();
  assert.equal((await send("clock-scores")).total, 3);
  assert.deepEqual(
    (
      await send("clock-scores", { mode: "fixed", credits: "artist", level: 1 })
    ).rows.map((x) => x.score),
    [1, 0],
  );
  assert.equal(
    (await send("clock-scores", { mode: "earn", credits: "both", level: 3 }))
      .total,
    1,
  );
  assert.equal(
    (await send("clock-scores", { mode: "fixed", level: 3 })).total,
    0,
  );
  await assert.rejects(send("clock-scores", { offset: -1 }));
  await send("rematch");
  await scan(2);
  await move("void");
  assert.equal((await send("clock-scores")).total, 3);
  room.reset();
  assert.equal((await send("clock-scores")).total, 3);
  assert.equal(state().session.best, 1);
});
test("TV chart compares the starting pool, clock and answer rules without exposing the library", async (t) => {
  const { room, data, tv, state, send, scan, expire, move, s } = await setup(
    t,
    "clock",
    { clockTeam: "Stereo" },
  );
  const lists = room.library.playlists.saved;
  const rules = s.rules;
  lists.mode = "both";
  lists.enabled = ["secret-id", "second"];
  const pool = clockSelection(room.library, rules, false);
  lists.enabled.reverse();
  assert.deepEqual(clockSelection(room.library, rules, false), pool);
  assert.notEqual(clockSelection(room.library, rules, true).key, pool.key);
  assert.notEqual(
    clockSelection(room.library, { ...rules, minutes: 3 }, false).key,
    pool.key,
  );
  assert.notEqual(
    clockSelection(room.library, { ...rules, credits: "artist" }, false).key,
    pool.key,
  );
  assert.notEqual(
    clockSelection(room.library, { ...rules, clockMode: "earn" }, false).key,
    pool.key,
  );
  const old = Date.now() - 3 * 86400000;
  data["clock-records"] = [
    { team: "Old", date: old, selection: pool.key, score: 9 },
    { team: "Unverified", date: old, score: 100 },
    { team: "Other room", date: old, selection: "another", score: 111 },
  ];
  assert.equal(tv().session.charts.lists, 2);
  assert.deepEqual(tv().session.charts.today, []);
  assert.equal(state().session.charts, undefined);
  await scan();
  lists.enabled = ["second"];
  await move("lock");
  await move("answer");
  await move("mark", { correct: true });
  assert.equal(tv().session.charts.lists, 2);
  assert.deepEqual(tv().session.charts.today, []);
  await scan(2);
  await expire();
  const chart = tv().session.charts;
  assert.deepEqual(
    chart.allTime.map((r) => r.team),
    ["Old", "Stereo"],
  );
  assert.equal(chart.today[0].current, true);
  assert.equal(chart.today[0].score, 1);
  assert.doesNotMatch(
    JSON.stringify(chart),
    /secret-id|Unverified|Other room|sources|selection|pace/,
  );
  await send("rematch");
  assert.deepEqual(tv().session.charts.today, []);
  lists.enabled.push("secret-id");
  assert.equal(tv().session.charts.today[0].current, false);
});

test("Twin charts rank only three runs even on a tie, with room-local calendar days", () => {
  const now = Date.UTC(2026, 1, 23, 12, 15);
  const rows = [
    ["A", 9, now - 3 * 86400000],
    ["B", 8, now],
    ["A", 8, now + 1],
    ["C", 8, now + 2],
  ].map(([team, score, date]) => ({ team, score, date, selection: "same" }));
  const read = () => rows;
  const charts = clockCharts({ read }, { key: "same" }, clockDay(now), now + 1);
  assert.deepEqual(
    charts.allTime.map((r) => [r.team, r.rank]),
    [
      ["A", 1],
      ["C", 2],
      ["A", 2],
    ],
  );
  assert.deepEqual(
    charts.today.map((r) => r.rank),
    [1, 1, 1],
  );
  assert.equal(charts.today[1].current, true);
  assert.equal(
    clockCharts({ read }, { key: "same" }, clockDay(now + 86400000)).today
      .length,
    0,
  );
});

function extendedDeck(room) {
  // Two demo cards intentionally have no confident search match.
  room.cards.overrides["nl/aaaa0001/90003"] = demoCards["gb/test0002/00001"];
  room.cards.overrides["nl/aaaa0001/90005"] = demoCards["gb/test0002/00002"];
  room.library.yearHints = {
    ...room.library.yearHints,
    "nl/aaaa0001/90005": { year: 1990 },
  };
}
test("Stack plays through six songs, changes every third card and scores only on bank", async (t) => {
  const { move, scan, s, a, b, tv, room } = await setup(t, "stack", {
    rounds: 1,
    finalCredits: true,
  });
  assert.equal(s.goal, 2);
  extendedDeck(room);
  for (const [i, card] of [1, 2, 4, 6, 3, 5].entries()) {
    await scan(card);
    assert.equal(tv().session.creditStep, (i + 1) % 3 === 0);
    if ((i + 1) % 3 === 0) {
      await move("guess", {}, a);
      assert.equal(s.phase, "credits");
      await move("mark", { correct: true }, a);
    } else {
      const year = room.library.date(room.card.key).year;
      await move("guess", { decade: Math.floor(year / 10) * 10 }, a);
    }
    assert.equal(s.phase, "bank");
    assert.equal(tv().session.atRisk, [1, 3, 6, 10, 15, 21][i]);
    assert.equal(tv().session.stackSize, i + 1);
    assert.equal(s.done, 0);
    assert.equal(s.current, "A");
    assert.equal(tv().scores[0].count, 0);
    if (i < 5) await move("risk", {}, a);
  }
  await move("bank", {}, a);
  assert.equal(tv().scores[0].count, 21);
  assert.equal(s.current, "B");
  assert(!tv().winner);
  await scan();
  await move("guess", { decade: 1990 }, b);
  assert.equal(tv().winner, "A");
  assert.equal(tv().session.success.points, 21);
});

test("Stack rounds are rotations, with unlimited decade hits and a bust losing only unbanked points", async (t) => {
  for (const rounds of [0, -1, 1.5, "3"])
    assert.throws(() =>
      gameSettings({ ...base, rules: { style: "stack", rounds } }),
    );
  const { move, scan, s, a, b, tv, room } = await setup(t, "stack", {
    rounds: 2,
  });
  extendedDeck(room);
  for (const user of [a, b]) {
    await scan();
    await move("guess", { decade: 1970 }, user);
    await move("bank", {}, user);
  }
  assert.equal(tv().session.roundNumber, 2);
  for (const [card, decade] of [
    [1, 1970],
    [2, 2010],
    [4, 2010],
    [6, 2010],
  ]) {
    await scan(card);
    await move("guess", { decade }, a);
    await move("risk", {}, a);
  }
  await scan(3);
  await move("guess", { decade: 1980 }, a);
  assert.equal(s.current, "B");
  assert.equal(s.collapse.points, 10);
  assert.equal(tv().scores[0].count, 1);
  await scan(1);
  await move("guess", { decade: 1970 }, b);
  await move("bank", {}, b);
  assert.equal(tv().winner, "B");
  assert.equal(tv().session.done, 4);
});

test("Stack can still bank after Risk it when the next draw fails or is void", async (t) => {
  const { move, scan, a, tv, s } = await setup(t, "stack");
  await scan();
  await move("guess", { decade: 1970 }, a);
  await move("risk", {}, a);
  assert(tv().session.canBank);
  await assert.rejects(scan(1));
  assert(tv().session.canBank);
  await scan(2);
  assert(!tv().session.canBank);
  await assert.rejects(move("bank", {}, a));
  await move("void");
  assert(tv().session.canBank);
  await move("bank", {}, a);
  assert.equal(tv().scores[0].count, 1);
  assert(!tv().answer);
  assert.equal(s.current, "B");
  await assert.rejects(move("bank", {}, a));
});

test("Clock scores keep all runs and tie ranks across pages", async (t) => {
  const { send, data } = await setup(t, "clock");
  const make = (i) => ({
    key: JSON.stringify(["Blue", "title", "fixed", 1]),
    score: i === 0 ? 8 : i === 104 ? 0 : 3,
    date: 1000 + i,
    team: "Blue",
    sources: ["Deck · Set " + i],
  });
  data["clock-records"] = Array.from({ length: 105 }, (_, i) => make(i));
  const first = await send("clock-scores");
  assert.equal(first.total, 105);
  assert.equal(first.rows.length, 20);
  assert.equal(first.rows[1].date, 1103);
  assert.equal(first.rows[1].rank, 2);
  const last = await send("clock-scores", { offset: 100 });
  assert.deepEqual(
    last.rows.map((r) => r.rank),
    [2, 2, 2, 2, 105],
  );
});

test("Close Call configures repeat boosts, restores uses on void and permits shared wins", async (t) => {
  const { move, scan, s, a, b, tv, state } = await setup(t, "close", {
    rounds: 2,
    uses: 2,
    multiplier: 3,
    suddenDeath: false,
  });
  assert.equal(s.goal, 2);
  const seal = (user) =>
    move("seal", { year: 1974, margin: 0, double: true }, user);
  for (const n of [1, 2, 2]) {
    await scan(n);
    await seal(a);
    assert.equal(tv().session.balances, undefined);
    await seal(b);
    s.scoreClose(1974);
    if (!tv().winner) {
      assert.equal(state(a).session.balances[0].left, 1);
      await move("void");
      assert.equal(state(a).session.balances[0].left, 2);
      await scan(n);
      await seal(a);
      await seal(b);
      s.scoreClose(1974);
    }
    if (tv().winner) break;
  }
  assert.equal(tv().winner, "A & B");
  assert.equal(tv().scores[0].count, 24);
  for (const r of [
    { rounds: 0 },
    { multiplier: 1 },
    { uses: 3.1 },
    { rounds: 2, uses: 3 },
    { suddenDeath: "no" },
  ])
    assert.throws(() =>
      gameSettings({ ...base, rules: { style: "close", ...r } }),
    );
});
test("Close Call sudden death narrows the field and rejects boosts and margins", async (t) => {
  const { move, scan, s, a, b, c, tv } = await setup(
    t,
    "close",
    { rounds: 1 },
    3,
  );
  const seal = (user, year, opts = {}) =>
    move("seal", { year, margin: 0, ...opts }, user);
  await scan();
  for (const u of [a, b, c]) await seal(u, 1974);
  s.scoreClose(1974);
  await scan(2);
  await assert.rejects(seal(a, 2000, { double: true }));
  await assert.rejects(seal(a, 2000, { margin: 2 }));
  await seal(a, 2001);
  await seal(b, 1999);
  await seal(c, 1990);
  s.scoreClose(2000);
  assert.deepEqual(s.actors, ["A", "B"]);
  await scan(4);
  await assert.rejects(seal(c, 2000));
  await seal(a, 1998);
  await seal(b, 1995);
  s.scoreClose(2000);
  assert.equal(tv().winner, "A");
});
test("Risk the Stack requires rival ballots on every third card and the host alone settles a split", async (t) => {
  const { move, scan, s, a, b, c, tv, room, state } = await setup(
    t,
    "stack",
    { finalCredits: true, stackVote: true },
    3,
  );
  extendedDeck(room);
  for (const [i, n] of [1, 2, 4, 6, 3, 5].entries()) {
    await scan(n);
    const date = room.library.date(room.card.key).year;
    await move("guess", { decade: Math.floor(date / 10) * 10 }, a);
    if ((i + 1) % 3 === 0) {
      assert.equal(s.phase, "stackVote");
      const vote = (u, correct) => move("judgeStack", { correct }, u);
      await assert.rejects(vote(a, true));
      await assert.rejects(move("mark", { correct: true }, a));
      await vote(b, true);
      await assert.rejects(vote(b, false));
      assert.equal(tv().session.locked, 1);
      assert.deepEqual(tv().session.choices, []);
      assert.deepEqual(state(b).session.choices, []);
      await vote(c, i === 5);
      if (i === 2) {
        assert.equal(s.phase, "stackTie");
        await assert.rejects(vote(c, true));
        await vote(undefined, true);
      }
    }
    assert.equal(s.phase, "bank");
    await move("risk", {}, a);
  }
  assert.equal(s.atRisk, 21);
});
test("Earn time rejects retired levels and preserves saved difficulty on upgrade", () => {
  for (const bonus of [3, 5, 8])
    assert.equal(
      gameSettings({
        ...base,
        rules: { style: "clock", clockMode: "earn", bonus },
      }).rules.bonus,
      bonus,
    );
  assert.throws(() =>
    gameSettings({ ...base, rules: { style: "clock", bonus: 1 } }),
  );
  const game = {
    ...base,
    rules: { style: "clock", clockMode: "earn", bonus: 1 },
  };
  const store = {
    read: (k, d) =>
      k === "room"
        ? {
            mode: "cards",
            id: "lounge",
            game,
            gameDefaults: { clock: { rules: { ...game.rules, bonus: 3 } } },
          }
        : d,
    save() {},
  };
  const room = new Room({
    player: new Demo(),
    cards: new CardLibrary({ store, online: false }),
    demo: true,
    store,
  });
  assert.equal(room.game.rules.bonus, 3);
  assert.equal(room.settings.gameDefaults.clock.rules.bonus, 5);
});

test("Disputes, year corrections, set-asides and song flags stay in a private persistent inbox", async (t) => {
  const { move, scan, s, a, b, tv, tool, send, data } = await setup(t, "close");
  await scan();
  await assert.rejects(tool("flag", { kind: "song" }));
  await move("seal", { year: 1974, margin: 0 }, a);
  await move("seal", { year: 1974, margin: 0 }, b);
  s.scoreClose(1974);
  await move("dispute");
  const original = (await send("review-flags")).flags[0];
  await move("date", { year: 1973 });
  await assert.rejects(send("resolve-flag", original));
  await assert.rejects(send("review-flags", {}, a));
  await tool("flag", { kind: "song", note: "Wrong artist" });
  assert.equal(Object.keys(data["game-flags"]).length, 2);
  assert(!JSON.stringify(tv()).includes("Wrong artist"));
  await tool("hold", { note: "Live version", confirm: true });
  const { flags } = await send("review-flags");
  assert.equal(flags.length, 3);
  assert.equal(flags.find((x) => x.kind === "year").year, 1973);
  const held = flags.find((x) => x.kind === "held");
  assert(s.table.tools.held(held.key));
  await send("resolve-flag", held);
  assert(!s.table.tools.held(held.key));
  assert.equal((await send("review-flags")).flags.length, 2);
  const song = flags.find((x) => x.kind === "song");
  const undo = { undo: song.id, stamp: song.stamp };
  await send("resolve-flag", song);
  await assert.rejects(send("resolve-flag", { ...undo, stamp: "stale" }));
  assert.equal((await send("resolve-flag", undo)).flags.length, 2);
  await assert.rejects(send("resolve-flag", undo));
  assert.equal(s.phase, "void");
});
test("Shared Risk the Stack casts one vote per rival and cannot bypass a negative majority", async (t) => {
  const { move, scan, s, room, host } = await setup(
    t,
    "stack",
    { shared: true, finalCredits: true, stackVote: true },
    3,
  );
  for (const n of [1, 2, 4]) {
    await scan(n);
    const date = room.library.date(room.card.key).year;
    await move("guess", { decade: Math.floor(date / 10) * 10 });
    if (n !== 4) await move("risk");
  }
  await move("judgeStack", { team: "B", correct: false }, host);
  await assert.rejects(move("judgeStack", { team: "B", correct: true }, host));
  await move("judgeStack", { team: "C", correct: false }, host);
  assert.equal(s.atRisk, 0);
  assert.equal(s.current, "B");
});
