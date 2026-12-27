import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Room } from "../server/room.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { Session } from "../server/roon.mjs";
import {
  playlistDirectory,
  playlistReader,
  playlistTrack,
  songKey,
} from "../server/playlist-browse.mjs";
import { appleYear, musicBrainzYear } from "../server/playlist-years.mjs";
import { Problem } from "../server/util.mjs";

const host = { host: true },
  guest = { host: false };
const pop = "sample-pop",
  soul = "sample-soul";
function setup(data = { tracks: demoCards }, fetcher, decks) {
  const store = {
    read: (key, fallback) => structuredClone(data[key] ?? fallback),
    save: (key, value) => {
      data[key] = structuredClone(value);
    },
  };
  const player = new Demo();
  const cards = new CardLibrary({ store, online: !!fetcher, fetcher });
  const room = new Room({ player, cards, store, demo: true, decks });
  const run = (action, body = {}, user = host) => room.run(user, action, body);
  async function select(enabled = [pop], mode = "playlists") {
    const { version } = await run("playlists", { refresh: true });
    return run("playlist-save", { version, mode, enabled });
  }
  async function finish() {
    for (let i = 0; i < 200 && room.library.job.running; i++) await delay(12);
    assert.equal(room.library.job.running, false);
    return room.library.status();
  }
  async function sync(online = false) {
    await run("playlist-sync", {
      version: (await run("playlists")).version,
      online,
    });
    return finish();
  }
  return { data, room, run, player, cards, select, sync, finish };
}
function fakeSession(levels) {
  let key;
  const history = [];
  const session = new Session(
    {
      browse(opts, cb) {
        key = opts.pop_all ? "root" : opts.item_key;
        history.push(key);
        assert(key in levels, "Unexpected browse or playback command");
        cb(null, { action: "list", list: { count: levels[key].length } });
      },
      load({ offset, count }, cb) {
        const rows = levels[key];
        cb(null, {
          offset,
          items: rows.slice(offset, offset + Math.min(count, 2)),
          list: { count: rows.length },
        });
      },
    },
    "zone",
    "playlists",
    () => true,
  );
  session.serverId = "same-core";
  return { session, history };
}
test("Roon playlists use fresh keys, paged reads, Dutch navigation and never execute menu actions", async () => {
  const row = {
    title: "01. Waterloo",
    subtitle: "ABBA",
    item_key: "record",
    image_key: "album",
    hint: "action_list",
  };
  const levels = {
    root: [{ title: "Bibliotheek", hint: "list", item_key: "library" }],
    library: [{ title: "Afspeellijsten", hint: "list", item_key: "dir" }],
    dir: [
      { title: "Do not run", hint: "action", item_key: "action" },
      { title: "Doubles", hint: "list", item_key: "other" },
      { title: "Test", hint: "list", item_key: "items" },
      { title: "Doubles", hint: "list", item_key: "duplicate" },
    ],
    items: [
      { title: "Play Playlist", hint: "action_list", item_key: "play" },
      { hint: "header" },
      row,
    ],
  };
  const { session, history } = fakeSession(levels);
  const { lists, ambiguous } = await playlistDirectory(session);
  assert.equal(ambiguous, 2);
  assert.equal(lists.length, 1);
  assert.equal(lists[0].name, "Test");
  assert(!("key" in lists[0]));
  const read = await playlistReader(session, lists[0].id);
  const first = await read();
  assert(!first.done && first.next === 2 && !first.tracks.length);
  const { tracks, done } = await read(first.next);
  assert(done);
  assert.deepEqual(tracks, [
    { title: "Waterloo", artist: "ABBA", offset: 2, artwork: "album" },
  ]);
  assert(!history.includes("play"));
  const expected = { ...tracks[0], playlist: lists[0].id };
  row.item_key = "new-key";
  assert.equal(
    (await playlistTrack(fakeSession(levels).session, expected)).key,
    "new-key",
  );
  row.title = "Different song";
  await assert.rejects(playlistTrack(session, expected), /changed/);
  row.title = "01. Waterloo";
  row.image_key = "different-album";
  await assert.rejects(playlistTrack(session, expected), /changed/);
  levels.dir[2].title = "Renamed";
  await assert.rejects(playlistTrack(session, expected), /unavailable/);
});
test("Roon listing, preview and sync are private and cannot inject a browse key", async () => {
  const { run, player } = setup();
  let actions = 0;
  player.select = async () => actions++;
  for (const op of [
    "playlists",
    "playlist-preview",
    "playlist-save",
    "playlist-sync",
  ])
    await assert.rejects(run(op, { refresh: true }, guest), { status: 403 });
  assert.equal((await run("playlists")).mode, "packs");
  const listing = await run("playlists", { refresh: true });
  assert.equal(listing.options.length, 2);
  const preview = await run("playlist-preview", { id: pop });
  assert.equal(preview.tracks.length, 3);
  assert.deepEqual(Object.keys(preview.tracks[0]).sort(), ["artist", "title"]);
  await assert.rejects(run("playlist-preview", { id: "play-now" }));
  for (const enabled of [["play-now"], [pop, pop], []]) {
    await assert.rejects(
      run("playlist-save", { version: 0, enabled, mode: "playlists" }),
    );
  }
  await assert.rejects(
    run("playlist-save", { version: 0, enabled: [pop], mode: "unknown" }),
  );
  assert.equal(actions, 0);
});
test("Playlist sync feeds each game without leaking songs, deduplicates lists and keeps QR play independent", async (t) => {
  const { room, player, run, select, sync } = setup();
  t.after(() => room.clock?.close());
  await run("mode", { mode: "cards" });
  const before = player.current;
  await select([pop, soul]);
  await sync();
  assert.equal(player.current, before);
  assert.equal(room.table.pool().length, 5);
  assert.equal(room.snapshot(guest).board.readyCards, 5);
  assert.equal(room.table.pool(true).length, 5);
  const hostRows = (await run("library")).rows.filter((r) => r.lists);
  assert.equal(hostRows.filter((r) => r.lists.length === 2).length, 1);
  assert(hostRows.every((r) => r.status === "matched" && r.date?.year));
  await run("draw", {}, guest);
  assert(room.card.key.startsWith("roon:"));
  assert.equal(player.current.title, room.card.title);
  for (const screen of [false, true]) {
    const snapshot = JSON.stringify(room.snapshot(guest, screen));
    assert(
      !snapshot.includes("Dance floor") &&
        !snapshot.includes("sample-pop") &&
        !snapshot.includes(room.card.key) &&
        !snapshot.includes(player.current.title),
    );
  }
  await run(
    "scan",
    { code: "hitstergame.com/nl/90001", round: room.card.round },
    guest,
  );
  assert.equal(room.card.key, "nl/aaaa0001/90001");
  await select([pop, soul], "both");
  assert.equal(room.table.pool().length, 7);
  await select([pop, soul], "packs");
  assert.equal(room.table.pool().length, 4);
  await run("pack-save", { selected: [], version: 0 });
  assert.equal(room.table.pool().length, 0);
  await select([pop, soul]);
  await run("game", {
    teams: ["A", "B"],
    rotate: true,
    duration: 15,
    extra: null,
    round: room.card.round,
    restart: true,
    rules: {
      style: "timeline",
      guard: true,
      pass: false,
      letters: false,
      reveal: "together",
      target: 10,
    },
  });
  await run("deal-starters");
  assert.deepEqual(room.table.missingStarters, []);
  assert.equal(room.table.drawn.size, 2);
  await run("draw");
  assert(
    ![...room.table.records.values()]
      .flat()
      .some((row) => row.title === room.card.title),
  );
});
test("Approved dates survive disabling, reordering, restarts, partial reads and offline refresh", async () => {
  const { run, data, select, sync } = setup(undefined, undefined, []);
  await select();
  await sync();
  const target = (await run("library")).rows[1];
  await run("year-save", {
    key: target.key,
    year: 1988,
    version: target.version,
  });
  await select([], "packs");
  assert.equal((await run("library")).rows.length, 0);
  await assert.rejects(
    run("playlist-save", { enabled: [pop], version: 0, mode: "playlists" }),
    { status: 409 },
  );
  const again = setup(data, undefined, []);
  await again.run("playlist-save", {
    enabled: [pop],
    version: 2,
    mode: "playlists",
  });
  const original = again.player.playlistReader.bind(again.player);
  again.player.playlistReader = async () => async (offset) => {
    if (offset) throw new Problem("Disconnected", 502);
    return {
      tracks: [{ title: "Partial", artist: "Guest", offset: 0 }],
      skipped: 0,
      next: 1,
      done: false,
    };
  };
  assert.equal((await again.sync()).failed, 1);
  assert.equal(again.room.table.pool().length, 3);
  again.player.playlistReader = async () => async () => {
    const page = await (await original(pop))();
    return {
      ...page,
      tracks: page.tracks
        .slice(1)
        .reverse()
        .map((t, offset) => ({ ...t, offset })),
    };
  };
  await again.sync();
  assert.equal(again.room.table.pool().length, 2);
  const saved = again.room.library.row(target.key);
  assert.equal(saved.date.year, 1988);
  assert(saved.date.verified);
  assert.equal(saved.source.title, target.source.title);
  assert(!JSON.stringify(data.playlists).includes("item_key"));
});
test("Year sync checks disabled card metadata before online search and leaves unknown songs out of Timeline", async () => {
  const calls = [];
  const x = setup(undefined, async (url) => {
    calls.push(url);
    return Response.json({
      recordings: [
        {
          title: "Somewhere Else",
          "artist-credit": [{ name: "Other" }],
          "first-release-date": "2002-03",
        },
      ],
    });
  });
  const track = {
    title: "Missing track",
    artist: "Fictional group",
    offset: 1,
  };
  await x.run("pack-save", { version: 0, selected: [] });
  x.player.playlistReader = async () => async () => ({
    tracks: [{ title: "Waterloo", artist: "ABBA", offset: 0 }, track],
    next: 2,
    done: true,
    skipped: 0,
  });
  await x.select();
  await x.sync(true);
  assert.equal(calls.length, 1);
  assert(!calls[0].includes("sample-pop"));
  assert.equal(x.room.table.pool().length, 2);
  assert.equal(x.room.table.pool(true).length, 1);
  assert.equal(x.room.library.date(songKey(track)), undefined);
  assert.equal(
    x.room.library.date(songKey({ title: "Waterloo", artist: "ABBA" })).year,
    1974,
  );
  await x.sync(false);
  assert.equal(calls.length, 1);
});
test("MusicBrainz suggestions require the same title and full artist credit and include competing release years", async () => {
  const track = {
    title: "Tadow",
    artist: "Masego, FKJ",
    playlist: "do-not-send",
    artwork: "private-art",
  };
  const hint = await musicBrainzYear(track, async (href, options) => {
    const u = new URL(href);
    assert.equal(u.host, "musicbrainz.org");
    assert.match(options.headers["User-Agent"], /Spinroom/);
    assert(!/do-not-send|private-art/.test(href));
    const row = {
      title: "Tadow",
      "artist-credit": [{ name: "Masego" }, { name: "FKJ" }],
    };
    return Response.json({
      recordings: [
        { ...row, "first-release-date": "2019-10-10" },
        { ...row, "first-release-date": "2017" },
        { ...row, "first-release-date": "2014", disambiguation: "live" },
        {
          ...row,
          "first-release-date": "2008",
          "artist-credit": [{ name: "Masego" }],
        },
        { ...row, title: "Another song", "first-release-date": "1990" },
      ],
    });
  });
  assert.deepEqual(hint, {
    year: 2017,
    source: "MusicBrainz",
    review: true,
    alternatives: [2019],
  });
});
test("Playlist jobs defer for music and pause without committing an incomplete list", async () => {
  const x = setup();
  await x.select();
  x.room.demo = false;
  await x.run("playlist-sync", { version: 1 });
  await delay(25);
  assert.match(x.room.library.status().waiting, /music/);
  await x.run("match-pause");
  assert.equal(x.data.playlists.lists[0].tracks.length, 0);
  x.room.demo = true;
  await x.sync();
  assert.equal(x.data.playlists.lists[0].tracks.length, 3);
});
test("A manual year saved while MusicBrainz is pending always wins", async () => {
  let finish, waiting;
  const looking = new Promise((resolve) => {
    waiting = resolve;
  });
  const x = setup(undefined, async () => {
    waiting();
    return new Promise((resolve) => {
      finish = resolve;
    });
  }, []);
  x.player.playlistReader = async () => async () => ({
    tracks: [{ title: "Midnight City", artist: "M83", offset: 0 }],
    next: 1,
    done: true,
    skipped: 0,
  });
  await x.select();
  await x.run("playlist-sync", { version: 1, online: true });
  await looking;
  const [row] = (await x.run("library")).rows;
  await x.run("year-save", { key: row.key, version: row.version, year: 2010 });
  finish(
    Response.json({
      recordings: [
        {
          title: "Midnight City",
          "artist-credit": [{ name: "M83" }],
          "first-release-date": "2011",
        },
      ],
    }),
  );
  await x.finish();
  assert.equal(x.room.library.date(row.key).year, 2010);
});
test("The year job backs off on provider outages and restarts without retrieving the playlist again", async () => {
  let failed = true,
    calls = 0;
  const x = setup(
    {},
    async () => {
      if (failed) return new Response("", { status: 503 });
      return Response.json({
        recordings: [
          {
            title: "Midnight City",
            "artist-credit": [{ name: "M83" }],
            "first-release-date": "2011-06-07",
          },
        ],
      });
    },
    [],
  );
  x.player.playlistReader = async () => async () => {
    calls++;
    return {
      tracks: [{ title: "Midnight City", artist: "M83", offset: 0 }],
      next: 1,
      done: true,
      skipped: 0,
    };
  };
  await x.select();
  await x.run("playlist-sync", { version: 1, online: true });
  for (let i = 0; i < 50 && !x.room.library.job.waiting; i++) await delay(12);
  assert.match(x.room.library.status().waiting, /Retrying/);
  assert.equal(x.room.table.pool().length, 1);
  assert.equal(x.room.table.pool(true).length, 0);
  await x.run("match-pause");
  failed = false;
  const provider = x.room.library.playlists.providers.mb;
  assert(provider.next > Date.now());
  provider.next = Date.now(); // simulate expiry of the provider's cooldown
  await x.sync(true);
  assert.equal(calls, 1);
  assert.equal(x.room.table.pool(true).length, 1);
  const saved = setup(x.data, undefined, []);
  assert.equal((await saved.run("library")).rows[0].date.year, 2011);
});
test("auditioning a synced playlist uses the same performer check as a game", async (t) => {
  const x = setup({}, undefined, []);
  t.after(() => x.room.audition.clear());
  const track = {
    title: "Example",
    artist: "Writer, Singer",
    artwork: "album",
    offset: 1,
  };
  x.player.playlistReader = async () => async () => ({
    tracks: [track],
    next: 2,
    done: true,
    skipped: 0,
  });
  x.player.playlistTrack = async () => ({ ...track, imageKey: track.artwork });
  await x.select();
  await x.sync();
  await x.player.control("pause");
  const status = x.player.status.bind(x.player);
  x.player.status = () => ({
    ...status(),
    imageKey: track.artwork,
    now: { title: track.title, artist: "Singer" },
  });
  const [row] = (await x.run("library")).rows;
  await x.run("match-play", {
    key: row.key,
    version: row.version,
    zone: "lounge",
    keep: true,
  });
  assert.equal(x.room.snapshot(host).audition?.starting, false);
  assert.equal(x.room.snapshot(guest).audition, undefined);
});

