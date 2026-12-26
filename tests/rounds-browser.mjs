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
      viewport: { width, height: width > 800 ? 900 : 844 },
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
  const host = await visit(390, "/");
  await click(host, "Card player");
  const setup = async () => {
    await click(host, "Game menu");
    await click(host, "Game settings");
  };
  const restart = async () => {
    await host.getByText(/Start a new game and clear/).click();
    await click(host, "Start new game");
  };
  const scan = async (page, card = 90001) => {
    await click(
      page,
      (await button(page, "Scan a card").count())
        ? "Scan a card"
        : "Scan next card",
    );
    await page.getByLabel("Card link").fill("hitstergame.com/nl/" + card);
    await click(page, "Play link");
  };
  const toggle = async (name) =>
    host.getByRole("switch", { name, exact: true }).click();
  const claim = async (page, verdict) => {
    await click(page, "Buzz!");
    await click(page, "Tap to check privately");
    await click(page, verdict);
  };
  await setup();
  await click(host, "Buzzer");
  await toggle("One phone on the table");
  assert.equal(
    await host.getByRole("switch", { name: "Other teams vote" }).count(),
    0,
  );
  for (const [i, name] of ["Blue", "Gold"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
  }
  await host.getByLabel("Winning score").fill("2");
  await click(host, "Save game settings");
  await scan(host);
  await shot(host, "table-buzzer");
  await claim(host, "Incorrect");
  await button(host, "Buzz!").waitFor();
  assert(!(await host.locator("body").innerText()).includes("Waterloo"));
  assert(await button(host, "Redraw 1 token").isDisabled());
  await claim(host, "Correct");
  await text(host, "Who gets the point?");
  await host.setViewportSize({ width: 320, height: 568 });
  await shot(host, "assign-point");
  await click(host, "Gold");
  await text(host, "Gold earns 1 point");
  await scan(host, 90002);
  await claim(host, "Correct");
  await click(host, "Gold");
  await text(host, "Gold wins!");
  await click(host, "Play again");
  await click(host, "Start rematch");
  await button(host, "Scan a card").waitFor();
  await setup();
  await toggle("One phone on the table");
  const voting = host.getByRole("switch", { name: "Other teams vote" });
  if ((await voting.getAttribute("aria-checked")) === "true")
    await voting.click();
  await click(host, "Save game settings");
  await click(host, "Host only");
  await text(host, "Waiting for teams");
  const a = await visit(390, "/?guest"),
    b = await visit(375, "/?guest");
  await click(a, "Join Blue");
  await click(b, "Join Gold");
  await button(host, "Scan a card").waitFor();
  await scan(host);
  await claim(a, "Correct");
  await text(b, "Blue earns 1 point");
  assert.equal(await button(b, "Correct").count(), 0);
  await scan(host, 90002);
  await click(a, "Buzz!");
  await click(a, "Tap to check privately");
  await a.goto("about:blank");
  await click(host, "Missing a phone? Void song");
  await click(host, "Void song and keep scores");
  await text(host, "Song voided · No point");
  assert(!(await host.locator("body").innerText()).includes("Bad Guy"));
  await setup();
  await click(host, "Timeline");
  await restart();
  await click(host, "Join Blue");
  await text(host, "Set starting years");
  await shot(host, "starters");
  await click(host, "Enter years");
  await host.getByLabel("Starter year 1").fill("1994");
  await host.getByLabel("Starter year 2").fill("1994");
  await click(host, "Save game settings");
  await scan(host);
  await click(host, "Before 1994");
  await click(host, "Flip to reveal & score");
  await text(host, "Blue wins!");
  await click(host, "Correct printed year");
  await host.getByLabel("Printed year", { exact: true }).fill("2014");
  await click(host, "Recalculate score");
  await text(host, "No point this turn");
  await shot(host, "recalculated");
  await click(host, "Host settings");
  await click(host, "Kitchen");
  await click(host, "Switch speaker");
  await button(host, "Scan next card").waitFor();
  await setup();
  await toggle("Paper timeline");
  await restart();
  await click(host, "Join Blue");
  await scan(host);
  await click(host, "Enter bordering years");
  await host.getByLabel("Later year").fill("1994");
  await click(host, "Lock gap");
  await click(host, "Flip to reveal & score");
  await text(host, "Blue wins!");
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "passed table buzzer, trust mode, lost phone, assignment, rematch, timeline setup, correction, speaker switch and paper play",
  );
} catch (e) {
  console.error("page errors", errors);
  for (const [i, page] of pages.entries())
    console.log(i, (await page.locator("body").innerText()).slice(0, 480));
  throw e;
} finally {
  await browser?.close();
  demo.kill();
}
