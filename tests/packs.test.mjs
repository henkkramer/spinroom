import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { CardLibrary } from "../server/cards.mjs";
import { Room } from "../server/room.mjs";
import { Demo } from "../server/demo.mjs";

const host = { host: true },
  guest = { host: false };
const id = "A".repeat(22),
  key = "fr/test0101/00001";
const directory = {
  gamesets: [
    {
      sku: "TEST0101",
      gameset_data: {
        gameset_language: " France ",
        gameset_name: "Hitster - One Two Three",
        cards: [1, 3].map((CardNumber) => ({ CardNumber, Spotify: id })),
      },
    },
  ],
};
function setup(state = {}, online = true) {
  const store = {
    read: (name, fallback) => structuredClone(state[name] ?? fallback),
    save: (name, value) => (state[name] = structuredClone(value)),
  };
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.includes("gameset_database")) return Response.json(directory);
    assert.equal(url, "https://open.spotify.com/embed/track/" + id);
    const item = {
      id,
      title: "Waterloo",
      artists: [{ name: "ABBA" }],
      releaseDate: { isoString: "1974-04-04T00:00:00.000Z" },
    };
    return new Response(
      '<script id="__NEXT_DATA__">' +
        JSON.stringify({
          props: { pageProps: { state: { data: { entity: item } } } },
        }) +
        "</script>",
    );
  };
  const cards = new CardLibrary({ store, online, fetcher });
  const player = new Demo();
  let plays = 0;
  player.select = async () => plays++;
  const room = new Room({ player, cards, store, demo: true, decks: [] });
  const run = (action, body = {}, user = host) => room.run(user, action, body);
  const finish = async () => {
    for (let i = 0; i < 100 && room.library.job.running; i++) await delay(20);
    assert(!room.library.job.running);
    assert.equal(plays, 0);
  };
  return { room, run, cards, calls, finish };
}
test("Host pack picker respects sparse card numbers, disabled packs and saved links across restarts", async () => {
  const state = {};
  const { run, finish, room, cards } = setup(state);
  for (const action of ["packs", "pack-save", "pack-sync"])
    await assert.rejects(run(action, {}, guest), { status: 403 });
  const p = await run("packs");
  assert.equal(p.options[0].market, "France");
  assert.equal(p.options[0].count, 2);
  for (const selected of [["TEST0101", "TEST0101"], ["abc"], null])
    await assert.rejects(run("pack-save", { selected, version: p.version }));
  const saved = await run("pack-save", {
    selected: ["TEST0101"],
    version: p.version,
  });
  await assert.rejects(run("pack-save", { selected: [], version: p.version }), {
    status: 409,
  });
  const before = await run("library", { since: 0 });
  assert(before.full);
  assert.deepEqual(
    before.rows.map((r) => r.number),
    [1, 3],
  );
  assert.equal(cards.parse("hitstergame.com/be/test0101/1").key, key);
  await run("pack-sync", { deck: "TEST0101" });
  await assert.rejects(
    run("pack-save", { selected: [], version: saved.version }),
    { status: 409 },
  );
  await finish();
  const rows = (await run("library")).rows;
  assert(
    rows.every(
      (r) => r.status === "matched" && r.date?.year === 1974 && r.date.review,
    ),
  );
  await run("year-save", { key, version: rows[0].version, year: 1975 });
  room.updateMapping(key, { artist: "Someone", title: "A different title" });
  assert.equal(room.table.pool().length, 2);
  const disabled = await run("pack-save", {
    selected: [],
    version: saved.version,
  });
  assert.equal(room.table.pool().length, 0);
  const reduced = await run("library", { since: before.version });
  assert(reduced.full);
  assert.deepEqual(reduced.rows, []);
  await assert.rejects(run("pack-sync", { deck: "TEST0101" }));
  assert.equal(disabled.selected.length, 0);
  const offline = setup(state, false);
  const options = await offline.run("packs");
  assert.equal(options.options.length, 1);
  assert.deepEqual(options.selected, []);
  await offline.run("pack-save", {
    version: options.version,
    selected: ["TEST0101"],
  });
  const restored = await offline.run("library");
  assert.equal(restored.rows[0].date.year, 1975);
  assert.equal(restored.rows[0].status, "manual");
  assert.equal(restored.rows[1].status, "matched");
  assert.equal(restored.rows[1].date.year, 1974);
  assert.equal((await offline.run("pack-sync")).total, 0);
  await offline.finish();
  assert.deepEqual(offline.calls, []);
});
test("Sync can date a manual link without searching for a replacement or sending private details", async () => {
  const state = {
    cards: { [key]: { artist: "Private", title: "Private title" } },
    years: {
      "fr/test0101/00003": { verified: true, year: 1994, source: "Host" },
    },
  };
  const { run, finish, room, calls } = setup(state);
  const p = await run("packs");
  await run("pack-save", { selected: ["TEST0101"], version: p.version });
  let searches = 0;
  room.player.search = async () => {
    searches++;
    return [{ artist: "ABBA", title: "Waterloo" }];
  };
  await run("pack-sync");
  await finish();
  const rows = (await run("library")).rows;
  assert.equal(rows[0].status, "manual");
  assert.equal(rows[0].date.year, 1974);
  assert.equal(rows[1].date.year, 1994);
  assert.equal(searches, 1);
  assert.equal(state.cards[key].artist, "Private");
  assert.equal(state.performers[key].year, 1974);
  assert.equal(room.cards.pendingPerformers, 0);
  assert(calls.every((url) => !url.includes("Private")));
});
test("An unavailable catalogue leaves existing packs available", async () => {
  const { run, cards } = setup();
  await run("packs");
  cards.fetcher = async () => {
    throw Error("offline");
  };
  const p = await run("packs", { refresh: true });
  assert.equal(p.options[0].id, "TEST0101");
  assert.match(p.warning, /saved packs/);
});
