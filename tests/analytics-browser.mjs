// Local demo only. The first request exercises the actual empty report.
// Use synthetic totals to check grouping and display, without starting a game.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { chromium, webkit } from "playwright-core";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const demo = spawn(process.execPath, ["server/main.mjs", "--demo"], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const root = (await once(demo.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .at(-1);
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const p = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  const path = "/?admin=1&panel=matches&analytics=1";
  let hits = 0,
    library = 0;
  const errors = [];
  p.setDefaultTimeout(9000);
  p.on("pageerror", (err) => errors.push(err.message));
  p.on("request", (r) => {
    if (r.url().endsWith("/api/analytics")) hits++;
    if (r.url().endsWith("/api/library")) library++;
  });
  const button = (name) => p.getByRole("button", { name, exact: true });
  await p.goto(root + path);
  await p.getByText("Totals start with the first card played.").waitFor();
  assert.equal(await button("Analytics").getAttribute("aria-current"), "page");
  assert.equal(library, 0);
  assert.equal(hits, 1);
  const ts = Date.parse("2026-01-17T17:15:00Z");
  const row = (name, kind, sessions, games, teams, minutes, songs) => ({
    name,
    kind,
    sessions,
    games,
    teams,
    gameMs: minutes * 60000,
    musicMs: songs * 60000,
    first: ts,
    last: ts + minutes * 60000,
    archived: false,
  });
  const rooms = [
    row("Home", "home", 4, 7, 12, 164, 92),
    row("Garden room", "permanent", 2, 4, 5, 85, 40),
    row("Friday night", "permanent", 1, 2, 3, 44, 21),
    row("Weekend quiz", "invitation", 1, 2, 3, 42, 18),
  ];
  await p.route("**/api/analytics", (r) =>
    r.fulfill({ json: { asOf: ts + 172800000, rooms } }),
  );
  await button("Refresh").click();
  await p
    .getByText("Garden room", { exact: true })
    .filter({ visible: true })
    .first()
    .waitFor();
  const totals = () => p.locator(".statsTotals dd").allTextContents();
  assert.deepEqual(await totals(), ["5h 35m", "2h 51m", "8", "15", "23"]);
  const select = p.getByRole("combobox", { name: "Room" });
  await p.evaluate(() => document.fonts.ready);
  mkdirSync("test-results", { recursive: true });
  for (const width of [1280, 1121, 920, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 840 });
    await p.waitForTimeout(100);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow at " + width,
    );
    if ([1280, 390].includes(width))
      await p.screenshot({
        path: "test-results/" + engine.name() + "-analytics-" + width + ".png",
        fullPage: true,
      });
  }
  for (const [key, expected] of [
    ["home", ["4", "7", "12"]],
    ["permanent", ["3", "6", "8"]],
    ["invitation", ["1", "2", "3"]],
  ]) {
    await select.selectOption(key);
    assert.deepEqual((await totals()).slice(2), expected);
  }
  await select.selectOption({ label: "Garden room" });
  assert.deepEqual((await totals()).slice(2), ["2", "4", "5"]);
  assert.equal(await p.locator(".roomStats tbody tr").count(), 1);
  assert.equal(hits, 2);
  assert.equal(library, 0);
  await button("Recordings").click();
  await button("Analytics").click();
  await p.locator(".statsTotals").waitFor();
  assert.equal(new URL(p.url()).searchParams.get("analytics"), "1");
  const guest = await browser.newPage();
  let requests = 0;
  guest.on("request", (r) => {
    if (r.url().endsWith("/api/analytics")) requests++;
  });
  await guest.goto(root + path + "&guest=1");
  await guest
    .locator("input")
    .first()
    .waitFor({ state: "attached", timeout: 6000 });
  assert.equal(await guest.locator(".roomStats, .adminAnalytics").count(), 0);
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "analytics filters, refresh, original library bookmark, guest exclusion and 320–1280 px passed",
  );
} finally {
  await browser?.close();
  demo.kill();
}
