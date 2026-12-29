import { randomInt, randomUUID } from "node:crypto";
import { check, plain } from "./util.mjs";
import { identity } from "./playlist-years.mjs";
import { cardAnswer } from "./cards.mjs";
import { decline } from "./timeline.mjs";

const valid = (v, message = "This turn changed. Check the game screen.") =>
  check(v, message, 409);
const host = (user) => check(user.host, "Only the host can do this.", 403);
const pick = (pool) => {
  valid(pool.length, "No suitable cards left. Check the pile and saved dates.");
  return pool[randomInt(pool.length)];
};
const summary = (track) => ({ title: track.title, artist: track.artist });

export class Extras {
  constructor(table) {
    this.table = table;
    this.room = table.room;
    this.home = this.room.home ?? this.room;
    this.files = this.home.reviewData ??= {
      flags: this.home.store.read("game-flags", {}),
      holds: this.home.store.read("held-recordings", {}),
      piles: this.home.store.read("pile-labels", {}),
    };
    this.lives = 5;
    this.wagers = new Set();
    this.hearts = new Map();
    this.appended = new Set();
    this.exposed = new Set();
  }
  get rules() {
    return this.table.rules;
  }
  get card() {
    return this.room.card;
  }
  get turn() {
    return this.card?.turn;
  }
  get blocksDeal() {
    return !!(
      this.opening?.waiting?.length ||
      (this.pendingTrade && !this.table.live)
    );
  }
  flag(kind, key, note, year) {
    // A guest-hosted session has no write access to Home. Private picks
    // are intentionally erased at the end of Secret Selectors.
    if (this.room.delegated || key.startsWith("private:")) return;
    const source =
      this.card?.key === key
        ? this.table.answer(true)
        : this.room.cards.source(key);
    const id = kind + "/" + key;
    const flags = {
      ...this.files.flags,
      [id]: {
        key,
        kind,
        note,
        year,
        ...(source && summary(source)),
        at: Date.now(),
        stamp: randomUUID(),
      },
    };
    this.home.store.save("game-flags", flags);
    this.files.flags = flags;
    this.home.mappingVersion++;
    this.home.changed();
  }
  review(change) {
    if (change?.undo) {
      const last = this.dismissed;
      valid(
        last &&
          last.id === change.undo &&
          last.entry.stamp === change.stamp &&
          !this.files.flags[last.id],
        "The flag changed or another flag was dismissed.",
      );
      const restored = { ...this.files.flags, [last.id]: last.entry };
      this.home.store.save("game-flags", restored);
      this.files.flags = restored;
      this.dismissed = null;
      this.home.mappingVersion++;
      this.home.changed();
    } else if (change) {
      const { id, stamp } = change;
      const current = this.review(null).flags.find((f) => f.id === id);
      valid(
        current && current.stamp === stamp,
        "This flag changed. Refresh game flags.",
      );
      if (current.kind === "held") this.releaseHold(current.key);
      else {
        const flags = { ...this.files.flags };
        delete flags[id];
        this.home.store.save("game-flags", flags);
        this.dismissed = { id, entry: this.files.flags[id] };
        this.files.flags = flags;
      }
      this.home.mappingVersion++;
      this.home.changed();
    }
    const flags = Object.entries(this.files.flags).map(([id, f]) => ({
      id,
      ...f,
    }));
    for (const [key, h] of Object.entries(this.files.holds))
      flags.push({
        id: "held/" + key,
        kind: "held",
        key,
        ...h,
        stamp: h.stamp ?? JSON.stringify(h),
      });
    return { flags: flags.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) };
  }
  releaseHold(key) {
    valid(this.held(key));
    const holds = { ...this.files.holds };
    delete holds[key];
    this.home.store.save("held-recordings", holds);
    this.files.holds = holds;
    this.room.library.readyCache = undefined;
    this.home.changed();
  }
  held(key) {
    return Object.hasOwn(this.files.holds, key);
  }
  pile(team) {
    return this.rules.piles
      ? this.rules.pileNames[this.room.game.teams.indexOf(team)]
      : undefined;
  }
  eligible(key, team = this.room.nextTeam) {
    return (
      !this.held(key) &&
      !this.exposed.has(key) &&
      (!this.rules.piles || this.files.piles[key] === this.pile(team))
    );
  }
  checkScan(code) {
    const key = code.key;
    valid(!this.held(key), "This recording is set aside for review.");
    valid(!this.exposed.has(key), "This card has been seen. Scan a new card.");
    if (!this.eligible(key)) {
      if (!this.files.piles[key] && this.room.library.items.has(key))
        this.flag("pile", key, "Check the printed pile");
      this.uncertain = key;
      this.room.changed();
      valid(
        false,
        "Ask the host to confirm the printed pile, then scan again.",
      );
    }
  }
  start(card, continued) {
    const t = this.table;
    this.preview = null;
    this.sentThisTurn = false;
    this.uncertain = null;
    this.opening = null;
    this.savedBefore = this.hearts.has(identity(card.source));
    if (!continued || !this.before || continued.turn.undone) {
      this.before = structuredClone({
        records: t.records,
        balances: t.balances,
        winner: t.winner,
        lives: this.lives,
        wagers: this.wagers,
        team: card.team,
        dj: card.dj,
      });
      this.ledger = [];
      this.traded = null;
    }
    if (this.stake) {
      this.turn.wager = true;
      this.stake = undefined;
      this.wagers.add(card.team);
      this.cost(card.team, 1, "Five-second bet");
    }
  }
  line(team, amount, reason) {
    (this.ledger ??= []).push({ team, amount, reason });
  }
  cost(team, n, reason) {
    this.table.spend(team, n);
    if (this.rules.tokens) this.line(team, -n, reason);
  }
  refund(card) {
    if (
      this.card !== card ||
      !card.turn?.wager ||
      card.turn.songCheck ||
      this.room.clock?.confirmed
    )
      return;
    if (!this.rules.physical)
      this.table.balances.set(
        card.team,
        this.table.balances.get(card.team) + 1,
      );
    this.line(card.team, 1, "Interrupted opening");
    this.wagers.delete(card.team);
    card.turn.wager = false;
  }
  verdict(correct) {
    const { team, turn } = this.card;
    const balance = (turn.previousBalance ??= this.table.balances.get(team));
    const bonus = turn.wager ? 2 : 1,
      gain = correct
        ? this.rules.physical
          ? bonus
          : Math.min(5 - balance, bonus)
        : 0;
    // Replace the original award in place. A later trade still costs three
    // even if the host rechecks the answer before the next song.
    const previous = this.ledger.find((x) => x.verdict);
    if (!this.rules.physical) {
      const after =
        this.table.balances.get(team) - (previous?.amount ?? 0) + gain;
      valid(
        after >= Number(this.stake === team),
        this.stake === team
          ? "Cancel the pending bet before changing this answer."
          : "That token was already traded. Undo the turn to reverse the trade.",
      );
      this.table.balances.set(team, after);
    }
    turn.songCheck = !correct ? "incorrect" : !gain ? "full" : "earned";
    const line = {
      team,
      amount: gain,
      reason: turn.wager ? "Bet payout" : "Song verdict",
      verdict: true,
    };
    if (previous) Object.assign(previous, line);
    else this.ledger.push(line);
  }
  receipt() {
    return [...this.before.balances].map(([team, open]) => ({
      team,
      open: this.rules.physical ? undefined : open,
      lines: this.ledger.filter((x) => x.team === team),
      close: this.rules.physical ? undefined : this.table.balances.get(team),
    }));
  }
  coop() {
    if (!this.rules.coop) return;
    this.lives = this.before.lives - Number(this.turn.result === "missed");
    this.table.winner = !this.lives
      ? "Out of lives"
      : this.table.records.get(this.card.team).length >= 10
        ? "Together"
        : undefined;
  }
  discardHeart() {
    if (!this.savedBefore) this.hearts.delete(identity(this.card.source));
    this.preview = null;
  }
  get canUndo() {
    const { session } = this.table;
    return (
      this.before &&
      this.turn?.result &&
      !this.turn.undone &&
      !this.table.replacing &&
      !this.sentThisTurn &&
      session?.mode !== "selectors" &&
      !(session?.isClock && this.table.winner)
    );
  }
  async restore(hold) {
    const { table: t, room: r, card } = this;
    valid(this.before && card && !this.turn.undone && !this.sentThisTurn);
    if (r.clock.current) {
      await r.clock.pauseForFlip();
      valid(
        !r.clock.pending && !r.clock.issue && !r.clock.pauseRequested,
        "Wait for playback to pause.",
      );
    }
    if (hold) {
      valid(
        t.session?.mode !== "selectors",
        "Replace a private pick from Secret Selectors.",
      );
      const holds = {
        ...this.files.holds,
        [card.key]: {
          ...summary(t.answer()),
          note: hold,
          at: Date.now(),
          stamp: randomUUID(),
        },
      };
      this.home.store.save("held-recordings", holds);
      this.files.holds = holds;
      r.library.readyCache = undefined;
    }
    if (t.session) t.session.void();
    const old = structuredClone(this.before);
    t.records = old.records;
    t.balances = old.balances;
    t.winner = old.winner;
    this.lives = old.lives;
    this.wagers = old.wagers;
    this.pendingTrade = null;
    this.traded = null;
    this.stake = null;
    this.ledger = [];
    this.preview = null;
    this.exposed.add(card.key);
    this.discardHeart();
    r.clock.close();
    card.turn = {
      out: [],
      attempt: 0,
      redraws: 0,
      letters: {},
      tapped: new Set(),
      result: "redraw",
      undone: true,
    };
    r.overrideTeam = old.team;
    r.table.overrideDj = old.dj;
  }
  get replay() {
    const { clock, player } = this.room;
    return !!(
      this.rules.replay &&
      this.table.live &&
      !this.turn.replayed &&
      !this.turn.released &&
      !this.turn.wager &&
      !this.turn.attempt &&
      !this.turn.challenge &&
      !this.turn.buzz &&
      clock?.expired &&
      !clock.pending &&
      !clock.purchases &&
      clock.matches(player.status()) &&
      player.status().state === "paused" &&
      player.canReplay?.()
    );
  }
  async replayIntro() {
    const { clock, player } = this.room;
    valid(this.replay, "The original clip is no longer available.");
    this.turn.replayed = true;
    await player.restart();
    valid(
      clock.matches(player.status()) && player.status().state === "paused",
      "Recording changed. Replay cancelled.",
    );
    await clock.resume(this.card.initial);
    clock.sync();
  }
  datedPool(team, temporary = false) {
    return this.table
      .pool(true)
      .filter(
        ({ code }) =>
          !this.table.drawn.has(code.key) &&
          !this.exposed.has(code.key) &&
          (!this.rules.piles ||
            this.files.piles[code.key] ===
              (temporary ? "Vinyl" : this.pile(team))),
      );
  }
  face({ code, track }) {
    return {
      ...cardAnswer(track, this.room.cards.source(code.key)),
      year: this.room.library.date(code.key).year,
    };
  }
  oldest(code) {
    valid(
      !this.card &&
        !this.table.session &&
        this.room.game.teams.length > 1 &&
        !this.stake,
    );
    const round = this.opening?.waiting?.length
      ? this.opening
      : { waiting: [...this.room.game.teams], rows: [], keys: [] };
    const pool = this.datedPool(null, true).filter(
      (x) => !round.keys.includes(x.code.key),
    );
    let chosen;
    if (code) {
      const key = this.room.cards.parse(code).key;
      chosen = pool.find((x) => x.code.key === key);
      valid(
        chosen,
        "Scan a different matched card with a saved year from the opening pile.",
      );
    } else chosen = pick(pool);
    round.keys.push(chosen.code.key);
    round.rows.push({ team: round.waiting.shift(), ...this.face(chosen) });
    this.opening = round;
    if (!round.waiting.length) {
      const oldest = Math.min(...round.rows.map((x) => x.year));
      const tied = round.rows
        .filter((x) => x.year === oldest)
        .map((x) => x.team);
      if (tied.length === 1) {
        round.first = tied[0];
        this.room.overrideTeam = tied[0];
      } else
        this.opening = {
          waiting: tied,
          rows: [],
          previous: round.rows,
          keys: [],
        };
    }
  }
  trade(team) {
    const t = this.table;
    valid(
      this.rules.trade &&
        t.records.has(team) &&
        t.canSpend(team, 3) &&
        !t.winner,
    );
    const chosen = pick(
      this.datedPool(team).filter((x) => x.code.key !== this.card?.key),
    );
    this.cost(team, 3, "Face-up trade");
    const row = this.face(chosen);
    t.records.get(team).push(row);
    t.drawn.add(chosen.code.key);
    this.exposed.add(chosen.code.key);
    this.traded = { team, ...row };
    if (t.records.get(team).length >= this.rules.target) t.winner = team;
    this.pendingTrade = null;
  }
  get over() {
    return (
      this.table.winner ||
      (!this.table.live &&
        !!this.card &&
        !this.table.replacing &&
        !this.table.session?.disputed &&
        !this.pendingTrade &&
        (!this.table.session || this.table.session.phase === "result"))
    );
  }
  async append(id) {
    const { player } = this.room,
      preview = this.preview;
    const same = () => {
      const s = player.status();
      return (
        this.over &&
        preview &&
        preview.id === id &&
        s.zone &&
        s.zone === preview.zone &&
        s.outputKey === preview.output &&
        preview.target === this.room.settings.id
      );
    };
    valid(same(), "Speaker or list changed. Preview again.");
    for (const [key, source] of this.hearts) {
      if (this.appended.has(key)) continue;
      const { track } = await this.room.match(source, "cards");
      valid(
        track && same(),
        "Recording or speaker changed. Check the preview.",
      );
      const commit = () => {
        valid(same());
        this.sentThisTurn = true;
        this.appended.add(key);
      };
      await player.select(track, "queue", true, commit);
      this.sentThisTurn = true;
      this.appended.add(key);
    }
    this.preview = null;
  }
  view(user, screen) {
    const { table: t, turn, room: r } = this,
      priv = user.host && !screen;
    const tools = {
      pile: this.pile(t.live ? this.card.team : r.nextTeam),
      lives: this.rules.coop ? this.lives : undefined,
      receipt:
        this.rules.tokens && turn?.released && this.before
          ? this.receipt()
          : undefined,
      betCall: turn?.betCall,
      wager: !!(this.stake || (t.live && turn?.wager)),
      opening: this.opening ? { ...this.opening, keys: undefined } : undefined,
      pendingTrade: this.pendingTrade,
      traded: this.traded,
    };
    if (!screen) {
      tools.liked = !!(
        (turn?.released || turn?.tapped.has(user)) &&
        this.hearts.has(identity(this.card.source))
      );
      tools.replay = this.replay;
      tools.canWager =
        this.rules.wager &&
        !t.live &&
        !t.winner &&
        !this.stake &&
        !this.wagers.has(r.nextTeam) &&
        t.canSpend(r.nextTeam) &&
        !t.replacing;
      if (priv) {
        tools.holds = Object.entries(this.files.holds).map(([key, v]) => ({
          key,
          ...v,
        }));
        tools.labels = this.rules.piles
          ? Object.entries(this.files.piles)
          : undefined;
        tools.uncertain = this.uncertain;
        tools.canSetAside = !!(
          this.card &&
          !turn.undone &&
          !this.sentThisTurn &&
          t.session?.mode !== "selectors" &&
          !t.replacing &&
          !(t.session?.isClock && t.winner)
        );
        tools.canFix = !!(
          this.rules.tokens &&
          turn?.previousBalance !== undefined &&
          !this.sentThisTurn
        );
        tools.hearts = this.over ? this.hearts.size : 0;
        tools.queued = this.appended.size;
        if (this.canUndo)
          tools.undo = {
            team: this.before.team,
            dj: this.before.dj,
            next: r.nextTeam,
            nextDj: t.scanDj,
            winner: this.before.winner,
            scores: t.session
              ? [...t.session.before.points].map(([team, count]) => ({
                  team,
                  count,
                }))
              : [...this.before.records].map(([team, list]) => ({
                  team,
                  count: list.length,
                  tokens: this.before.balances.get(team),
                })),
            removed: turn.awarded
              ? { team: turn.awarded, ...turn.entry }
              : undefined,
          };
      }
    }
    return tools;
  }
  async act(user, b) {
    const { op, team } = b,
      { room: r, table: t, turn } = this;
    valid(b.round === this.card?.round);
    check(!t.isWatching(user), "Watch only is read-only.", 403);
    const proxy = user.host || (this.rules.pass && user === turn?.scanner);
    if (op === "bet-call") {
      valid(
        turn?.wager &&
          !turn.betCall &&
          t.live &&
          !turn.released &&
          !turn.challenge &&
          (proxy || t.onTurn(user)) &&
          typeof b.answered === "boolean",
      );
      await r.clock.pauseForFlip();
      valid(r.clock.confirmed && !r.clock.issue);
      turn.betCall = b.answered ? "answered" : "missed";
      return;
    }
    if (op === "pass") {
      decline(t, user, b);
      return;
    }
    if (op === "heart") {
      valid(
        turn &&
          !t.replacing &&
          this.card.source &&
          ((turn.released && t.view(user).answer) ||
            (!this.rules.guard &&
              this.rules.style === "classic" &&
              turn.tapped.has(user))),
      );
      const id = identity(this.card.source);
      valid(id);
      this.hearts.set(id, this.card.source);
      this.preview = null;
      return;
    }
    if (op === "replay") {
      valid(proxy || t.onTurn(user));
      await this.replayIntro();
      return;
    }
    if (op === "trade") {
      valid(
        this.stake !== team || t.canSpend(team, 4),
        "You have a token reserved for the next bet.",
      );
      valid(
        (proxy || team === t.team(user)) &&
          this.rules.trade &&
          t.records.has(team) &&
          t.canSpend(team, 3) &&
          !t.winner,
      );
      if (t.live) {
        valid(!this.pendingTrade);
        this.pendingTrade = team;
      } else {
        valid(!this.pendingTrade || this.pendingTrade === team);
        this.trade(team);
      }
      return;
    }
    if (op === "wager") {
      valid(
        (proxy || t.team(user) === r.nextTeam) &&
          this.view(user, false).canWager,
      );
      this.stake = r.nextTeam;
      return;
    }
    host(user);
    switch (op) {
      case "oldest":
        this.oldest(b.code);
        break;
      case "cancel-opening":
        this.opening = null;
        break;
      case "cancel-bet":
        this.stake = null;
        break;
      case "cancel-trade":
        this.pendingTrade = null;
        break;
      case "label": {
        valid(
          this.rules.piles &&
            [...this.rules.pileNames, "Vinyl"].includes(b.pile),
        );
        const key = b.key ?? r.cards.parse(b.code).key;
        valid(
          key === this.uncertain ||
            r.library.items.has(key) ||
            Object.hasOwn(this.files.piles, key),
          "Unknown card. Scan a pack card first.",
        );
        if (b.stamp !== undefined)
          valid(
            this.files.flags["pile/" + key]?.stamp === b.stamp,
            "This flag changed. Refresh game flags.",
          );
        const labels = { ...this.files.piles, [key]: b.pile };
        this.home.store.save("pile-labels", labels);
        this.files.piles = labels;
        const flag = this.files.flags["pile/" + key];
        if (flag) this.review({ id: "pile/" + key, stamp: flag.stamp });
        this.uncertain = null;
        break;
      }
      case "fix":
        valid(
          this.view(user, false).canFix &&
            typeof b.correct === "boolean" &&
            turn.songCheck === b.previous,
        );
        this.verdict(b.correct);
        break;
      case "undo":
        valid(this.canUndo && b.confirm === true);
        await this.restore();
        break;
      case "flag":
        valid(
          !r.delegated &&
            this.card &&
            ((turn.released && t.view(user).answer) ||
              (!this.rules.guard &&
                this.rules.style === "classic" &&
                turn.tapped.has(user))) &&
            t.session?.mode !== "selectors" &&
            ["song", "year"].includes(b.kind),
        );
        this.flag(
          b.kind,
          this.card.key,
          plain(b.note, 140) ||
            (b.kind === "song" ? "Check recording" : "Check release year"),
          turn.scoredDate?.year,
        );
        return { flagged: true };
      case "hold":
        valid(this.view(user, false).canSetAside && b.confirm === true);
        await this.restore(plain(b.note, 140) || "Check recording");
        break;
      case "restore":
        this.releaseHold(b.key);
        break;
      case "preview": {
        valid(this.over && this.hearts.size);
        const s = r.player.status();
        valid(s.zone);
        this.preview = {
          id: randomUUID(),
          zone: s.zone,
          output: s.outputKey,
          target: r.settings.id,
        };
        return {
          id: this.preview.id,
          zone: s.zone,
          tracks: [...this.hearts]
            .filter(([key]) => !this.appended.has(key))
            .map(([, v]) => summary(v)),
        };
      }
      case "append":
        await this.append(b.id);
        break;
      default:
        valid(false);
    }
  }
}