test("A playlist recording plays through its checked playlist menu, while pack matching ignores playlist entries", async (t) => {
  const x = setup({}, undefined, []);
  t.after(() => x.room.audition.clear());
  await x.select();
  await x.sync();
  x.player.search = () =>
    assert.fail("Playlist recordings must not rely on library search");
  await x.player.control("pause");
  const [row] = (await x.run("library")).rows;
  const expected = {
    key: row.key,
    version: row.version,
    zone: "lounge",
    keep: true,
  };
  await assert.rejects(x.run("match-play", expected, guest), { status: 403 });
  await x.run("match-play", expected);
  assert.equal(x.player.current.title, row.target.title);
  assert.equal(x.room.card, undefined);
  await assert.rejects(x.run("match-start", { scope: "all" }), /No cards left/);
  const status = await x.run("pack-sync");
  assert.equal(status.total, 0);
  await x.finish();
});
test("A playlist with no usable dates works in Buzzer but never supplies undated Timeline starters", async (t) => {
  const x = setup({}, undefined, []);
  t.after(() => x.room.clock?.close());
  x.player.playlistReader = async () => async () => ({
    tracks: [{ title: "Midnight City", artist: "M83", offset: 0 }],
    next: 1,
    done: true,
    skipped: 0,
  });
  await x.run("mode", { mode: "cards" });
  await x.select();
  await x.sync(true);
  const game = (style) =>
    x.run("game", {
      teams: ["A", "B"],
      rotate: true,
      duration: 15,
      extra: null,
      restart: true,
      rules: {
        style,
        guard: true,
        pass: false,
        letters: false,
        reveal: "together",
        target: 10,
        shared: style === "buzz",
      },
    });
  await game("timeline");
  assert.equal(x.room.snapshot(host).board.readyCards, 0);
  await assert.rejects(x.run("deal-starters"), /Match more songs/);
  await game("buzz");
  assert.equal(x.room.snapshot(guest).board.readyCards, 1);
  await x.run("draw");
  assert.equal(x.player.current.title, "Midnight City");
  assert(!x.room.snapshot(guest, true).board.answer);
});

