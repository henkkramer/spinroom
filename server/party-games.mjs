import { poolFor } from "./selection.mjs";
import { randomInt, randomUUID } from "node:crypto";
import { check, plain } from "./util.mjs";
import { year } from "./timeline.mjs";
import { words } from "./cards.mjs";
import { identity } from "./playlist-years.mjs";
import {
  bestRun,
  clockSource,
  saveRun,
  clockDay,
  clockCharts,
  clockSelection,
} from "./clock-scores.mjs";

const shuffle = (values) => {
  const a = [...values];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const canonical = (s) =>
  words(
    s
      .replace(
        /\s*[(\[][^)\]]*(?:edit|version|mix|remaster|live|edition)[^)\]]*[)\]]\s*$/i,
        "",
      )
      .replace(/\s+-\s+.*(?:edit|version|mix|remaster|edition).*$/i, ""),
  );
const top = (names, score) =>
  names.filter((n) => score(n) === Math.max(...names.map(score)));
const host = (u) => check(u.host, "The host handles this step.", 403);
const valid = (ok) =>
  check(ok, "This step has changed. Check the game screen.", 409);
const mapOf = (a, v) => new Map(a.map((k) => [k, v]));
const shown = ({ title, artist }) => ({ title, artist });
const answerMs = 10000;
export const prices = [0, 3, 7, 12];

