import test from "node:test";
import assert from "node:assert/strict";
import {
  CardLibrary,
  parseCode,
  embedTrack,
  pickTrack,
  searchTerms,
  sameRecording,
} from "../server/cards.mjs";
import { disk } from "../server/util.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const spotify = "aZ12345678901234567890";
const url = "http://www.hitstergame.com/nl/00042";
const expected = { artist: "Søren & Zoë", title: "Test tune" };
const html =
  '<script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              id: spotify,
              title: expected.title,
              artists: [{ name: expected.artist }],
            },
          },
        },
      },
    },
  }) +
  "</script>";

test("Dutch original legacy, expansion, custom region and track links resolve distinct keys", () => {
  assert.equal(parseCode(url).key, "nl/aaaa0001/00042");
  assert.equal(
    parseCode("https://hitstergame.com/NL/AAAA0001/42/?x=1#test").key,
    parseCode(url).key,
  );
  assert.equal(
    parseCode("https://hitstergame.com/nl/aaaa0006/00042").key,
    "nl/aaaa0006/00042",
  );
  assert.equal(parseCode(url, { nl: "aaaa0069" }).edition, "aaaa0069");
  assert.equal(
    parseCode("https://hitstergame.com/nl/aaaa0029/00042", { nl: "aaaa0069" })
      .edition,
    "aaaa0029",
  );
  assert.equal(
    parseCode("https://open.spotify.com/intl-nl/track/" + spotify + "?si=ref")
      .id,
    spotify,
  );
  assert.equal(parseCode("spotify:track:" + spotify).key, "spotify:" + spotify);
});
test("printed cards without a scheme share the full URL's cache key", () => {
  for (const printed of [
    "www.hitstergame.com/nl/00155",
    "www.hitstergame.com/nl/00231",
    "hitstergame.com/nl/aaaa0006/00155",
  ]) {
    assert.deepEqual(parseCode(printed), parseCode("https://" + printed));
  }
});
test("unknown hosts, non-track links and malformed codes are rejected", () => {
  for (const item of [
    "file:///etc/hosts",
    "www.hitstergame.com.example.com/nl/00155",
    "hitstergame.com@localhost/nl/00155",
    "//www.hitstergame.com/nl/00155",
    "https://hitstergame.com.example.com/nl/00042",
    "https://www.hitstergame.com@localhost/nl/42",
    "http://127.0.0.1/",
    "https://hitstergame.com:222/nl/42",
    "https://hitstergame.com/nl/%2F/42",
    "https://open.spotify.com/playlist/" + spotify,
    "spotify:track:abc",
    "https://hitstergame.com/nl/000429",
    "",
    null,
  ])
    assert.throws(() => parseCode(item));
});
test("metadata must belong to this exact identifier", () => {
  assert.deepEqual(embedTrack(html, spotify), expected);
  assert.throws(() => embedTrack(html, spotify.toLowerCase()));
  assert.throws(() => embedTrack("<html/>", spotify));
});
test("issuer lookup is shared and track and hand-picked overrides survive offline restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "spinroom-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = disk(dir);
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push(url);
    assert.equal(opts.redirect, "error");
    if (calls.length === 1)
      return Response.json({
        gamesets: [
          {
            sku: "aaaa0001",
            gameset_data: {
              cards: [{ CardNumber: "00042", Spotify: spotify }],
            },
          },
        ],
      });
    assert.equal(url, "https://open.spotify.com/embed/track/" + spotify);
    return new Response(html);
  };
  const cards = new CardLibrary({ store, fetcher });
  const code = cards.parse(url);
  cards.warm();
  assert.deepEqual(await cards.resolve(code), expected);
  assert.deepEqual(await cards.resolve(code), expected);
  assert.equal(calls.length, 2);
  const offline = new CardLibrary({ store, online: false });
  assert.deepEqual(await offline.resolve(code), expected);
  offline.link(code, {
    artist: "New artist",
    title: "New title",
    key: "session-key",
  });
  assert.deepEqual(
    await new CardLibrary({ store, online: false }).resolve(code),
    { artist: "New artist", title: "New title" },
  );
  await assert.rejects(
    offline.resolve(cards.parse(url.replace("42", "43"))),
    /no saved track/,
  );
});
test("downstream outage and missing edition produce safe manual paths", async () => {
  const store = { read: () => ({}) };
  const cards = new CardLibrary({
    store,
    fetcher: async () => new Response("error", { status: 404 }),
  });
  await assert.rejects(cards.resolve(cards.parse(url)), /edition list/);
  await assert.rejects(
    cards.resolve(cards.parse("spotify:track:" + spotify)),
    /details unavailable/,
  );
  await assert.rejects(
    cards.resolve(cards.parse(url.replace("nl", "zz"))),
    /Unknown edition/,
  );
});
test("automatic selection rejects covers, writer-only credits, live takes and remixes", () => {
  const source = { title: "Bøom! (feat. J)", artist: "Beyoncé" };
  const results = [
    { title: "Bøom", artist: "Cover Band, Beyoncé" },
    { title: "Bøom (Live)", artist: "Beyonce" },
    { title: "Bøom Remix", artist: "Beyonce" },
    { title: "Bøom", artist: "Beyoncé Experience" },
  ];
  assert.equal(pickTrack(source, results), undefined);
  const remaster = { title: "Bøom - 2012 Remaster", artist: "Beyonce, J" };
  assert.equal(pickTrack(source, [...results, remaster]), remaster);
  assert.equal(pickTrack(source, [remaster, source]), source);
  assert.equal(
    pickTrack({ title: "Love", artist: "The Band" }, [
      { title: "Love", artist: "Band" },
    ]).artist,
    "Band",
  );
  assert.equal(searchTerms(source), "Beyoncé bøom");
});
test("composer-first results require corroborating credits and a unique title", () => {
  const expected = { title: "Test song", artist: "Vocalist" };
  const album = {
    title: expected.title,
    artist: "Composer, Vocalist, Pianist",
  };
  const single = {
    title: "Test Song (Single Version)",
    artist: "Composer, Pianist, Vocalist",
  };
  assert.equal(pickTrack(expected, [album]), undefined);
  assert.equal(pickTrack(expected, [single, album]), album);
  assert.equal(
    pickTrack(expected, [single, album, { ...album, artist: "Other" }]),
    undefined,
  );
  assert.equal(
    pickTrack(expected, [
      album,
      { ...single, artist: "Composer, DJ, Vocalist" },
    ]),
    undefined,
  );
  assert.equal(
    pickTrack(expected, [album, { ...single, title: "Test song (live)" }]),
    undefined,
  );
  const card = { ...expected, credits: album.artist };
  assert(sameRecording(card, expected));
  assert(sameRecording(card, album));
  assert(!sameRecording(card, single));
  assert(!sameRecording(card, { ...expected, artist: "Composer" }));
});

