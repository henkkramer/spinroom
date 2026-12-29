import { accepts, gameSources, poolFor } from "./selection.mjs";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { check, plain, Problem } from "./util.mjs";
import {
  pickTrack,
  searchTerms,
  displayTrack,
  reviewTrack,
  cardAnswer,
} from "./cards.mjs";
import { Library, defaultDecks, demoDecks } from "./library.mjs";
import { demoRequests } from "./demo.mjs";
import { CardClock, gameSettings, settingsFor, nextTeam } from "./game.mjs";
import { Audition } from "./audition.mjs";
import { clockScores } from "./clock-scores.mjs";
import { Table, tableActions, hasTrackDetails } from "./table.mjs";

const hostRequired = (user) =>
  check(user.host, "Unlock host controls first.", 403);
const publicTrack = ({ title, artist }) => ({ title, artist });
const expiry = 120000;
const searchSlots = 16;
const cardSlot = searchSlots;
const incomplete = "This card isn’t complete. Scan another card.";

// One active browse operation per Core. A short backlog absorbs concurrent guest taps.
class Lane {
  tail = Promise.resolve();
  size = 0;
  async run(work) {
    check(this.size < 5, "Roon is busy. Try again in a moment.", 429);
    const expires = Date.now() + 6500;
    this.size++;
    const result = this.tail.then(() => {
      check(
        Date.now() < expires,
        "The request expired before reaching Roon. Please retry.",
        503,
      );
      return work();
    });
    this.tail = result.catch(() => {});
    try {
      return await result;
    } finally {
      this.size--;
    }
  }
}

