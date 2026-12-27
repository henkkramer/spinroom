import { chromium, webkit } from "playwright-core";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { web } from "../server/http.mjs";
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
    await page.getByRole("button", { name: /^Scan (?:a|next) card$/ }).click();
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
  await click(host, "Game");
  await click(host, "Buzzer");
  await toggle("One phone on the table");
  const oneBuzz = host.getByRole("switch", { name: "One buzz per song" });
  assert.equal(await oneBuzz.getAttribute("aria-checked"), "true");
  await toggle("One buzz per song");
  assert.equal(await oneBuzz.getAttribute("aria-checked"), "false");
  assert.equal(
    await host.getByRole("switch", { name: "Other teams vote" }).count(),
    0,
  );
  await click(host, "People");
  for (const [i, name] of ["Blue", "Gold"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
  }
  await click(host, "Rules");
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
  await click(host, "Rules");
  assert.equal(await oneBuzz.getAttribute("aria-checked"), "false");
  await toggle("One phone on the table");
  const voting = host.getByRole("switch", { name: "Other teams vote" });
  if ((await voting.getAttribute("aria-checked")) === "true")
    await voting.click();
  await click(host, "Save game settings");
  await click(host, "Host only");
  await text(host, "Waiting for teams");
  const a = await visit(390, "/?guest"),
    b = await visit(375, "/?guest");
  // A phone can enter as a spectator before the host opens settings.
  await click(b, "Watch only");
  await click(b, "Host access");
  await b.getByLabel("Host PIN").fill("12345678");
  await click(b, "Unlock host controls");
  await b.getByRole("dialog").waitFor({ state: "hidden" });
  await click(b, "Host settings");
  await b
    .getByRole("dialog")
    .getByRole("button", { name: /^Game settings/ })
    .click();
  await click(b, "Rules");
  await b.getByLabel("First listen").selectOption("60");
  const save = b.waitForResponse((r) => r.url().endsWith("/api/game"));
  await click(b, "Save game settings");
  assert.equal((await save).status(), 200);
  await click(b, "Host settings");
  await click(b, "Switch to guest view");
  await b
    .getByRole("button", { name: /^Team menu, Your team Watching/ })
    .click();
  await click(a, "Join Blue");
  await click(b, "Join Gold");
  await button(host, "Scan a card").waitFor();
  await scan(host);
  await click(a, "Buzz!");
  const yes = button(b, "Yes");
  await yes.waitFor({ timeout: 13500 });
  const rect = await yes.boundingBox();
  const tap = () =>
    b.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await tap();
  await button(b, "Correct").waitFor();
  assert(await button(b, "Correct").isDisabled());
  await b.waitForTimeout(100);
  await tap();
  await text(a, "Waterloo");
  await click(a, "Incorrect");
  await button(a, "Out this song").waitFor();
  assert(!/Waterloo/.test(await b.locator("body").innerText()));
  await click(b, "Buzz!");
  await click(b, "Tap to check privately");
  await text(b, "Waterloo");
  await click(b, "Incorrect");
  await text(host, "No point this turn");
  await scan(host);
  await click(a, "Buzz!");
  await click(a, "Tap to check privately");
  await text(a, "Waterloo");
  for (const phone of [b, host]) {
    await button(phone, "Incorrect").waitFor();
    assert(!(await phone.locator("body").innerText()).includes("Waterloo"));
  }
  await click(b, "Correct");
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
  await click(host, "Game");
  await click(host, "Timeline");
  await host.getByLabel("First listen").selectOption("45");
  await host.getByLabel("Extra time").selectOption("5");
  await click(host, "People");
  await click(host, "Add DJ");
  await host.getByLabel("DJ 1", { exact: true }).fill("Sam");
  await click(host, "Game");
  await click(host, "Buzzer");
  assert.equal(await host.getByLabel("First listen").inputValue(), "60");
  assert.equal(await host.getByLabel("Extra time").inputValue(), "");
  assert.equal(await voting.getAttribute("aria-checked"), "false");
  await click(host, "People");
  assert.equal(
    await host.getByLabel("DJ 1", { exact: true }).inputValue(),
    "Sam",
  );
  await click(host, "Game");
  await click(host, "Timeline");
  assert.equal(await host.getByLabel("First listen").inputValue(), "45");
  await restart();
  await click(host, "Join Blue");
  await text(host, "Set starting years");
  await host.reload();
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
  await click(host, "Rules");
  assert.equal(await host.getByLabel("First listen").inputValue(), "45");
  await click(host, "Game");
  await click(host, "Buzzer");
  assert.equal(await host.getByLabel("First listen").inputValue(), "60");
  assert.equal(await host.getByLabel("Extra time").inputValue(), "");
  assert.equal(await voting.getAttribute("aria-checked"), "false");
  await click(host, "People");
  assert.equal(
    await host.getByLabel("DJ 1", { exact: true }).inputValue(),
    "Sam",
  );
  await click(host, "Game");
  await click(host, "Timeline");
  assert.equal(await host.getByLabel("Extra time").inputValue(), "5");
  await toggle("Paper timeline");
  await restart();
  await click(host, "Join Blue");
  await scan(host);
  await click(host, "Enter bordering years");
  await host.getByLabel("Later year").fill("1994");
  await click(host, "Lock gap");
  await click(host, "Flip to reveal & score");
  await text(host, "Blue wins!");
  await failedBuzzerStart(browser);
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

// Exercise a real confirmation timeout on a separate local game. The zone
// returns the chosen cover and title, but no usable performer credits.
async function failedBuzzerStart(browser) {
  const data = {
    tracks: demoCards,
    room: {
      mode: "cards",
      id: "lounge",
      game: {
        teams: ["Blue", "Gold"],
        rotate: true,
        duration: 15,
        extra: null,
        rules: {
          style: "buzz",
          guard: true,
          target: 10,
          shared: true,
          reveal: "together",
        },
      },
    },
  };
  const store = {
    read: (key, d) => data[key] ?? d,
    save: (key, v) => (data[key] = v),
  };
  const player = new Demo();
  const search = player.search.bind(player);
  player.search = async (...args) =>
    (await search(...args)).map((t) => ({ ...t, imageKey: "cover" }));
  const status = player.status.bind(player);
  player.status = () => ({
    ...status(),
    imageKey: "cover",
    now: { title: player.current.title, artist: "" },
  });
  const room = new Room({
    store,
    player,
    demo: true,
    cards: new CardLibrary({ store, online: false }),
  });
  const server = web({ room });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const phone = async (path) => {
    const p = await browser.newPage({
      viewport: { width: 375, height: 740 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    pages.push(p);
    p.on("pageerror", (err) => errors.push(err.message));
    await p.goto(url + path);
    return p;
  };
  try {
    const host = await phone("/"),
      guest = await phone("/?guest=1");
    await click(host, "Scan a card");
    await host.getByLabel("Card link").fill("hitstergame.com/nl/90001");
    await click(host, "Play link");
    const action = "Flip to pause & reveal";
    await button(host, action).waitFor({ timeout: 22000 });
    assert.equal(await button(guest, action).count(), 0);
    assert(!/Waterloo/.test(await guest.locator("body").innerText()));
    assert.equal(player.state, "playing");
    await shot(host, "buzzer-recovery");
    await button(host, action).tap();
    await text(guest, "Waterloo");
    assert.equal(player.state, "paused");
    assert(room.snapshot({}).board.scores.every((s) => s.count === 0));
    await button(host, "Random card").waitFor();
    console.log(
      "The host recovered a failed Buzzer start with one tap. The song paused, no point was awarded, and the next draw unlocked.",
    );
  } finally {
    room.clock?.close();
    server.close();
    server.closeAllConnections();
  }
}