test("Playlist progress names the blocking zone and tracks real pages without publishing partial imports", async () => {
  const x = setup({}, undefined, []);
  await x.select();
  x.room.demo = false;
  x.room.open = false;
  x.player.state = "paused";
  x.player.playing = () => true;
  x.player.activeZones = () => [{ display_name: "Study", state: "playing" }];
  x.player.playlistReader = async () => async (offset) => ({
    tracks: [{ title: "Sample " + offset, artist: "Band", year: 2000, offset }],
    skipped: offset ? 0 : 1,
    next: offset ? 3 : 2,
    total: 3,
    done: !!offset,
  });
  await x.run("playlist-sync", { version: 1 });
  const lib = x.room.library,
    j = lib.job;
  async function step() {
    clearTimeout(j.timer);
    await lib.step(j);
    clearTimeout(j.timer);
    return (await x.run("library")).job;
  }
  const wait = await step();
  assert.match(wait.waiting, /music to stop on Study/);
  assert.equal(wait.saved, 0);
  assert.equal(wait.listName, "Dance floor");
  assert.equal((await x.run("playlists")).syncing, true);
  assert(!JSON.stringify(x.room.snapshot(guest)).includes("Dance floor"));
  x.player.playing = () => false;
  const first = await step();
  assert.equal(first.position, 2);
  assert.equal(first.entries, 3);
  assert.equal(first.read, 1);
  assert.equal(first.skipped, 1);
  assert.equal(first.waiting, "");
  assert.equal(first.saved, 0);
  assert.equal(x.room.table.pool().length, 0);
  const last = await step();
  assert.equal(last.done, 1);
  assert.equal(last.saved, 2);
  assert.equal((await step()).running, false);
  assert.equal(x.room.table.pool(true).length, 2);
});
test("A private catalogue matches full performer names among writers and rejects covers, conflicts and live variants", async () => {
  const data = {};
  const x = setup(data, undefined, []);
  const tracks = [
    ["Daylight (2011 Remaster)", "Composer, Example Band, Writer"],
    ["Daylight", "Other Band"],
    ["Daylight (Live)", "Example Band"],
    ["New Horizons", "Writer, Alex, Sam"],
    ["New Horizons", "Writer, Sam"],
    ["Uncertain", "Blue Band, Green Band"],
    ["New Horizons (Take Me Home)", "Alex & Sam"],
    ["Midnight", "Alice Johnson"],
    ["Another One", "Example Band"],
  ].map(([title, artist], offset) => ({ title, artist, offset }));
  x.player.playlistReader = async () => async () => ({
    tracks,
    next: tracks.length,
    done: true,
    skipped: 0,
  });
  await x.select();
  await x.sync();
  assert.equal(x.room.table.pool(true).length, 0);
  data["playlist-catalogue"] = [
    { title: "Daylight", artist: "Example Band", year: 1971, source: "Chart" },
    { title: "New Horizons", artist: "Alex & Sam", year: 2020 },
    { title: "Uncertain", artist: "Blue Band", year: 1987 },
    { title: "Uncertain", artist: "Green Band", year: 2007 },
    { title: "Midnight", artist: "Johnson", year: 2013 },
    { title: "Another One", artist: "Example Band", year: 1993 },
  ];
  const lib = x.room.library;
  const row = lib.row(songKey(tracks.at(-1)));
  await x.run("year-save", { key: row.key, version: row.version, year: 1994 });
  x.player.playlistReader = async () =>
    assert.fail("Year-only sync must reuse saved tracks");
  await x.run("playlist-sync", { version: 1, yearsOnly: true });
  await x.finish();
  const years = () => tracks.map((t) => lib.date(songKey(t))?.year ?? null);
  assert.deepEqual(years(), [
    1971,
    null,
    null,
    2020,
    null,
    null,
    2020,
    null,
    1994,
  ]);
  assert.equal(lib.date(songKey(tracks[0])).source, "Chart");
  assert(lib.date(songKey(tracks[0])).review);
  assert(lib.date(row.key).verified);
  assert.equal(lib.playlists.saved.version, 1);
  const result = await x.run("year-match", { deck: "Roon/" + pop });
  assert(result);
  assert.deepEqual(years(), [
    1971,
    null,
    null,
    2020,
    null,
    null,
    2020,
    null,
    1994,
  ]);
});
test("An interrupted year pass resumes only for the same selection and lets the host change draw sources", async () => {
  const data = {};
  const fetcher = async () =>
    Response.json({
      recordings: [
        {
          title: "Missing date",
          "artist-credit": [{ name: "New Band" }],
          "first-release-date": "2002-05-01",
        },
      ],
    });
  const x = setup(data, fetcher, []);
  const track = {
    title: "Missing date",
    artist: "Writer, New Band",
    offset: 0,
  };
  x.player.playlistReader = async () => async () => ({
    tracks: [track],
    skipped: 0,
    next: 1,
    done: true,
  });
  await x.select([pop], "packs");
  await x.sync();
  const marker = "pending-playlist-years";
  data[marker] = { version: 0, online: true };
  x.room.library.playlists.resumeYears();
  assert(!x.room.library.job.running);
  data[marker] = { version: 1, online: true };
  const again = setup(data, fetcher, []);
  const lib = again.room.library;
  again.player.playlistReader = async () =>
    assert.fail("No playlist reads on resume");
  lib.playlists.resumeYears();
  const job = lib.job;
  clearTimeout(job.timer);
  await lib.step(job);
  clearTimeout(job.timer);
  assert.equal(lib.status().phase, "years");
  assert.equal(lib.status().total, 1);
  await assert.rejects(
    again.run("playlist-save", { version: 1, enabled: [], mode: "packs" }),
    { status: 409 },
  );
  await again.run("playlist-save", {
    version: 1,
    enabled: [pop],
    mode: "both",
  });
  assert.equal(data[marker].version, 2);
  assert(lib.status().running);
  lib.pause("", true);
  assert(data[marker]);
  const fresh = setup(data, fetcher, []);
  fresh.room.library.playlists.resumeYears();
  await fresh.finish();
  assert.equal(fresh.room.library.date(songKey(track)).year, 2002);
  assert.equal(fresh.room.library.status().found, 1);
  assert.equal(data[marker], null);
  assert.equal(fresh.room.library.playlists.saved.mode, "both");
});
test("Busy year requests show a countdown and allow other songs to proceed before retrying", async () => {
  const x = setup({}, async () => new Response("", { status: 503 }), []);
  const tracks = ["First", "Second"].map((title, offset) => ({
    title,
    artist: "Band",
    offset,
  }));
  x.player.playlistReader = async () => async () => ({
    tracks,
    skipped: 0,
    next: 2,
    done: true,
  });
  await x.select();
  await x.run("playlist-sync", { version: 1, online: true });
  const lib = x.room.library;
  const j = lib.job;
  for (let i = 0; i < 3; i++) {
    clearTimeout(j.timer);
    await lib.step(j);
    clearTimeout(j.timer);
  }
  const status = lib.status();
  assert(status.retrySeconds > 0 && status.retrySeconds <= 5);
  assert.equal(status.done, 0);
  assert.equal(status.total, 2);
  assert.equal(j.keys[0], songKey(tracks[1]));
  assert.equal(status.saved, 2);
  await x.run("match-pause");
  assert(!x.data["pending-playlist-years"]);
  assert.equal(lib.status().retrySeconds, undefined);
});

