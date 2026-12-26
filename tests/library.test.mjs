import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import {
  CardLibrary,
  embedTrack,
  pickTrack,
  displayTrack,
} from "../server/cards.mjs";
import {
  classify,
  defaultDecks,
  demoDecks,
  rank,
  lookupTerms,
} from "../server/library.mjs";

const host = { host: true },
  guest = { host: false };
const key = "nl/aaaa0001/90001";
const second = "nl/aaaa0001/90002";
function setup(
  data = { tracks: structuredClone(demoCards) },
  decks = demoDecks,
) {
  const store = {
    read: (key, fallback) => structuredClone(data[key] ?? fallback),
    save: (key, value) => {
      data[key] = structuredClone(value);
    },
  };
  const cards = new CardLibrary({ store, online: false });
  const player = new Demo();
  const room = new Room({ player, cards, store, demo: true, decks });
  const run = (action, body = {}, user = host) => room.run(user, action, body);
  return { data, store, room, run, cards, player, library: room.library };
}
async function finish(lib) {
  for (let i = 0; i < 200 && lib.job?.running; i++) await wait(15);
  assert.equal(lib.job?.running, false);
}
test("edition and printed number identify every card and only hosts can see the library", async () => {
  const { run, room } = setup({}, defaultDecks);
  for (const cmd of ["library", "match-start", "match-pause", "match-save"])
    await assert.rejects(run(cmd, {}, guest), { status: 403 });
  await assert.rejects(
    run("search", { libraryKey: "nl/aaaa0001/00001", query: "Private" }, guest),
    { status: 403 },
  );
  const { rows } = await run("library");
  assert.equal(rows.length, 728);
  assert.equal(new Set(rows.map((r) => r.key)).size, 728);
  assert.deepEqual(
    rows.filter((r) => r.number === 232).map((r) => [r.deck, r.key]),
    [
      ["NL01", "nl/aaaa0001/00232"],
      ["NLG01", "nl/aaaa0063/00232"],
    ],
  );
  assert.equal(rows.at(-1).number, 420);
  assert(!JSON.stringify(room.snapshot(guest)).includes("NLG01"));
});
test("performers come from structured artist names, retaining duets and punctuation", () => {
  const id = "aaaaaaaaaaaaaaaaaaaaaa";
  const entity = {
    id,
    title: "A song",
    artists: [{ name: "A, B & C" }, { name: "Soloist" }, { name: "Soloist" }],
    composers: [{ name: "Writer" }],
  };
  const source = embedTrack(
    '<script id="__NEXT_DATA__">' +
      JSON.stringify({
        props: { pageProps: { state: { data: { entity } } } },
      }) +
      "</script>",
    id,
  );
  assert.deepEqual(source.artists, ["A, B & C", "Soloist"]);
  const t = { title: source.title, artist: "Writer, Soloist, A, B & C" };
  assert.equal(displayTrack(t, source).artist, "A, B & C, Soloist");
  assert.equal(pickTrack(source, [t]), t);
  assert.equal(pickTrack(source, [{ ...t, artist: "A, B & C" }]), undefined);
  assert.equal(
    displayTrack(
      { title: "Song", artist: "Writer, Main Band" },
      { artist: "Main Band" },
    ).artist,
    "Main Band",
  );
  assert.equal(
    displayTrack(
      { title: "Song", artist: "Writer, Main Band", performer: "Edited" },
      { artist: "Main Band" },
    ).artist,
    "Edited",
  );
});
test("rank by artist and title and keep other performances and different artists for review", () => {
  const source = { title: "Paper Boat", artist: "Test Band" };
  const correct = {
    title: "Paper Boat - 2017 Remaster",
    artist: "Test Band, Writer",
    query: "boat",
    key: "volatile",
  };
  const live = { title: "Paper Boat (Live)", artist: "Test Band" };
  const cover = { title: "Paper Boat", artist: "Cover Act" };
  const random = { title: "Not even close", artist: "Test Band" };
  assert.equal(classify(source, [random, live, cover]).match, undefined);
  assert.equal(classify(source, [correct, cover]).match.query, "boat");
  assert.equal(classify(source, [correct]).match.key, undefined);
  assert.equal(
    classify({ ...source, title: "Paper Boat - Mono" }, [correct]).match.artist,
    correct.artist,
  );
  assert.equal(
    rank(source, [cover, random, live, live])[0].reason,
    "Different version",
  );
  assert.equal(rank(source, [cover, random, live, live]).length, 2);
});
test("batch is browse only, persists results and manual decisions win even on rerun", async (t) => {
  const { room, library, run, player, data } = setup();
  t.after(() => library.pause());
  let played = 0;
  player.select = async () => played++;
  await run("match-start");
  await assert.rejects(run("match-start"), { status: 409 });
  await finish(library);
  const { rows, version } = await run("library");
  assert.deepEqual(
    rows.map((r) => r.status),
    ["matched", "matched", "review", "matched", "missing", "matched"],
  );
  assert.equal(played, 0);
  const issue = rows[2];
  assert.equal(issue.suggestions[0].title, "One More Time");
  await run("match-save", { key: issue.key, version: issue.version, index: 0 });
  await assert.rejects(
    run("match-save", { key: issue.key, version: issue.version, index: 1 }),
    { status: 409 },
  );
  const delta = await run("library", { since: version });
  assert.equal(delta.rows.length, 1);
  assert.equal(delta.rows[0].status, "manual");
  const result = await run("search", { query: "ABBA", libraryKey: key });
  const token = result.results[0].token;
  await assert.rejects(
    run("match-save", { key: second, version: rows[1].version, token }),
    { status: 409 },
  );
  await assert.rejects(
    run("match-save", { key, version: rows[0].version, token }, { host: true }),
    { status: 409 },
  );
  await run("match-save", {
    key,
    version: rows[0].version,
    token,
    performer: "Stage name",
  });
  assert.equal(played, 0);
  assert.equal((await run("match-start", { scope: "all" })).total, 4);
  await finish(library);
  assert.equal(library.row(key).target.artist, "Stage name");
  assert.equal(played, 0);
  const fresh = setup(data);
  assert.equal(fresh.library.row(issue.key).status, "manual");
  assert.equal(fresh.library.row(second).status, "matched");
  await fresh.run("mode", { mode: "cards" });
  const { round } = await fresh.run(
    "scan",
    { code: "www.hitstergame.com/nl/90001" },
    guest,
  );
  assert.equal(
    (await fresh.run("reveal", { round }, guest)).artist,
    "Stage name",
  );
  await fresh.run("match-save", { key, version: 0, remove: true });
  assert.equal(fresh.library.row(key).target.title, "Waterloo");
  assert.equal(room.snapshot(host).mappingCount, 2);
});
test("quick approval, undo and override are silent and persist the chosen recording", async () => {
  const expected = {
    title: "Home",
    artist: "First, Second",
    artists: ["First", "Second"],
  };
  const original = {
    title: "Home",
    artist: "Writer, First",
    query: "first home",
  };
  const alternative = {
    title: "Home (Live)",
    artist: "Other Act",
    query: "home",
  };
  const options = [original, alternative];
  const data = { tracks: { [key]: expected }, matches: { [key]: { options } } };
  const { run, player } = setup(data);
  player.search = player.select = async () =>
    assert.fail("Approval must not contact Roon");
  await assert.rejects(
    run("match-save", { key, index: 0, version: 0 }, guest),
    { status: 403 },
  );
  const { row: approved } = await run("match-save", {
    key,
    index: 0,
    version: 0,
  });
  assert.equal(approved.status, "manual");
  assert.equal(approved.target.artist, expected.artist);
  assert.deepEqual(data.cards[key], {
    ...original,
    performer: expected.artist,
  });
  const { row: restored } = await run("match-save", {
    key,
    version: approved.version,
    remove: true,
  });
  assert.equal(restored.status, "review");
  assert.equal(restored.suggestions.length, 2);
  const { row: overridden } = await run("match-save", {
    key,
    version: restored.version,
    index: 1,
  });
  assert.equal(overridden.target.artist, alternative.artist);
  await assert.rejects(
    run("match-save", { key, version: approved.version, remove: true }),
    { status: 409 },
  );
  const fresh = setup(data);
  assert.equal(fresh.library.row(key).target.title, alternative.title);
  assert.deepEqual(await fresh.cards.resolve({ key }), {
    ...alternative,
    performer: alternative.artist,
  });
});
test("a quick approval of mixed credits keeps writers off the card", async () => {
  const track = { title: "Our Song", artist: "The Band" };
  const option = {
    title: track.title,
    artist: "Writer, Arranger, Soloist",
    query: "our song",
  };
  const { run, data } = setup({
    tracks: { [key]: track },
    matches: { [key]: { options: [option] } },
  });
  const { row } = await run("match-save", { key, version: 0, index: 0 });
  assert.equal(row.target.artist, track.artist);
  assert.equal(data.cards[key].artist, option.artist);
});
test("manual searches work even on unknown cards and the selection is isolated from the queue", async () => {
  const { run, library } = setup({});
  const { results } = await run("search", { query: "M83", libraryKey: key });
  await assert.rejects(run("queue", { token: results[0].token }), {
    status: 409,
  });
  await run("match-save", { key, version: 0, token: results[0].token });
  assert.equal(library.row(key).target.title, "Midnight City");
});
test("pause discards in-flight changes, idle gate includes other zones and progress resumes", async (t) => {
  const { room, library, run, player } = setup(undefined, [
    { ...demoDecks[0], count: 1 },
  ]);
  t.after(() => library.pause());
  room.demo = false;
  room.open = false;
  player.state = "paused";
  player.playing = () => true;
  assert.match(library.waiting(), /music/);
  player.playing = () => false;
  room.scanning = true;
  assert.match(library.waiting(), /room action/);
  room.scanning = false;
  assert.equal(library.waiting(), "");
  room.demo = true;
  const original = player.search.bind(player);
  let release;
  player.search = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await run("match-start");
  await wait(30);
  await run("match-pause");
  release([{ artist: "ABBA", title: "Waterloo" }]);
  await wait(15);
  assert.equal(library.row(key).status, "unchecked");
  player.search = original;
  await run("match-start");
  await finish(library);
  assert.equal(library.row(key).status, "matched");
});
test("missing metadata is distinct from a missing song and repeated failures suspend the batch", async (t) => {
  const { library, run } = setup({});
  t.after(() => library.pause());
  await run("match-start");
  await finish(library);
  assert.equal(library.status().paused, true);
  assert.equal(library.status().done, 3);
  assert.equal(library.row(key).status, "error");
});
test("an existing saved title hides writers, can have its display credit edited silently and still resolves", async () => {
  const source = {
    title: "Our Song",
    artist: "First, Second",
    artists: ["First", "Second"],
  };
  const data = {
    tracks: { [key]: source },
    cards: {
      [key]: {
        title: source.title,
        artist: "Writer, First, Second",
        query: "First Our Song",
      },
    },
  };
  const { library, player, run, room } = setup(data);
  assert.equal(library.row(key).target.artist, source.artist);
  assert.equal((await run("mappings")).mappings[0].artist, source.artist);
  await run("match-save", {
    key,
    version: 0,
    keep: true,
    performer: "First & Second",
  });
  assert.equal(data.cards[key].artist, "Writer, First, Second");
  assert.equal(player.current.title, "Midnight City");
  player.search = async () => [
    { title: source.title, artist: "Second, Writer, First" },
  ];
  await run("mode", { mode: "cards" });
  const { round } = await run(
    "scan",
    { code: "hitstergame.com/nl/90001" },
    guest,
  );
  assert.equal(
    (await run("reveal", { round }, guest)).artist,
    "First & Second",
  );
  assert(!JSON.stringify(room.snapshot(guest)).includes("Writer"));
});
test("a similar spelling is a proposal only", () => {
  const source = { title: "Fireflies", artist: "Test artist" };
  const entry = classify(source, [
    { ...source, title: "Fireflyes", query: "test" },
  ]);
  assert.equal(entry.match, undefined);
  assert.equal(entry.options[0].title, "Fireflyes");
});

