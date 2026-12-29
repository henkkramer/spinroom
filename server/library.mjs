import { randomUUID } from "node:crypto";
import { check, plain } from "./util.mjs";
import { Playlists } from "./playlists.mjs";
import { localYears } from "./playlist-years.mjs";
import { demoYears } from "./demo.mjs";
import {
  parseCode,
  pickTrack,
  searchTerms,
  reviewTrack,
  performerNames,
  hasCredit,
  edgeCredit,
  alternateCredit,
  lineup,
  words,
  cleanTitle,
} from "./cards.mjs";

// Only identifiers and ranges ship with the app. Titles and search results stay in private storage.
export const defaultDecks = [
  { id: "NL01", name: "Original", region: "nl", sku: "aaaa0001", count: 308 },
  {
    id: "NLG01",
    name: "Battle of the Generations",
    region: "nl",
    sku: "aaaa0063",
    count: 420,
  },
];
export const demoDecks = [
  {
    id: "DEMO",
    name: "Sample cards",
    region: "nl",
    sku: "aaaa0001",
    start: 90001,
    count: 6,
  },
];

function trackData(track, query) {
  return { title: track.title, artist: track.artist, query };
}
function tokens(s) {
  return new Set(words(s).split(" ").filter(Boolean));
}
function overlap(a, b) {
  const x = tokens(a),
    y = tokens(b);
  return (
    (2 * [...x].filter((k) => y.has(k)).length) / Math.max(1, x.size + y.size)
  );
}
// Shared letter pairs make minor spelling differences useful for proposals.
// This score never authorizes an automatic match.
function resemblance(a, b) {
  const left = a.replaceAll(" ", ""),
    right = b.replaceAll(" ", "");
  if (left.length < 4 || right.length < 4) return 0;
  const pairs = (s) =>
    new Set(Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)));
  const x = pairs(left),
    y = pairs(right);
  return (2 * [...x].filter((k) => y.has(k)).length) / (x.size + y.size);
}
const performance =
  /\b(live|concert|remix|karaoke|tribute|cover|acoustic|instrumental|re recorded|demo)\b/;
const base = (s) =>
  cleanTitle(
    s
      .replace(/\s*[-–—]\s*the original$/i, "")
      .replace(
        /\s*[-–—([]\s*(?:\d{4}\s*)?(?:mono|stereo)(?: version| mix)?\s*[)\]]?$/i,
        "",
      ),
  );