export class Room extends EventEmitter {
  lane = new Lane();
  players = new Map();
  slots = Array(searchSlots + 1);
  cursor = 0;
  revision = 0;
  mappingVersion = 0;
  constructor({ store, player, cards, demo = false, decks, home }) {
    super();
    Object.assign(this, { store, player, cards, demo });
    this.settings = store.read("room", {
      id: demo ? "lounge" : "",
      mode: "party",
    });
    // Preserve the saved difficulty. Historical runs keep the seconds they actually used.
    for (const saved of [
      this.settings.game,
      this.settings.gameDefaults?.clock,
    ]) {
      const r = saved?.rules;
      if (r?.style === "clock" && !r.clockLevels) {
        r.bonus = { 1: 3, 3: 5, 5: 8 }[r.bonus] ?? 5;
        r.clockLevels = 2;
      }
    }
    // Keep the existing persisted choice as the room default on upgrade.
    // A temporary choice lives only in this running room.
    this.profile = this.settings.profile || "";
    this.mappingCount = Object.keys(cards.overrides).length;
    this.home = home;
    if (home) {
      this.lane = home.lane;
      this.profile = home.profile;
    }
    this.library =
      home?.library ??
      new Library(this, decks ?? (demo ? demoDecks : defaultDecks));
    this.table = new Table(this);
    this.audition = new Audition(this);
    this.open = demo;
    this.requests = demo ? [...demoRequests] : [];
    this.player.setQueueVisible?.(this.settings.mode === "party");
    this.player.selectZone(this.settings.id);
    this.player.on("change", () => {
      this.audition.sync();
      this.clock?.sync();
      this.changed();
    });
  }
  get sources() {
    return this.library;
  }
  get game() {
    return settingsFor(this.settings);
  }
  // Tabs sharing a session count as one phone. Track only live game streams,
  // independently for the home room and private listening sessions.
  connectPlayer(user) {
    this.players.set(user, (this.players.get(user) ?? 0) + 1);
    const refresh = () => {
      if (this.table?.session || (this.table?.buzzGame && !this.table.live))
        queueMicrotask(() => this.changed());
    };
    if (this.players.get(user) === 1) refresh();
    return () => {
      const count = this.players.get(user);
      if (count > 1) this.players.set(user, count - 1);
      else {
        this.players.delete(user);
        refresh();
      }
    };
  }
  get nextTeam() {
    if (this.table?.session?.mode === "stack")
      return this.table.session.current;
    if (this.table?.replacing) return this.card.team;
    return this.overrideTeam ?? nextTeam(this.game, this.card?.team);
  }
  changed() {
    this.emit("change");
  }
  snapshot(user, screen = false) {
    const status = this.player.status();
    const { zones, now, upNext, canNext, state, paired, zone } = status;
    const { mode, id } = this.settings;
    if (screen)
      return mode === "cards"
        ? {
            mode,
            game: this.game,
            team: this.card?.team,
            nextTeam: this.nextTeam,
            round: this.card?.round,
            board: this.table.view(user, true),
            playing: !!(this.clock?.matches(status) && state === "playing"),
            timer: this.clock?.snapshot(status).timer,
          }
        : { mode };
    const party = mode === "party" && (user.host || this.open) && zone;
    return {
      demo: this.demo,
      host: user.host,
      zone,
      paired,
      mode,
      state,
      open: this.open && mode === "party",
      layout: this.settings.layout === "sleeve" ? "sleeve" : "vinyl",
      ...(user.host
        ? {
            ...this.audition.view(status),
            gameDefaults: this.settings.gameDefaults,
            zones: this.home ? [] : zones,
            id,
            canNext,
            online: this.cards.online,
            profile: this.profile,
            defaultProfile: this.settings.profile || "",
            mappingCount: this.mappingCount,
            mappingVersion: this.mappingVersion,
          }
        : {}),
      ...(party ? { now, upNext, requests: this.requests } : {}),
      ...(mode === "cards"
        ? {
            guestScans: this.settings.guestScans !== false,
            round: this.card?.round,
            played: !!this.card,
            game: this.game,
            board: this.table.view(user),
            team: this.game.teams.includes(this.card?.team)
              ? this.card.team
              : undefined,
            nextTeam: this.nextTeam,
            ...(this.card ? this.clock.snapshot(status) : { active: false }),
            ...(user.host && this.overrideTeam
              ? { overrideTeam: this.overrideTeam }
              : {}),
            ...(user.host
              ? { overrideDj: this.table.overrideDj, lastDj: this.card?.dj }
              : {}),
            busy: !!this.scanning,
          }
        : {}),
    };
  }
  async leaveCard(body, zone = false) {
    check(!this.scanning, "Wait for the scan to finish.", 409);
    if (!this.card) return;
    check(
      body.round === this.card.round && body.confirm === true,
      "Confirm this change for the current card.",
      409,
    );
    if (!this.table.live) return;
    const { turn } = this.card;
    if (zone)
      check(
        !this.table.session &&
          !turn.contest &&
          !turn.attempt &&
          !turn.challenge &&
          !turn.joker &&
          !turn.songCheck,
        turn.challenge
          ? "Finish the challenge before changing speakers."
          : turn.joker || turn.songCheck
            ? "Finish the Timeline turn before changing speakers."
            : "End the song from Game menu before changing speakers.",
        409,
      );
    const clock = this.clock;
    check(
      !clock.pending && (!clock.current || clock.confirmed),
      "Wait for playback to settle.",
      409,
    );
    const status = this.player.status();
    if (clock.matches(status) && status.state === "playing") {
      await clock.pause();
      check(
        !clock.issue,
        "Could not pause this card. Check playback before switching.",
        409,
      );
    }
    clock.close();
    if (zone) {
      turn.result = "redraw";
      turn.released = false;
    }
  }
  reset() {
    this.revision++;
    this.slots.fill(undefined);
    this.clock?.close();
    this.clock = null;
    this.overrideTeam = undefined;
    this.card = null;
    this.table.session?.clear();
    this.table = new Table(this);
    this.store.save("room", this.settings);
    this.changed();
  }
  ready() {
    check(
      this.player.status().zone,
      "Choose an available Roon zone first.",
      409,
    );
  }
  allowSearch(user) {
    if (!user.host)
      check(
        this.open && this.settings.mode === "party",
        "Guest requests are closed.",
        403,
      );
    this.ready();
  }
  mapping(key) {
    check(
      typeof key === "string" && Object.hasOwn(this.cards.overrides, key),
      "This mapping has changed. Reopen Saved mappings.",
      409,
    );
    return this.cards.overrides[key];
  }
  checkMapping({ mapping, previous }) {
    const saved = this.mapping(mapping);
    const shown = cardAnswer(saved, this.cards.source(mapping));
    check(
      previous?.title === shown.title &&
        previous?.artist === shown.artist &&
        previous?.query === searchTerms(saved),
      "Someone changed this link. Go back and reopen the card.",
      409,
    );
  }
  updateMapping(key, track, duringPlay = false) {
    if (track) this.cards.link({ key }, track);
    else this.cards.unlink(key);
    if (this.library.items.has(key)) this.library.touch(key);
    this.mappingChanged(key, duringPlay);
    (this.home ?? this.deviceRoom)?.mappingChanged(key, false);
  }
  mappingChanged(key, duringPlay) {
    this.mappingVersion++;
    // A deliberate host edit should take effect even on an immediate rescan.
    if (!duringPlay && this.card?.key === key) this.card.time = 0;
    this.mappingCount = Object.keys(this.cards.overrides).length;
    // Invalidate any other pending edits or manual choices for this card.
    for (const [i, slot] of this.slots.entries()) {
      if (
        slot?.scope === "edit:" + key ||
        slot?.scope === "link:" + key ||
        slot?.scope === "review:" + key
      )
        this.slots[i] = undefined;
    }
    this.changed();
  }
  requireCardMode() {
    check(this.settings.mode === "cards", "Switch to card player first.", 409);
  }
  allowCards(user) {
    check(
      !this.table.isWatching(user),
      "Choose a team or Help scan first.",
      403,
    );
    check(
      user.host ||
        (this.settings.mode === "cards" && this.settings.guestScans !== false),
      "Guest scans are closed.",
      403,
    );
    this.requireCardMode();
  }
  cardCode(user, body, linking) {
    this.allowCards(user);
    if (linking)
      check(
        !this.table.protected && !this.table.rules.completeOnly,
        "Review recordings in the host card library between games.",
        403,
      );
    const code = this.cards.parse(body.code);
    if (this.settings.gameSources)
      check(
        accepts(poolFor(this), this.sources.items.get(code.key)),
        "That card is outside the game selection.",
        409,
      );
    if (!user.host) {
      check(code.card, "Scan the printed QR on a Hitster card.", 403);
      check(
        body.round === this.card?.round,
        "Another card has started. Try again.",
        409,
      );
      if (linking) {
        const pending = this.slots[cardSlot];
        check(
          pending?.user === user &&
            pending.scope === "link:" + code.key &&
            pending.until > Date.now(),
          "Scan this card again to choose a song.",
          403,
        );
      }
    }
    return code;
  }
  async search(user, { query, code, round, mapping, libraryKey }) {
    let scope;
    if (libraryKey !== undefined) {
      hostRequired(user);
      this.library.item(libraryKey);
      this.ready();
      scope = "review:" + libraryKey;
    } else if (mapping !== undefined) {
      hostRequired(user);
      this.mapping(mapping);
      this.ready();
      scope = "edit:" + mapping;
    } else if (code !== undefined) {
      const card = this.cardCode(user, { code, round }, true);
      this.ready();
      scope = "link:" + card.key;
    } else this.allowSearch(user);
    const text = plain(query, 120);
    check(text.length >= 2, "Enter at least two characters.");
    const linking = scope?.startsWith("link:");
    const slot = linking ? cardSlot : this.cursor++ % searchSlots;
    if (linking) this.remember(slot, user, text, [], scope);
    else this.slots[slot] = undefined;
    const results = await this.player.search(
      text,
      linking ? "cards" : slot,
      this.profile,
    );
    return this.remember(slot, user, text, results, scope);
  }
  remember(slot, user, text, results, scope) {
    const source =
      scope && this.cards.source(scope.slice(scope.indexOf(":") + 1));
    this.slots[slot] = {
      user,
      until: Date.now() + expiry,
      tracks: new Map(),
      scope,
      text,
    };
    return {
      results: results
        .filter((t) => !scope || t.artist)
        .map((track) => {
          const token = randomUUID();
          // If the displayed title and credits cannot distinguish two editions,
          // keep the chosen cover as a discriminator. Browse item keys expire.
          const duplicate =
            track.imageKey &&
            (scope?.startsWith("review:") || scope?.startsWith("edit:")) &&
            results.some(
              (other) =>
                other.title === track.title &&
                other.artist === track.artist &&
                other.imageKey !== track.imageKey,
            );
          this.slots[slot].tracks.set(token, {
            ...track,
            query: text,
            ...(duplicate ? { artwork: track.imageKey } : {}),
          });
          const present = scope?.startsWith("review:")
            ? reviewTrack
            : displayTrack;
          return { token, ...present(track, source) };
        }),
    };
  }
  take(user, token, scope, consume = true) {
    const index = this.slots.findIndex(
      (slot) =>
        slot?.user === user &&
        slot.until > Date.now() &&
        slot.scope === scope &&
        slot.tracks.has(token),
    );
    check(
      index !== -1,
      "Search expired. Search again to refresh the results.",
      409,
    );
    const slot = this.slots[index];
    if (consume) this.slots[index] = undefined;
    // A host can hear the full song before saving. Keep the comparison list
    // usable for this host and card, without extending queue or scan tokens.
    else if (scope?.startsWith("review:") || scope?.startsWith("edit:"))
      slot.until = Date.now() + 30 * 60_000;
    return slot.tracks.get(token);
  }
  async queue(user, { token, name }) {
    this.allowSearch(user);
    check(
      this.settings.mode === "party",
      "Requests are paused during card play.",
      409,
    );
    const track = this.take(user, token);
    const duplicate = this.requests.some(
      (r) =>
        r.title === track.title &&
        r.artist === track.artist &&
        Date.now() - r.added < 60000,
    );
    check(!duplicate, "This song was just requested.", 409);
    await this.player.select(track, "queue");
    this.requests.unshift({
      ...publicTrack(track),
      name: plain(name, 24) || "Guest",
      added: Date.now(),
    });
    this.requests.length = Math.min(50, this.requests.length);
    this.changed();
    return { ok: true };
  }
  async playCard(code, track, expected, user) {
    // A year or link can change while we wait for Roon's browse results.
    if (this.table.rules.completeOnly)
      check(
        expected &&
          hasTrackDetails(track) &&
          this.table.completeTrack(code.key) === expected,
        incomplete,
        409,
      );
    const { tools, session } = this.table;
    check(
      tools.eligible(code.key) && (!session || session.eligible(code.key)),
      "Choose an eligible recording with the right pile or year.",
      409,
    );
    const { outputKey } = this.player.status();
    const correction =
      this.card?.key === code.key && !expected && !this.card.turn.result;
    // Retrying the same turn must not consume a queued team or DJ.
    const continued =
      correction || this.table.replacing ? this.card : undefined;
    const team = continued ? continued.team : this.nextTeam;
    const dj = continued ? continued.dj : this.table.scanDj;
    check(
      !tools.stake || (tools.stake === team && this.table.canSpend(team)),
      "The next team changed. Cancel the pending bet first.",
      409,
    );
    this.selecting = true;
    try {
      await this.player.select(track, "now", Boolean(expected));
    } catch (error) {
      this.selecting = false;
      this.clock?.sync();
      throw error;
    }
    this.selecting = false;
    this.audition.clear();
    this.clock?.close();
    if (!continued) {
      this.overrideTeam = undefined;
      this.table.overrideDj = undefined;
    }
    this.slots[cardSlot] = undefined;
    this.card = {
      round: randomUUID(),
      outputKey,
      team,
      dj,
      source: expected ?? { title: track.title, artist: track.artist },
      initial: this.table.tools.stake
        ? 5
        : (this.table.session?.duration ?? this.game.duration),
      key: code.key,
      time: Date.now(),
      title: track.title,
      answer: expected?.title || track.title,
      artist: cardAnswer(expected || track, this.cards.source(code.key)).artist,
      credits: track.artist,
      fromPlaylist: Boolean(expected?.playlist),
      imageKey: track.imageKey,
    };
    this.table.start(this.card, continued, user);
    this.clock = new CardClock(this, this.card, this.card.initial);
    this.changed();
    return { ok: true, round: this.card.round };
  }
  async match(expected, slot) {
    if (expected.playlist)
      return { track: await this.player.playlistTrack(expected, this.profile) };
    const query = searchTerms(expected);
    const results = await this.player.search(query, slot, this.profile);
    return { query, results, track: pickTrack(expected, results) };
  }
  async checkCard(raw) {
    this.ready();
    const code = this.cards.parse(raw);
    const expected = await this.cards.resolve(code);
    const { track } = await this.match(expected, "check");
    check(track, "No confident match in the selected Roon zone.", 404);
    // Isolate this read-only browse session from the active card and manual links.
    const actions = this.demo
      ? { play: true, queue: true }
      : await this.player.checkActions(track);
    return {
      ...cardAnswer(expected, this.cards.source(code.key)),
      ...actions,
    };
  }
  async scan(code, user) {
    this.slots[cardSlot] = undefined;
    this.table.tools.checkScan(code);
    check(
      this.table.session?.mode !== "selectors",
      "Draw the next private pick.",
      409,
    );
    if (this.table.rules.completeOnly) {
      const expected = this.table.completeTrack(code.key);
      check(expected, incomplete, 409);
      const { track } = await this.match(expected, "cards");
      check(track, "Recording unavailable. Scan another card.", 409);
      return this.playCard(code, track, expected, user);
    }
    let expected;
    try {
      expected = await this.cards.resolve(code);
    } catch (e) {
      // Only a missing card or unavailable metadata grants a manual lookup.
      // Roon failures and rejected playback commands still propagate.
      if (!(e instanceof Problem) || ![404, 502].includes(e.status)) throw e;
      return this.choices(code, user, "", []);
    }
    const { query, results, track } = await this.match(expected, "cards");
    if (track) return this.playCard(code, track, expected, user);
    const title = plain(expected.title, 120);
    if (
      !results.some((t) => t.artist) &&
      title.length >= 2 &&
      title.toLowerCase() !== query.toLowerCase()
    ) {
      // One broader search on an empty result only. It never autoplays.
      const suggestions = await this.player.search(
        title,
        "cards",
        this.profile,
      );
      return this.choices(code, user, title, suggestions);
    }
    return this.choices(code, user, query, results);
  }
  choices(code, user, query, results) {
    check(
      !this.table.session,
      "No confident match. Try a different recording.",
      409,
    );
    check(
      !this.table.protected,
      "No confident match. Try another card or ask the host to review this one in Card library.",
      409,
    );
    // Only the scanner's HTTP response carries suggestions, never the room stream.
    const entries = this.remember(
      cardSlot,
      user,
      query,
      results,
      "link:" + code.key,
    );
    return { choices: { query, ...entries } };
  }
  async run(user, action, body) {
    if (this.home) {
      check(
        ![
          "zone",
          "match-pause",
          "match-start",
          "year-save",
          "year-match",
          "playlists",
          "playlist-preview",
          "playlist-save",
          "playlist-sync",
          "packs",
          "pack-save",
          "pack-sync",
          "save-profile",
        ].includes(action),
        "Return to the home room for this setting.",
        409,
      );
      this.player.ensureReady();
    }
    if (tableActions.has(action))
      return this.lane.run(() => {
        if (this.home) this.player.ensureReady();
        return this.table.act(user, action, body);
      });
    if (
      ![
        "scan",
        "draw",
        "reveal",
        "link",
        "search",
        "queue",
        "buy-time",
      ].includes(action)
    )
      hostRequired(user);
    if (action === "game-sources" || action === "game-sources-save")
      return gameSources(
        this,
        user,
        action === "game-sources" ? (body.preview ?? null) : body,
        action === "game-sources",
        body.rules,
      );
    if (
      ["library-status", "library-pause", "library-resume"].includes(action)
    ) {
      check(
        !this.home && !this.delegated,
        "Use the Home library for sync jobs.",
        403,
      );
      return {
        job:
          action === "library-status"
            ? this.library.status()
            : this.library.control(body.id, action === "library-resume"),
      };
    }
    if (action === "review-flags" || action === "resolve-flag") {
      check(
        !this.home && !this.delegated,
        "Use the Home library for game flags.",
        403,
      );
      return this.table.tools.review(action === "resolve-flag" ? body : null);
    }
    if (action === "clock-scores") {
      // Playlist names and past rosters belong only on the private host connection.
      check(!this.delegated, "Use the private host connection.", 403);
      return clockScores((this.home ?? this).store, body);
    }
    if (action === "playlists")
      return body.refresh
        ? this.library.playlists.browse()
        : this.library.playlists.state();
    if (action === "playlist-preview") {
      check(typeof body.id === "string", "Choose a playlist.");
      return this.library.playlists.browse(body.id);
    }
    if (action === "playlist-save") return this.library.playlists.save(body);
    if (action === "playlist-sync") return this.library.playlists.sync(body);
    if (action === "packs") return this.library.listPacks(body);
    if (action === "pack-save") return this.library.savePacks(body);
    if (action === "pack-sync")
      return this.library.start({ deck: body.deck, scope: "sync" });
    if (action === "library") return this.library.view(body);
    if (action === "match-start") return this.library.start(body);
    if (action === "match-pause") return this.library.pause();
    if (action === "year-save") {
      const turn = this.card?.turn;
      const rescore =
        !this.scanning &&
        this.card?.key === body.key &&
        body.remove !== true &&
        this.table.canCorrect &&
        body.year !== turn.scoredDate.year;
      if (body.confirmRound !== undefined)
        check(
          rescore && body.confirmRound === this.card.round,
          "The turn changed. Check the year again.",
          409,
        );
      if (rescore && body.confirmRound === undefined) {
        this.library.validateYear(body);
        return {
          confirmation: {
            round: this.card.round,
            team: this.card.team,
            year: turn.scoredDate.year,
          },
        };
      }
      const result = this.library.saveYear(body);
      if (rescore) this.table.correctYear(body.year);
      this.changed();
      return result;
    }
    if (action === "year-match") {
      const result = this.library.matchYears(body);
      this.changed();
      return result;
    }
    if (action === "reveal") {
      if (!this.table.protected) this.allowCards(user);
      check(
        this.settings.mode === "cards" &&
          this.card &&
          !this.scanning &&
          body.round === this.card.round,
        "This card has changed. Try again.",
        409,
      );
      return this.table.reveal(user);
    }
    const rev = this.revision;
    if (action === "scan" || action === "link" || action === "draw") {
      check(!this.scanning, "A card is already being read.", 409);
      this.allowCards(user);
      if (action === "draw")
        check(
          body.round === this.card?.round,
          "Another card has started.",
          409,
        );
      this.table.deal(user, body);
      const code =
        action === "draw"
          ? undefined
          : this.cardCode(user, body, action === "link");
      check(
        !this.table.paidReplacement || code?.key !== this.card.key,
        "That’s the discarded card. Scan a different one.",
        409,
      );
      if (
        action === "scan" &&
        !this.card?.turn.result &&
        this.card?.key === code.key &&
        (Date.now() - this.card.time < 4000 ||
          (this.card.time && this.card.initial && this.clock?.current))
      )
        return { duplicate: true, round: this.card.round };
      this.scanning = true;
      this.changed();
      try {
        return await this.lane.run(async () => {
          if (this.home) this.player.ensureReady();
          this.ready();
          check(
            this.revision === rev && this.settings.mode === "cards",
            "The room changed. Try again.",
            409,
          );
          this.allowCards(user);
          this.table.deal(user, body);
          if (action === "draw") {
            this.slots[cardSlot] = undefined;
            return this.table.draw(user);
          }
          if (action === "scan") {
            check(
              user.host || (code.card && this.settings.guestScans !== false),
              "Guest scans are closed.",
              403,
            );
            return this.scan(code, user);
          }
          const track = this.take(user, body.token, "link:" + code.key);
          check(track.artist, "Choose a result with an artist.");
          const result = await this.playCard(code, track, undefined, user);
          try {
            this.updateMapping(code.key, track, true);
          } catch (e) {
            // Roon already accepted Play Now. Never suggest replaying to retry a write.
            console.error("Could not save card link", e.code || e.name);
            return { ...result, saved: false };
          }
          return result;
        });
      } finally {
        this.scanning = false;
        this.changed();
      }
    }
    return this.lane.run(async () => {
      if (this.home) this.player.ensureReady();
      check(this.revision === rev, "The room changed. Try again.", 409);
      if (!["search", "queue", "buy-time"].includes(action)) hostRequired(user);
      switch (action) {
        case "layout": {
          check(
            ["vinyl", "sleeve"].includes(body.layout),
            "Choose Vinyl or Sleeve.",
          );
          const next = { ...this.settings, layout: body.layout };
          this.store.save("room", next);
          this.settings = next;
          this.changed();
          break;
        }
        case "game": {
          this.requireCardMode();
          const game = gameSettings(body);
          check(
            !this.scanning && body.round === this.card?.round,
            "A new turn has started. Reopen game settings.",
            409,
          );
          check(
            body.nextTeam === undefined || game.teams.includes(body.nextTeam),
            "Choose a team from the list.",
          );
          check(
            body.nextDj === undefined || game.djs?.includes(body.nextDj),
            "Choose a DJ from the list.",
          );
          // Migrate the last saved setup on the first change after an upgrade.
          // Only validated game settings belong here, never a turn or its starters.
          const previous = this.settings.game;
          const preferences = ({ rules, rotate, duration, extra }) => ({
            ...(rules ? { rules } : {}),
            rotate,
            duration,
            extra,
          });
          const gameDefaults = {
            ...this.settings.gameDefaults,
            ...(previous
              ? { [previous.rules?.style ?? "classic"]: preferences(previous) }
              : {}),
            [game.rules?.style ?? "classic"]: preferences(game),
          };
          const next = { ...this.settings, game, gameDefaults };
          const restart = body.restart === true;
          this.table.validate(game, body.starters, restart);
          this.store.save("room", next);
          this.settings = next;
          if (restart) {
            if (this.table.live) await this.table.finish("ended");
            this.clock?.close();
            this.card = null;
            this.clock = null;
            this.revision++;
            this.slots[cardSlot] = undefined;
          }
          this.table.configure(game, body.starters, restart);
          this.overrideTeam = body.nextTeam;
          this.table.overrideDj = body.nextDj;
          this.changed();
          break;
        }
        case "buy-time":
          check(!this.table.session, "This game uses a fixed clip.", 409);
          this.allowCards(user);
          check(this.card && this.clock, "Scan a card first.", 409);
          check(
            !this.card.turn.buzz &&
              !this.card.turn.attempt &&
              !this.card.turn.result,
            "This turn is on hold or finished.",
            409,
          );
          await this.clock.buy(body);
          break;
        case "match-play":
          return this.audition.play(user, body);
        case "match-control":
          return this.audition.control(body);
        case "match-save":
          return this.library.save(user, body, this);
        case "guest-scans":
          check(
            this.settings.mode === "cards" && typeof body.enabled === "boolean",
            "Switch to card player first.",
          );
          this.settings.guestScans = body.enabled;
          this.slots[cardSlot] = undefined;
          this.revision++;
          this.store.save("room", this.settings);
          this.changed();
          break;
        case "profiles":
          this.ready();
          return this.player.profiles();
        case "profile": {
          this.ready();
          const name = plain(body.name);
          check(name === body.name, "Choose a Roon profile.");
          if (name) await this.player.selectProfile(name);
          this.profile = name;
          this.revision++;
          this.slots.fill(undefined);
          this.changed();
          break;
        }
        case "save-profile": {
          check(
            body.name === this.profile,
            "The active profile changed. Choose it again.",
            409,
          );
          const next = { ...this.settings, profile: this.profile };
          this.store.save("room", next);
          this.settings = next;
          this.changed();
          break;
        }
        case "mappings":
          return {
            mappings: Object.entries(this.cards.overrides).map(
              ([key, track]) => ({
                key,
                reference: this.library.items.has(key)
                  ? {
                      deck: this.library.items.get(key).deck,
                      number: this.library.items.get(key).number,
                    }
                  : undefined,
                ...cardAnswer(track, this.cards.source(key)),
                query: searchTerms(track),
              }),
            ),
          };
        case "remap": {
          this.checkMapping(body);
          const track = this.take(user, body.token, "edit:" + body.mapping);
          this.updateMapping(body.mapping, track);
          break;
        }
        case "unlink":
          this.checkMapping(body);
          this.updateMapping(body.mapping);
          break;
        case "check":
          return this.checkCard(body.code);
        case "options": {
          check(
            this.settings.mode === "cards",
            "Switch to card player first.",
            409,
          );
          const code = this.cards.parse(body.code);
          const slot = this.slots[cardSlot];
          if (
            !slot ||
            slot.user !== user ||
            slot.until < Date.now() ||
            slot.scope !== "link:" + code.key
          )
            return {};
          return {
            query: slot.text,
            results: Array.from(slot.tracks, ([token, track]) => ({
              token,
              ...displayTrack(track, this.cards.source(code.key)),
            })),
          };
        }
        case "search":
          return this.search(user, body);
        case "queue":
          return this.queue(user, body);
        case "zone":
          check(
            this.player.status().zones.some((z) => z.id === body.id),
            "That Roon zone is unavailable.",
          );
          if (body.id === this.settings.id) break;
          if (this.settings.mode === "cards") await this.leaveCard(body, true);
          this.table.tools.preview = null;
          this.audition.clear();
          this.settings.id = body.id;
          this.open = false;
          this.requests = [];
          // Switching speakers detaches the old transport, never the scoreboard.
          this.revision++;
          this.slots.fill(undefined);
          this.clock?.close();
          this.store.save("room", this.settings);
          this.player.selectZone(body.id);
          this.changed();
          break;
        case "mode":
          check(["party", "cards"].includes(body.mode), "Unknown mode.");
          if (this.settings.mode === body.mode) break;
          if (body.mode === "party") {
            await this.leaveCard(body);
            // Never reopen a guest queue on a hidden recording.
            if (this.card) this.open = false;
          }
          this.settings.mode = body.mode;
          this.player.setQueueVisible?.(body.mode === "party");
          if (body.mode === "cards") this.cards.warm();
          this.reset();
          break;
        case "open":
          this.ready();
          check(
            this.settings.mode === "party" && typeof body.open === "boolean",
            "Switch to the guest playlist first.",
          );
          this.open = body.open;
          this.reset();
          break;
        case "clear":
          this.requests = [];
          this.changed();
          break;
        case "control":
          this.ready();
          check(
            ["play", "pause", "next"].includes(body.action),
            "Unknown control.",
          );
          if (this.settings.mode === "cards") {
            check(
              body.action !== "next" &&
                this.card &&
                this.clock &&
                body.round === this.card.round,
              "That card is no longer playing.",
              409,
            );
            check(
              !this.card.turn.buzz || body.action === "pause",
              "Judge the current answer before resuming.",
              409,
            );
            check(
              !this.table.session || this.table.session.listening,
              "Listening has ended.",
              409,
            );
            await this.clock.control(body.action);
          } else {
            check(!body.round, "Card playback ended.", 409);
            await this.player.control(body.action);
          }
          break;
        default:
          throw new Problem("Unknown command.", 404);
      }
      return { ok: true };
    });
  }
}
