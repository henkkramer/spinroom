import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Room } from "../server/room.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { Session } from "../server/roon.mjs";
import {
  albumReader,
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

test("Album pages use only the library, match artwork and leave playlist keys stable", async () => {
  const track = {
    title: "1. Daylight",
    subtitle: "The Singers",
    hint: "action_list",
    item_key: "do-not-open",
    image_key: "art",
    album: { title: "Volume 4", artist: "The Singers", year: 1994 },
  };
  const levels = {
    root: [{ title: "Bibliotheek", hint: "list", item_key: "lib" }],
    lib: [
      { title: "Albums", hint: "list", item_key: "albums" },
      { title: "Playlists", hint: "list", item_key: "lists" },
    ],
    albums: [
      { hint: "header", title: "Albums" },
      { hint: "action", item_key: "shuffle" },
      {
        title: "Volume 4",
        subtitle: "The Singers",
        image_key: "art",
        hint: "list",
        item_key: "album",
        release_year: 1994,
      },
    ],
    lists: [{ title: "List", hint: "list", item_key: "tracks" }],
    tracks: [track],
  };
  const { session, history } = fakeSession(levels);
  const read = await albumReader(session);
  assert.deepEqual((await read(0)).albums, []);
  const page = await read(2);
  assert(page.done);
  assert.deepEqual(page.albums, [
    {
      album: "Volume 4",
      albumArtist: "The Singers",
      artwork: "art",
      albumYear: 1994,
    },
  ]);
  const { lists } = await playlistDirectory(session);
  const { tracks } = await (await playlistReader(session, lists[0].id))();
  assert.equal(tracks[0].albumYear, 1994);
  assert.equal(tracks[0].album, "Volume 4");
  assert.equal(tracks[0].albumArtist, "The Singers");
  assert.equal(
    songKey(tracks[0]),
    songKey({ title: "Daylight", artist: "The Singers", artwork: "art" }),
  );
  assert(!history.some((k) => ["shuffle", "album", "do-not-open"].includes(k)));
});
const albumTrack = (title, artwork = "art", extra = {}) => ({
  title,
  artist: "Writer, The Singers",
  artwork,
  ...extra,
});
const albumRow = (album, artwork = "art", extra = {}) => ({
  album,
  artwork,
  albumArtist: "The Singers",
  ...extra,
});
const albumResponse = (album, year, extra = {}) => ({
  title: album,
  "primary-type": "Album",
  "artist-credit": [{ name: "The Singers" }],
  "first-release-date": String(year),
  ...extra,
});
function albumFixture(tracks, albums, fetcher, other = []) {
  const data = {
    playlists: {
      mode: "packs",
      version: 7,
      enabled: [pop, soul],
      lists: [
        { name: "Private favourites", id: pop, tracks },
        { name: "Other", id: soul, tracks: other },
      ],
    },
  };
  const x = setup(data, fetcher, []);
  x.player.playlistReader = () => assert.fail("No playlist refresh");
  x.player.albumReader = async () => async () => ({
    albums,
    next: albums.length,
    total: albums.length,
    done: true,
  });
  x.player.select = () => assert.fail("No playback");
  x.start = (options = {}) =>
    x.run("playlist-sync", {
      version: 7,
      albumList: pop,
      online: !!fetcher,
      yearsOnly: true,
      ...options,
    });
  x.date = (track) => x.room.library.date(songKey(track));
  return x;
}
test("One album query resolves a group, preserves corrections, skips other lists and never transmits track names, playlist names or artwork", async () => {
  const tracks = [
    "Secret Song",
    "Hidden Song",
    "Manual",
    "Existing",
    "Fourth track",
  ].map((title) => albumTrack(title, "private-key"));
  const other = albumTrack("Not selected", "private-key");
  let calls = 0;
  const x = albumFixture(
    tracks,
    [albumRow("Volume 4", "private-key")],
    async (href) => {
      const url = new URL(href);
      calls++;
      assert.equal(url.pathname, "/ws/2/release-group");
      assert.match(url.searchParams.get("query"), /releasegroup:"volume 4"/);
      assert.doesNotMatch(
        decodeURIComponent(href),
        /private|song|manual|hidden|secret|writer/i,
      );
      const row = x.room.library.row(songKey(tracks[2]));
      await x.run("year-save", {
        key: row.key,
        version: row.version,
        year: 1987,
      });
      return Response.json({
        "release-groups": [
          albumResponse("Volume 4", 1994),
          albumResponse("Volume 41", 2001),
          albumResponse("Volume 4", 2006, {
            "secondary-types": ["Compilation"],
          }),
          albumResponse("Volume 4", 2004, {
            "artist-credit": [{ name: "Other Singers" }],
          }),
        ],
      });
    },
    [other],
  );
  const original = { year: 1990, source: "Earlier suggestion", review: true };
  x.room.library.playlists.hints[songKey(tracks[3])] = original;
  await assert.rejects(
    x.run(
      "playlist-sync",
      { albumList: pop, version: 7, yearsOnly: true },
      guest,
    ),
    { status: 403 },
  );
  await assert.rejects(x.start({ albumList: "unknown" }));
  await assert.rejects(x.start({ yearsOnly: false }));
  await x.start();
  const job = await x.finish();
  assert.equal(calls, 1);
  assert.equal(job.albumMissing, 0);
  assert.equal(job.found, 3);
  assert.equal(job.total, 1);
  assert.deepEqual(
    tracks.map((t) => x.date(t)?.year),
    [1994, 1994, 1987, 1990, 1994],
  );
  assert(x.date(tracks[2]).verified);
  assert(x.date(tracks[0]).review);
  assert.match(x.date(tracks[0]).source, /MusicBrainz album · Volume 4/);
  assert.equal(x.date(other), undefined);
  assert.equal(x.data.playlists.mode, "packs");
  assert.equal(x.data["pending-playlist-years"], null);
  const again = setup(x.data, undefined, []);
  assert.equal(again.room.library.date(songKey(tracks[0])).year, 1994);
  assert.doesNotMatch(
    JSON.stringify(x.room.snapshot(guest, true)),
    /Private favourites|Volume 4|private-key|Hidden Song/,
  );
});
test("Album lookup skips compilations, ambiguous artwork, conflicting dates, mismatched performers and special versions", async () => {
  const tracks = [
    albumTrack("One", "greatest"),
    albumTrack("Two", "compilation"),
    albumTrack("Three", "conflict"),
    albumTrack("Four", "same-cover"),
    albumTrack("Five", "artist"),
    albumTrack("Six (Live)"),
    albumTrack("Seven", "reissue"),
    albumTrack("Eight", "different"),
    albumTrack("Nine", "no-image"),
  ];
  const x = albumFixture(
    tracks,
    [
      albumRow("Greatest Hits", "greatest"),
      albumRow("Collection", "compilation"),
      albumRow("Conflicting album", "conflict"),
      albumRow("Volume 4", "same-cover"),
      albumRow("Volume 5", "same-cover"),
      albumRow("Unknown", "artist", { albumArtist: "Various Artists" }),
      albumRow("Volume 3"),
      albumRow("Volume 6 (2019 remaster)", "reissue"),
      albumRow("Other", "different", { albumArtist: "Other Band" }),
    ],
    async (href) => {
      assert.match(href, /conflicting/i);
      return Response.json({
        "release-groups": [
          albumResponse("Conflicting album", 1990),
          albumResponse("Conflicting album", 1991),
        ],
      });
    },
  );
  await x.start();
  const status = await x.finish();
  assert.equal(status.total, 1);
  assert.equal(status.found, 0);
  assert.equal(status.albumMissing, tracks.length);
  assert(!tracks.some((t) => x.date(t)));
});
test("Offline album lookup uses Roon metadata or agreeing tracks on one album, never two conflicting years", async () => {
  const named = (title, album, year) =>
    albumTrack(title, album, { album, albumArtist: "The Singers", year });
  const tracks = [
    albumTrack("A"),
    named("One", "Birds", 1990),
    named("Two", "Birds", 1990),
    named("Three", "Birds"),
    named("Blue", "Red", 1970),
    named("Gold", "Red", 1971),
    named("Silver", "Red"),
    albumTrack("Solo", "solo", {
      album: "Single record",
      albumYear: 2000,
      artist: "The Singers",
    }),
  ];
  const x = albumFixture(tracks, [
    albumRow("Volume 4", "art", { albumYear: 1994 }),
  ]);
  await x.start({ online: true, apple: true });
  const result = await x.finish();
  assert.equal(result.found, 3);
  assert.equal(result.albumMissing, 1);
  assert.deepEqual(
    tracks.map((t) => x.date(t)?.year),
    [1994, 1990, 1990, 1990, 1970, 1971, undefined, 2000],
  );
  assert(!x.data["pending-playlist-years"]);
});
test("Instrumental tracks in either language need an explicit original album date", async () => {
  const tracks = [
    albumTrack("One (Instrumental)"),
    albumTrack("Two (Instrumentaal)"),
    albumTrack("Three (Karaoke)"),
    albumTrack("Four (Instrumental)", "second"),
    albumTrack("Five (Instrumentaal)", "second"),
    albumTrack("Six", "second", { year: 2001 }),
    albumTrack("Seven", "second", { year: 2001 }),
    albumTrack("Eight", "second"),
    albumTrack("Nine (Instrumental)", "third"),
  ];
  const x = albumFixture(tracks, [
    albumRow("Volume 4"),
    albumRow("Volume 5", "second"),
    albumRow("Volume 6", "third", { albumYear: 2002 }),
  ]);
  x.data["playlist-album-catalogue"] = [
    { album: "Volume 4", artist: "The Singers", year: 2000 },
  ];
  await x.start();
  assert.equal((await x.finish()).found, 4);
  assert.deepEqual(
    tracks.map((t) => x.date(t)?.year),
    [2000, 2000, undefined, undefined, undefined, 2001, 2001, 2001, 2002],
  );
});
test("Album pass survives restart for just the chosen list and uses iTunes only after a MusicBrainz miss", async () => {
  const tracks = [albumTrack("First"), albumTrack("Second")],
    seen = [];
  const x = albumFixture(tracks, [albumRow("Volume 5")], async (href) => {
    const url = new URL(href);
    seen.push(url.hostname);
    if (url.hostname === "musicbrainz.org")
      return Response.json({ "release-groups": [] });
    assert.equal(url.searchParams.get("entity"), "album");
    return Response.json({
      results: [
        {
          collectionType: "Album",
          artistName: "The Singers",
          collectionName: "Volume 5",
          releaseDate: "1995-02-01",
        },
      ],
    });
  });
  await x.start({ apple: true });
  x.room.library.pause("", true);
  assert.equal(x.data["pending-playlist-years"].albumList, pop);
  x.room.library.job = null;
  x.room.library.playlists.resumeYears();
  const job = await x.finish();
  assert.equal(job.appleFound, 2);
  assert.deepEqual(seen, ["musicbrainz.org", "itunes.apple.com"]);
  assert.equal(x.date(tracks[0]).year, 1995);
  assert.equal(x.data["pending-playlist-years"], null);
});

test("Album lookup handles numbered titles in either order and keeps neighbouring volumes separate", async () => {
  const tracks = [albumTrack("Little song"), albumTrack("Next song")];
  const x = albumFixture(
    tracks,
    [albumRow("The Singers 43 - Happy Days")],
    async () =>
      Response.json({
        "release-groups": [
          albumResponse("Happy Days - 43", 2022),
          albumResponse("Happy Days - 4", 1983),
          albumResponse("43 - Other songs", 1991),
          albumResponse("Happy Days", 2001),
        ],
      }),
  );
  await x.start();
  assert.equal((await x.finish()).found, 2);
  assert.equal(x.date(tracks[0]).year, 2022);
});
test("Album lookup discards a partial index and waits for all playback to stop before the next page", async () => {
  const x = albumFixture([albumTrack("Song")], []);
  x.room.demo = false;
  x.room.open = false;
  x.player.state = "paused";
  const pages = [];
  x.player.albumReader = async () => async (offset) => {
    pages.push(offset);
    if (offset) throw Error("Roon went away");
    return {
      albums: [albumRow("Only copy so far", "art", { albumYear: 1994 })],
      next: 1,
      total: 2,
      done: false,
    };
  };
  const lib = x.room.library;
  lib.schedule = () => {};
  await x.start();
  await lib.step(lib.job);
  assert.deepEqual(pages, [0]);
  x.player.playing = () => true;
  await lib.step(lib.job);
  assert.match(lib.status().waiting, /Waiting for music/);
  assert.deepEqual(pages, [0]);
  x.player.playing = () => false;
  await lib.step(lib.job);
  await lib.step(lib.job);
  assert.deepEqual(pages, [0, 1]);
  assert.match(lib.status().problem, /Albums list/);
  assert.equal(x.date(albumTrack("Song")), undefined);
});

test("A private cover can identify an unlisted album but cannot override Roon or uncertain artwork", async () => {
  const tracks = [
    albumTrack("A", "not-in-library"),
    albumTrack("B", "not-in-library", { artist: "Wrong artist" }),
    albumTrack("C", "conflict"),
    albumTrack("D", "ambiguous"),
    albumTrack("E", "duplicate"),
    albumTrack("F", "not-in-library", { album: "Unrelated" }),
  ];
  const x = albumFixture(tracks, [
    albumRow("Greatest Hits", "conflict"),
    albumRow("Another Volume", "ambiguous"),
    albumRow("Volume 4", "ambiguous"),
  ]);
  x.data["playlist-album-catalogue"] = [
    ...["not-in-library", "conflict", "ambiguous", "duplicate"].map(
      (artwork) => ({
        album: "Volume 4",
        artist: "The Singers",
        year: 2000,
        artwork,
      }),
    ),
    {
      album: "Volume 5",
      artist: "The Singers",
      year: 2001,
      artwork: "duplicate",
    },
  ];
  await x.start();
  assert.equal((await x.finish()).found, 1);
  assert.equal(x.date(tracks[0]).year, 2000);
  assert(tracks.slice(1).every((track) => !x.date(track)));
});
test("An offline album catalogue keeps the artist, number, title and date together", async () => {
  const x = albumFixture(
    [
      albumTrack("First"),
      albumTrack("Second", "conflict"),
      albumTrack("Third", "unrelated"),
    ],
    [
      albumRow("The Singers 43 - Happy Days"),
      albumRow("Volume 7", "conflict"),
      albumRow("Volume 9", "unrelated"),
    ],
  );
  x.data["playlist-album-catalogue"] = [
    { album: "Happy days - 43", artist: "The Singers", year: 2022 },
    { album: "Volume 7", artist: "The Singers", year: 1986 },
    { album: "Volume 7", artist: "The Singers", year: 1987 },
    { album: "Volume 9", artist: "A soloist", year: 1988 },
  ];
  await x.start();
  const report = await x.finish();
  assert.equal(report.found, 1);
  assert.equal(report.albumMissing, 2);
  assert.equal(x.date(albumTrack("First")).year, 2022);
  assert.match(x.date(albumTrack("First")).source, /Local album catalogue/);
});

test("Game selection keeps sync inventory, filters shared playlist tracks and survives reload", async (t) => {
  const { room, data, run, select, sync } = setup();
  t.after(() => room.clock?.close());
  await run("mode", { mode: "cards" });
  await select([pop, soul], "both");
  await sync();
  const saved = structuredClone(data.playlists);
  const loaded = await run("game-sources");
  assert.equal(loaded.options.length, 3);
  assert(!JSON.stringify(loaded).includes(pop));
  const playlist = loaded.options.find(
    (x) => x.kind === "playlist" && x.name !== "Dance floor",
  );
  assert(playlist);
  await assert.rejects(run("game-sources", {}, guest));
  const change = { version: loaded.version, tokens: [playlist.token] };
  await assert.rejects(run("game-sources-save", change, guest));
  await assert.rejects(run("game-sources-save", { ...change, tokens: [pop] }));
  const next = await run("game-sources-save", change);
  await assert.rejects(run("game-sources-save", change));
  assert.deepEqual(
    next.options.filter((x) => x.selected).map((x) => x.name),
    [playlist.name],
  );
  assert.equal(room.table.readyCount(), 3);
  assert(room.table.pool().every((x) => x.track.playlist === soul));
  assert(room.table.pool(true, true).every((x) => x.track.playlist === soul));
  assert.deepEqual(data.playlists, saved);
  await assert.rejects(
    run("scan", { code: "hitstergame.com/nl/90001" }),
    /outside the game selection/,
  );
  const reload = setup(data);
  assert.equal(reload.room.table.pool().length, 3);
  const state = await reload.run("game-sources");
  await reload.run("game-sources-save", {
    version: state.version,
    tokens: null,
  });
  assert.equal(reload.room.table.readyCount(), 7); // Shared recordings count once across packs and lists.
  await run("draw");
  await assert.rejects(
    run("game-sources-save", { version: next.version, tokens: null }),
    /Finish the current/,
  );
  assert(!JSON.stringify(room.snapshot(guest, true)).includes(playlist.name));
});

test("Selection previews use the game pool and do not write inventory or restrict scans", async () => {
  const { room, run, data, select, sync } = setup();
  await select([pop, soul], "packs");
  await sync();
  const before = structuredClone(data);
  const state = await run("game-sources");
  assert.equal(state.ready, room.table.readyCount());
  const change = { version: state.version, tokens: null, mode: "both" };
  const preview = await run("game-sources", { preview: change });
  assert.equal(preview.ready, 7);
  assert.deepEqual(data, before);
  const result = await run("game-sources-save", change);
  assert.equal(result.ready, room.table.readyCount());
  assert.equal(result.ready, preview.ready);
  assert.equal(room.settings.gameSources, undefined);
  assert.equal(data.playlists.mode, "both");
  assert.deepEqual(data.playlists.enabled, [pop, soul]);
  const dates = await run("game-sources", { rules: { style: "timeline" } });
  assert.equal(dates.ready, room.table.pool(true, false).length);
  const { key } = room.table.pool()[0].code;
  room.table.tools.files.holds[key] = { stamp: "held" };
  const complete = await run("game-sources", {
    rules: { style: "classic", completeOnly: true },
  });
  assert.equal(complete.held, 1);
  assert.equal(complete.ready, room.table.pool(false, true).length);
  const options = await run("playlists");
  await run("playlist-save", { version: options.version, enabled: [pop] });
  assert.equal(data.playlists.mode, "both");
  const changed = await run("game-sources");
  assert.equal(
    changed.options.at(-1).ref,
    result.options.find((o) => o.name === "Dance floor").ref,
  );
  await assert.rejects(
    run("game-sources-save", { version: result.version, tokens: ["0"] }),
    /source list changed/,
  );
});
test("A stale pause cannot affect another job and guests cannot read sync progress", async () => {
  const { run, select, room } = setup();
  await select([pop], "both");
  room.library.schedule = () => {};
  await run("playlist-sync", { version: (await run("playlists")).version });
  const { job } = await run("library-status");
  assert(job.id && job.running);
  await assert.rejects(run("library-status", {}, guest));
  await assert.rejects(run("library-pause", { id: job.id }, guest));
  assert((await run("library-pause", { id: job.id })).job.paused);
  const resumed = await run("library-resume", { id: job.id });
  assert(resumed.job.running);
  assert.equal(resumed.job.id, job.id);
  await run("library-pause", { id: job.id });
  await run("match-start", { scope: "all" });
  await assert.rejects(run("library-pause", { id: job.id }), /job changed/);
  assert((await run("library-status")).job.running);
});