export function lookupTerms(source) {
  const main = performerNames(source)[0];
  const title = base(source.title).replace(
    / (?:original|single|album|radio) (?:edit|version|mix)$/,
    "",
  );
  const short = title.split(" ").filter(Boolean).slice(0, 5).join(" ");
  return [
    ...new Set(
      [
        source.query || plain(main + " " + title, 120),
        plain(title, 120),
        plain(main + " " + short, 120),
      ].filter((s) => s.length >= 2),
    ),
  ];
}
export function rank(source, tracks) {
  const names = performerNames(source),
    wanted = base(source.title);
  const unique = new Map();
  for (const track of tracks) {
    if (!track.artist || !track.title) continue;
    const candidate = base(track.title);
    const known = names.filter((name) => hasCredit(track.artist, name)).length;
    const spelling = resemblance(wanted, candidate);
    const titleFit =
      wanted === candidate
        ? 1
        : Math.max(overlap(wanted, candidate), spelling >= 0.6 ? spelling : 0);
    const artistFit = known / names.length;
    if (titleFit < 0.37 && !(artistFit && titleFit > 0)) continue;
    const variant =
      alternateCredit(source, track.artist) ||
      (words(track.title).match(performance)?.[0] || "") !==
        (words(source.title).match(performance)?.[0] || "");
    const reason = variant
      ? "Different version"
      : !known
        ? "Check artist"
        : known < names.length
          ? "Check duet credits"
          : titleFit === 1
            ? "Check performer"
            : "Similar title";
    const score = titleFit * 0.6 + artistFit * 0.4 - (variant ? 0.12 : 0);
    const signature = JSON.stringify([track.title, lineup(track.artist)]);
    if (!unique.has(signature) || unique.get(signature).score < score)
      unique.set(signature, { ...track, score, reason });
  }
  return [...unique.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ score, ...t }) => t);
}
// The targeted library search often returns writers first, then the
// performer. Only accept one distinct final credit on an exact title.
// A broad title search, partial duet or ambiguous lineup stays in review.
function targetedMatch(source, tracks) {
  const names = performerNames(source);
  if (names.length !== 1) return;
  const title = base(source.title);
  const query = lookupTerms(source)[0];
  if (!title || !query || !query.startsWith(names[0] + " ")) return;
  const exact = tracks.filter(
    (t) =>
      t.query === query &&
      base(t.title) === title &&
      hasCredit(t.artist, names[0]) &&
      !alternateCredit(source, t.artist),
  );
  // A lower ranked version may list the right writer last while Roon's
  // first hit is the real recording, complete with arrangers.
  if (!exact.length || !edgeCredit(exact[0].artist, names[0], true)) return;
  const candidates = exact.filter((t) => edgeCredit(t.artist, names[0], true));
  if (new Set(candidates.map((t) => lineup(t.artist))).size === 1)
    return candidates[0];
}
export function classify(source, tracks) {
  // First try verbatim and remastered recordings. Mono/stereo labels are a safe
  // fallback when title, artist and the actual performance all agree.
  let match = pickTrack(source, tracks);
  if (!match) {
    const candidates = tracks.filter(
      (t) =>
        !performance.test(words(t.title)) &&
        !performance.test(words(source.title)),
    );
    match = pickTrack(
      { ...source, title: base(source.title) },
      candidates.map((t) => ({ ...t, original: t, title: base(t.title) })),
    )?.original;
  }
  // Do not jump from a higher ranked exact recording to another mixed
  // credit solely because the performer moved to the first position.
  if (
    match &&
    performerNames(source).length === 1 &&
    lineup(match.artist) !== lineup(source.artist)
  ) {
    const first = tracks.find(
      (t) =>
        base(t.title) === base(source.title) &&
        hasCredit(t.artist, source.artist) &&
        !alternateCredit(source, t.artist),
    );
    if (first && lineup(first.artist) !== lineup(match.artist))
      match = undefined;
  }
  match ??= targetedMatch(source, tracks);
  if (match)
    return { match: trackData(match, match.query), checkedCredits: true };
  return { options: rank(source, tracks) };
}

const validYear = (n) =>
  Number.isInteger(n) && n >= 1000 && n <= new Date().getFullYear() + 1;