// Authoritative state lives in memory for one game. Only view() crosses the
// wire. In particular a TV never gets a seat, ballot or pending nomination.
export class PartyGame {
  constructor(table) {
    this.table = table;
    this.room = table.room;
    this.rules = table.rules;
    this.mode = this.rules.style;
    this.names = [...this.room.game.teams];
    this.active = [...this.names];
    this.clockTeam =
      this.rules.clockTeam || this.names.join(" + ") || "Together";
    this.points = mapOf(this.isClock ? [this.clockTeam] : this.names, 0);
    this.sources = new Set();
    this.hits = mapOf(this.names, 0);
    this.low = mapOf(this.names, Infinity);
    this.used = new Set();
    this.spent = mapOf(this.names, 0);
    this.done = 0;
    this.index = 0;
    this.stack = [];
    this.picks = [];
    this.options = new WeakMap();
    this.finale = [];
    this.resetRound();
    this.remaining =
      (this.rules.clockMode === "earn" ? 1 : (this.rules.minutes ?? 1)) * 60000;
    this.total = this.remaining;
    this.pace = [];
    this.key = JSON.stringify([
      this.rules.clockTeam || this.names.slice().sort(),
      this.rules.credits,
      this.rules.clockMode,
      this.rules.clockMode === "earn" ? this.rules.bonus : this.rules.minutes,
    ]);
    if (this.isClock) this.best = bestRun(this.recordStore, this.key);
    this.phase = this.mode === "selectors" ? "nominate" : "ready";
  }
  get recordStore() {
    return (this.room.home ?? this.room).store;
  }
  // Preview the current selection in the lobby and freeze it on first play.
  selection() {
    return clockSelection(
      this.room.sources,
      this.rules,
      !!this.room.home,
      poolFor(this.room),
    );
  }
  charts() {
    const pool = this.poolAtStart ?? this.selection();
    const day = clockDay();
    if (this.chartDay !== day || this.chartKey !== pool.key) {
      this.leaders = clockCharts(this.recordStore, pool, day, this.finished);
      this.chartKey = pool.key;
      this.chartDay = day;
    }
    return this.leaders;
  }
  get current() {
    return this.active[this.index % this.active.length];
  }
  get card() {
    return this.room.card;
  }
  get clock() {
    return this.room.clock;
  }
  get actors() {
    return this.tie ?? this.active;
  }
  get isClock() {
    return this.mode === "clock";
  }
  get isSale() {
    return this.mode === "sale";
  }
  get remainingPicks() {
    return this.picks.length;
  }
  get canDraw() {
    return (
      !this.table.winner &&
      !this.missing.length &&
      ["ready", "result", "sealed", "void"].includes(this.phase) &&
      !this.disputed &&
      (this.mode !== "selectors" || this.remainingPicks > 0)
    );
  }
  get canVoid() {
    return (
      !!this.card &&
      !this.table.tools.sentThisTurn &&
      !["void", "sealed"].includes(this.phase) &&
      !(
        this.mode === "selectors" &&
        ["result", "finale", "split"].includes(this.phase)
      ) &&
      !(this.isClock && this.table.winner)
    );
  }
  get missing() {
    if (this.rules.shared || (this.isClock && !this.rules.rotateWord))
      return [];
    const seated = new Set(
      [...this.room.players.keys()].map((u) => this.table.team(u)),
    );
    const required =
      this.mode === "stack" || this.isClock ? [this.current] : this.actors;
    return required.filter((n) => !seated.has(n));
  }
  get duration() {
    return this.isClock
      ? this.remaining / 1000
      : this.isSale
        ? 3
        : this.room.game.duration;
  }
  get listening() {
    return this.phase === "listen" || this.phase === "extra";
  }
  get goal() {
    return {
      close: this.rules.rounds ?? 8,
      bluff: 6,
      sale: 8,
      stack: (this.rules.rounds ?? 3) * this.names.length,
      selectors: this.names.length * 2,
    }[this.mode];
  }
  get atRisk() {
    const n = this.stack.length;
    return (n * (n + 1)) / 2;
  }
  get creditStep() {
    return !!this.rules.finalCredits && (this.stack.length + 1) % 3 === 0;
  }
  get canBank() {
    // A small deck can run out after Risk it. Allow banking right up to
    // the next accepted card, including a failed draw or void replacement.
    return (
      this.mode === "stack" &&
      !!this.stack.length &&
      !this.disputed &&
      ["bank", "result", "void"].includes(this.phase)
    );
  }
  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.until = undefined;
  }
  resetRound() {
    this.clear();
    this.entries = new Map();
    this.votes = new Map();
    this.bids = new Map();
    this.decisions = new Map();
    for (const field of [
      "summary",
      "lines",
      "titles",
      "price",
      "extraSeconds",
      "saleWinners",
      "group",
      "drop",
      "judged",
      "verdictAfter",
      "call",
    ])
      this[field] = undefined;
    this.broken = false;
    this.continued = false;
  }
  begin(card) {
    this.resetRound();
    this.phase = "listen";
    this.before = this.save();
    if (this.isClock) {
      this.poolAtStart ??= this.selection();
      this.sources.add(clockSource(this.room.library, card));
    }
    if (this.mode === "selectors") this.owner = this.picks.pop().team;
    if (this.era) this.used.add(this.seller);
    this.era = undefined;

    card.turn.party = true;
  }
  save() {
    return structuredClone({
      points: this.points,
      used: this.used,
      spent: this.spent,
      hits: this.hits,
      low: this.low,
      done: this.done,
      tie: this.tie,
      index: this.index,
      active: this.active,
      stack: this.stack,
      collapse: this.collapse,
      success: this.success,
      sudden: this.sudden,
      remaining: this.remaining,
      pace: this.pace,
      passed: this.passed,
      sources: this.sources,
    });
  }
  restore() {
    Object.assign(this, structuredClone(this.before));
    this.table.winner = undefined;
    this.disputed = false;
  }
  after(ms, fn) {
    this.clear();
    this.until = Date.now() + ms;
    const round = this.card.round;
    this.timer = setTimeout(() => {
      if (this.room.table.session !== this || this.card?.round !== round)
        return;
      this.clear();
      fn();
      this.room.changed();
    }, ms).unref();
  }
  expired(clock) {
    if (this.clock !== clock || !this.listening) return;
    if (this.isClock) {
      this.remaining = 0;
      this.phase = "result";
      this.summary = "Time’s up · No point";
      this.end();
      this.finishClock();
      this.room.changed();
      return;
    }
    if (this.isSale) {
      if (clock.issue || !clock.current || this.broken) {
        this.void();
        this.room.changed();
        return;
      }
      if (this.phase === "listen") this.phase = "bid";
      else this.phase = "answer";
    }
    if (this.mode === "bluff") this.write();
    this.room.changed();
  }
  async stop() {
    const c = this.clock;
    if (!c.current && !this.isSale && !this.isClock) {
      valid(c.confirmed);
      return;
    }
    valid(c.confirmed && !c.pending && c.current);
    await c.pauseForFlip();
    valid(!c.issue);
  }
  end(phase = "result", reveal = true) {
    this.clear();
    this.phase = phase;
    this.card.turn.result = phase === "void" ? "redraw" : "ended";
    this.card.turn.released = reveal;
    this.clock.close();
  }
  win(list) {
    this.table.winner = list.join(" & ");
  }
  add(team, n) {
    this.points.set(team, this.points.get(team) + n);
  }
  finish() {
    this.done++;
    this.end();
    if (this.done < this.goal) return;
    let leaders = top(this.active, (x) => this.points.get(x));
    if (this.mode === "bluff") leaders = top(leaders, (x) => this.hits.get(x));
    if (this.isSale) leaders = top(leaders, (x) => -this.low.get(x));
    this.win(leaders);
  }
  void() {
    this.restore();
    this.resetRound();
    this.summary = "Song void · Draw a replacement";
    this.table.tools.discardHeart();
    if (this.mode === "selectors")
      this.picks.unshift({
        team: this.owner,
        track: this.card.source,
        key: this.card.key,
      });
    this.end("void", false);
  }
  finishClock() {
    if (this.table.winner) return;
    const score = this.points.get(this.clockTeam);
    this.win([this.clockTeam]);
    this.finished = Date.now();
    this.leaders = this.chartKey = undefined;
    saveRun(this.recordStore, {
      key: this.key,
      selection: this.poolAtStart.key,
      score,
      pace: this.rules.clockMode === "fixed" ? this.pace : undefined,
      team: this.clockTeam,
      date: this.finished,
      sources: [...this.sources],
    });
  }
  async lock(pass) {
    valid(
      this.phase === "listen" &&
        (!pass || !this.passed) &&
        this.clock.current &&
        !this.clock.pending &&
        this.clock.confirmed &&
        this.clock.since !== null &&
        this.clock.remaining() > 0,
    );
    this.clock.stop();
    const left = this.clock.remaining();
    // The last millisecond can elapse between checking and stopping.
    if (!left) this.clock.expire();
    valid(left > 0);
    this.phase = "holding";
    try {
      await this.stop();
      valid(this.clock.current && !this.clock.pauseRequested);
    } catch (e) {
      this.phase = "listen";
      this.clock.sync();
      throw e;
    }
    this.remaining = left;
    if (pass) {
      this.passed = true;
      this.end();
      this.summary = "Passed · No point";
      this.index++;
      return;
    }
    // The buzz holds both playback and the shared bank. No answer is sent
    // to any screen until the caller flips or the table resolves the timeout.
    this.phase = "speaking";
    this.after(answerMs, () => {
      this.phase = "confirm";
    });
  }
  answerClock(onTime) {
    if (this.phase === "speaking" && Date.now() >= this.until) {
      this.clear();
      this.phase = "confirm";
      this.room.changed();
    }
    const confirm = this.phase === "confirm";
    valid(
      confirm
        ? typeof onTime === "boolean"
        : this.phase === "speaking" && onTime === undefined,
    );
    this.clear();
    this.card.turn.released = true;
    this.phase = "checking";
    if (confirm && !onTime) {
      this.mark(false);
      this.summary = "Out of time · No point";
    } else if (confirm) {
      // Protect the verdict from a second tap on Yes, on every phone.
      this.verdictAfter = Date.now() + 1000;
    }
  }
  mark(correct) {
    valid(
      this.phase === "checking" &&
        typeof correct === "boolean" &&
        (!this.verdictAfter || Date.now() >= this.verdictAfter),
    );
    this.index++;
    this.done++;
    if (correct) {
      this.add(this.clockTeam, 1);
      this.pace.push(this.total - this.remaining);
      if (this.rules.clockMode === "earn")
        this.remaining += this.rules.bonus * 1000;
    }
    this.summary = correct
      ? "Correct · +1" +
        (this.rules.clockMode === "earn" ? " · +" + this.rules.bonus + "s" : "")
      : "Incorrect · No point";
    this.end();
  }
  scoreClose(date) {
    const wasTie = this.tie;
    this.lines = [...this.entries].map(([team, e]) => {
      const distance = Math.abs(date - e.year);
      const points = wasTie
        ? 0
        : distance <= e.margin
          ? { 0: 4, 2: 2, 5: 1 }[e.margin] *
            (e.double ? (this.rules.multiplier ?? 2) : 1)
          : 0;
      this.add(team, points);
      if (e.double) this.spent.set(team, this.spent.get(team) + 1);
      return { team, ...e, points, distance };
    });
    this.card.turn.scoredDate = { year: date, verified: true };
    this.end();
    this.done++;
    if (wasTie || this.done >= this.goal) {
      const leaders = wasTie
        ? top(this.lines, (x) => -x.distance).map((x) => x.team)
        : top(this.active, (x) => this.points.get(x));
      if (leaders.length === 1 || this.rules.suddenDeath === false)
        this.win(leaders);
      else {
        this.tie = leaders;
        this.summary = "Closest year next · " + leaders.join(" / ");
      }
    }
  }
  async seal() {
    await this.stop();
    this.phase = "suspense";
    this.lines = [...this.entries].map(([team, e]) => ({ team, ...e }));
    this.after(3000, () => {
      const date = this.room.library.date(this.card.key)?.year;
      if (date) this.scoreClose(date);
      else this.phase = "date";
    });
  }
  write() {
    this.phase = "invent";
    this.after(25000, () => this.shuffleBluffs());
  }
  shuffleBluffs() {
    this.clear();
    const fake = [...this.entries].filter(([, v]) => v);
    if (fake.length < 2) {
      this.void();
      this.summary = "Fewer than two invented titles · New song";
      return;
    }
    this.titles = shuffle([
      ...fake.map(([team, title]) => ({ team, title })),
      { title: this.card.answer },
    ]);
    this.slide = 0;
    this.phase = this.rules.readAloud ? "read" : "vote";
  }
  scoreBluff() {
    const real = this.titles.findIndex((x) => !x.team);
    this.lines = this.titles.map(({ title, team }, i) => {
      const voters = this.active.filter((t) => this.votes.get(t) === i);
      if (team) this.add(team, voters.length);
      if (i === real)
        for (const t of voters) {
          this.add(t, 2);
          this.hits.set(t, this.hits.get(t) + 1);
        }
      return {
        title,
        team: team ?? "Real title",
        real: !team,
        voters,
        text: voters.join(", ") || "No votes",
      };
    });
    this.finish();
  }
  async nextPrice() {
    const previous = this.price ?? 0;
    const levels = [...this.bids.values()].filter(
      (p) => this.price === undefined || p > this.price,
    );
    if (!levels.length) {
      this.summary = "No successful bids";
      this.finish();
      return;
    }
    this.price = Math.min(...levels);
    this.group = this.active.filter((t) => this.bids.get(t) === this.price);
    this.entries.clear();
    this.decisions.clear();
    const diff = this.price - previous;
    this.extraSeconds = diff;
    if (!diff) {
      this.phase = "answer";
      return;
    }
    const status = this.room.player.status();
    if (
      !this.clock.matches(status) ||
      status.state !== "paused" ||
      this.broken
    ) {
      this.void();
      return;
    }
    this.phase = "extra";
    try {
      await this.clock.resume(diff);
      this.clock.sync();
    } catch {
      this.void();
    }
  }
  async judgeSale(team, correct) {
    valid(
      this.phase === "judge" &&
        this.group.includes(team) &&
        !this.decisions.has(team) &&
        typeof correct === "boolean",
    );
    this.decisions.set(team, correct);
    if (this.decisions.size < this.group.length) return;
    const winners = this.group.filter((x) => this.decisions.get(x));
    if (!winners.length) return this.nextPrice();
    for (const name of winners) {
      this.add(name, 2);
      this.low.set(name, Math.min(this.low.get(name), this.price));
    }
    this.saleWinners = winners;
    this.summary = winners.join(" & ") + " · +2 each";
    this.finish();
  }
  bank(bust = false) {
    const amount = this.atRisk;
    const entry = { team: this.current, points: amount };
    if (bust) {
      if (amount && amount === this.collapse?.points)
        this.collapse.team = [
          ...new Set([...this.collapse.team.split(" & "), entry.team]),
        ].join(" & ");
      if (amount > (this.collapse?.points ?? 0)) this.collapse = entry;
      this.summary = "Missed · " + amount + " lost";
    } else {
      if (amount && amount === this.success?.points)
        this.success.team = [
          ...new Set([...this.success.team.split(" & "), entry.team]),
        ].join(" & ");
      if (amount > (this.success?.points ?? 0)) this.success = entry;
      this.add(this.current, amount);
      this.summary = this.current + " banked " + amount;
    }
    this.stack = [];
    this.index++;
    this.done++;
    if (
      this.sudden ? this.index === this.active.length : this.done >= this.goal
    ) {
      const high = top(this.active, (x) => this.points.get(x));
      if (this.sudden || high.length === 1) this.win(high);
      else {
        this.active = high;
        this.index = 0;
        this.sudden = true;
      }
    }
    this.end("result", this.phase !== "void");
  }
  get judges() {
    return this.names.filter((n) => n !== this.current);
  }
  judgeStack(user, body) {
    valid(typeof body.correct === "boolean");
    if (this.phase === "stackTie") host(user);
    else {
      valid(this.phase === "stackVote");
      if (this.rules.shared) host(user);
      const team = this.rules.shared ? body.team : this.table.team(user);
      check(this.judges.includes(team), "Only the other teams can vote.", 403);
      valid(!this.votes.has(team));
      this.votes.set(team, body.correct);
      if (this.votes.size < this.judges.length) return;
      const yes = [...this.votes.values()].filter(Boolean).length;
      if (yes * 2 === this.votes.size) {
        this.phase = "stackTie";
        return;
      }
      this.judged = yes * 2 > this.votes.size;
    }
    this.judged ??= body.correct;
    this.scoreStack(this.room.library.date(this.card.key).year, this.judged);
  }
  scoreStack(date, correct) {
    // A year correction can return a settled miss to a live bank decision.
    this.summary = undefined;
    this.card.turn.result = undefined;
    this.card.turn.scoredDate = { year: date, verified: true };
    this.card.turn.released = true;
    this.drop = this.call;
    if (
      !(this.call === undefined
        ? correct
        : Math.floor(date / 10) * 10 === this.call)
    )
      return this.bank(true);
    this.stack.push({ ...this.table.answer(true), key: this.card.key });
    this.phase = "bank";
  }
  eligible(key) {
    const date = this.room.library.date(key)?.year;
    if (this.mode === "stack")
      return !!date && !this.stack.some((x) => x.key === key);
    if (this.mode === "close") return !!date || !this.rules.completeOnly;
    return (
      !this.era ||
      (!!date &&
        (this.era === "pre80"
          ? date < 1980
          : this.era === "80s90s"
            ? date >= 1980 && date < 2000
            : date >= 2000))
    );
  }

  async draw(user) {
    const next = this.picks.at(-1);
    valid(next);
    const { track } = await this.room.match(next.track, "cards");
    if (!track) {
      this.failedPick = next.key;
      check(
        false,
        "That recording is unavailable. Ask the host to skip this selection.",
        409,
      );
    }
    this.failedPick = undefined;
    return this.room.playCard({ key: next.key }, track, next.track, user);
  }
  sealBallot() {
    const item = {
      team: this.owner,
      answer: this.table.answer(),
      votes: new Map(this.votes),
    };
    this.done++;
    if (this.remainingPicks < 4) {
      this.finale.push(item);
      if (this.remainingPicks) {
        this.end("sealed", false);
        return;
      }
    } else this.finale = [item];
    this.phase = "split";
    this.card.turn.released = true;
    this.lines = this.finale.map((x) => {
      const tally = this.active.map((team) => ({
        team,
        count: [...x.votes.values()].filter((v) => v === team).length,
      }));
      return {
        title: x.answer.title,
        tally,
        text: tally.map((t) => t.team + " " + t.count).join(" · "),
      };
    });
  }
  identify() {
    valid(this.phase === "split");
    this.lines = this.finale.map(({ team, answer, votes }) => {
      const rivals = this.active.filter((n) => n !== team);
      const right = rivals.filter((n) => votes.get(n) === team);
      for (const n of right) {
        this.add(n, 1);
        this.hits.set(n, this.hits.get(n) + 1);
      }
      const fooled =
        this.active.includes(team) &&
        (rivals.length - right.length) * 2 >= rivals.length;
      if (fooled) this.add(team, 1);
      return {
        title: answer.title,
        team,
        guessers: right,
        bonus: fooled,
        text:
          "Guessed by " +
          (right.join(", ") || "nobody") +
          (fooled ? " · Selector +1" : ""),
      };
    });
    this.finale = [];
    this.owner = undefined;
    this.votes.clear();
    this.end(this.remainingPicks ? "result" : "finale");
  }
  erase() {
    this.win(
      top(
        top(this.active, (x) => this.points.get(x)),
        (x) => this.hits.get(x),
      ),
    );
    this.options = new WeakMap();
    this.picks = [];
    this.lines = undefined;
    this.finale = [];
    this.owner = undefined;
    this.votes.clear();
    this.summary = "Final scores · Nominations cleared";
  }
  actor(user, body) {
    if (this.rules.shared) host(user);
    const who = this.rules.shared ? body.team : this.table.team(user);
    check(this.active.includes(who), "Choose your seat first.", 403);
    return who;
  }
  control(user) {
    return this.rules.shared
      ? user === this.card?.turn.scanner || (!this.card && user.host)
      : this.table.team(user) === this.current;
  }
  async nominate(user, body) {
    valid(this.mode === "selectors" && this.phase === "nominate");
    const team = this.actor(user, body);
    valid(this.picks.filter((x) => x.team === team).length < 2);
    if (body.op === "find") {
      const query = plain(body.query, 70);
      check(query.length >= 2, "Enter a title or artist.");
      const tracks = await this.room.player.search(
        query,
        "cards",
        this.room.profile,
      );
      const list = new Map(
        tracks
          .filter((t) => identity(t))
          .slice(0, 20)
          .map((t) => [randomUUID(), shown(t)]),
      );
      this.options.set(user, list);
      return { options: [...list].map(([token, t]) => ({ token, ...t })) };
    }
    const track = this.options.get(user)?.get(body.token);
    valid(track);
    check(
      !this.picks.some((x) => identity(x.track) === identity(track)),
      "Choose a different recording.",
      409,
    );
    this.picks.push({ team, track, key: "private:" + randomUUID() });
    this.options.delete(user);
    if (this.picks.length === this.active.length * 2) {
      this.picks = shuffle(this.picks);
      this.options = new WeakMap();
      this.phase = "ready";
    }
  }
  async act(user, b) {
    const { op, correct } = b;
    valid(b.round === this.card?.round && b.phase === this.phase);
    check(!this.table.isWatching(user), "Watch only is read-only.", 403);
    const m = this.mode,
      p = this.phase;
    if (p === "listen" && !["leave", "void"].includes(op))
      valid(this.clock.confirmed && !this.clock.pending);
    if (op === "void") {
      host(user);
      valid(this.canVoid);
      if (this.clock.current) {
        await this.clock.pauseForFlip();
        valid(
          !this.clock.issue &&
            !this.clock.pending &&
            !this.clock.pauseRequested,
          "Wait for the song to pause.",
        );
      }
      this.void();
    } else if (op === "dispute" || op === "date") {
      host(user);
      valid(
        (m === "close" || m === "stack") &&
          ["date", "result", "bank"].includes(p) &&
          !this.continued,
      );
      if (op === "dispute") {
        this.table.tools.flag(
          "year",
          this.card.key,
          "Year disputed at the table",
          this.card.turn.scoredDate?.year,
        );
        this.disputed = true;
        return;
      }
      const date = year(b.year);
      if (this.disputed || date !== this.room.sources.date(this.card.key)?.year)
        this.table.tools.flag(
          "year",
          this.card.key,
          "Year used to rescore the round",
          date,
        );
      this.summary = undefined;
      this.restore();
      if (m === "close") this.scoreClose(date);
      else this.scoreStack(date, this.judged);
    } else if (op === "finish" && p === "finale") {
      host(user);
      this.erase();
      this.phase = "result";
    } else if (this.table.winner) valid(false);
    else if (this.isClock) {
      check(
        (!this.rules.rotateWord || this.control(user)) &&
          (this.rules.shared ||
            user.host ||
            this.table.team(user) ||
            !this.names.length),
        "It’s the next speaker’s turn.",
        403,
      );
      if (op === "answer") this.answerClock(b.onTime);
      else if (op === "mark") this.mark(correct);
      else {
        valid(["lock", "pass"].includes(op));
        await this.lock(op === "pass");
      }
    } else if (m === "close") {
      const team = this.actor(user, b);
      valid(
        op === "seal" &&
          p === "listen" &&
          this.actors.includes(team) &&
          !this.entries.has(team),
      );
      const date = year(b.year);
      valid(
        [0, 2, 5].includes(b.margin) &&
          (!this.tie || !b.margin) &&
          (!b.double ||
            (!this.tie && this.spent.get(team) < (this.rules.uses ?? 1))),
      );
      this.entries.set(team, {
        year: date,
        margin: b.margin,
        double: !!b.double,
      });
      if (this.entries.size === this.actors.length) {
        try {
          await this.seal();
        } catch (e) {
          this.entries.delete(team);
          throw e;
        }
      }
    } else if (m === "stack" && op === "judgeStack") {
      this.judgeStack(user, b);
    } else if (m === "stack") {
      check(this.control(user), "Only the active player can decide.", 403);
      const final = this.creditStep;
      if (op === "guess") {
        valid(
          p === "listen" &&
            (final ||
              (Number.isInteger(b.decade) &&
                b.decade % 10 === 0 &&
                b.decade >= 1000 &&
                b.decade <= new Date().getFullYear())),
        );
        await this.stop();
        this.call = final ? undefined : b.decade;
        this.card.turn.released = true;
        if (final) this.phase = this.rules.stackVote ? "stackVote" : "credits";
        else this.scoreStack(this.room.library.date(this.card.key).year);
      } else if (op === "mark") {
        valid(p === "credits" && typeof correct === "boolean");
        this.judged = correct;
        this.scoreStack(this.room.library.date(this.card.key).year, correct);
      } else {
        valid(
          this.canBank && (op === "bank" || (op === "risk" && p === "bank")),
        );
        this.continued = true;
        if (op === "risk") {
          this.end();
          this.summary = "Risking " + this.atRisk + " · Same team";
        } else this.bank();
      }
    } else if (m === "bluff") {
      if (op === "write") {
        host(user);
        valid(p === "listen");
        await this.stop();
        this.write();
      } else if (op === "invent" || op === "skip") {
        const team = this.actor(user, b);
        valid(
          p === "invent" && Date.now() < this.until && !this.entries.has(team),
        );
        const title = op === "skip" ? "" : plain(b.title, 80);
        if (op !== "skip") {
          const key = canonical(title);
          check(
            key &&
              ![
                this.card.answer,
                this.card.title,
                ...this.entries.values(),
              ].some((t) => canonical(t) === key),
            "That title is taken. Try another.",
          );
        }
        this.entries.set(team, title);
        if (this.entries.size === this.active.length) this.shuffleBluffs();
      } else if (op === "slide") {
        host(user);
        valid(p === "read" && b.slide === this.slide);
        if (++this.slide === this.titles.length) this.phase = "vote";
      } else {
        const team = this.actor(user, b);
        valid(
          op === "vote" &&
            p === "vote" &&
            !this.votes.has(team) &&
            Number.isInteger(b.choice) &&
            this.titles[b.choice] &&
            this.titles[b.choice].team !== team,
        );
        this.votes.set(team, b.choice);
        if (this.votes.size === this.active.length) this.scoreBluff();
      }
    } else if (m === "sale") {
      if (op === "era") {
        const team = this.actor(user, b);
        valid(
          this.rules.seller &&
            this.canDraw &&
            !this.era &&
            !this.used.has(team) &&
            ["pre80", "80s90s", "modern"].includes(b.era),
        );
        this.era = b.era;
        if (!this.table.pool().some((x) => this.eligible(x.code.key))) {
          this.era = undefined;
          check(false, "No eligible tracks in this era.", 409);
        }
        this.seller = team;
      } else if (op === "bids") {
        host(user);
        valid(
          this.rules.shared &&
            p === "bid" &&
            Array.isArray(b.bids) &&
            b.bids.length === this.active.length &&
            b.bids.every((x) => prices.includes(x)),
        );
        this.bids = new Map(this.active.map((n, i) => [n, b.bids[i]]));
        await this.nextPrice();
      } else if (op === "judge") {
        host(user);
        await this.judgeSale(b.team, correct);
      } else {
        const team = this.actor(user, b);
        if (op === "bid") {
          valid(p === "bid" && prices.includes(b.bid) && !this.bids.has(team));
          this.bids.set(team, b.bid);
          if (this.bids.size === this.active.length) await this.nextPrice();
        } else {
          valid(
            op === "answer" &&
              p === "answer" &&
              this.group.includes(team) &&
              !this.entries.has(team),
          );
          const text = plain(b.answer, 120);
          check(text, "Enter the artist and title.");
          this.entries.set(team, text);
          if (this.entries.size === this.group.length) this.phase = "judge";
        }
      }
    } else if (m === "selectors") {
      if (op === "leave") {
        host(user);
        valid(
          this.active.length > 2 &&
            this.active.includes(b.team) &&
            ["ready", "nominate", "result", "sealed", "listen"].includes(p),
        );
        if (p === "listen" && b.team === this.owner) {
          await this.stop();
          this.end("void", false);
          this.owner = undefined;
        }
        this.votes.delete(b.team);
        this.active = this.active.filter((t) => t !== b.team);
        this.picks = this.picks.filter((x) => x.team !== b.team);
        if (p === "listen" && this.owner) {
          if (this.votes.size === this.active.length) {
            await this.stop();
            this.sealBallot();
          }
        } else if (!this.picks.length && this.finale.length) {
          this.phase = "split";
          this.identify();
        } else if (
          p === "nominate" &&
          this.picks.length === this.active.length * 2
        ) {
          this.picks = shuffle(this.picks);
          this.phase = "ready";
        } else if (p !== "nominate" && !this.picks.length)
          this.win(
            top(
              top(this.active, (x) => this.points.get(x)),
              (x) => this.hits.get(x),
            ),
          );
      } else if (op === "replace-pick") {
        host(user);
        valid(this.failedPick && this.failedPick === this.picks.at(-1)?.key);
        this.picks.pop();
        this.failedPick = undefined;
        if (!this.remainingPicks) {
          if (this.finale.length) {
            this.phase = "split";
            this.identify();
          } else this.erase();
        }
      } else if (op === "find" || op === "pick") return this.nominate(user, b);
      else if (op === "identify") {
        host(user);
        this.identify();
      } else {
        const team = this.actor(user, b);
        valid(
          op === "vote" &&
            p === "listen" &&
            this.active.includes(b.choice) &&
            b.choice !== team &&
            !this.votes.has(team),
        );
        this.votes.set(team, b.choice);
        if (this.votes.size === this.active.length) {
          try {
            await this.stop();
            this.sealBallot();
          } catch (e) {
            this.votes.delete(team);
            throw e;
          }
        }
      }
    }
  }
  view(user, screen) {
    const mine = screen ? undefined : this.table.team(user);
    const hostPhone = !screen && user.host;
    const proxy = hostPhone && this.rules.shared;
    const p = this.phase,
      m = this.mode;
    const source =
      p === "bid"
        ? this.bids
        : p === "vote" || p === "stackVote" || m === "selectors"
          ? this.votes
          : this.entries;
    const group =
      p === "answer"
        ? this.group
        : p === "stackVote"
          ? this.judges
          : this.actors;
    const inPlay =
      p === "listen" ||
      ["extra", "answer", "bid", "invent", "vote", "stackVote"].includes(p);
    const choices = (proxy ? group : group.filter((n) => n === mine)).filter(
      (n) => !source.has(n),
    );
    const privateTeams = proxy
      ? this.active
      : this.active.filter((n) => n === mine);
    const entries =
      m === "selectors" && p === "nominate"
        ? privateTeams.map((team) => ({
            team,
            count: this.picks.filter((x) => x.team === team).length,
          }))
        : undefined;
    const isFinal = !!this.table.winner;
    const charts = this.isClock && screen ? this.charts() : undefined;
    // The host's personal record may predate selection tracking or belong
    // to another room. Only compare pace on TV when its pool is known.
    const best =
      !screen || (charts && this.best?.selection === this.chartKey)
        ? this.best
        : undefined;
    return {
      phase: p,
      missing: screen ? undefined : this.missing,
      done: this.done,
      goal: this.goal,
      active: this.active,
      current: this.current,
      canDraw: this.canDraw,
      canVoid: !!hostPhone && this.canVoid,
      control: !screen && this.control(user),
      choices: screen ? [] : choices,
      entries,
      locked: inPlay ? source.size : undefined,
      total: group.length,
      remainingMs: this.until
        ? Math.max(0, this.until - Date.now())
        : undefined,
      summary: this.summary,
      lines: this.lines,
      disputed: this.disputed,
      correctable:
        hostPhone &&
        !this.continued &&
        ["stack", "close"].includes(m) &&
        ["date", "bank", "result"].includes(p),
      ...(m === "close"
        ? {
            tie: !!this.tie,
            multiplier: this.rules.multiplier ?? 2,
            balances:
              !screen && !this.tie
                ? privateTeams.map((team) => ({
                    team,
                    left: (this.rules.uses ?? 1) - this.spent.get(team),
                  }))
                : undefined,
          }
        : {}),
      ...(m === "bluff"
        ? {
            titles:
              p === "read"
                ? [this.titles[this.slide].title]
                : p === "vote"
                  ? this.titles.map((x) => x.title)
                  : undefined,
            slide: p === "read" ? this.slide : undefined,
            titleCount: p === "read" ? this.titles.length : undefined,
            own:
              p === "vote" && !screen
                ? this.titles.map((x) =>
                    privateTeams.includes(x.team) ? x.team : null,
                  )
                : undefined,
          }
        : {}),
      ...(this.isClock
        ? {
            charts,
            bank:
              p === "listen" || p === "holding"
                ? this.clock.remaining()
                : this.remaining,
            answerSeconds: answerMs / 1000,
            verdictDelayMs:
              this.verdictAfter && p === "checking"
                ? Math.max(0, this.verdictAfter - Date.now())
                : undefined,
            canSeeScores: !!hostPhone && !this.room.delegated,
            passed: this.passed,
            best: best?.score ?? null,
            pace: this.rules.clockMode === "fixed" ? best?.pace : undefined,
            totalMs: this.total,
          }
        : {}),
      ...(m === "stack"
        ? {
            stack: this.stack.slice(-3).map(({ key, ...a }) => a),
            stackSize: this.stack.length,
            atRisk: this.atRisk,
            canBank: this.canBank,
            creditStep: this.creditStep,
            roundNumber: Math.min(
              this.rules.rounds ?? 3,
              Math.floor(this.done / this.names.length) + 1,
            ),
            call: this.drop,
            sudden: this.sudden,
            ...(isFinal
              ? { collapse: this.collapse, success: this.success }
              : {}),
          }
        : {}),
      ...(m === "sale"
        ? {
            price: this.price,
            extraSeconds: this.extraSeconds,
            saleWinners: this.saleWinners,
            group: this.group,
            era: this.era,
            sellers: this.rules.seller
              ? privateTeams.filter((n) => !this.used.has(n))
              : undefined,
            judge:
              hostPhone && p === "judge"
                ? {
                    ...this.table.answer(),
                    entries: this.group
                      .filter((t) => !this.decisions.has(t))
                      .map((team) => ({ team, text: this.entries.get(team) })),
                  }
                : undefined,
          }
        : {}),
      ...(m === "selectors"
        ? {
            failedPick: hostPhone && !!this.failedPick,
            submitted: p === "nominate" ? this.picks.length : undefined,
            finale: this.finale.length,
          }
        : {}),
    };
  }
}