test("a cover with an original writer credit cannot take over an exact title", () => {
  const source = { title: "Our Song", artist: "Singer" };
  const query = lookupTerms(source)[0];
  const original = {
    title: source.title,
    artist: "Writer, Singer, Arranger",
    query,
  };
  for (const artist of [
    "Acoustic Ensemble, Writer, Singer",
    "Singer, Writer, Acoustic Ensemble",
    "Singer, Karaoke Collective",
  ]) {
    const cover = { title: source.title, artist, query };
    assert.equal(pickTrack(source, [cover]), undefined);
    assert.equal(classify(source, [cover]).match, undefined);
    const review = classify(source, [cover, original]);
    assert.equal(review.match, undefined);
    assert.equal(review.options[0].artist, original.artist);
    assert.equal(review.options[1].reason, "Different version");
    assert.notEqual(displayTrack(cover, source).artist, "Singer");
    assert.equal(pickTrack(cover, [cover]), cover);
  }
  for (const artist of [
    "Other Band, Writer, Singer",
    "Singer, Writer, Other Band",
  ]) {
    assert.equal(
      classify(source, [original, { ...original, artist }]).match,
      undefined,
    );
  }
});

test("older secondary credits are reviewed once while saved links and checked results persist", async () => {
  const title = "Blue",
    source = { title, artist: "Singer" };
  const match = { title, artist: "Writer, Singer", query: "Singer blue" };
  const cover = { ...match, artist: "Singer, Acoustic Duo" };
  const data = {
    tracks: { [key]: source, [second]: source },
    matches: { [key]: { match }, [second]: { match: cover } },
  };
  const { library, cards } = setup(data);
  assert.equal(library.row(key).status, "review");
  assert.equal(library.row(second).status, "review");
  assert.equal(library.row(second).reason, "Different version");
  assert.equal((await cards.resolve({ key: second })).artist, "Singer");
  data.matches[key] = classify(source, [match]);
  data.cards = { [second]: cover };
  const fresh = setup(data);
  assert.equal(fresh.library.row(key).status, "matched");
  assert.equal(fresh.library.row(second).status, "manual");
  assert.equal(
    (await fresh.cards.resolve({ key: second })).artist,
    cover.artist,
  );
});

