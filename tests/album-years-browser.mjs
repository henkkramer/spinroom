import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { chromium, webkit } from "playwright-core";
import { Room } from "../server/room.mjs";
import { Demo } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { web } from "../server/http.mjs";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const tracks = ["Little song", "Next song", "Mystery"].map((title, offset) => ({
  title,
  offset,
  artist: "Writer, Evening Choir",
  artwork: offset === 2 ? "other" : "record",
}));
const data = {
  room: { id: "lounge", mode: "cards" },
  playlists: {
    mode: "playlists",
    version: 2,
    enabled: ["sample-pop"],
    lists: [
      { id: "sample-pop", name: "Dance floor", synced: Date.now(), tracks },
    ],
  },
};
const store = { read: (k, d) => data[k] ?? d, save: (k, v) => (data[k] = v) };
const player = new Demo();
let release;
player.albumReader = async () => async () =>
  new Promise((resolve) => {
    release = () =>
      resolve({
        albums: [
          {
            album: "Volume 5",
            albumArtist: "Evening Choir",
            artwork: "record",
          },
        ],
        next: 1,
        total: 1,
        done: true,
      });
  });
const seen = [];
const fetcher = async (url) => {
  seen.push(new URL(url).hostname);
  if (seen.length === 1) return Response.json({ "release-groups": [] });
  return Response.json({
    results: [
      {
        collectionType: "Album",
        artistName: "Evening Choir",
        collectionName: "Volume 5",
        releaseDate: "1995-03-26",
      },
    ],
  });
};
const room = new Room({
  store,
  player,
  demo: true,
  cards: new CardLibrary({ store, online: true, fetcher }),
});
const server = web({ room });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url =
  "http://127.0.0.1:" +
  server.address().port +
  "/?admin=1&panel=matches&playlists=1";
const errors = [];
mkdirSync("test-results", { recursive: true });
let browser, host;
try {
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  host = await browser.newPage({
    viewport: { width: 375, height: 740 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  host.on("pageerror", (err) => errors.push(err.message));
  host.setDefaultTimeout(10000);
  const tap = (name) => host.getByRole("button", { name, exact: true }).tap();
  const shot = async (name) => {
    await host.evaluate(() => document.fonts.ready);
    await host.waitForTimeout(200);
    assert(
      await host.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      name,
    );
    await host.screenshot({
      path: "test-results/" + engine.name() + "-" + name + ".png",
      fullPage: true,
    });
  };
  await host.goto(url);
  await host.getByText(/3 synced · 3 missing years/).waitFor();
  await host
    .getByRole("checkbox", { name: "MusicBrainz", exact: true })
    .check();
  await host.getByRole("checkbox", { name: /Apple fallback/ }).check();
  await tap("Find by album for Dance floor");
  await host.locator(".albumPanel").waitFor();
  assert(await host.getByRole("checkbox", { name: "MusicBrainz" }).isChecked());
  assert(
    await host.getByRole("checkbox", { name: /Apple fallback/ }).isChecked(),
  );
  assert.deepEqual(seen, []);
  await shot("album-start");
  await tap("Find by album for Dance floor");
  await host.getByText("Reading albums in Roon").waitFor();
  await shot("album-reading");
  release();
  await host.getByText("Album lookup finished").waitFor();
  await host
    .getByText("Dance floor · 2 songs dated · 1 still missing")
    .waitFor();
  await host.getByText(/2 of 3 dated · 1 Missing/).waitFor();
  assert.deepEqual(seen, ["musicbrainz.org", "itunes.apple.com"]);
  await shot("album-result");
  await tap("Review years");
  await host.getByText("2 / 3 dated").waitFor();
  assert.equal(
    await host.getByText("iTunes album · Volume 5 · 1995").count(),
    2,
  );
  await shot("album-years");
  await host.reload();
  await host.getByText("iTunes album · Volume 5 · 1995").first().waitFor();
  assert.equal(
    await host.getByText("iTunes album · Volume 5 · 1995").count(),
    2,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Album lookup by playlist, progress, iTunes fallback, review and reload passed.",
  );
} catch (error) {
  if (host)
    console.error((await host.locator("body").innerText()).slice(0, 1000));
  console.error(errors);
  throw error;
} finally {
  await browser?.close();
  room.library.pause();
  server.close();
  server.closeAllConnections();
}
