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

  const tv = await visit(1280, "/?tv=1");
  const guest = await visit(375, "/?guest");
  const tvShot = async (name) => {
    await shot(tv, "tv-" + name);
    assert.equal(await tv.locator("button").count(), 0);
    const ok = await tv.evaluate(() => {
      const box = (name) =>
        document.querySelector(name)?.getBoundingClientRect();
      const stage = box(".tvMessage"),
        disc = box(".tvDisc"),
        scores = box(".tvUnit"),
        head = box(".tvHeader");
      return (
        stage.top > head.bottom &&
        disc.right < stage.left &&
        (!scores || stage.bottom < scores.top) &&
        document.documentElement.scrollHeight <= innerHeight + 1
      );
    });
    assert(ok, name + " layout");
  };
  await text(tv, "Classic");
  await tvShot("classic");
  await setup();
  await click(host, "Game");
  await click(host, "Timeline");
  await toggle("Challenges & steals");
  assert.equal(
    await host
      .getByLabel("Reveal answers")
      .locator('option[value="opponents"]')
      .count(),
    0,
  );
  await click(host, "People");
  for (const [i, name] of ["Blue", "Gold"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
    await click(host, "Rules");
    await host.getByLabel("Starter year " + (i + 1)).fill(i ? "1970" : "1994");
    await click(host, "People");
  }
  await click(host, "Rules");
  await click(host, "Save game settings");
  await click(host, "Join Blue");
  await click(guest, "Join Gold");
  await scan(host);
  await text(tv, "Where does the song fit?");
  await tv.locator('.tvArc[data-direction="clockwise"]').waitFor();
  await Promise.all([tvShot("listening"), shot(host, "timeline-choice")]);
  await click(host, "After 1994");
  await button(guest, "Claim Before 1994").waitFor();
  assert(await button(guest, "After 1994 taken by Blue").isDisabled());
  assert.equal(await button(host, "Flip to reveal & score").count(), 0);
  assert.equal(await button(guest, "Peek at answer").count(), 0);
  await Promise.all([tvShot("claim"), shot(guest, "challenge-pick")]);
  await guest.setViewportSize({ width: 320, height: 568 });
  assert(
    await guest
      .locator(".claimGrid")
      .evaluate(
        (el) => el.getBoundingClientRect().bottom <= window.innerHeight,
      ),
  );
  await shot(guest, "challenge-small");
  await guest.setViewportSize({ width: 375, height: 740 });
  await text(tv, "Last call for challenges");
  await click(guest, "Claim Before 1994");
  await text(tv, "Before 1994");
  await tv.locator('.tvArc[data-direction="counterclockwise"]').waitFor();
  await tv.locator('.tvYears [aria-label="Gold · Before 1994"]').waitFor();
  await Promise.all([
    tvShot("challenge"),
    shot(guest, "challenge-paid"),
    shot(host, "challenge-host"),
  ]);
  await guest.reload();
  await text(guest, "Gap reserved. Spend one token at the table.");
  for (const page of [guest, tv, host])
    assert(!/Waterloo|ABBA|1974/.test(await page.locator("body").innerText()));
  await button(host, "Flip to reveal & score").waitFor({ timeout: 13500 });
  await text(tv, "Challenges closed");
  await tvShot("closed");
  await shot(host, "challenge-closed");
  assert(!/Waterloo|ABBA|1974/.test(await tv.locator("body").innerText()));
  await click(host, "Flip to reveal & score");
  await text(tv, "Waterloo");
  await tvShot("award");
  await shot(host, "steal-award");
  assert.equal(await button(guest, "Award card to Gold").count(), 0);
  await click(host, "Award card to Gold");
  await text(guest, "Gold stole the card");
  await text(tv, "Gold stole the card");
  assert.equal(await tv.locator(".tvYears .marked").innerText(), "1974");
  await tvShot("stolen");
  await shot(host, "steal-scored");
  await click(host, "Correct printed year");
  await host.getByLabel("Printed year", { exact: true }).fill("1994");
  await click(host, "Recalculate score");
  await text(tv, "Blue keeps the card");
  await guest.getByText(/Gold spends one token/).waitFor();
  await button(guest, "Team menu, Up next Gold").waitFor();
  await tvShot("tie");
  await shot(guest, "tied-placements");
  await setup();
  await click(host, "Rules");
  await toggle("Challenges & steals");
  await toggle("Use team tokens");
  await shot(host, "token-settings");
  await restart();
  await click(host, "Join Blue");
  await click(guest, "Join Gold");
  await scan(host);
  await button(host, "Add 30s").waitFor();
  await text(host, "2/5");
  assert(await button(host, "Joker for 3 tokens").isDisabled());
  await tv.locator(".tvBalance").first().waitFor();
  assert.deepEqual(await tv.locator(".tvBalance").allTextContents(), [
    "2",
    "2",
  ]);
  await host.getByPlaceholder("Optional team guess").fill("ABBA, Waterloo");
  await click(host, "Lock answer");
  await click(host, "After 1994");
  await click(host, "Flip to check the song");
  await text(tv, "Waterloo");
  await text(guest, "Waiting for Blue or the host.");
  assert.equal(await button(guest, "Correct").count(), 0);
  assert.equal(await button(host, "Scan next card").count(), 0);
  await host.setViewportSize({ width: 320, height: 568 });
  await Promise.all([shot(host, "token-check"), tvShot("token-check")]);
  const left = await button(host, "Incorrect").boundingBox();
  const right = await button(host, "Correct").boundingBox();
  assert(
    left.x < right.x && left.y === right.y && right.y + right.height <= 568,
  );
  await click(host, "Correct");
  await text(host, "Blue · +1 token");
  await text(host, "No point this turn");
  await tv.locator('.tvBalance[aria-label="3 tokens"]').waitFor();
  await scan(guest, 90002);
  await click(guest, "After 1970");
  await click(guest, "Flip to check the song");
  await click(guest, "Incorrect");
  await text(guest, "Gold won the card");
  await text(guest, "Gold · No token earned");
  await scan(host);
  await text(host, "3/5");
  await shot(host, "token-joker");
  await click(host, "Joker for 3 tokens");
  await click(host, "Cancel");
  await text(host, "3/5");
  await click(host, "Joker for 3 tokens");
  await click(host, "Spend 3 tokens");
  await text(tv, "Joker · 3 tokens spent");
  await text(host, "0/5");
  assert(!/Waterloo|ABBA|1974/.test(await tv.locator("body").innerText()));
  await click(host, "Flip to check the song");
  await click(host, "Incorrect");
  await text(host, "Blue won the card");
  await text(host, "Joker placed 1974 · Before 1994");
  await shot(host, "token-result");
  await click(host, "Show scores");
  await host
    .getByRole("dialog", { name: "Scores" })
    .getByText(/0\/5 tokens/)
    .waitFor();
  await shot(host, "token-scores");
  await host.keyboard.press("Escape");
  await host.setViewportSize({ width: 390, height: 740 });
  await setup();
  await click(host, "Game");
  await click(host, "Buzzer");
  const singleAttempt = host.getByRole("switch", { name: "One buzz per song" });
  assert.equal(await singleAttempt.getAttribute("aria-checked"), "false");
  await toggle("One phone on the table");
  assert.equal(await singleAttempt.getAttribute("aria-checked"), "true");
  await host.getByLabel("Answer time", { exact: true }).selectOption("5");
  await singleAttempt.scrollIntoViewIfNeeded();
  await shot(host, "one-buzz-setting");
  await restart();
  await scan(host);
  await click(host, "Buzz!");
  await text(tv, "Say your answer out loud");
  assert(!/Waterloo|ABBA/.test(await tv.locator("body").innerText()));
  await host
    .getByText("Answer provided on time?", { exact: true })
    .waitFor({ timeout: 9000 });
  await text(tv, "Answer provided on time?");
  await click(host, "No");
  await text(tv, "Buzz in!");
  await button(host, "Buzz!").waitFor();
  for (const page of [host, guest, tv])
    assert(
      !/Waterloo|ABBA|No point/.test(await page.locator("body").innerText()),
    );
  await click(host, "Buzz!");
  await text(tv, "Say your answer out loud");
  await click(host, "Flip for everyone");
  await text(host, "Waterloo");
  await text(tv, "Waterloo");
  await text(guest, "Waterloo");
  await text(tv, "Mark Correct or Incorrect");
  assert(!/Only you|privately/.test(await host.locator("body").innerText()));
  assert(!/Round complete|No point/.test(await tv.locator("body").innerText()));
  assert.equal(await tv.locator(".tvMessage.tvAnswer").count(), 1);
  await tvShot("one-buzz");
  await shot(host, "one-buzz-check");
  await click(host, "Incorrect");
  await text(tv, "No point");
  await text(tv, "Waterloo");
  await text(host, "No point this turn");
  assert.equal(await button(host, "Buzz!").count(), 0);
  await button(host, "Scan next card").waitFor();
  await shot(host, "one-buzz-miss");
  await scan(host, 90002);
  await click(host, "Buzz!");
  await text(tv, "Say your answer out loud");
  assert(!/Waterloo|Bad Guy/.test(await tv.locator("body").innerText()));
  await button(host, "Yes").waitFor({ timeout: 9000 });
  await click(host, "Yes");
  await text(tv, "Bad Guy");
  await text(tv, "Mark Correct or Incorrect");
  assert.equal(await button(host, "Buzz!").count(), 0);
  await click(host, "Correct");
  await text(host, "Who gets the point?");
  await text(tv, "Choose the winning team");
  await click(host, "Gold");
  await text(host, "Gold earns 1 point");
  await setup();
  await click(host, "Rules");
  await toggle("One phone on the table");
  assert.equal(await singleAttempt.getAttribute("aria-checked"), "false");
  // The shared game used trust. Select voting for this separate-phone round.
  const voting = host.getByRole("switch", { name: "Other teams vote" });
  if ((await voting.getAttribute("aria-checked")) !== "true")
    await voting.click();
  await restart();
  await click(host, "Join Blue");
  await click(guest, "Join Gold");
  await scan(host, 90002);
  await click(guest, "Buzz!");
  await text(tv, "Say your answer out loud");
  await Promise.all([tvShot("buzzer"), shot(guest, "buzz-check")]);
  await click(guest, "Tap to check privately");
  await text(guest, "Bad Guy");
  await text(tv, "Checking privately");
  assert(!/Bad Guy|Billie/.test(await tv.locator("body").innerText()));
  assert.equal(await tv.locator(".tvMessage.tvAnswer").count(), 0);
  await tvShot("private");
  await shot(guest, "buzz-private");
  await click(guest, "Correct");
  await text(tv, "Bad Guy");
  await tv
    .locator(".tvMessage.tvAnswer h1")
    .filter({ hasText: "Bad Guy" })
    .waitFor();
  await text(tv, "Team vote");
  await tvShot("voting");
  await shot(host, "buzz-vote");
  await click(host, "Correct");
  await text(host, "Gold earns 1 point");
  await setup();
  await click(host, "Game");
  await click(host, "Classic");
  await toggle("Guard the live card");
  await restart();
  await click(host, "Join Blue");
  await click(guest, "Join Gold");
  await scan(host);
  await text(tv, "0 of 2 phones ready");
  await click(guest, "Reveal song");
  await text(tv, "1 of 2 phones ready");
  assert(!/Waterloo|ABBA|1974/.test(await tv.locator("body").innerText()));
  await tvShot("guarded");
  await shot(guest, "classic-wait");
  await click(host, "Reveal song");
  await text(tv, "Waterloo");
  assert(!(await tv.locator("body").innerText()).includes("1974"));
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "passed Turntable TV, timeline deadline, reconnect, award, year correction, equal-year priority, tokens, Joker and public and private Buzzer reveals",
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