test("Only complete playlist songs reach play, with live year edits and separate filters on the same library", async (t) => {
  const x = setup({
    tracks: demoCards,
    "playlist-catalogue": [
      { title: "Midnight City", artist: "M83", year: 2011 },
    ],
  });
  const { room, player, run } = x;
  t.after(() => room.clock?.close());
  const tracks = [
    { title: "Midnight City", artist: "M83", offset: 0 },
    { title: "Tadow", artist: "Masego, FKJ", offset: 1 },
  ];
  player.playlistReader = async () => async () => ({
    tracks,
    next: 2,
    done: true,
    skipped: 0,
  });
  await x.select();
  await x.sync();
  await run("mode", { mode: "cards" });
  const game = {
    teams: [],
    rotate: true,
    duration: 15,
    extra: null,
    rules: {
      style: "classic",
      reveal: "private",
      target: 10,
      pass: false,
      guard: false,
      letters: false,
    },
  };
  await run("game", game);
  const remote = new Room({
    home: room,
    player: new Demo(),
    cards: room.cards,
    store: {
      read: (k, d) =>
        k === "room" ? { mode: "cards", id: "lounge", game } : d,
    },
    demo: true,
  });
  const counts = () =>
    [room, remote].map((r) => r.snapshot(guest).board.readyCards);
  assert.deepEqual(counts(), [2, 2]);
  await run("game", { ...game, rules: { ...game.rules, completeOnly: true } });
  assert.deepEqual(counts(), [1, 2]);
  const key = songKey(tracks[1]);
  const { rows } = await run("library");
  assert(rows.some((r) => r.key === key && !r.date));
  const { row } = await run("year-save", {
    key,
    version: room.library.row(key).version,
    year: 2017,
  });
  assert.deepEqual(counts(), [2, 2]);
  await run("year-save", { key, version: row.version, remove: true });
  assert.deepEqual(counts(), [1, 2]);
  await x.select([pop], "both");
  assert.deepEqual(counts(), [5, 6]);
  await x.select([pop], "playlists");
  await run("draw", {}, guest);
  assert.equal(room.card.key, songKey(tracks[0]));
  assert.equal(player.current.title, "Midnight City");
  assert.equal(room.library.date(room.card.key).year, 2011);
  assert(!JSON.stringify(room.snapshot(guest)).includes("Midnight City"));
});