export class Library {
  version = 0;
  edits = new Map();
  items = new Map();
  job = null;
  constructor(room, decks) {
    this.room = room;
    this.cards = room.cards;
    this.yearHints = room.store.read("year-hints", room.demo ? demoYears : {});
    this.years = room.store.read("years", {});

    this.configured = decks;
    this.catalog = room.store.read(
      "pack-directory",
      room.demo && decks === demoDecks
        ? [
            {
              id: "EXTRA",
              sku: "test0002",
              name: "Bonus songs",
              market: "Demo",
              region: "gb",
              count: 2,
            },
          ]
        : [],
    );
    const enabled = room.store.read("enabled-packs", decks);
    this.decks = enabled;
    this.selectionVersion = 0;
    this.playlists = new Playlists(this);
    this.packItems = this.buildItems(enabled);
    this.items = new Map([...this.packItems, ...this.playlists.items]);
    this.packVersion = 0;
    this.updateRegions();
  }
  available() {
    const packs = new Map(
      this.configured.map((d) => [
        d.id,
        {
          ...d,
          market:
            d.market ||
            (d.region === "nl" ? "Netherlands" : d.region.toUpperCase()),
        },
      ]),
    );
    const bySku = new Map(this.configured.map((d) => [d.sku, d]));
    for (const d of this.catalog) {
      if (!bySku.has(d.sku) && !packs.has(d.id)) packs.set(d.id, d);
    }
    // Preserve the saved definition if the publisher temporarily removes a pack.
    for (const d of this.decks) if (!packs.has(d.id)) packs.set(d.id, d);
    return packs;
  }
  updateRegions() {
    // Scans with alternate locale prefixes share the same edition/card key.
    this.cards.regions = new Map(
      [...this.available().values()].map((d) => [d.sku, d.region]),
    );
  }
  packState() {
    return {
      options: [...this.available().values()].map(
        ({ id, sku, market, name, count, region }) => ({
          id,
          sku,
          market: market || region.toUpperCase(),
          name,
          count,
        }),
      ),
      inPlay: this.decks
        .filter(
          (d) =>
            this.room.settings.gameSources?.includes(d.id) ??
            this.playlists.saved.mode !== "playlists",
        )
        .map((d) => d.id),
      selected: this.decks.map((d) => d.id),
      version: this.packVersion,
      online: this.cards.online,
    };
  }
  async listPacks({ refresh = false } = {}) {
    let warning;
    if (this.cards.online && (refresh || !this.catalog.length)) {
      try {
        const catalog = await this.cards.directory(refresh);
        check(catalog?.length, "The pack list was empty.");
        // Store names and ranges only. Track identifiers stay in the shared index.
        const missing = this.catalog.filter(
          (d) => !catalog.some((c) => c.sku === d.sku),
        );
        const next = [...catalog, ...missing];
        this.room.store.save("pack-directory", next);
        this.catalog = next;
        this.updateRegions();
      } catch {
        warning =
          "Could not refresh the publisher list. Showing saved packs. Try again later.";
      }
    }
    return { ...this.packState(), warning };
  }
  savePacks({ selected, version }) {
    check(
      version === this.packVersion,
      "The selection changed. Reopen Packs before saving.",
      409,
    );
    check(!this.job?.running, "Pause matching before changing packs.", 409);
    check(
      !this.room.scanning && !this.room.deviceRoom?.scanning,
      "Wait until the current scan finishes.",
      409,
    );
    const available = this.available();
    check(
      Array.isArray(selected) &&
        selected.length === new Set(selected).size &&
        selected.every((id) => available.has(id)),
      "Choose packs from the list.",
    );
    const decks = selected.map((id) => available.get(id));
    const items = this.buildItems(decks);
    this.room.store.save("enabled-packs", decks);
    this.decks = decks;
    this.packItems = items;
    this.updateRegions();
    this.job = null;
    this.reindex();
    this.packVersion = this.selectionVersion;
    return this.packState();
  }
  reindex() {
    this.items = new Map([...this.packItems, ...this.playlists.items]);
    this.selectionVersion = ++this.version;
    // Invalidate stale editors and force a full snapshot on every host.
    this.edits.clear();
    this.room.mappingVersion++;
    this.room.changed();
    this.room.deviceRoom?.changed();
  }
  buildItems(decks) {
    const items = new Map();
    const labels = new Set();
    for (const d of decks) {
      check(
        typeof d.id === "string" &&
          d.id.length > 0 &&
          !labels.has(d.id) &&
          plain(d.name) &&
          /^[a-z]{2}(?:-[a-z]{2})?$/.test(d.region) &&
          /^[a-z]{4}\d{4}$/.test(d.sku) &&
          Number.isInteger(d.count) &&
          d.count > 0 &&
          Number.isInteger(d.start ?? 1) &&
          (d.start ?? 1) > 0 &&
          (d.start ?? 1) + d.count <= 100000 &&
          items.size + d.count <= 60000 &&
          (!d.numbers ||
            (Array.isArray(d.numbers) && d.numbers.length === d.count)),
        "Invalid CARD_DECKS configuration.",
      );
      labels.add(d.id);
      for (let i = 0; i < d.count; i++) {
        const number = d.numbers?.[i] ?? (d.start ?? 1) + i;
        check(
          Number.isInteger(number) && number > 0 && number < 100000,
          "Invalid card number.",
        );
        const code = parseCode(
          "https://hitstergame.com/" + d.region + "/" + d.sku + "/" + number,
        );
        check(!items.has(code.key), "Duplicate card range.");
        items.set(code.key, { deck: d.id, number, code });
        // Earlier caches did not store whether a trailing artist came
        // from the top result. Keep that recording as a proposal until
        // checked again. Manual choices always live in a separate store.
        const prior = this.cards.matches[code.key];
        const source = this.cards.source(code.key);
        if (
          prior?.match &&
          !prior.checkedCredits &&
          source &&
          (alternateCredit(source, prior.match.artist) ||
            (performerNames(source).length === 1 &&
              !edgeCredit(prior.match.artist, source.artist)))
        ) {
          this.cards.matches[code.key] = {
            options: rank(source, [prior.match]),
          };
        }
      }
    }
    return items;
  }
  item(key) {
    const record = this.items.get(key);
    check(record, "Unknown library card.", 404);
    return record;
  }
  touch(key) {
    this.edits.set(key, ++this.version);
  }
  // Years are keyed by printed edition. A remaster or a new Roon link must
  // never move the card to another year.
  yearHint(key) {
    const track = this.cards.source(key);
    if (this.playlists?.hints[key]) return this.playlists.hints[key];
    const hint = this.yearHints[track?.sourceId] ?? this.yearHints[key];
    const year = hint?.year ?? track?.year;
    if (!validYear(year)) return;
    const alternatives = (
      Array.isArray(hint?.alternatives) ? hint.alternatives : []
    )
      .filter((n) => validYear(n) && n !== year)
      .slice(0, 5);
    const source =
      plain(hint?.source, 80) ||
      (track?.sourceId ? "Release date" : "Track metadata");
    return {
      year,
      source,
      alternatives,
      review:
        source === "Release date" ||
        source === "Estimate" ||
        alternatives.length > 0,
    };
  }
  date(key) {
    return this.years[key] ?? this.yearHint(key);
  }
  hasYear(key) {
    return validYear(this.date(key)?.year);
  }
  validateYear({ key, version, year, remove }) {
    const row = this.row(key);
    check(
      row.version === version,
      "This card has changed. Check the year again.",
      409,
    );
    if (remove !== true) check(validYear(year), "Enter a four-digit year.");
  }
  saveYear(body) {
    this.validateYear(body);
    const { key, year, remove } = body;
    const next = { ...this.years };
    if (remove === true) delete next[key];
    else {
      next[key] = { year, verified: true, source: "Host" };
    }
    this.room.store.save("years", next);
    this.years = next;
    this.touch(key);
    return { row: this.row(key) };
  }
  matchYears({ deck = "" }, onlyMissing = false) {
    check(
      !deck ||
        [...this.decks, ...this.playlists.decks()].some((d) => d.id === deck),
      "Unknown deck.",
    );
    const known = new Map();
    const identity = (track) =>
      track?.title && track.artist
        ? cleanTitle(track.title) + " / " + words(track.artist)
        : undefined;
    for (const key of this.packItems.keys()) {
      const label = identity(this.cards.source(key));
      const match = this.years[key]?.verified
        ? this.years[key]
        : this.yearHint(key);
      if (!label || !match) continue;
      if (!known.has(label)) known.set(label, new Set());
      known.get(label).add(match.year);
    }
    const playlistDates =
      !onlyMissing &&
      this.playlists.items.size &&
      (!deck || deck.startsWith("Roon/"))
        ? localYears(this)
        : null;
    const next = { ...this.years },
      changed = [];
    let matched = 0,
      missing = 0;
    for (const [key, item] of this.items) {
      if (
        (deck && item.deck !== deck && !item.lists?.includes(deck)) ||
        (onlyMissing && item.track) ||
        next[key]?.verified ||
        (onlyMissing && next[key])
      )
        continue;
      const candidates = known.get(identity(this.cards.source(key)));
      const match =
        this.yearHint(key) ??
        (item.track && playlistDates ? playlistDates(item.track) : undefined) ??
        (candidates?.size === 1
          ? {
              year: [...candidates][0],
              source: "Matching title and artist",
              review: true,
            }
          : undefined);
      if (match) {
        matched++;
        if (JSON.stringify(match) !== JSON.stringify(next[key])) {
          next[key] = match;
          changed.push(key);
        }
      } else if (!next[key]) missing++;
    }
    if (changed.length) {
      this.room.store.save("years", next);
      this.years = next;
      for (const key of changed) this.touch(key);
    }
    return { matched, missing };
  }
  row(key) {
    const { deck, number, track, lists } = this.item(key);
    const source = this.cards.source(key);
    const entry = track ? { match: track } : this.cards.matches[key];
    const manual = this.cards.overrides[key];
    const best = manual || entry?.match || entry?.options?.[0];
    const target =
      best && reviewTrack(best, source, !!(manual || entry?.match));
    const status = manual
      ? "manual"
      : entry?.match
        ? "matched"
        : entry?.error
          ? "error"
          : entry?.options?.length
            ? "review"
            : entry
              ? "missing"
              : "unchecked";
    return {
      key,
      deck,
      number,
      ...(lists ? { lists } : {}),
      version: this.edits.get(key) ?? this.selectionVersion,
      date: this.date(key),
      proposed: this.yearHint(key),
      status,
      source: source && { title: source.title, artist: source.artist },
      target,
      reason:
        manual && target.credits
          ? target.artist === target.credits
            ? "Check performer"
            : "Card artist shown · verify credits"
          : (!manual && (entry?.error || best?.reason)) || undefined,
      suggestions: (entry?.options || []).map((t) => ({
        ...reviewTrack(t, source),
        reason: t.reason,
      })),
      query: best?.query || (source ? searchTerms(source) : ""),
    };
  }
  view({ since }) {
    const full =
      !Number.isInteger(since) ||
      since < this.selectionVersion ||
      since > this.version;
    const keys = full
      ? [...this.items.keys()]
      : [...this.edits].filter(([, v]) => v > since).map(([k]) => k);
    return {
      decks: [
        ...this.decks.map(({ id, name, count }) => ({ id, name, count })),
        ...this.playlists.decks(),
      ],
      version: this.version,
      full,
      rows: keys.map((k) => this.row(k)),
      job: this.status(),
    };
  }
  reviewed({ key, version }) {
    const row = this.row(key);
    check(
      row.version === version,
      "This card changed. Reopen it to review the latest result.",
      409,
    );
    return row;
  }
  recording(room, user, { key, token, index, keep }, consume) {
    const selection =
      keep === true
        ? this.cards.overrides[key] ||
          this.items.get(key)?.track ||
          this.cards.matches[key]?.match
        : token
          ? room.take(user, token, "review:" + key, consume)
          : Number.isInteger(index)
            ? this.cards.matches[key]?.options?.[index]
            : undefined;
    check(
      selection?.artist && selection.title,
      "Select a current suggestion or search Roon.",
      409,
    );
    return selection;
  }
  save(user, body, room = this.room) {
    const { key, token, index, remove, performer, keep } = body;
    const row = this.reviewed(body);
    if (remove === true) {
      check(row.status === "manual", "This card has no manual link.", 409);
      this.room.updateMapping(key);
    } else {
      const selection = this.recording(room, user, body, true);
      let label = plain(performer, 260);
      if (!label && !keep && !token && Number.isInteger(index)) {
        // A quick approval has no credit editor. Never turn a list of
        // writers into an answer, or drop a co-performer from a duet.
        const shown = row.suggestions[index];
        const source = this.cards.source(key);
        const partial =
          source?.artists?.some((name) => hasCredit(selection.artist, name)) &&
          source.artists.some((name) => !hasCredit(selection.artist, name));
        label = plain(
          shown.artist === shown.credits || partial
            ? source?.artist
            : shown.artist,
          260,
        );
      }
      this.room.updateMapping(key, { ...selection, performer: label });
    }
    return { row: this.row(key) };
  }
  status() {
    const j = this.job;
    return j
      ? {
          id: (j.jobId ??= randomUUID()),
          running: j.running,
          done: j.done,
          total: j.keys.length,
          deck: j.deck,
          scope: j.scope,
          waiting: j.waiting,
          paused: j.paused,
          ...(j.scope === "playlists" ? this.playlists.progress(j) : {}),
        }
      : null;
  }
  control(id, resume) {
    const j = this.job;
    check(
      j && id && id === j.jobId && (resume ? j.paused : j.running),
      "The job changed. Check its status again.",
      409,
    );
    if (!resume) return this.pause();
    if (j.scope !== "playlists")
      return this.start({ deck: j.deck, scope: j.scope });
    check(
      j.profile === this.room.profile,
      "Switch back to the original Roon profile to resume.",
      409,
    );
    return this.playlists.sync({
      version: this.playlists.saved.version,
      yearsOnly: j.phase !== "tracks",
      albumList: j.albumList,
      online: j.online,
      apple: j.apple,
    });
  }
  start({ deck = "", scope = "remaining" }) {
    check(!this.job?.running, "A match run is already in progress.", 409);
    check(!deck || this.decks.some((d) => d.id === deck), "Unknown deck.");
    check(
      ["remaining", "retry", "all", "sync"].includes(scope),
      "Unknown match selection.",
    );
    if (
      this.job?.paused &&
      this.job.scope === scope &&
      this.job.deck === deck &&
      this.job.done < this.job.keys.length
    ) {
      this.job = {
        ...this.job,
        running: true,
        paused: false,
        waiting: "",
        errors: 0,
      };
      this.schedule(this.job, 0);
      return this.status();
    }
    const keys = [];
    if (scope === "sync") this.matchYears({ deck }, true);
    for (const [key, item] of this.packItems) {
      if (deck && item.deck !== deck) continue;
      if (scope === "sync") {
        // Even manual links may be missing a year. Never rematch their recording.
        if (
          !this.date(key) ||
          (!this.cards.overrides[key] && !this.cards.matches[key]?.match)
        )
          keys.push(key);
        continue;
      }
      if (this.cards.overrides[key]) continue;
      const existing = this.cards.matches[key];
      if (
        scope === "all" ||
        !existing ||
        existing.error ||
        (scope === "retry" && !existing.match)
      )
        keys.push(key);
    }
    if (scope !== "sync")
      check(keys.length, "No cards left for this check.", 409);
    this.job = {
      keys,
      deck,
      scope,
      running: true,
      done: 0,
      waiting: "",
      paused: false,
      errors: 0,
      dirty: 0,
    };
    this.schedule(this.job, 0);
    return this.status();
  }
  pause(reason = "", shutdown = false) {
    const j = this.job;
    if (j?.running) {
      clearTimeout(j.timer);
      j.paused = true;
      j.running = false;
      j.waiting = reason;
      this.flush(j);
      if (!shutdown && j.scope === "playlists" && j.online)
        this.playlists.rememberYears(false);
    }
    return this.status();
  }
  flush(j) {
    if (j.scope === "playlists") return this.playlists.flush(j);
    this.cards.flushPerformers();
    if (!j.dirty) return;
    this.room.store.save("matches", this.cards.matches);
    j.dirty = 0;
    this.room.changed();
  }
  schedule(j, ms) {
    if (this.job !== j || !j.running) return;
    j.timer = setTimeout(
      () =>
        this.step(j).catch(() => {
          j.running = false;
          j.paused = true;
          j.waiting = "Could not save progress. Check storage.";
        }),
      ms,
    ).unref();
  }
  waiting(showZones = false) {
    const { player, lane, scanning, open, settings, demo } = this.room;
    if (this.room.deviceRoom) return "Waiting for device playback to finish";
    if (scanning || lane.size) return "Waiting for a room action";
    const { zone, paired, state } = player.status();
    if (!paired || !zone) return "Waiting for a connected Roon zone";
    if (
      !demo &&
      (["playing", "loading"].includes(state) || player.playing?.())
    ) {
      const names =
        showZones &&
        player
          .activeZones?.()
          .map((z) => z.display_name)
          .filter(Boolean);
      return (
        "Waiting for music to stop" +
        (names && names.length ? " on " + names.join(", ") : "")
      );
    }
    if (!demo && open && settings.mode === "party")
      return "Waiting for guest requests to close";
    return "";
  }
  async step(j) {
    if (!j.running || j !== this.job) return;
    if (j.scope === "playlists") return this.playlists.step(j);
    const key = j.keys[j.done];
    if (!key) {
      this.flush(j);
      if (j.scope === "sync") this.matchYears({ deck: j.deck }, true);
      j.running = false;
      j.waiting = "";
      this.room.changed();
      return;
    }
    const delay = this.room.demo ? 90 : 850;
    j.waiting = this.waiting();
    if (j.waiting) {
      this.flush(j);
      this.schedule(j, 4000);
      return;
    }
    const room = this.room,
      rev = room.revision,
      version = this.edits.get(key),
      sync = j.scope === "sync",
      manual = this.cards.overrides[key],
      yearOnly = sync && Boolean(manual || this.cards.matches[key]?.match);
    const current = () =>
      j.running &&
      this.job === j &&
      rev === room.revision &&
      this.edits.get(key) === version &&
      manual === this.cards.overrides[key];
    if (manual && !yearOnly) {
      j.done++;
      this.schedule(j, 0);
      return;
    }
    let result, source;
    try {
      source = await this.cards.metadata(
        this.item(key).code,
        true,
        sync && !this.date(key),
        true,
      );
      if (!j.running) this.cards.flushPerformers();
      if (current() && yearOnly) {
        // Metadata carries the suggested year, independent of the selected recording.
        this.touch(key);
        j.errors = 0;
        j.done++;
        this.schedule(j, delay);
        return;
      }
      if (!current() || this.waiting()) {
        this.schedule(j, delay);
        return;
      }
      const queries = lookupTerms(source);
      let tracks = [];
      for (const query of queries) {
        if (tracks.length || query !== queries[0]) {
          // Yield before any broader search so a card scan can take priority.
          await new Promise((resolve) => setTimeout(resolve, delay));
          if (!current() || this.waiting()) {
            this.schedule(j, delay);
            return;
          }
        }
        const rows = await room.lane.run(() =>
          room.player.search(query, "library", room.profile),
        );
        tracks.push(
          ...rows.filter((t) => t.artist).map((t) => trackData(t, query)),
        );
        result = classify(source, tracks);
        if (result.match) break;
      }
      result ??= { options: [] };
      j.errors = 0;
    } catch (e) {
      if (!current() || this.waiting()) {
        this.schedule(j, delay);
        return;
      }
      result = {
        error: source ? "Roon lookup failed" : "Track details unavailable",
      };
      j.errors++;
    }
    if (!current()) {
      this.schedule(j, delay);
      return;
    }
    // Never erase a previous usable result on a provider failure.
    if (!yearOnly && (!result.error || !this.cards.matches[key])) {
      this.cards.matches[key] = result;
      this.touch(key);
      j.dirty++;
    }
    j.done++;
    if (j.dirty >= 10 || j.done === j.keys.length) this.flush(j);
    if (j.errors >= 3) {
      this.pause(
        "Three consecutive lookups failed. Check the connection and resume.",
      );
      return;
    }
    this.schedule(j, j.done === j.keys.length ? 0 : delay);
  }
}
