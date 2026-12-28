import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { chromium, webkit } from "playwright-core";
import { Room } from "../server/room.mjs";
import { Demo, demoCards } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { web } from "../server/http.mjs";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const data = {
  tracks: structuredClone(demoCards),
  room: { id: "lounge", mode: "cards" },
};
const store = { read: (k, d) => data[k] ?? d, save: (k, v) => (data[k] = v) };
const room = new Room({
  store,
  player: new Demo(),
  demo: true,
  cards: new CardLibrary({ store, online: false }),
});
const game = (rules) =>
  room.run({ host: true }, "game", {
    round: room.card?.round,
    restart: true,
    teams: ["Blue", "Gold"],
    rotate: true,
    duration: 30,
    extra: null,
    rules: { shared: true, ...rules },
  });
await game({ style: "clock", clockTeam: "Needle Club", credits: "artist" });
const server = web({ room });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port;
const errors = [];
mkdirSync("test-results", { recursive: true });
let browser, host, tv;
try {
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const visit = async (width, height, path) => {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(5500);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(url + path);
    await page.locator("h1").first().waitFor();
    return page;
  };
  host = await visit(375, 740, "/");
  tv = await visit(1280, 720, "/?tv=1");
  const button = (name) =>
    host.getByRole("button", { name, exact: true }).first();
  const tap = (name) => button(name).tap();
  const shot = async (page, name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      name,
    );
    await page.screenshot({
      path: "test-results/" + engine.name() + "-" + name + ".png",
      fullPage: true,
    });
  };
  const scan = async (id) => {
    await host.getByRole("button", { name: /^Scan (?:a|next) card$/ }).tap();
    await host.getByLabel("Card link").fill("hitstergame.com/nl/9000" + id);
    await tap("Play link");
  };
  const credit = async (primary, secondary) => {
    for (const [page, box, main] of [
      [host, ".back", "strong"],
      [tv, ".tvAnswer", "h1"],
    ]) {
      const scope = page.locator(box);
      await scope.locator(".creditSubtitle").waitFor();
      assert.equal((await scope.locator(main).textContent()).trim(), primary);
      assert.equal(
        (await scope.locator(".creditSubtitle").textContent()).trim(),
        secondary,
      );
      assert.equal(await scope.locator(".date").count(), 0);
    }
  };
  await scan(1);
  await tap("Buzz!");
  await button("Flip to check the answer").waitFor();
  const bank = room.table.session.remaining;
  // Verify time visibly advances between snapshots, even in a quiet room.
  await host
    .locator(".vinylLabel strong")
    .filter({ hasText: /0:0[5-9]/ })
    .waitFor();
  await tv
    .locator(".tvLabel strong")
    .filter({ hasText: /^0[5-9]$/ })
    .waitFor();
  assert.equal(bank, room.table.session.remaining);
  await button("Yes").waitFor({ timeout: 15000 });
  for (const page of [host, tv]) {
    assert.match(
      await page.locator("body").innerText(),
      /Answer provided on time\?/i,
    );
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /ABBA|Waterloo/i,
    );
  }
  assert.equal(bank, room.table.session.remaining);
  await shot(host, "clock-timeout");
  await tap("Yes");
  await credit("ABBA", "Waterloo");
  await shot(host, "clock-artist");
  await shot(tv, "tv-clock-artist");
  await tap("Correct");
  await scan(2);
  await button("Buzz!").waitFor();
  // Let the simulated listening timer run out without waiting a minute.
  room.clock.left = 0;
  room.clock.since = Date.now();
  room.clock.expire();
  await tap("All-time high scores");
  const board = host.locator(".clockScores");
  await board.getByText("Needle Club").waitFor();
  const score = await board.locator("li").innerText();
  assert.match(score, /Sample cards/);
  assert.match(score, new RegExp(String(new Date().getFullYear())));
  assert.match(score, /1\s*point/i);
  const filter = (name, value) =>
    board.getByRole("combobox", { name, exact: true }).selectOption(value);
  await filter("Clock", "fixed");
  await filter("Answer", "artist");
  await tap("1 min");
  await board.getByText("Needle Club").waitFor();
  await shot(host, "clock-leaderboard");
  assert.equal(
    await button("1 min").evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgb(27, 27, 25)",
  );
  await filter("Answer", "title");
  await board.getByText("No runs match these filters.").waitFor();
  await filter("Clock", "earn");
  await filter("Answer", "");
  await board.getByText("No runs match these filters.").waitFor();
  await tap("Close");
  await game({ style: "clock", clockTeam: "Needle Club", credits: "title" });
  await button("Scan a card").waitFor();
  await host.setViewportSize({ width: 320, height: 568 });
  await scan(1);
  await tap("Buzz!");
  await tap("Flip to check the answer");
  await credit("Waterloo", "ABBA");
  await shot(host, "clock-title-compact");
  await tap("Incorrect");
  await button("Random card").waitFor();
  await game({ style: "stack", rounds: 2, finalCredits: true });
  await tv.getByText("Round 1 of 2").waitFor();
  for (const [i, id] of [1, 2, 4, 6].entries()) {
    await scan(id);
    if (i === 2) {
      await tap("Check artist and title");
      await tap("Correct");
    } else {
      await host
        .getByLabel("Decade", { exact: true })
        .selectOption(i === 0 ? "1970" : "2010");
      await tap("Lock decade");
    }
    await button("Bank " + [1, 3, 6, 10][i]).waitFor();
    if (i < 3) await tap("Risk it · " + [3, 6, 10][i] + " if right");
  }
  await shot(host, "stack-four-compact");
  await shot(tv, "tv-stack-four");
  assert.doesNotMatch(await tv.locator("body").innerText(), /first to/i);
  await tap("Bank 10");
  await tv.getByText("Blue banked 10", { exact: true }).waitFor();
  assert(!room.table.winner);
  assert.deepEqual(errors, []);
  console.log(
    "Timed answer, both single-credit layouts, host leaderboard, filters and bank after four hits passed on phone and TV.",
  );
} catch (error) {
  if (host)
    console.error((await host.locator("body").innerText()).slice(0, 600));
  console.error(errors);
  throw error;
} finally {
  await browser?.close();
  room.clock?.close();
  room.table.session?.clear();
  server.close();
  server.closeAllConnections();
}
