import { accepts, poolFor, selectedTrack } from "./selection.mjs";
import { special, dated } from "./modes.mjs";
import { PartyGame } from "./party-games.mjs";
import { Extras } from "./extras.mjs";
import { check, plain } from "./util.mjs";
import {
  year,
  years,
  fits,
  placement,
  jokerPlacement,
  openChallenges,
  reserve,
  isOpen,
  winners,
  challengeView,
} from "./timeline.mjs";
import { cardAnswer } from "./cards.mjs";
import { identity } from "./playlist-years.mjs";
import { randomInt } from "node:crypto";

// Default to a public check on the table phone and private checks on separate phones.
const oneBuzzPerSong = (rules) =>
  rules.style === "buzz" && (rules.oneBuzz ?? !!rules.shared);
const checkingAnswer = (contest) =>
  contest.phase === "check" || contest.phase === "private";
const hasText = (value) => typeof value === "string" && !!value.trim();
export const hasTrackDetails = (track) =>
  hasText(track?.title) && hasText(track.artist);
const defaults = {
  style: "classic",
  reveal: "private",
  target: 10,
  guard: false,
  pass: false,
  letters: false,
};
const host = (user) => check(user.host, "Only the host can do this.", 403);
const startingTokens = 2,
  maxTokens = 5,
  jokerCost = 3;
export const tableActions = new Set([
  "move",
  "table-tool",
  "join-team",
  "guess",
  "place",
  "joker",
  "check-song",
  "challenge",
  "award-steal",
  "letter",
  "release",
  "handoff",
  "end-turn",
  "redraw",
  "buzz",
  "judge",
  "timely",
  "verdict",
  "vote",
  "tie",
  "deal-starters",
  "assign-buzz",
  "void-song",
  "correct-year",
  "rematch",
]);

