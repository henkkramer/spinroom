import { check, Problem } from "./util.mjs";
import { songKey, trackLimit } from "./playlist-browse.mjs";
import { localYears, musicBrainzYear, appleYear } from "./playlist-years.mjs";
import {
  PlaylistAlbums,
  musicBrainzAlbum,
  appleAlbum,
} from "./playlist-albums.mjs";

export const listDeck = (id) => "Roon/" + id;
const cacheLimit = 20000;
export class Playlists {
  catalog = new Map();
  items = new Map();
  // Provider clocks survive pause, resume and starting a fresh sync.
  providers = {
    mb: {
      name: "MusicBrainz",
      lookup: musicBrainzYear,
      album: musicBrainzAlbum,
      spacing: 1300,
      next: 0,
      failures: 0,
    },
    apple: {
      name: "iTunes",
      lookup: appleYear,
      album: appleAlbum,
      spacing: 3400,
      next: 0,
      failures: 0,
    },
  };
  constructor(library) {
    this.library = library;
    this.room = library.room;
    this.saved = this.room.store.read("playlists", {
      mode: "packs",
      enabled: [],
      lists: [],
      version: 0,
    });
    this.hints = this.room.store.read("playlist-years", {});
    this.index();
  }
  index() {
    this.items.clear();
    const tracks = new Map();
    for (const list of this.saved.lists) {
      if (!this.saved.enabled.includes(list.id)) continue;
      for (const row of list.tracks) {
        const key = songKey(row);
        if (!this.items.has(key)) {
          const track = { ...row, playlist: list.id };
          tracks.set(key, track);
          this.items.set(key, {
            deck: "Roon",
            number: this.items.size + 1,
            code: { key },
            track,
            lists: [],
          });
        }
        const item = this.items.get(key);
        if (!item.lists.includes(listDeck(list.id))) {
          if (item.lists.length)
            (item.alternates ??= []).push({ ...row, playlist: list.id });
          item.lists.push(listDeck(list.id));
        }
      }
    }
    this.library.cards.playlistTracks = tracks;
  }
  get active() {
    return this.saved.lists.filter((l) => this.saved.enabled.includes(l.id));
  }
  decks() {
    return this.active.map((l) => ({
      id: listDeck(l.id),
      name: l.name,
      count: l.tracks.length,
      playlist: true,
    }));
  }
  options() {
    const options = new Map(this.catalog);
    for (const list of this.saved.lists) {
      const available = options.get(list.id);
      options.set(list.id, {
        id: list.id,
        name: list.name,
        ...available,
        synced: list.synced,
        count: list.tracks.length,
        skipped: list.skipped,
        unavailable: !!this.loaded && !available,
      });
    }
    return [...options.values()];
  }
  state() {
    const { enabled, mode, version } = this.saved;
    return {
      options: this.options().map((o) => ({
        ...o,
        inPlay:
          enabled.includes(o.id) &&
          (this.room.settings.gameSources?.includes("Roon/" + o.id) ??
            mode !== "packs"),
      })),
      enabled,
      mode,
      version,
      online: this.library.cards.online,
      loaded: !!this.loaded,
      syncing: !!this.library.job?.running,
      ambiguous: this.ambiguous || 0,
    };
  }
  async browse(id) {
    const room = this.room;
    room.ready();
    check(!this.library.job?.running, "Pause the current sync first.", 409);
    const rev = room.revision,
      profile = room.profile;
    return room.lane.run(async () => {
      check(
        rev === room.revision && !room.scanning,
        "The room changed. Try again.",
        409,
      );
      if (id !== undefined) {
        check(this.catalog.has(id), "Refresh the Roon playlists first.", 409);
        const read = await room.player.playlistReader(
          id,
          profile,
          "playlist-preview",
        );
        const { tracks } = await read(0);
        return {
          tracks: tracks
            .slice(0, 5)
            .map(({ title, artist }) => ({ title, artist })),
        };
      }
      const { lists, ambiguous } = await room.player.playlists(profile);
      this.catalog = new Map(lists.map((l) => [l.id, l]));
      this.ambiguous = ambiguous;
      this.loaded = true;
      return this.state();
    });
  }
  // Changing the draw preset leaves row versions and the active job intact.
  setMode(mode) {
    check(
      ["packs", "playlists", "both"].includes(mode),
      "Choose a draw source.",
    );
    check(
      mode !== "playlists" || this.saved.enabled.length,
      "Enable a playlist first.",
    );
    const next = { ...this.saved, mode, version: this.saved.version + 1 };
    this.room.store.save("playlists", next);
    this.saved = next;
    this.library.readyCache = undefined;
    if (this.library.job?.running && this.library.job.online)
      this.rememberYears(true);
    this.room.deviceRoom?.changed();
  }
  save({ enabled, mode = this.saved.mode, version }) {
    check(
      version === this.saved.version,
      "Playlist choices changed. Refresh before saving.",
      409,
    );
    check(
      ["packs", "playlists", "both"].includes(mode),
      "Choose a draw source.",
    );
    check(
      Array.isArray(enabled) &&
        enabled.length <= 100 &&
        new Set(enabled).size === enabled.length,
      "Choose up to 100 different playlists.",
    );
    check(
      mode !== "playlists" || enabled.length,
      "Enable a playlist or choose Packs.",
    );
    const job = this.library.job;
    const sourceOnly =
      job?.scope === "playlists" &&
      job.phase === "years" &&
      enabled.length === this.saved.enabled.length &&
      enabled.every((id) => this.saved.enabled.includes(id));
    check(!job?.running || sourceOnly, "Pause the current sync first.", 409);
    const lists = new Map(this.saved.lists.map((l) => [l.id, l]));
    for (const id of enabled) {
      check(
        lists.has(id) || this.catalog.has(id),
        "Choose a playlist from this Roon server.",
      );
      if (!lists.has(id))
        lists.set(id, { id, name: this.catalog.get(id).name, tracks: [] });
    }
    check(
      !this.room.scanning && !this.room.deviceRoom?.scanning,
      "Wait until the current draw finishes.",
      409,
    );
    this.commit({
      enabled,
      mode,
      version: version + 1,
      lists: [...lists.values()],
    });
    if (!sourceOnly) this.library.job = null;
    else if (job.running && job.online) this.rememberYears(true);
    return this.state();
  }
  commit(next) {
    this.room.store.save("playlists", next);
    this.saved = next;
    this.index();
    this.library.reindex();
  }
  // This goes only to signed-in hosts through the existing library snapshot.
  // Never send Roon keys, track names or unfinished rows to playing phones.
  progress(j) {
    const now = Date.now();
    const list = j.albumList
      ? this.saved.lists.find((l) => l.id === j.albumList)
      : j.phase === "tracks"
        ? this.saved.lists.find((l) => l.id === j.keys[j.done])
        : null;
    return {
      phase: j.phase,
      albumList: j.albumList,
      albumMissing: j.albumMissing,
      albumRows: j.albumRows,
      albumTotal: j.albumTotal,
      failed: j.failed,
      problem: j.problem,
      online: j.online,
      apple: j.apple,
      provider: j.provider,
      appleFound: j.appleFound,
      listName: list?.name,
      read: j.rows?.length ?? 0,
      position: j.rows ? j.offset : 0,
      entries: j.rows ? j.total : undefined,
      skipped: j.rows ? j.skipped : 0,
      saved: this.items.size,
      found: j.found,
      unresolved: j.unresolved,
      idleSeconds: Math.max(0, Math.floor((now - j.progressAt) / 1000)),
      retrySeconds:
        j.running && j.retryAt
          ? Math.max(0, Math.ceil((j.retryAt - now) / 1000))
          : undefined,
    };
  }
  // Resume only the host's pending metadata work. No Roon browse keys or
  // playlist names are needed. A manual pause cancels automatic resumption.
  rememberYears(active) {
    this.room.store.save(
      "pending-playlist-years",
      active
        ? {
            version: this.saved.version,
            online: true,
            ...(this.library.job?.apple ? { apple: true } : {}),
            ...(this.library.job?.albumList
              ? { albumList: this.library.job.albumList }
              : {}),
          }
        : null,
    );
  }
  resumeYears() {
    const pending = this.room.store.read("pending-playlist-years", null);
    if (
      !pending ||
      pending.online !== true ||
      pending.version !== this.saved.version ||
      !this.saved.enabled.length ||
      !this.items.size ||
      this.library.job
    )
      return;
    if (
      !this.library.cards.online ||
      (pending.albumList !== undefined &&
        !this.saved.enabled.includes(pending.albumList))
    )
      return this.rememberYears(false);
    this.sync(
      {
        version: pending.version,
        online: true,
        apple: pending.apple === true,
        albumList: pending.albumList,
        yearsOnly: true,
      },
      true,
    );
  }
  sync(
    { version, online = false, yearsOnly = false, apple = false, albumList },
    recovering = false,
  ) {
    const lib = this.library;
    check(!lib.job?.running, "A sync is already running.", 409);
    check(
      version === this.saved.version,
      "Playlist choices changed. Refresh before syncing.",
      409,
    );
    check(this.saved.enabled.length, "Enable at least one Roon playlist.");
    check(typeof yearsOnly === "boolean", "Choose songs or years.");
    if (yearsOnly) check(this.items.size, "Sync a playlist first.");
    if (albumList !== undefined)
      check(
        yearsOnly &&
          typeof albumList === "string" &&
          !!albumList &&
          this.active.some((l) => l.id === albumList && l.tracks.length),
        "Choose an enabled, synced playlist for album dates.",
      );
    if (!recovering) this.room.ready();
    const network = online === true && lib.cards.online;
    const fallback = network && apple === true;
    const prev = lib.job;
    const resume =
      prev?.scope === "playlists" &&
      prev.paused &&
      prev.albumList === albumList &&
      (!yearsOnly || prev.phase === "years" || prev.phase === "albums") &&
      prev.online === network &&
      prev.apple === fallback &&
      prev.profile === this.room.profile;
    lib.job = resume
      ? {
          ...prev,
          reader: undefined,
          rows: undefined,
          waiting: "",
          running: true,
          paused: false,
        }
      : {
          scope: "playlists",
          deck: "",
          phase: albumList ? "albums" : "tracks",
          albumList,
          keys: [...this.saved.enabled],
          done: yearsOnly ? this.saved.enabled.length : 0,
          running: true,
          paused: false,
          online: network,
          apple: fallback,
          appleFound: 0,
          profile: this.room.profile,
          failed: 0,
          dirty: 0,
          found: 0,
          unresolved: 0,
          retries: new Map(),
          appleMisses: new Set(),
          waiting: "",
        };
    if (albumList && lib.job.phase === "albums") {
      const tracks = this.active.find((l) => l.id === albumList).tracks;
      const entries = new Map(tracks.map((track) => [songKey(track), track]));
      lib.job.albums = new PlaylistAlbums(entries);
      lib.job.albumRows = 0;
      lib.job.keys = [...entries.keys()].filter((k) => !lib.date(k));
      lib.job.albumMissing = lib.job.keys.length;
      lib.job.done = 0;
    }
    if (lib.job.phase !== "tracks" && network) this.rememberYears(true);
    lib.job.progressAt = Date.now();
    lib.job.retryAt = undefined;
    lib.schedule(lib.job, 0);
    return lib.status();
  }
  flush(j) {
    if (j.dirty) {
      this.room.store.save("playlist-years", this.hints);
      j.dirty = 0;
      this.room.changed();
    }
  }
  saveDates(j, keys, hint, apple = false) {
    for (const key of keys) {
      if (this.library.date(key)) continue;
      this.hints[key] = hint;
      this.library.touch(key);
      j.dirty++;
      j.found++;
      if (apple) j.appleFound++;
    }
    if (j.dirty >= 10) this.flush(j);
  }
  async lookup(j, key) {
    const lib = this.library;
    const later = (ms = 0) => lib.schedule(j, ms);
    const group = j.groups?.get(key);
    const track = group || this.items.get(key)?.track;
    const keys = group ? [...group.keys] : [key];
    const dated = () => keys.every((k) => lib.date(k));
    const finish = (retry = false) => {
      j.fallback = undefined;
      const tries = j.retries.get(key) || 0;
      if (retry && tries < 2) {
        j.retries.set(key, tries + 1);
        j.keys.push(...j.keys.splice(j.done, 1));
      } else {
        if (retry) j.unresolved++;
        j.retries.delete(key);
        j.done++;
        j.progressAt = Date.now();
      }
    };
    if (!track || dated()) {
      finish();
      return later();
    }

    // One HTTP request per step. Recheck all zones, manual edits and the
    // selected profile before switching providers or trying another title.
    const now = Date.now();
    const mb = this.providers.mb;
    const apple = this.providers.apple;
    // When iTunes already gave a definitive miss during a MusicBrainz
    // outage, revisit only MusicBrainz once it has recovered. Don't repeat
    // identical iTunes requests for the entire backlog.
    const appleMiss = j.appleMisses.has(key);
    if (appleMiss && mb.failures && mb.next > now) {
      j.unresolved++;
      finish();
      return later();
    }
    const bypassBusy =
      j.apple &&
      !appleMiss &&
      mb.failures &&
      mb.next > Math.max(now, apple.next);
    const source = j.fallback || bypassBusy ? apple : mb;
    j.provider = source.name;
    const wait = source.next - now;
    if (wait > 0) {
      if (source.failures) {
        j.waiting =
          source.name + " unavailable. Songs saved. Retrying missing years.";
        j.retryAt = source.next;
      }
      return later(Math.min(wait, 3600000));
    }
    source.next = now + source.spacing;
    let hint,
      failed = false;
    try {
      hint = await (group ? source.album : source.lookup)(
        track,
        lib.cards.fetcher,
      );
    } catch (error) {
      failed = true;
      const backoff = [5000, 15000, 30000, 60000][
        Math.min(source.failures++, 3)
      ];
      source.next = Date.now() + Math.max(backoff, error?.retryMs || 0);
    }
    if (!failed) source.failures = 0;
    if (j !== lib.job || !j.running) return;
    if (dated()) {
      finish();
    } else if (hint) {
      this.saveDates(j, keys, hint, source === apple);
      finish();
    } else if (source === mb && j.apple && !appleMiss) {
      j.fallback = { failed };
      j.provider = apple.name;
    } else {
      if (source === apple && !failed) j.appleMisses.add(key);
      const retry = !!(
        failed ||
        (bypassBusy && !j.fallback) ||
        j.fallback?.failed
      );
      finish(retry);
      if (retry) this.flush(j);
      if (
        failed &&
        j.done < j.keys.length &&
        (!j.apple || Math.min(mb.next, apple.next) > Date.now())
      ) {
        const next = j.apple && apple.next < mb.next ? apple : mb;
        j.provider = next.name;
        j.waiting =
          next.name + " unavailable. Songs saved. Retrying missing years.";
        j.retryAt = next.next;
        return later(Math.min(3600000, Math.max(0, next.next - Date.now())));
      }
    }
    later();
  }
  async readAlbums(j) {
    const lib = this.library,
      room = this.room;
    const active = () => lib.job === j && j.running;
    // Load one short page per turn through the same low-priority lane as
    // playlist sync. A partial index cannot establish a unique album.
    if (j.keys.length && j.albums.wanted.size && room.player.albumReader) {
      const rev = room.revision;
      try {
        const page = await room.lane.run(async () => {
          if (!j.reader || j.rev !== rev) {
            j.reader = await room.player.albumReader(j.profile);
            j.albums.covers.clear();
            j.rev = rev;
            j.albumRows = 0;
          }
          if (active()) return j.reader(j.albumRows);
        });
        if (!active()) return;
        if (rev !== room.revision) {
          j.reader = undefined;
          return lib.schedule(j, 300);
        }
        j.albums.collect(page.albums);
        j.albumRows = page.next;
        j.albumTotal = page.total;
        j.progressAt = Date.now();
        if (!page.done) return lib.schedule(j, room.demo ? 10 : 300);
      } catch (error) {
        if (!active()) return;
        j.albums.covers.clear();
        j.problem =
          "Roon’s Albums list could not be read. Only saved album details were used.";
      }
    }
    j.reader = undefined;
    j.groups = j.albums.groups(
      (key) => lib.date(key),
      room.store.read("playlist-album-catalogue", []),
    );
    j.keys = [];
    for (const [id, group] of j.groups) {
      if (group.local) this.saveDates(j, group.keys, group.local);
      else if (j.online) j.keys.push(id);
    }
    this.flush(j);
    j.phase = "years";
    j.progressAt = Date.now();
    j.done = 0;
    lib.schedule(j, 0);
  }
  async step(j) {
    const lib = this.library,
      room = this.room,
      delay = room.demo ? 30 : 300;
    const current = () => j === lib.job && j.running;
    const later = (ms = delay) => lib.schedule(j, ms);
    if (j.profile !== room.profile)
      return lib.pause(
        "Roon profile changed. Refresh your playlists and sync again.",
      );
    const wasWaiting = j.waiting;
    j.retryAt = undefined;
    j.waiting = lib.waiting(true);
    if (wasWaiting !== j.waiting) j.progressAt = Date.now();
    if (j.waiting) {
      this.flush(j);
      later(4000);
      return;
    }
    if (j.phase === "albums") return this.readAlbums(j);
    if (j.done === j.keys.length) {
      if (j.phase === "tracks") {
        const local = localYears(lib);
        const pending = new Map();
        for (const [key, { track }] of this.items) {
          if (lib.date(key)) continue;
          const hint = local(track);
          if (hint) {
            this.hints[key] = hint;
            lib.touch(key);
            j.dirty++;
          } else if (j.online) {
            if (!pending.has(track.playlist)) pending.set(track.playlist, []);
            pending.get(track.playlist).push(key);
          }
        }
        // Interleave enabled playlists so one large list cannot starve the others.
        const keys = [];
        let lists = [...pending.values()];
        for (let i = 0; lists.length; i++) {
          for (const list of lists) keys.push(list[i]);
          lists = lists.filter((list) => list.length > i + 1);
        }
        this.flush(j);
        if (keys.length) {
          this.rememberYears(true);
          j.phase = "years";
          j.progressAt = Date.now();
          j.keys = keys;
          j.done = 0;
          later(0);
          return;
        }
      }
      this.flush(j);
      if (j.online) this.rememberYears(false);
      if (j.albumList) {
        j.albumMissing = [...j.albums.tracks.keys()].filter(
          (key) => !lib.date(key),
        ).length;
        j.albums = undefined;
        j.groups = undefined;
      }
      j.running = false;
      j.waiting = j.failed
        ? "Some playlists could not be refreshed. Their previous songs were kept."
        : "";
      room.changed();
      return;
    }
    const key = j.keys[j.done];
    if (j.phase === "years") return this.lookup(j, key);
    const rev = room.revision;
    try {
      const page = await room.lane.run(async () => {
        if (!j.reader || j.rev !== rev) {
          j.reader = await room.player.playlistReader(key, j.profile);
          j.rows = [];
          j.total = undefined;
          j.rev = rev;
          j.offset = 0;
          j.skipped = 0;
        }
        if (current()) return j.reader(j.offset);
      });
      if (!current()) return;
      if (rev !== room.revision) {
        j.reader = undefined;
        later();
        return;
      }
      j.rows.push(...page.tracks);
      j.skipped += page.skipped;
      j.offset = page.next;
      j.total = page.total;
      j.progressAt = Date.now();
      check(j.rows.length <= trackLimit, "Playlist too large.", 413);
      if (!page.done) {
        later();
        return;
      }
      check(
        j.rows.length || !j.skipped,
        "Roon returned no identifiable tracks. The previous sync was kept.",
        502,
      );
      const tracks = [...new Map(j.rows.map((t) => [songKey(t), t])).values()];
      const lists = this.saved.lists.map((l) =>
        l.id === key
          ? { ...l, tracks, synced: Date.now(), skipped: j.skipped }
          : l,
      );
      check(
        lists.reduce((n, l) => n + l.tracks.length, 0) <= cacheLimit,
        "Playlist library limit reached. Use smaller playlists.",
        413,
      );
      if (room.scanning || room.deviceRoom?.scanning) {
        j.reader = undefined;
        later();
        return;
      }
      this.commit({ ...this.saved, lists });
    } catch (error) {
      if (!current()) return;
      if (!(error instanceof Problem)) throw error;
      j.failed++;
      const list = this.saved.lists.find((l) => l.id === key);
      j.problem = list?.name
        ? list.name + " · " + error.message
        : error.message;
    }
    j.reader = undefined;
    j.rows = undefined;
    j.done++;
    j.progressAt = Date.now();
    later();
  }
}
