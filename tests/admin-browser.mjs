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
    page.setDefaultTimeout(12000);
    page.setDefaultNavigationTimeout(20000);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(url + path);
    await page.locator("h1").first().waitFor();
    return page;
  };
  const host = await visit(375, "/?admin=1&panel=matches&selection=1");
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
  const save = () => tab("Save selection");
  const sample = host.getByRole("checkbox", {
    name: "Sample cards · DEMO",
    exact: true,
  });
  await tab("Choose individually");
  assert(await sample.isChecked());
  await sample.uncheck();
  await sample.check();
  await tab("Use library defaults");
  assert(await button(host, "Save selection").isDisabled());
  assert.equal(
    await host.locator(".sourcePicker input[type=checkbox]").count(),
    0,
  );
  await tab("Playlists");
  await host.getByRole("checkbox", { name: "Dance floor" }).check();
  await tab("Save & sync 1 playlist");
  await host
    .getByText(/3 synced · 0 missing years/)
    .first()
    .waitFor();
  await tab("Game selection");
  await tab("Choose individually");
  const dance = host.getByRole("checkbox", {
    name: "Dance floor",
    exact: true,
  });
  await dance.check();
  await sample.uncheck();
  await host.getByText("Back to room").click();
  await tab("Stay");
  await tab("Packs");
  await tab("Albums");
  await host.getByText(/3 of 3 dated · 0 Missing/).waitFor();
  await tab("Game selection");
  assert(await dance.isChecked());
  assert(!(await sample.isChecked()));
  await save();
  await text(host, "Selection saved.");
  await host.reload();
  await host.getByText(/0 packs · 1 playlist/).waitFor();
  await shot(host, "selection-phone");
  await host.setViewportSize({ width: 1366, height: 800 });
  await shot(host, "selection-laptop");
  await host.setViewportSize({ width: 320, height: 680 });
  for (const name of [
    "Game selection",
    "Playlists",
    "Packs",
    "Recordings",
    "Albums",
    "Card years",
  ]) {
    await tab(name);
    await shot(host, "admin-" + name.toLowerCase().replaceAll(" ", "-"));
  }
  await host.locator(".adminFlags").click();
  await text(host, "No open game flags.");
  await shot(host, "game-flags");
  await host.evaluate(async () => {
    async function send(action, body = {}) {
      const r = await fetch("/api/" + action, {
        method: "POST",
        headers: { "X-Spinroom": "1", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      return data;
    }
    await send("mode", { mode: "cards" });
    const { round } = await send("draw");
    await send("reveal", { round });
    await send("table-tool", {
      op: "flag",
      round,
      kind: "year",
      note: "Check the original date",
    });
    await send("end-turn", { round });
  });
  await host.reload();
  await host.getByText(/Check the original date/).waitFor();
  await tab("Review year");
  await host.locator('[aria-label^="Year for Roon"]').first().waitFor();
  await host.locator(".adminFlags").click();
  await tab("Dismiss without changes");
  await text(host, "No open game flags.");
  await tab("Undo");
  await tab("Review year");
  const yr = host.locator('[aria-label^="Year for Roon"]').first();
  await yr.fill("1997");
  await host.goBack();
  await tab("Review year");
  await yr.waitFor();
  assert.equal(await yr.inputValue(), "1997");
  await tab("Save & resolve");
  await text(host, "No open game flags.");
  await tab("Game selection");
  await tab("Use library defaults");
  await save();
  await text(host, "Selection saved.");
  assert.deepEqual(errors, []);
  console.log(
    "Game selection, drafts, saved playlists, albums and six responsive pages passed",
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