test("Transport can show a verified subset of Browse credits with extra performers", () => {
  const card = {
    title: "Test tune",
    artist: "Singer",
    credits: "Writer, Producer, Guest, Singer, Two & Three, Band",
    imageKey: "cover",
  };
  const plays = (artist, imageKey = "cover", title = card.title) =>
    sameRecording(card, { title, artist }, imageKey);
  assert(plays("Singer / Guest"));
  assert(plays("Singer / Two & Three / Band / Guest"));
  assert(plays("Guest / Singer"));
  assert(!plays("Singer / Guest", "different"));
  assert(!plays("Singer / Guest", ""));
  assert(!plays("Singer / Guest", "cover", "Other song"));
  assert(!plays("Singer / Unknown"));
  assert(!plays("Writer / Producer"));
  assert(!plays("Singer / Two"));
  assert(!plays("Singer / Guest vocalist"));
  assert(!plays("Singer/Guest"));
  const duet = { ...card, artist: "Singer, Band" };
  const match = (artist) =>
    sameRecording(duet, { title: card.title, artist }, "cover");
  assert(match("Band / Guest / Singer"));
  assert(!match("Singer / Guest"));
});

test("playlist-only shorter credits require matching artwork, the selected title and complete names", () => {
  const title = "Test song";
  const card = {
    title,
    artist: "Writer, First Singer, Second Singer",
    credits: "Writer, First Singer, Second Singer",
    imageKey: "cover",
    fromPlaylist: true,
  };
  const plays = (artist, image = "cover", name = title) =>
    sameRecording(card, { title: name, artist }, image);
  assert(plays("Second Singer"));
  assert(plays("First Singer"));
  assert(plays("First Singer / Second Singer"));
  assert(!plays("Second Singer", ""));
  assert(!plays("Second Singer", "other"));
  assert(!plays("Second Singer", "cover", "Another song"));
  assert(!plays("Singer"));
  assert(!plays("First Singer / Stranger"));
  assert(!plays("First Singer & Second Singer", "other"));
  assert(!plays("First Singer / Second Singer", "other"));
  assert(
    !sameRecording(
      { ...card, fromPlaylist: false },
      { title, artist: "Second Singer" },
      "cover",
    ),
  );
  assert(
    !sameRecording(
      { ...card, fromPlaylist: false, artist: "First Singer" },
      { title, artist: "Second Singer" },
      "cover",
    ),
  );
});
