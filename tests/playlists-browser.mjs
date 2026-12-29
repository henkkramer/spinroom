import { chromium, webkit } from "playwright-core";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const demo = spawn(process.execPath, ["server/main.mjs", "--demo"], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
mkdirSync("test-results", { recursive: true });
let browser;
const errors = [],
  pages = [];
const button = (page, name) =>
  page.getByRole("button", { name, exact: true }).first();
const click = async (page, name) => button(page, name).click();
const text = (page, match) =>
  page.getByText(match, { exact: true }).first().waitFor();
const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    name + " overflow",
  );
  await page.screenshot({
    path: "test-results/" + engine.name() + "-" + name + ".png",
    fullPage: true,
  });
};
try {
  const url = (await once(demo.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .at(-1);
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const visit = async (width, path) => {
    const context = await browser.newContext({
      viewport: { width, height: width > 800 ? 720 : 740 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    pages.push(page);
    page.setDefaultTimeout(6500);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(url + path);
    await page.locator("h1").first().waitFor();
    return page;
  };
  const host = await visit(375, "/?admin=1&panel=matches&playlists=1");
  const pop = host.getByRole("checkbox", { name: "Dance floor" });
  const group = host.locator(".listPanel");
  const tab = async (name) => {
    if (
      [
        "Game selection",
        "Recordings",
        "Packs",
        "Playlists",
        "Albums",
        "Card years",
      ].includes(name)
    ) {
      await host.locator(".adminNav").waitFor();
      const pageButton = host.locator(
        '.adminNav button[aria-label="' + name + '"]',
      );
      if (!(await pageButton.isVisible()))
        await host.locator(".pageChooser").click();
      await pageButton.click();
    } else await click(host, name);
  };
  const action = async (name) => click(group, name);
  await pop.waitFor();
  await action("First 5 tracks");
  await group.getByText("Waterloo · ABBA").first().waitFor();
  await action("Hide tracks");
  await pop.check();
  await tab("Packs");
  await tab("Playlists");
  assert(await pop.isChecked());
  await action("Save & sync 1 playlist");
  await group
    .getByText(/3 synced · 0 missing years/)
    .first()
    .waitFor();
  await shot(host, "playlist-phone");
  // Inject intermediate snapshots for a list much larger than the demo.
  // The actual sync, saved dates and draw are exercised above and below.
  let progress = {
    scope: "playlists",
    phase: "tracks",
    listName: "Dance floor",
    done: 0,
    total: 1,
    running: true,
    paused: false,
    waiting: "Waiting for music to stop on Study",
    saved: 3,
    idleSeconds: 48,
  };
  const respond = async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, job: progress } });
  };
  await host.route("**/api/library-status", respond);
  await host.reload();
  await text(host, "Waiting for music to stop on Study");
  await shot(host, "sync-waiting");
  progress = {
    ...progress,
    waiting: "",
    idleSeconds: 1,
    position: 300,
    entries: 600,
    read: 298,
  };
  const bar = host.getByRole("progressbar", { name: "Playlist entries" });
  await bar.waitFor();
  assert.equal(await bar.getAttribute("aria-valuenow"), "300");
  assert.equal(await bar.getAttribute("aria-valuemax"), "600");
  await text(host, "50%");
  await shot(host, "sync-reading");
  progress = {
    ...progress,
    phase: "years",
    done: 7,
    total: 20,
    found: 3,
    read: 0,
    waiting: "Provider busy",
    retrySeconds: 5,
  };
  await text(host, "Waiting for MusicBrainz");
  await text(host, "35%");
  await shot(host, "sync-retry");
  progress = {
    ...progress,
    waiting: "",
    retrySeconds: undefined,
    found: 4,
    done: 10,
    apple: true,
    appleFound: 2,
    provider: "iTunes",
  };
  await text(host, "Looking up missing years");
  await text(host, "10 of 20 checked · 4 found");
  await text(host, "Checking iTunes · 2 found on iTunes");
  assert(
    await host.getByRole("button", { name: "Pause year lookup" }).isVisible(),
  );
  await shot(host, "sync-years");
  await host.unroute("**/api/library-status", respond);
  await host.reload();
  await group
    .getByText(/3 synced · 0 missing years/)
    .first()
    .waitFor();

  await action("Review years");
  await text(host, "3 / 3 dated");
  const input = host.getByLabel("Year for Roon 002");
  await input.fill("2010");
  await tab("Correct");
  await text(host, "Roon 002 · Saved 2010");
  await tab("Playlists");
  await pop.uncheck();
  await action("Save playlists");
  await text(host, "Playlists saved.");
  await host.reload();
  await pop.waitFor();
  assert(!(await pop.isChecked()));
  await pop.check();
  await action("Save playlists");
  await group
    .getByText(/3 synced · 0 missing years/)
    .first()
    .waitFor();
  await host.setViewportSize({ width: 1280, height: 800 });
  await shot(host, "playlist-desktop");
  await action("Review years");
  await input.waitFor();
  assert.equal(await input.inputValue(), "2010");
  await tab("Recordings");
  await host.locator("article.libRow").first().waitFor();
  assert.equal(await host.locator("article.libRow").count(), 3);
  await tab("Playlists");
  await tab("Game selection");
  await host
    .getByRole("group", { name: "Library defaults" })
    .getByRole("button", { name: "Playlists" })
    .click();
  await tab("Save selection");
  await text(host, "Selection saved.");
  await host.setViewportSize({ width: 375, height: 740 });
  await host.goto(url);
  await tab("Card player");
  const complete = host.getByRole("switch", { name: "Complete cards only" });
  await tab("Game menu");
  await tab("Game settings");
  await tab("Rules");
  assert.equal(await complete.isChecked(), false);
  await complete.click();
  await host.getByText(/3 complete cards in your draw selection/).waitFor();
  await shot(host, "complete-settings");
  await tab("Save game settings");
  await text(host, "3 complete cards ready to draw");
  await host.reload();
  await tab("Game menu");
  await tab("Game settings");
  await tab("Rules");
  assert(await complete.isChecked());
  await tab("Game");
  await tab("Buzzer");
  assert.equal(await complete.isChecked(), false);
  await tab("Game");
  await tab("Classic");
  assert(await complete.isChecked());
  await tab("Save game settings");
  await tab("Scan a card");
  await host.getByLabel("Card link").fill("hitstergame.com/nl/90005");
  await tab("Play link");
  await text(host, "This card isn’t complete. Scan another card.");
  assert(
    !/Link manually|Link this card|Across the Meadow|West Grove/.test(
      await host.locator("body").innerText(),
    ),
  );
  await shot(host, "complete-scan");
  await tab("Random card");
  await button(host, "Reveal song").waitFor();
  assert(
    !/Waterloo|Bad Guy|Midnight City|Dance floor/.test(
      await host.locator("body").innerText(),
    ),
  );
  await tab("Reveal song");
  await host
    .getByText(/^(Waterloo|Bad Guy|Midnight City)$/)
    .first()
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "passed playlist browsing, selection, sync, date review, disabling and restoring, complete cards, blocked scan, exclusive draw and reveal",
  );
} catch (e) {
  console.log(errors);
  for (const page of pages)
    console.log((await page.locator("body").innerText()).slice(0, 760));
  throw e;
} finally {
  await browser?.close();
  demo.kill();
}