test("Release dates check credited performers locally and skip other editions", async () => {
  const song = {
    title: "Daylight (Radio Edit)",
    artist: "Composer, Example Band, Writer",
    playlist: "secret-list",
    artwork: "private-art",
  };
  const result = await appleYear(song, async (href, options) => {
    const u = new URL(href);
    assert.equal(u.host, "itunes.apple.com");
    assert.equal(u.searchParams.get("term"), "daylight");
    assert(!/private-art|secret-list/.test(href));
    assert.equal(options.redirect, "error");
    const row = {
      kind: "song",
      trackName: "Daylight",
      artistName: "Example Band",
      releaseDate: "1997-03-03T00:00:00Z",
    };
    return Response.json({
      results: [
        row,
        { ...row, releaseDate: "2022-05-01" },
        { ...row, trackName: "Daylight (Live)", releaseDate: "1971" },
        { ...row, artistName: "Example", releaseDate: "1968" },
        {
          ...row,
          collectionArtistName: "Various Artists",
          releaseDate: "1960",
        },
        { ...row, kind: "music-video", releaseDate: "1955" },
      ],
    });
  });
  assert.deepEqual(result, {
    year: 1997,
    alternatives: [2022],
    source: "iTunes · credited performer",
    review: true,
  });
  assert.equal(
    await appleYear(song, async () =>
      Response.json({
        results: ["Example Band", "Composer"].map((artistName) => ({
          kind: "song",
          trackName: "Daylight",
          artistName,
          releaseDate: "1988",
        })),
      }),
    ),
    undefined,
  );
  const mb = await musicBrainzYear(song, async () =>
    Response.json({
      recordings: [
        {
          title: "Daylight",
          "artist-credit": [{ name: "Example Band" }],
          releases: [
            { date: "2012", "release-group": { "first-release-date": "1997" } },
          ],
        },
      ],
    }),
  );
  assert.equal(mb.year, 1997);
});