test("targeted exact search can place the performer last without guessing among recordings", () => {
  const source = { title: "Blue Skies", artist: "The Band" };
  const query = lookupTerms(source)[0];
  const main = {
    title: source.title,
    artist: "Writer, Arranger, The Band",
    query,
  };
  const other = { ...main, artist: "Writer, Arranger, Another Artist" };
  assert.deepEqual(classify(source, [main, other]).match, main);
  assert.deepEqual(
    classify(source, [main, { ...main, artist: "Arranger, Writer, Band" }])
      .match,
    main,
  );
  const competing = { ...main, artist: "Other Writer, The Band" };
  const tied = classify(source, [main, competing]);
  assert.equal(tied.match, undefined);
  assert.equal(tied.options.length, 2);
  for (const candidate of [
    other,
    { ...main, query: "blue skies" },
    { ...main, artist: "The Cover Band, The Band" },
    { ...main, title: "Blue Skies (Live)" },
    { ...main, artist: "Writer, The Band, Other Artist" },
  ]) {
    assert.equal(classify(source, [candidate]).match, undefined);
  }
  const duet = { ...source, artists: ["The Band", "Guest"] };
  assert.equal(classify(duet, [main]).match, undefined);
  assert.deepEqual(
    classify({ ...source, title: "Blue Skies - The Original" }, [main]).match,
    main,
  );
});