// An invitation grants access to the room, never to its answers. A browser's
// seat lives on the server and is frozen during competitive play.
export class Table {
  seats = new WeakMap();
  watchers = new WeakSet();
  drawn = new Set();
  records = new Map();
  balances = new Map();
  constructor(room) {
    this.room = room;
    this.configure(room.game);
  }
  get rules() {
    return this.room.game.rules ?? defaults;
  }
  get live() {
    return !!this.room.card && !this.room.card.turn.result;
  }
  get replacing() {
    return this.room.card?.turn.result === "redraw";
  }
  get awaitingPass() {
    return !!this.room.card?.turn.awaitingPass;
  }
  afterDj(name) {
    const names = this.room.game.djs;
    if (names?.length) return names[(names.indexOf(name) + 1) % names.length];
  }
  get scanDj() {
    const { card } = this.room;
    if (this.replacing) return card.dj;
    return this.overrideDj ?? this.afterDj(card?.dj);
  }
  get buzzGame() {
    return this.rules.style === "buzz";
  }
  get sharedBuzz() {
    return this.buzzGame && this.rules.shared;
  }
  // A shared buzzer has one playing phone. In multi-phone games the
  // host and all seated teams may confirm timing, even after a miss.
  canDecide(user, turn) {
    const contest = turn?.contest;
    if (!contest || this.isWatching(user)) return false;
    const owner = contest.phone === user;
    if (
      !owner &&
      (this.sharedBuzz || !(user.host || turn.contenders.has(this.team(user))))
    )
      return false;
    return (
      contest.phase === "confirm" ||
      (checkingAnswer(contest) && (owner || this.rules.voting === false))
    );
  }
  get missingStarters() {
    if (this.rules.style !== "timeline" || this.rules.paper) return [];
    return [...this.records]
      .slice(0, this.rules.coop ? 1 : undefined)
      .filter(([, rows]) => !rows.some((r) => r.starter && r.year))
      .map(([team]) => team);
  }
  buzzerTeams(scanner) {
    if (this.sharedBuzz) return new Set(this.room.game.teams);
    return new Set(
      [...this.room.players.keys(), scanner]
        .map((p) => this.team(p))
        .filter(Boolean),
    );
  }
  get guardedClassic() {
    return this.rules.style === "classic" && this.rules.guard;
  }
  get classicPeek() {
    return this.rules.style === "classic" && this.rules.reveal === "opponents";
  }
  get protected() {
    return (
      this.guardedClassic ||
      this.rules.reveal !== "private" ||
      this.rules.style === "timeline" ||
      this.buzzGame
    );
  }
  configure(game, starters = [], fresh = false) {
    const timeline = game.rules?.style === "timeline";
    const style = game.rules?.style ?? "classic";
    if (fresh || this.style !== style) {
      this.room.activity?.finish();
      this.watchers = new WeakSet();
      this.records.clear();
      this.balances.clear();
      this.drawn.clear();
      this.songNumber = 0;
      this.seats = new WeakMap();
      this.winner = undefined;
    }
    if (
      fresh ||
      this.style !== style ||
      (!this.room.card && !this.session?.picks.length && this.session)
    ) {
      this.session?.clear();
      this.session = special(style) ? new PartyGame(this) : undefined;
      this.tools = new Extras(this);
    }
    if (!game.rules?.wager || !game.teams.includes(this.tools.stake))
      this.tools.stake = null;
    this.style = style;
    const records = new Map();
    for (const [i, name] of game.teams.entries()) {
      const rows = this.records.get(name) ?? [];
      if (timeline) {
        const supplied = starters[i];
        if (supplied || !rows.length) {
          const entry = {
            starter: true,
            title: plain(supplied?.title, 72) || "Starting card",
            year: supplied?.year ?? null,
          };
          const at = rows.findIndex((r) => r.starter);
          if (at < 0) rows.unshift(entry);
          else rows[at] = entry;
        }
      }
      records.set(name, rows);
    }
    if ([...this.records.keys()].some((n) => !records.has(n)))
      this.seats = new WeakMap();
    if (game.rules?.coop)
      for (const name of game.teams)
        records.set(name, records.get(game.teams[0]));
    else
      for (const [name, rows] of records)
        if ([...records].some(([n, r]) => n !== name && rows === r))
          records.set(name, structuredClone(rows));
    this.records = records;
    // Balances belong to this game, not to the saved settings or a phone.
    // Keep them across ordinary edits, including toggling tokens off and on.
    this.balances = new Map(
      game.teams.map((team) => [
        team,
        this.balances.get(team) ?? startingTokens,
      ]),
    );
    if (this.session) return;
    this.winner = game.teams.find(
      (n) => records.get(n).length >= game.rules?.target,
    );
  }
  validate(game, starters, reset) {
    const rules = game.rules ?? defaults;
    if (this.room.card && !reset)
      check(
        rules.style === this.rules.style &&
          !this.room.game.teams.some((team) => !game.teams.includes(team)),
        "Start a new game before removing teams or switching games.",
        409,
      );
    if (
      (this.session ||
        special(rules.style) ||
        this.rules.coop ||
        rules.coop ||
        this.rules.piles ||
        rules.piles) &&
      !reset &&
      (this.room.card || this.session?.picks.length)
    )
      check(
        JSON.stringify(game) === JSON.stringify(this.room.game),
        "Start a new game to change these rules.",
        409,
      );
    const changed =
      JSON.stringify(game.teams) !== JSON.stringify(this.room.game.teams) ||
      rules.style !== this.rules.style ||
      rules.reveal !== this.rules.reveal ||
      rules.pass !== this.rules.pass ||
      !!rules.shared !== !!this.rules.shared ||
      oneBuzzPerSong(rules) !== oneBuzzPerSong(this.rules) ||
      (rules.voting !== false) !== (this.rules.voting !== false) ||
      !!rules.paper !== !!this.rules.paper ||
      !!rules.challenges !== !!this.rules.challenges ||
      !!rules.tokens !== !!this.rules.tokens ||
      !!rules.physical !== !!this.rules.physical ||
      !!rules.wager !== !!this.rules.wager ||
      !!rules.trade !== !!this.rules.trade ||
      rules.guard !== this.rules.guard;
    check(
      !this.replacing || !changed || reset,
      "Scan the replacement or start a new game before changing teams or play mode.",
      409,
    );
    check(
      !this.live || !changed || reset || (!this.rules.guard && !rules.guard),
      "Finish the turn or start a new game before changing teams or play mode.",
      409,
    );
    check(
      !this.live ||
        reset ||
        !this.rules.guard ||
        rules.target === this.rules.target,
      "Finish the current turn before changing the target.",
      409,
    );
    if (starters !== undefined) {
      check(
        Array.isArray(starters) && starters.length === game.teams.length,
        "Check the starting cards.",
      );
      for (const row of starters) if (row?.year != null) year(row.year);
      if (
        (this.live ||
          (this.room.card &&
            this.rules.style === "timeline" &&
            rules.style === "timeline" &&
            !this.rules.paper)) &&
        this.rules.guard &&
        !reset
      )
        check(
          !starters.some(
            (s, i) =>
              s?.year !==
              (this.records.get(game.teams[i])?.find((c) => c.starter)?.year ??
                null),
          ),
          "Start a new game to change the starting years.",
          409,
        );
    }
  }
  team(user) {
    return this.seats.get(user) || undefined;
  }
  isWatching(user) {
    // Unlocking the host controls keeps the same session and seat. Restore
    // a guest's Watch only choice if they lock the controls again.
    return this.watchers.has(user) && !user.host;
  }
  canDeal(user) {
    if (
      (this.session && !this.session.canDraw) ||
      this.tools.blocksDeal ||
      this.isWatching(user) ||
      this.missingStarters.length ||
      (this.buzzGame && this.buzzerTeams(user).size < 2)
    )
      return false;
    if (this.winner || this.awaitingPass || (this.live && this.rules.guard))
      return false;
    if (this.rules.reveal === "opponents")
      return (
        this.team(user) === this.room.nextTeam ||
        (user.host && !this.team(user))
      );
    return true;
  }
  deal(user, body) {
    check(!this.isWatching(user), "Choose a team or Help scan first.", 403);
    check(
      !this.missingStarters.length,
      "Set starter years or choose Paper timeline before scanning.",
      409,
    );
    check(!this.winner, "The game is over. Start a new game.", 409);
    if (this.buzzGame && !this.live)
      check(
        this.buzzerTeams(user).size > 1,
        "Join at least two teams on separate phones before scanning.",
        409,
      );
    check(!this.awaitingPass, "Pass the phone before scanning.", 409);
    if (this.rules.guard) {
      check(
        body.round === this.room.card?.round,
        "This turn has changed.",
        409,
      );
      check(!this.live, "Finish this turn or allow a redraw first.", 409);
    }
    check(
      this.canDeal(user),
      "Only the team on turn or a neutral host can draw.",
      403,
    );
  }
  // Freeze membership at the deal. A refresh can neither erase a tap nor
  // reveal the answer by briefly taking a phone offline.
  playingPhones(card, scanner) {
    if (this.rules.pass) return new Set([scanner]);
    const connected = new Set(this.room.players.keys());
    connected.add(scanner);
    if (!this.room.game.teams.length) return connected;
    const seated = [...connected].filter((user) => this.team(user));
    if (!seated.length) return new Set([scanner]);
    if (!seated.some((user) => this.team(user) === card.team) && scanner.host)
      seated.push(scanner);
    return new Set(seated);
  }
  start(card, continued, scanner) {
    if (!continued || continued.turn.result === "redraw") this.songNumber++;
    card.turn = {
      out: [],
      attempt: 0,
      letters: {},
      redraws: continued?.turn.redraws ?? 0,
      tapped: new Set(),
      scanner,
      // Only teams with a playing phone at the deal can buzz or vote.
      contenders: this.buzzGame ? this.buzzerTeams(scanner) : undefined,
      voters: this.guardedClassic
        ? this.playingPhones(card, scanner)
        : undefined,
    };
    this.session?.begin(card);
    this.tools.start(card, continued);
    if (this.room.library.items.has(card.key)) this.drawn.add(card.key);
  }
  // Home and device games can have different rules against the same library.
  // Cache only counts, never the tracks or a room's draw history.
  readyCount(completeOnly = this.rules.completeOnly) {
    const { library } = this.room;
    const timeline = dated(this.rules.style);
    const filter = completeOnly ? "complete" : timeline ? "dated" : "songs";
    const selection = this.room.settings.gameSources;
    if (library.readyCache?.version !== library.version)
      library.readyCache = { version: library.version, rooms: new WeakMap() };
    const byRoom = library.readyCache.rooms;
    if (!byRoom.has(this.room) || byRoom.get(this.room).selection !== selection)
      byRoom.set(this.room, { selection });
    return (byRoom.get(this.room)[filter] ??= this.pool(
      timeline,
      completeOnly,
    ).length);
  }
  readyTrack(key, item, pool) {
    const { room } = this;
    return (
      room.cards.overrides[key] ??
      (pool || (item?.alternates && room.settings.gameSources)
        ? selectedTrack(item, pool ?? poolFor(room))
        : item?.track) ??
      room.cards.matches[key]?.match ??
      (room.demo &&
      !room.cards.matches[key] &&
      [90001, 90002, 90004, 90006].includes(item?.number)
        ? room.cards.source(key)
        : undefined)
    );
  }
  // Use the top review suggestion for this game only. Never save it as an
  // approval or fall back to a live search for a missing recording.
  completeTrack(key, item = this.room.library.items.get(key), pool) {
    const { cards, library } = this.room;
    const entry = cards.matches[key];
    const track =
      this.readyTrack(key, item, pool) ??
      (!entry?.error && entry?.options?.[0]);
    if (!hasTrackDetails(track) || !library.hasYear(key)) return;
    const source = cards.source(key);
    if (source && !hasTrackDetails(source)) return;
    if (track.performer && !hasText(track.performer)) return;
    return track;
  }
  pool(
    timeline = dated(this.rules.style),
    completeOnly = this.rules.completeOnly,
  ) {
    const { room } = this;
    const eligible = [],
      seen = new Set();
    const pool = poolFor(room);
    for (const [key, item] of room.library.items) {
      if (this.tools?.held(key)) continue;
      if (!accepts(pool, item)) continue;
      const track = completeOnly
        ? this.completeTrack(key, item, pool)
        : this.readyTrack(key, item, pool);
      if (!track) continue;
      if (
        !completeOnly &&
        (!hasTrackDetails(track) || (timeline && !room.library.hasYear(key)))
      )
        continue;
      if (pool.lists.length) {
        const id = identity(track);
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
      }
      eligible.push({ code: item.code, track });
    }
    return eligible;
  }
  async draw(user) {
    const { room } = this;
    if (this.session?.mode === "selectors") return this.session.draw(user);
    const eligible = this.pool().filter(
      ({ code }) =>
        this.tools.eligible(code.key) &&
        (!this.session || this.session.eligible(code.key)) &&
        (!this.paidReplacement || code.key !== room.card.key),
    );
    check(
      eligible.length,
      this.paidReplacement
        ? "No other matched cards are available. Scan a different card."
        : this.rules.completeOnly || this.rules.style === "timeline"
          ? "No ready cards. Match songs and years in Card library first."
          : "No ready cards. Match songs in Card library first.",
      409,
    );
    let pool = eligible.filter((x) => !this.drawn.has(x.code.key));
    if (!pool.length) {
      this.drawn.clear();
      pool = eligible.filter(
        (x) => eligible.length === 1 || x.code.key !== room.card?.key,
      );
    }
    let stale = false;
    for (let tries = 0; pool.length && tries < 3; tries++) {
      const [{ code, track: expected }] = pool.splice(
        randomInt(pool.length),
        1,
      );
      const { track } = await room.match(expected, "cards").catch((error) => {
        if (!expected.playlist || error.status !== 409) throw error;
        stale = true;
        return {};
      });
      if (track && (!this.rules.completeOnly || hasTrackDetails(track)))
        return room.playCard(code, track, expected, user);
    }
    check(
      false,
      stale
        ? "The playlist changed. Ask the host to sync Roon playlists again."
        : "The saved recordings were unavailable. Try another draw or check Card library.",
      409,
    );
  }
  scores() {
    if (this.session)
      return [...this.session.points].map(([team, count]) => ({ team, count }));
    return [...this.records].map(([team, rows]) => ({
      team,
      count: rows.length,
      ...(this.rules.tokens && !this.rules.physical
        ? { tokens: this.balances.get(team) }
        : {}),
      cards:
        this.rules.style === "timeline"
          ? rows
              .slice()
              .sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity))
          : undefined,
    }));
  }
  get paidReplacement() {
    return this.replacing && this.room.card.turn.paid;
  }
  canSpend(team, cost = 1) {
    return (
      this.rules.physical ||
      !this.rules.tokens ||
      this.balances.get(team) >= cost
    );
  }
  spend(team, cost = 1) {
    if (!this.rules.tokens || this.rules.physical) return;
    check(this.canSpend(team, cost), "Your team needs more tokens.", 409);
    this.balances.set(team, this.balances.get(team) - cost);
  }
  canRedraw(user) {
    const { card, settings } = this.room;
    if (
      !this.live ||
      this.rules.redraw === false ||
      !this.canSpend(card.team) ||
      card.turn.joker ||
      card.turn.wager ||
      card.turn.buzz ||
      card.turn.attempt ||
      card.turn.challenge ||
      card.turn.released ||
      (!user.host && settings.guestScans === false)
    )
      return false;
    if (this.isWatching(user)) return false;
    if (this.rules.pass || this.sharedBuzz)
      return user.host || card.turn.scanner === user;
    return (
      user.host ||
      (this.buzzGame && card.turn.contenders.has(this.team(user))) ||
      !this.room.game.teams.length ||
      (!!card.team && this.team(user) === card.team)
    );
  }
  opponent(user) {
    const mine = this.team(user);
    return !!(
      this.rules.reveal === "opponents" &&
      mine &&
      this.room.card?.team &&
      mine !== this.room.card.team
    );
  }
  onTurn(user) {
    const { card } = this.room;
    const mine = this.team(user);
    if (this.rules.pass || !card.team) return card.turn.scanner === user;
    if (mine) return mine === card.team;
    // The scanner stands in for a team playing at the table without a phone.
    return (
      card.turn.scanner === user &&
      ![...this.room.players.keys()].some(
        (phone) => this.team(phone) === card.team,
      )
    );
  }
  canFlipForAll(user) {
    return (
      this.classicPeek &&
      this.live &&
      this.room.card.turn.voters.has(user) &&
      this.onTurn(user)
    );
  }
  reveal(user) {
    const { card } = this.room;
    const turn = card.turn;
    check(!this.isWatching(user), "Spectators cannot flip a card.", 403);
    const peek = this.opponent(user);
    check(this.live && !turn.discarding, "This turn is over.", 409);
    if (this.classicPeek) {
      // Private peeks never change the room. One on-turn tap locks all
      // guesses before the pause request can publish a playback update.
      if (peek) return this.answer();
      check(this.canFlipForAll(user), "Wait for the active team to flip.", 403);
      if (!turn.released) {
        turn.tapped.add(user);
        turn.released = true;
        this.room.clock.pauseForFlip();
        this.room.changed();
      }
      return { tapped: true };
    }
    check(
      peek || (turn.voters ? turn.voters.has(user) : !this.protected),
      "Wait for the shared reveal.",
      403,
    );
    // Lock the guess synchronously, including on private peeks. Only a
    // player on turn can interrupt playback with a flip.
    if ((!turn.voters || turn.voters.has(user)) && !turn.tapped.has(user)) {
      turn.tapped.add(user);
      if (!peek && this.onTurn(user)) this.room.clock.pauseForFlip();
      // A playing host gives approval with the same tap as their vote.
      // A spectator host can still release the card once everyone is ready.
      if (user.host) turn.hostApproved = true;
      if (
        turn.voters?.size === turn.tapped.size &&
        (this.rules.reveal !== "together" || turn.hostApproved)
      )
        turn.released = true;
      this.room.changed();
    }
    if (turn.voters && !peek) return { tapped: true };
    return this.answer(true);
  }
  view(user, screen = false) {
    const { room } = this;
    const { card } = room;
    const turn = card?.turn;
    const mine = screen ? undefined : this.team(user);
    const tapped = !!turn?.tapped.has(user);
    const playing = !!turn?.voters?.has(user);
    const watching = this.isWatching(user);
    const single = this.sharedBuzz;
    const sharedPhone = single && turn?.scanner === user;
    const contest = turn?.contest;
    const show =
      turn?.released &&
      turn.result !== "redraw" &&
      (!turn.result ||
        !this.rules.pass ||
        screen ||
        this.awaitingPass ||
        this.winner);
    const dj = this.live ? card.dj : this.scanDj;
    const board = {
      session: this.session?.view(user, screen),
      tools: this.tools.view(user, screen),
      songNumber: this.songNumber,
      challenge: challengeView(this, user, screen),
      gap: this.replacing ? undefined : turn?.gap,
      gapIndex: this.replacing ? undefined : turn?.gapIndex,
      joker: turn?.joker,
      songCheck: turn?.songCheck,
      inserted: this.insertion(),
      dj,
      nextDj:
        this.live || this.replacing
          ? (this.overrideDj ?? this.afterDj(card.dj))
          : this.afterDj(dj),
      redraws: turn?.redraws,
      scores: this.scores(),
      winner: this.winner,
      released: !!turn?.released,
      result: turn?.result,
      awarded: turn?.awarded,
      buzz: turn?.buzz,
      contest: contest
        ? {
            phase: contest.phase,
            seconds: contest.seconds,
            remainingMs:
              contest.phase === "answer"
                ? Math.max(0, contest.until - Date.now())
                : 0,
            voted: contest.votes.size,
            total: contest.electorate.size,
            ...(contest.phase === "vote"
              ? {
                  waiting: [...contest.electorate].filter(
                    (team) => !contest.votes.has(team),
                  ),
                }
              : {}),
            ...(contest.phase === "tie" ? { yes: contest.yes } : {}),
            ...(!screen
              ? {
                  own: contest.phone === user,
                  canDecide: this.canDecide(user, turn),
                  verdictDelayMs:
                    checkingAnswer(contest) && contest.verdictAfter
                      ? Math.max(0, contest.verdictAfter - Date.now())
                      : undefined,
                  canVote:
                    contest.phase === "vote" &&
                    contest.electorate.has(mine) &&
                    !contest.votes.has(mine),
                }
              : {}),
          }
        : undefined,
      out: turn?.out ?? [],
      answer:
        show ||
        (!screen && contest?.phase === "private" && contest.phone === user)
          ? this.answer(true)
          : undefined,
    };
    if (screen)
      return {
        ...board,
        scores: board.scores.map(({ cards, ...score }) => score),
        ...(this.rules.style === "timeline"
          ? {
              timelineYears: years(
                this.records.get(
                  turn?.awarded || (this.live ? card.team : room.nextTeam),
                ) ?? [],
              ),
            }
          : {}),
        ...(this.live && turn.voters && !turn.released && !this.classicPeek
          ? { phones: { ready: turn.tapped.size, total: turn.voters.size } }
          : {}),
      };
    const participant = this.rules.pass
      ? turn?.scanner === user || user.host
      : (mine && mine === card?.team) ||
        (user.host && !mine) ||
        (!room.game.teams.length && room.settings.guestScans !== false);
    const canCheck =
      this.live &&
      !watching &&
      (user.host ||
        (this.rules.pass ? turn.scanner === user : mine === card.team));
    const canAnswer = !!(
      !watching &&
      this.live &&
      !turn.released &&
      !turn.challenge &&
      !tapped &&
      (!turn.voters || playing) &&
      !this.buzzGame &&
      participant
    );
    return {
      ...board,
      mine,
      watching,
      missingStarters: this.missingStarters,
      joined:
        this.buzzGame && !single ? [...this.buzzerTeams(user)] : undefined,
      readyCards:
        !this.live || !this.rules.guard ? this.readyCount() : undefined,
      completeCards: user.host ? this.readyCount(true) : undefined,
      waitingTeams:
        this.live && turn.voters && !turn.released && !this.classicPeek
          ? [
              ...new Set(
                [...turn.voters]
                  .filter((p) => !turn.tapped.has(p))
                  .map((p) => this.team(p))
                  .filter(Boolean),
              ),
            ]
          : undefined,
      canCorrect: !!(user.host && this.canCorrect),
      needsTeam: !!(
        room.game.teams.length &&
        !this.rules.pass &&
        !single &&
        !this.session?.rules.shared &&
        !this.seats.has(user) &&
        !this.live &&
        !this.replacing &&
        !this.winner
      ),
      canBuzz: !!(
        this.live &&
        this.buzzGame &&
        !turn.buzz &&
        (single
          ? sharedPhone
          : turn.contenders?.has(mine) && !turn.out.includes(mine))
      ),
      canRelease: !!(
        canCheck &&
        !turn.released &&
        this.rules.style === "timeline" &&
        (turn.gap || turn.joker) &&
        !isOpen(turn)
      ),
      canCheckSong: canCheck && turn.songCheck === "pending",
      canJoker: !!(
        canAnswer &&
        this.rules.tokens &&
        !this.rules.trade &&
        !turn.joker &&
        this.canSpend(card.team, jokerCost)
      ),
      handoff: this.awaitingPass
        ? user.host || turn.scanner === user
          ? "ready"
          : "waiting"
        : undefined,
      tapped,
      canFlipForAll: !turn?.released && this.canFlipForAll(user),
      peek:
        (this.live || !!show) &&
        !(this.classicPeek && turn.released) &&
        this.opponent(user),
      readiness:
        this.live && turn.voters && !turn.released && !this.classicPeek
          ? { ready: turn.tapped.size, total: turn.voters.size, playing }
          : undefined,
      canDeal: this.canDeal(user),
      canRedraw: this.canRedraw(user),
      canJoin:
        (!this.live && !this.replacing) ||
        (!this.rules.guard && !this.protected),
      canAnswer,
      letters: this.replacing ? undefined : turn?.letters,
      attempt: turn?.attempt,
      gapVersion: turn?.gapVersion ?? 0,
      guess:
        turn && !this.replacing && (participant || turn.released)
          ? turn.guess
          : undefined,
    };
  }
  checkRound(body) {
    check(
      this.room.settings.mode === "cards" &&
        !this.room.scanning &&
        this.live &&
        body.round === this.room.card.round,
      "This turn has changed.",
      409,
    );
  }
  answer(includeYear = false) {
    const { card } = this.room;
    const date =
      includeYear &&
      this.rules.style !== "classic" &&
      (card.turn.scoredDate ?? this.room.library.date(card.key));
    return {
      title: card.answer,
      artist: card.artist,
      ...(date ? { year: date.year, verified: !!date.verified } : {}),
    };
  }
  insertion() {
    const turn = this.room.card?.turn;
    if (
      !turn?.entry ||
      !turn.gap ||
      !turn.awarded ||
      !this.records.has(turn.awarded)
    )
      return;
    const sorted = this.records
      .get(turn.awarded)
      .filter((row) => row.year)
      .sort((a, b) => a.year - b.year);
    const index = sorted.indexOf(turn.entry);
    if (index < 0) return;
    return {
      index,
      before: sorted[index - 1]?.year ?? null,
      after: sorted[index + 1]?.year ?? null,
    };
  }
  get canCorrect() {
    const { card } = this.room;
    return (
      this.rules.style === "timeline" &&
      card?.turn.gap &&
      card.turn.scoredDate &&
      this.records.has(card.team) &&
      !card.turn.corrected &&
      (!card.turn.awarded || this.records.has(card.turn.awarded)) &&
      (["won", "missed", "stolen"].includes(card.turn.result) ||
        (card.turn.challenge && !card.turn.result))
    );
  }
  correctYear(value) {
    const { card } = this.room;
    const turn = card.turn,
      date = year(value);
    check(
      this.canCorrect && date !== turn.scoredDate.year,
      "Choose a different year for the last placement.",
      409,
    );
    if (date !== this.room.sources.date(card.key)?.year)
      this.tools.flag("year", card.key, "Timeline year corrected", date);
    const wasWinner = !!this.winner;
    const needsPass = turn.awaitingPass || wasWinner || !turn.result;
    if (turn.awarded) {
      const list = this.records.get(turn.awarded);
      const at = list.indexOf(turn.entry);
      check(at >= 0, "The score has changed.", 409);
      list.splice(at, 1);
    }
    turn.corrected = true;
    turn.scoredDate = { year: date, verified: true };
    turn.awarded = undefined;
    turn.entry = undefined;
    turn.result = this.placementResult(date);
    if (turn.result === "won") this.award(card.team, date);
    this.winner = [...this.records].find(
      ([, rows]) => rows.length >= this.rules.target,
    )?.[0];
    this.tools.coop();
    turn.awaitingPass = !!(
      this.rules.pass &&
      turn.result &&
      needsPass &&
      !this.winner
    );
  }
  award(team, date) {
    const turn = this.room.card.turn,
      list = this.records.get(team);
    turn.entry = { ...this.answer(), year: date ?? null };
    list.push(turn.entry);
    if (list.length >= this.rules.target) this.winner = team;
    turn.awarded = team;
  }
  placementResult(date) {
    const { turn, team } = this.room.card;
    if (turn.joker)
      Object.assign(turn, jokerPlacement(this.records.get(team), date));
    // The original placement has priority even when rival gaps also fit.
    if (fits(turn.gap, date)) return "won";
    if (winners(turn, date).some((c) => this.records.has(c.team)))
      return undefined;
    return "missed";
  }
  async scorePlacement(date) {
    const result = this.placementResult(date);
    if (date !== this.room.sources.date(this.room.card.key)?.year)
      this.tools.flag(
        "year",
        this.room.card.key,
        "Timeline year supplied at the table",
        date,
      );
    if (!result) {
      // The song is revealed. Keep the deal locked until the host taps a
      // valid rival, even if a different phone submitted the placement.
      const { room } = this;
      const saved = room.library.date(room.card.key);
      room.card.turn.scoredDate = {
        year: date,
        verified: date !== saved?.year || !!saved.verified,
      };
      await room.clock.pauseForFlip();
      return;
    }
    await this.finish(
      result,
      result === "won" ? this.room.card.team : undefined,
      date,
    );
  }
  async finish(result, team, date) {
    const { card, clock } = this.room;
    const turn = card.turn;
    if (date && turn.scoredDate?.year !== date) {
      const saved = this.room.library.date(card.key);
      turn.scoredDate = {
        year: date,
        verified: date !== saved?.year || !!saved?.verified,
      };
    }
    if (team) this.award(team, date);
    turn.result = result;
    this.tools.coop();
    clearTimeout(turn.contest?.timer);
    clearTimeout(turn.challenge?.timer);
    turn.contest = undefined;
    // Auto-scoring finishes on reveal. Keep the answer up until the
    // shared phone is covered for the next player.
    turn.awaitingPass = !!(
      this.rules.pass &&
      (turn.gap || turn.songCheck) &&
      (result === "won" || result === "missed" || result === "stolen") &&
      !this.winner
    );
    turn.buzz = undefined;
    clock.stop();
    await clock.pauseForFlip();
    // A very fast flip may precede the matching Roon playback event.
    if (!clock.pauseRequested) clock.close();
  }
  async act(user, action, body) {
    const { room } = this;
    const { card } = room;
    check(
      room.settings.mode === "cards" && !room.scanning,
      "Wait until the card player is ready.",
      409,
    );
    if (action === "table-tool" || action === "move") {
      if (action === "move") check(this.session, "Choose a game first.");
      const result = await (action === "move" ? this.session : this.tools).act(
        user,
        body,
      );
      room.changed();
      return result ?? { ok: true };
    }
    check(
      !this.session || ["join-team", "rematch"].includes(action),
      "Use the current game controls.",
      409,
    );
    if (action === "correct-year") {
      host(user);
      check(
        card && card.round === body.round && this.canCorrect,
        "That score can no longer be changed.",
        409,
      );
      this.correctYear(body.year);
      room.changed();
      return { ok: true };
    }
    if (action === "rematch") {
      host(user);
      check(
        this.winner && card?.round === body.round && card.turn.result,
        "The game has changed.",
        409,
      );
      if (body.deal)
        check(
          this.rules.style === "timeline" &&
            !this.rules.paper &&
            this.pool().length > this.records.size,
          "Choose printed starters or match more songs.",
          409,
        );
      const { seats, watchers } = this;
      room.clock?.close();
      room.clock = null;
      room.card = null;
      room.overrideTeam = undefined;
      this.overrideDj = undefined;
      room.revision++;
      room.slots.fill(undefined);
      this.configure(room.game, [], true);
      this.seats = seats;
      this.watchers = watchers;
      if (body.deal) return this.act(user, "deal-starters", {});
      room.changed();
      return { ok: true };
    }
    if (action === "deal-starters") {
      host(user);
      check(
        !room.card && this.rules.style === "timeline" && !this.rules.paper,
        "Deal starters before the first turn.",
        409,
      );
      if (this.rules.piles || this.rules.coop) {
        const assigned = new Set(),
          pending = [];
        for (const [team, rows] of this.records) {
          const pool = this.tools
            .datedPool(team)
            .filter((x) => !assigned.has(x.code.key));
          check(
            pool.length,
            "Match more dated cards for " +
              (this.tools.pile(team) ?? team) +
              ".",
            409,
          );
          const chosen = pool[randomInt(pool.length)];
          assigned.add(chosen.code.key);
          pending.push([rows, this.tools.face(chosen)]);
          if (this.rules.coop) break;
        }
        for (const [rows, row] of pending) rows[0] = { starter: true, ...row };
        for (const key of assigned) this.drawn.add(key);
        room.changed();
        return { ok: true };
      }
      const pool = this.pool().filter((x) => !this.drawn.has(x.code.key));
      check(
        pool.length > this.records.size,
        "Match more songs and years before dealing.",
        409,
      );
      for (const rows of this.records.values()) {
        const [{ code, track }] = pool.splice(randomInt(pool.length), 1);
        const source = room.cards.source(code.key);
        const shown = this.rules.completeOnly
          ? cardAnswer(track, source)
          : (source ?? track);
        rows[0] = {
          starter: true,
          year: room.library.date(code.key).year,
          title: shown.title,
          artist: shown.artist,
        };
        this.drawn.add(code.key);
      }
      room.changed();
      return { ok: true };
    }
    if (action === "join-team") {
      check(
        this.view(user).canJoin && body.round === card?.round,
        "Choose your team between turns.",
        409,
      );
      check(
        body.team === "" || room.game.teams.includes(body.team),
        "Choose a team.",
      );
      check(
        !this.sharedBuzz && !this.session?.rules.shared,
        "The table shares one phone.",
        409,
      );
      if (!body.team && body.watch && !user.host) this.watchers.add(user);
      else this.watchers.delete(user);
      this.seats.set(user, body.team);
      room.changed();
      return { ok: true };
    }
    check(
      !this.isWatching(user),
      "Watch only is read-only. Choose a team or Help scan.",
      403,
    );
    if (action === "handoff") {
      check(
        this.awaitingPass && body.round === card.round,
        "This turn has changed.",
        409,
      );
      check(
        user.host || card.turn.scanner === user,
        "Only the scanner or host can pass the phone.",
        403,
      );
      card.turn.awaitingPass = false;
      room.changed();
      return { ok: true };
    }
    this.checkRound(body);
    const turn = card.turn;
    const rules = this.rules;
    switch (action) {
      case "redraw": {
        check(
          this.canRedraw(user),
          "Only the team on turn or the host can buy a redraw before the reveal.",
          403,
        );
        const { clock } = room;
        const status = room.player.status();
        check(
          clock.confirmed &&
            !clock.pending &&
            clock.matches(status) &&
            ["playing", "paused"].includes(status.state),
          "Wait for the current card to be ready.",
          409,
        );
        // Keep this turn intact if the pause fails. No replacement can
        // consume a token until this recording has accepted the command.
        if (status.state === "playing") {
          turn.discarding = true;
          try {
            await clock.pause();
          } finally {
            turn.discarding = false;
          }
          check(
            !clock.issue && clock.current,
            "Couldn’t stop the card. Keep your token and check the zone.",
            409,
          );
        }
        this.tools.cost(card.team, 1, "Redraw");
        clock.close();
        turn.redraws++;
        turn.paid = true;
        turn.result = "redraw";
        break;
      }
      case "guess": {
        check(
          this.view(user).canAnswer,
          "Only the active team can submit a guess.",
          403,
        );
        check(!turn.guess, "Your team has already locked an answer.", 409);
        const guess = plain(body.guess, 120);
        check(guess, "Enter your team’s answer.");
        turn.guess = guess;
        break;
      }
      case "joker": {
        check(
          this.view(user).canJoker,
          "The active team needs three tokens and an unlocked placement.",
          403,
        );
        check(
          body.gapVersion === (turn.gapVersion ?? 0),
          "The placement has changed.",
          409,
        );
        this.tools.cost(card.team, jokerCost, "Joker");
        turn.joker = true;
        turn.gap = undefined;
        turn.gapIndex = undefined;
        break;
      }
      case "place": {
        check(
          rules.style === "timeline" &&
            !turn.joker &&
            this.view(user).canAnswer,
          "Only the active team can place this card.",
          403,
        );
        check(
          !turn.gap ||
            (body.change === true && body.gapVersion === turn.gapVersion),
          "Your team already locked a placement.",
          409,
        );
        const { gap, index } = placement(
          this.records.get(card.team),
          body,
          rules.paper,
        );
        turn.gap = gap;
        turn.gapIndex = index;
        turn.gapVersion = (turn.gapVersion ?? 0) + 1;
        if (rules.challenges) openChallenges(room);
        break;
      }
      case "challenge": {
        reserve(this, user, body);
        break;
      }
      case "award-steal": {
        host(user);
        const date = turn.scoredDate?.year;
        check(
          turn.challenge &&
            turn.released &&
            date &&
            date === body.year &&
            !fits(turn.gap, date) &&
            winners(turn, date).some(
              (c) => c.team === body.team && this.records.has(c.team),
            ),
          "Choose a successful challenger for this year.",
          409,
        );
        await this.finish("stolen", body.team, date);
        break;
      }
      case "letter": {
        check(
          rules.letters && this.view(user).canAnswer,
          "A letter isn’t available for this team.",
          403,
        );
        const field = body.field;
        check(
          ["title", "artist"].includes(field) && !turn.letters[field],
          "Choose an unused hint.",
          409,
        );
        const letter = this.answer()[field].match(/[\p{L}\p{N}]/u)?.[0];
        check(letter, "No hint available.");
        turn.letters[field] = letter;
        break;
      }
      case "release":
        check(
          !isOpen(turn),
          "Wait for the ten-second challenge window to close.",
          409,
        );
        check(
          !rules.challenges || turn.challenge || turn.joker,
          "Place the card before revealing.",
          409,
        );
        if (!this.view(user).canRelease) host(user);
        check(!turn.buzz, "Finish the current answer first.", 409);
        check(!turn.released, "Already revealed.", 409);
        check(
          rules.style !== "timeline" || rules.paper || turn.gap || turn.joker,
          "Choose a gap before revealing.",
          409,
        );
        check(
          !turn.voters ||
            (this.rules.reveal === "together" &&
              turn.voters.size === turn.tapped.size),
          "Every playing phone must tap to reveal first.",
          409,
        );
        turn.released = true;
        if (this.buzzGame) {
          // A host can end a failed start without a buzz or an award. If
          // Roon has moved on, leave the new song alone and still unlock play.
          if (room.clock.recovery(room.player.status()) === "pause")
            await room.clock.control("pause");
          await this.finish("missed");
        } else if (rules.tokens) {
          turn.songCheck = "pending";
          await room.clock.pauseForFlip();
        } else if (rules.style === "timeline") {
          const date = turn.gap && room.library.date(card.key);
          if (date) await this.scorePlacement(date.year);
          else room.clock.pauseForFlip();
        }
        break;
      case "check-song": {
        check(
          turn.songCheck === "pending" && rules.tokens && turn.released,
          "This song is not awaiting a check.",
          409,
        );
        check(
          this.view(user).canCheckSong,
          "Only the active team or host can check the song.",
          403,
        );
        check(
          typeof body.correct === "boolean",
          "Choose Incorrect or Correct.",
        );
        this.tools.verdict(body.correct && turn.betCall !== "missed");
        // The verdict concerns title and artist only. A placement scores
        // independently, even when a rival steals or the year is corrected.
        const date = room.library.date(card.key);
        if (date && (turn.gap || turn.joker))
          await this.scorePlacement(date.year);
        break;
      }
      case "end-turn":
        host(user);
        check(
          !rules.tokens || body.redraw !== true,
          "Redraws cost one team token.",
          409,
        );
        check(
          turn.songCheck !== "pending",
          "Check the artist and title first.",
          409,
        );
        check(
          !turn.buzz && !turn.attempt,
          "The first buzz locks redraws for this song.",
          409,
        );
        check(
          !turn.challenge || (body.redraw !== true && !turn.scoredDate),
          "Finish the challenge before ending the turn.",
          409,
        );
        if (body.redraw === true) await this.finish("redraw");
        else if (rules.style === "timeline") {
          check(turn.released, "Reveal before scoring.", 409);
          if (turn.gap || turn.joker) {
            // Only undated cards need input after the shared reveal.
            await this.scorePlacement(
              room.library.date(card.key)?.year ?? year(body.year),
            );
            break;
          }
          check(typeof body.won === "boolean", "Choose Won or Missed.");
          const date =
            body.year == null
              ? room.library.date(card.key)?.year
              : year(body.year);
          if (body.won) check(date, "Enter the printed year for this card.");
          await this.finish(
            body.won ? "won" : "missed",
            body.won ? card.team : undefined,
            date,
          );
        } else {
          check(!this.buzzGame, "Reveal to close the buzzer round.", 409);
          await this.finish("ended");
        }
        break;
      default:
        return this.contest(user, action, body);
    }
    room.changed();
    return { ok: true };
  }
  checkBuzz(turn) {
    const contest = turn.contest;
    clearTimeout(contest.timer);
    // Reveal to all clients in the same snapshot. Scoring still requires
    // the verdict and, on a shared phone, the winning team.
    if (oneBuzzPerSong(this.rules)) turn.released = true;
    contest.phase = turn.released ? "check" : "private";
  }
  async missBuzz() {
    const { room } = this;
    const { clock, card } = room;
    const turn = card.turn;
    // A public check ends the song. A timeout leaves the answer hidden,
    // even with One buzz per song enabled.
    if (turn.released) return this.finish("missed");
    clearTimeout(turn.contest.timer);
    if (!this.sharedBuzz) turn.out.push(turn.buzz);
    turn.attempt++;
    turn.buzz = undefined;
    turn.contest = undefined;
    if (turn.out.length >= turn.contenders.size) {
      turn.released = true;
      await this.finish("missed");
      return;
    }
    const status = room.player.status();
    try {
      // Only resume the held recording on its original output.
      if (clock.matches(status) && status.state === "paused")
        await clock.control("play");
    } finally {
      clock.sync();
      room.changed();
    }
  }
  async contest(user, action, body) {
    const { room } = this;
    const { card, clock } = room;
    const turn = card.turn;
    const mine = this.team(user);
    check(this.buzzGame, "Buzzer mode is not active.", 409);
    check(body.attempt === turn.attempt, "That chance has passed.", 409);
    if (action === "void-song") {
      host(user);
      check(
        turn.contest && turn.contest.phase === body.phase,
        "That answer has changed.",
        409,
      );
      await this.finish("void");
      room.changed();
      return { ok: true };
    }
    if (action === "buzz") {
      check(
        this.sharedBuzz
          ? turn.scanner === user
          : mine && turn.contenders.has(mine) && !turn.out.includes(mine),
        "Your team cannot buzz this round.",
        403,
      );
      check(
        turn.contenders.size > 1,
        "Two teams need to join before the song starts.",
        409,
      );
      const status = room.player.status();
      check(
        !turn.buzz &&
          !clock.pending &&
          clock.matches(status) &&
          status.state === "playing" &&
          clock.confirmed &&
          (!clock.seconds || clock.remaining() > 0),
        "Buzz when the song is playing.",
        409,
      );
      // First press reserves both the team and the phone before any I/O.
      turn.buzz = this.sharedBuzz ? "Table" : mine;
      clock.stop();
      await clock.pause();
      if (clock.issue || !clock.current) {
        turn.buzz = undefined;
        clock.sync();
        room.changed();
        check(false, "Roon could not hold this song. Try buzzing again.", 409);
      }
      const seconds = this.rules.answerSeconds ?? 10;
      const contest = (turn.contest = {
        phone: user,
        phase: "answer",
        seconds,
        until: Date.now() + seconds * 1000,
        electorate: new Set([...turn.contenders].filter((t) => t !== mine)),
        votes: new Map(),
        yes: 0,
      });
      // Expiry only asks for confirmation. No timer callback controls audio.
      contest.timer = setTimeout(() => {
        if (
          room.card !== card ||
          turn.contest !== contest ||
          contest.phase !== "answer"
        )
          return;
        contest.phase = "confirm";
        room.changed();
      }, seconds * 1000).unref();
    } else {
      const c = turn.contest;
      check(c && turn.buzz, "Nobody has buzzed yet.", 409);
      if (c.phase === "answer" && Date.now() >= c.until) {
        c.phase = "confirm";
        room.changed();
      }
      if (["judge", "assign-buzz"].includes(action)) {
        check(
          c.phone === user,
          "Only the phone that buzzed can check this answer.",
          403,
        );
      }
      if (action === "judge") {
        check(
          c.phase === "answer",
          "Confirm whether you answered on time.",
          409,
        );
        this.checkBuzz(turn);
      } else if (action === "timely") {
        check(
          c.phase === "confirm" && typeof body.onTime === "boolean",
          "Answer time has not expired.",
          409,
        );
        check(
          this.canDecide(user, turn),
          "Only playing phones can confirm the time.",
          403,
        );
        if (body.onTime) {
          // Yes and Correct occupy the same spot. Block a second tap on
          // every phone, including another player confirming at the same time.
          c.verdictAfter = Date.now() + 1000;
          this.checkBuzz(turn);
        } else await this.missBuzz();
      } else if (action === "verdict") {
        check(
          checkingAnswer(c) && typeof body.correct === "boolean",
          "Flip the card to check the answer first.",
          409,
        );
        check(
          this.canDecide(user, turn),
          "This phone cannot judge the answer.",
          403,
        );
        check(
          !c.verdictAfter || Date.now() >= c.verdictAfter,
          "Check the answer before marking it.",
          409,
        );
        if (body.correct) {
          // A correct claim also makes a private check public.
          turn.released = true;
          if (this.sharedBuzz) c.phase = "assign";
          else if (this.rules.voting === false)
            await this.finish("won", turn.buzz);
          else c.phase = "vote";
        } else await this.missBuzz();
      } else if (action === "assign-buzz") {
        check(
          this.sharedBuzz &&
            c.phase === "assign" &&
            turn.contenders.has(body.team),
          "Choose the team that buzzed.",
          409,
        );
        await this.finish("won", body.team);
      } else if (action === "vote") {
        check(
          c.phase === "vote" && typeof body.correct === "boolean",
          "There is no open vote.",
          409,
        );
        check(c.electorate.has(mine), "Only the other teams can vote.", 403);
        check(!c.votes.has(mine), "This team already voted.", 409);
        c.votes.set(mine, body.correct);
        if (body.correct) c.yes++;
        if (c.votes.size === c.electorate.size) {
          const margin = c.yes * 2 - c.votes.size;
          if (!margin) c.phase = "tie";
          else
            await this.finish(
              margin > 0 ? "won" : "missed",
              margin > 0 ? turn.buzz : undefined,
            );
        }
      } else {
        host(user);
        check(
          action === "tie" &&
            c.phase === "tie" &&
            typeof body.correct === "boolean",
          "Only a tied vote needs the host.",
          409,
        );
        await this.finish(
          body.correct ? "won" : "missed",
          body.correct ? turn.buzz : undefined,
        );
      }
    }
    room.changed();
    return { ok: true };
  }
}