async function yearStep(lib) {
  const j = lib.job;
  clearTimeout(j.timer);
  await lib.step(j);
  clearTimeout(j.timer);
}
test("Year passes alternate lists, respect Retry-After, and recheck playback before using the opted-in fallback", async () => {
  const calls = [];
  const data = {};
  const x = setup(
    data,
    async (href) => {
      const u = new URL(href);
      calls.push(u.host);
      if (u.host === "musicbrainz.org")
        return new Response("", {
          status: 503,
          headers: { "retry-after": "80" },
        });
      return Response.json({
        results: [
          {
            kind: "song",
            artistName: "Band",
            trackName: u.searchParams.get("term").split(" ")[0],
            releaseDate: "2002",
          },
        ],
      });
    },
    [],
  );
  x.player.playlistReader = async (id) => async () => ({
    tracks: (id === pop ? ["One", "Two"] : ["Three", "Four"]).map(
      (title, offset) => ({ title, artist: "Band", offset }),
    ),
    skipped: 0,
    next: 2,
    done: true,
  });
  await x.select([pop, soul]);
  await x.sync(false);
  await x.run("playlist-sync", {
    version: 1,
    online: true,
    apple: true,
    yearsOnly: true,
  });
  const lib = x.room.library,
    job = lib.job;
  await yearStep(lib);
  assert.deepEqual(
    job.keys.map((k) => lib.playlists.items.get(k).track.title),
    ["One", "Three", "Two", "Four"],
  );
  assert.deepEqual(data["pending-playlist-years"], {
    version: 1,
    online: true,
    apple: true,
  });
  await yearStep(lib);
  assert(lib.playlists.providers.mb.next - Date.now() > 78000);
  x.room.demo = false;
  await yearStep(lib);
  assert.match(job.waiting, /music/);
  assert.deepEqual(calls, ["musicbrainz.org"]);
  x.room.demo = true;
  await yearStep(lib);
  assert.equal(lib.date(job.keys[0]).year, 2002);
  assert.equal(lib.status().appleFound, 1);
  await yearStep(lib);
  assert.deepEqual(calls, ["musicbrainz.org", "itunes.apple.com"]);
  lib.playlists.providers.apple.next = Date.now();
  await yearStep(lib);
  assert.equal(lib.date(job.keys[1]).year, 2002);
  assert.equal(calls.at(-1), "itunes.apple.com");
  lib.pause("", true);
  const again = setup(data, async () => assert.fail("Unexpected lookup"), []);
  again.room.library.playlists.resumeYears();
  assert(again.room.library.status().apple);
  again.room.library.pause();
  assert.equal(data["pending-playlist-years"], null);
});