test("commas in a band's name retain the full leading credit before writers", () => {
  for (const artist of ["Earth, Wind & Fire", "Crosby, Stills, Nash & Young"]) {
    const source = { title: "Test", artist };
    const full = { ...source, artist: artist + ", Writer" };
    assert.equal(pickTrack(source, [full]), full);
    assert.equal(displayTrack(full, source).artist, artist);
    for (const name of [
      artist + " Orchestra, Writer",
      "Other act, " + artist,
      artist.split(",")[0] + ", Writer",
    ])
      assert.equal(pickTrack(source, [{ ...full, artist: name }]), undefined);
  }
});

test("mixed credits without the printed group are for host review, never the displayed answer", async () => {
  const source = { title: "Our Song", artist: "The Original Group" };
  const saved = {
    title: source.title,
    artist: "Writer, Arranger, Soloist",
    query: "Our Song",
  };
  const { library, run, player, room, data } = setup({
    tracks: { [key]: source },
    cards: { [key]: saved },
  });
  const row = library.row(key);
  assert.equal(row.target.artist, source.artist);
  assert.equal(row.target.credits, saved.artist);
  assert.match(row.reason, /verify credits/);
  const [link] = (await run("mappings")).mappings;
  assert.equal(link.artist, source.artist);
  assert.equal(link.credits, undefined);
  assert.deepEqual(data.cards[key], saved);
  player.search = async () => [saved];
  const { results } = await run("search", {
    libraryKey: key,
    query: "Our Song",
  });
  assert.equal(results[0].credits, saved.artist);
  await run("mode", { mode: "cards" });
  const { round } = await run(
    "scan",
    { code: "hitstergame.com/nl/90001" },
    guest,
  );
  assert.deepEqual(await run("reveal", { round }, guest), source);
  assert(!JSON.stringify(room.snapshot(guest)).includes("Writer"));
  await run("unlink", { mapping: key, previous: link });
  assert.equal(library.row(key).status, "unchecked");
});

