import { chromium, webkit } from "playwright-core";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { checkHomeIcons } from "./icons.mjs";
import { extname } from "node:path";
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain",
};
const server = createServer(async (req, res) => {
  const path =
    req.url === "/spinroom/"
      ? "index.html"
      : req.url.slice("/spinroom/".length);
  try {
    assert(
      req.url.startsWith("/spinroom/") &&
        /^(assets\/)?[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(path),
    );
    const file = await readFile("walkthrough/dist/" + path);
    res.writeHead(200, { "Content-Type": types[extname(path)] });
    res.end(file);
  } catch {
    res.writeHead(404).end();
  }
});
let browser;
const errors = [],
  requests = [];
await mkdir("test-results", { recursive: true });
try {
  let url = process.env.PUBLIC_SITE;
  if (!url) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = "http://127.0.0.1:" + server.address().port + "/spinroom/";
  }
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 900 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(9500);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("request", (req) => requests.push(req.url()));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tap = (name) => button(name).click();
  const shown = (str) => page.getByText(str, { exact: true }).first().waitFor();
  const shot = async (label) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(330);
    await page.screenshot({
      path: "test-results/" + engine.name() + "-tour-" + label + ".png",
      fullPage: true,
    });
    const over = await page.evaluate(() => {
      const game = document.querySelector(".phone .game");
      return [
        document.documentElement.scrollWidth - innerWidth,
        game.scrollHeight - game.clientHeight,
      ];
    });
    assert(
      over.every((n) => n < 3),
      label + " overflow " + over.join(","),
    );
  };
  await page.goto(url);
  await checkHomeIcons(page);
  await shown("Simulate scan");
  const currentMode = page.locator(".mast .modeLabel");
  assert.equal(await currentMode.innerText(), "Timeline");
  await shot("desktop");
  await tap("Simulate scan");
  await tap("Pause");
  await tap("Play");
  await tap("1982 – 1998");
  await tap("Tap to reveal");
  await shown("Electric Lines");
  assert.equal(await page.locator(".cardFace .date").innerText(), "1993");
  await shown("Blue wins the card");
  await tap("Play another");
  await tap("Redraw 1 token");
  await tap("Before 1982");
  await tap("Tap to reveal");
  await shown("No point this time");
  await tap("Restart");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("phone");
  await tap("Tap to play");
  await shot("timeline");
  await tap("Sample sound");
  await tap("Classic");
  assert.equal(await currentMode.innerText(), "Classic");
  await tap("Sleeve");
  await tap("Simulate scan");
  await page.getByLabel("Your guess").fill("My tune");
  await tap("Lock guess");
  await tap("Tap to reveal");
  await shown("You guessed “My tune”");
  await shown("Electric Lines");
  await shown("Paper Arcade");
  assert.equal(await page.locator(".cardFace .date").count(), 0);
  await tap("Buzzer");
  assert.equal(await currentMode.innerText(), "Buzzer");
  await tap("Simulate scan");
  await shot("sleeve");
  await tap("Buzz!");
  await tap("Tap to check");
  await shown("Only you");
  await tap("Incorrect");
  await shown("Gold’s turn to buzz");
  assert(await button("Redraw 1 token").isDisabled());
  await tap("Vinyl");
  await tap("Buzz!");
  await shown("Answer provided on time?");
  await tap("Yes");
  await tap("Correct");
  await shown("Was Gold correct?");
  await page.setViewportSize({ width: 320, height: 640 });
  await shot("vote");
  await tap("Correct");
  await shown("Gold scores a point");
  await page.getByLabel("Buzzer setup").selectOption("shared");
  await tap("Simulate scan");
  await tap("Buzz!");
  await shown("Answer provided on time?");
  await tap("No");
  await shown("Buzz!");
  assert.equal(
    await page.getByText("Electric Lines", { exact: true }).count(),
    0,
  );
  await tap("Buzz!");
  await tap("Tap to check");
  await tap("Incorrect");
  await tap("Buzz!");
  await tap("Tap to check");
  await tap("Correct");
  await shown("Who gets the point?");
  await tap("Gold");
  await shown("Gold scores a point");
  await page.getByLabel("Buzzer setup").selectOption("trust");
  await tap("Simulate scan");
  await tap("Buzz!");
  await tap("Tap to check");
  await tap("Correct");
  await shown("Blue scores a point");
  await tap("Timeline");
  await tap("Simulate scan");
  await shot("compact");
  await button("Add 15s").click({ timeout: 18000 });
  await shown("Listening");
  await tap("Restart");
  assert.deepEqual(errors, []);
  assert(
    requests.every((path) => path.startsWith(url) && !path.includes("/api/")),
    JSON.stringify(requests),
  );
  console.log(
    engine.name(),
    "walkthrough, sound controls, countdown, both layouts, three modes, local assets only passed",
  );
} catch (e) {
  console.error(errors);
  throw e;
} finally {
  await browser?.close();
  server.close();
}