test("An empty MusicBrainz result uses iTunes only with explicit permission and saves suggestions across restarts", async () => {
  const calls = [];
  const x = setup(
    {},
    async (href) => {
      calls.push(new URL(href).host);
      return Response.json({
        recordings: [],
        results: [
          {
            kind: "song",
            artistName: "Example",
            trackName: "Test",
            releaseDate: "2001-01-10",
          },
        ],
      });
    },
    [],
  );
  const track = { title: "Test", artist: "Example", offset: 0 };
  x.player.playlistReader = async () => async () => ({
    tracks: [track],
    skipped: 0,
    next: 1,
    done: true,
  });
  await x.select();
  await x.run("playlist-sync", { version: 1, online: false, apple: true });
  await x.finish();
  assert.deepEqual(calls, []);
  await x.run("playlist-sync", {
    version: 1,
    online: true,
    apple: "true",
    yearsOnly: true,
  });
  await x.finish();
  assert.deepEqual(calls, ["musicbrainz.org"]);
  x.room.library.playlists.providers.mb.next = Date.now();
  await x.run("playlist-sync", {
    version: 1,
    online: true,
    apple: true,
    yearsOnly: true,
  });
  await x.finish();
  assert.deepEqual(calls, [
    "musicbrainz.org",
    "musicbrainz.org",
    "itunes.apple.com",
  ]);
  const again = setup(x.data, undefined, []);
  assert.equal(again.room.library.date(songKey(track)).year, 2001);
  x.data["playlist-catalogue-extra"] = [
    { title: "Test", artist: "Example", year: 2009 },
  ];
  await x.run("playlist-sync", { version: 1, yearsOnly: true });
  await x.finish();
  assert.equal(x.room.library.date(songKey(track)).year, 2001);
});