const sampleOption = {
  title: "One More Time",
  artist: "Daft Punk",
  query: "One More Time",
};
const liveOption = {
  title: "One More Time (Live)",
  artist: "The Weekend Players",
  query: "One More Time",
};
function reviewRoom() {
  const data = {
    tracks: structuredClone(demoCards),
    room: { id: "lounge", mode: "cards", profile: "Party" },
    matches: {
      [key]: { options: [sampleOption, liveOption] },
      [second]: {
        match: { title: "Bad Guy", artist: "Billie Eilish", query: "Bad Guy" },
      },
    },
  };
  const setupRoom = setup(data);
  setupRoom.player.state = "paused";
  return setupRoom;
}
const preview = { zone: "lounge", key, version: 0, index: 0 };

test("Hosts can compare suggestions, approve independently and replay saved matches on the current output", async () => {
  const { room, player, data, run, library } = reviewRoom();
  const initial = structuredClone(data);
  const calls = [];
  const search = player.search.bind(player);
  player.search = (...args) => {
    calls.push(args);
    return search(...args);
  };
  await assert.rejects(run("match-play", preview, guest), { status: 403 });
  await assert.rejects(run("match-play", { ...preview, zone: "kitchen" }), {
    status: 409,
  });
  await assert.rejects(run("match-play", { ...preview, index: 5 }), {
    status: 409,
  });
  assert.equal(calls.length, 0);
  const first = await run("match-play", preview);
  assert.equal(player.current.title, sampleOption.title);
  assert.deepEqual(calls[0], ["One More Time", "audition", "Party"]);
  assert.equal(room.snapshot(host).audition.id, first.id);
  assert(!room.snapshot(guest).audition);
  assert(!JSON.stringify(room.snapshot(guest)).includes(sampleOption.title));
  assert(
    !JSON.stringify(room.snapshot(host, true)).includes(sampleOption.title),
  );
  const other = await run("match-play", { ...preview, index: 1 });
  assert.equal(player.current.title, liveOption.title);
  assert.equal(room.card, undefined);
  assert.deepEqual(data, initial);
  await assert.rejects(
    run("match-control", { id: first.id, action: "pause" }),
    { status: 409 },
  );
  await assert.rejects(
    run("match-control", { id: other.id, action: "pause" }, guest),
    { status: 403 },
  );
  await run("match-control", { id: other.id, action: "pause" });
  assert.equal(player.state, "paused");
  await run("match-control", { id: other.id, action: "play" });
  assert.equal(player.state, "playing");
  const { row } = await run("match-save", { ...preview, index: 1 });
  assert.equal(library.row(key).status, "manual");
  await assert.rejects(run("match-play", preview), { status: 409 });
  await run("match-play", {
    key: second,
    version: 0,
    keep: true,
    zone: "lounge",
  });
  assert.equal(player.current.title, "Bad Guy");
  await run("match-play", {
    key,
    version: row.version,
    keep: true,
    zone: "lounge",
  });
  assert.equal(player.current.title, liveOption.title);
  await player.select(
    { title: "Another song", artist: "Another artist" },
    "now",
  );
  assert(!room.snapshot(host).audition);
  await assert.rejects(
    run("match-control", { id: other.id, action: "pause" }),
    { status: 409 },
  );
  assert.equal(player.state, "playing");
});
test("A manual result can be heard repeatedly and still saved, including edits from Card mappings", async () => {
  const { run, player, room, data } = reviewRoom();
  const { results } = await run("search", { libraryKey: key, query: "ABBA" });
  const choice = { key, version: 0, zone: "lounge", token: results[0].token };
  await assert.rejects(run("match-play", choice, { host: true }), {
    status: 409,
  });
  await assert.rejects(run("match-play", { ...choice, key: second }), {
    status: 409,
  });
  await run("match-play", choice);
  await run("match-play", { ...choice, token: results[1].token });
  assert.equal(player.current.title, results[1].title);
  await run("match-save", choice);
  assert.equal(data.cards[key].title, results[0].title);
  await assert.rejects(run("match-play", choice), { status: 409 });
  const [previous] = (await run("mappings")).mappings;
  const mapping = { zone: "lounge", mapping: key, previous };
  await run("match-play", mapping);
  assert.equal(player.current.title, results[0].title);
  const {
    results: [replacement],
  } = await run("search", { mapping: key, query: "M83" });
  await run("match-play", { ...mapping, token: replacement.token });
  assert.equal(player.current.title, replacement.title);
  assert.equal(room.mapping(key).title, previous.title);
  await run("remap", { ...mapping, token: replacement.token });
  assert.equal(room.mapping(key).title, replacement.title);
  await assert.rejects(run("match-play", mapping), { status: 409 });
});
test("Listening keeps a manual comparison open past a song without extending other results", async (t) => {
  const { run, data } = reviewRoom();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const search = async (libraryKey) => {
    const { results } = await run("search", { libraryKey, query: "ABBA" });
    return {
      key: libraryKey,
      version: 0,
      zone: "lounge",
      token: results[0].token,
    };
  };
  const listened = await search(key);
  const untouched = await search(second);
  await run("match-play", listened);
  now += 6 * 60_000;
  await assert.rejects(run("match-save", untouched), /Search expired/);
  await run("match-save", listened);
  assert(data.cards[key]);
  assert(!data.cards[second]);
});
test("Review leaves a live card and unrelated music alone and rejects stale or missing recordings", async () => {
  const { run, room, player } = reviewRoom();
  player.state = "playing";
  await assert.rejects(run("match-play", preview), /already playing/);
  await run("match-play", { ...preview, replace: true });
  await run("scan", { code: "https://www.hitstergame.com/nl/90002" });
  assert.equal(room.snapshot(host).audition, undefined);
  const before = room.card;
  await assert.rejects(
    run("match-play", { ...preview, replace: true }),
    /Finish the current turn/,
  );
  assert.equal(room.card, before);
  room.clock.close();
  const next = reviewRoom();
  next.player.search = async () => [liveOption];
  await assert.rejects(next.run("match-play", preview), /no longer available/);
  next.player.search = async () => {
    next.room.library.touch(key);
    return [sampleOption];
  };
  await assert.rejects(next.run("match-play", preview), /changed/);
  assert.equal(next.player.state, "paused");
});
test("Regrouping during a match check or replacing its queue item invalidates transport controls", async () => {
  const { player, run } = reviewRoom();
  const status = player.status.bind(player);
  let outputKey = "one",
    itemId = 1;
  player.status = () => ({ ...status(), outputKey, itemId });
  const search = player.search.bind(player);
  player.search = (...args) => {
    outputKey = "two";
    return search(...args);
  };
  await assert.rejects(run("match-play", preview), /device changed/);
  assert.equal(player.state, "paused");
  const { id } = await run("match-play", preview);
  itemId++;
  await assert.rejects(
    run("match-control", { id, action: "pause" }),
    /no longer active/,
  );
  assert.equal(player.state, "playing");
});

test("A manual check, saved match and future scan agree on the edition when titles and artists are identical", async () => {
  const { run, player, data } = reviewRoom();
  const tracks = [
    { ...sampleOption, imageKey: "red", key: "volatile" },
    { ...sampleOption, imageKey: "blue", key: "temporary" },
  ];
  let selected;
  player.search = async () => tracks;
  const play = player.select.bind(player);
  player.select = (track, kind) => {
    selected = track.imageKey;
    return play(track, kind);
  };
  const { results } = await run("search", {
    libraryKey: key,
    query: "One More Time",
  });
  const body = { key, token: results[1].token, version: 0, zone: "lounge" };
  await run("match-play", body);
  assert.equal(selected, "blue");
  const { row } = await run("match-save", body);
  assert.equal(data.cards[key].artwork, "blue");
  assert.equal(data.cards[key].key, undefined);
  selected = null;
  await run("match-play", {
    key,
    keep: true,
    version: row.version,
    zone: "lounge",
  });
  assert.equal(selected, "blue");
  selected = null;
  await run("scan", { code: "www.hitstergame.com/nl/90001" });
  assert.equal(selected, "blue");
});