test("A long outage is bounded and keeps checking later titles instead of losing the job", async () => {
  const x = setup({}, async () => new Response("", { status: 503 }), []);
  const tracks = ["a", "b", "c", "d"].map((title, offset) => ({
    title,
    offset,
    artist: "Band",
  }));
  x.player.playlistReader = async () => async () => ({
    tracks,
    skipped: 0,
    next: 4,
    done: true,
  });
  await x.select();
  await x.run("playlist-sync", { version: 1, online: true });
  const lib = x.room.library;
  for (let i = 0; i < 20 && lib.job.running; i++) {
    lib.playlists.providers.mb.next = Date.now();
    await yearStep(lib);
  }
  assert.equal(lib.status().running, false);
  assert.equal(lib.status().paused, false);
  assert.equal(lib.status().unresolved, 4);
  assert.equal(lib.status().done, 4);
  assert.equal(x.data["pending-playlist-years"], null);
});

test("A busy MusicBrainz and an empty fallback do not repeatedly query iTunes for the same song", async () => {
  const calls = [];
  const x = setup(
    {},
    async (url) => {
      const host = new URL(url).host;
      calls.push(host);
      return host === "musicbrainz.org"
        ? new Response("", { status: 503 })
        : Response.json({ results: [] });
    },
    [],
  );
  const track = { title: "Unknown", artist: "Example", offset: 0 };
  x.player.playlistReader = async () => async () => ({
    tracks: [track],
    skipped: 0,
    next: 1,
    done: true,
  });
  await x.select();
  await x.run("playlist-sync", { version: 1, online: true, apple: true });
  await x.finish();
  assert.deepEqual(calls, ["musicbrainz.org", "itunes.apple.com"]);
  assert.equal(x.room.library.status().unresolved, 1);
  assert(!x.room.library.date(songKey(track)));
});
