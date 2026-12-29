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
    page.setDefaultNavigationTimeout(20000);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(url + path);
    await page.locator("h1").first().waitFor();
    return page;
  };
  const teamLabel = (page, label, name) =>
    button(page, "Team menu, " + label + " " + name).waitFor();
  const host = await visit(1200, "/");
  await click(host, "Card player");
  const blue = await visit(390, "/?guest"),
    teammate = await visit(320, "/?guest"),
    gold = await visit(360, "/?guest"),
    screen = await visit(1280, "/?tv=1");
  const deal = async (page, card, replacing = false) => {
    await click(
      page,
      replacing
        ? "Scan replacement"
        : (await button(page, "Scan a card").count())
          ? "Scan a card"
          : "Scan next card",
    );
    await page.getByLabel("Card link").fill("hitstergame.com/nl/" + card);
    await click(page, "Play link");
  };
  const gameSettings = async () => {
    await click(host, "Game menu");
    await click(host, "Game settings");
  };
  await gameSettings();
  await click(host, "Game");
  await click(host, "Timeline");
  await host.getByLabel("Reveal answers").selectOption("opponents");
  await host.getByRole("switch", { name: "Free one-letter hints" }).click();
  await click(host, "People");
  for (const [i, name] of ["Blue", "Gold"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
    await click(host, "Rules");
    await host.getByLabel("Starter year " + (i + 1)).fill("1980");
    await click(host, "People");
  }
  for (const [i, name] of ["Kim", "Alex", "Jo"].entries()) {
    await click(host, "Add DJ");
    await host.getByLabel("DJ " + (i + 1), { exact: true }).fill(name);
  }
  await host.getByLabel("Starting DJ").selectOption("Alex");
  await shot(host, "game-setup");
  await click(host, "Rules");
  await click(host, "Save game settings");
  await click(host, "Host only");
  await click(blue, "Join Blue");
  await click(teammate, "Join Blue");
  await click(gold, "Join Gold");
  await teamLabel(teammate, "Your turn", "Blue");
  await gold.getByRole("dialog").waitFor({ state: "detached" });
  const checkDj = async (page, dj, next) => {
    await page.waitForFunction(
      ([dj, next]) => {
        const names = Array.from(
          document.querySelectorAll(".djLine strong"),
          (n) => n.textContent,
        );
        return names[0] === dj && names[1] === next;
      },
      [dj, next],
    );
  };
  await checkDj(blue, "Alex", "Jo");
  await checkDj(screen, "Alex", "Jo");
  await deal(blue, "90002");
  await button(gold, "Peek at answer").waitFor();
  assert(!(await gold.locator("body").innerText()).includes("Bad Guy"));
  await click(gold, "Peek at answer");
  await text(gold, "Bad Guy");
  await click(gold, "Hide song");
  assert(!(await gold.locator("body").innerText()).includes("Bad Guy"));
  await checkDj(screen, "Alex", "Jo");
  assert(await button(gold, "Redraw 1 token").isDisabled());
  await click(teammate, "Redraw 1 token");
  await click(teammate, "Cancel");
  await click(teammate, "Redraw 1 token");
  await shot(teammate, "redraw");
  await click(teammate, "Spend 1 token");
  await text(screen, "Waiting for a replacement");
  await button(blue, "Scan replacement").waitFor();
  assert.equal(
    await button(blue, "Random card").evaluate(
      (el) => getComputedStyle(el).color,
    ),
    "rgb(27, 27, 25)",
  );
  await checkDj(blue, "Alex", "Jo");
  assert(!(await gold.locator("body").innerText()).includes("Bad Guy"));
  await shot(blue, "replacement");
  await deal(blue, "90001", true);
  await text(teammate, "1 redraw this turn");
  await checkDj(screen, "Alex", "Jo");
  await gold.locator(".cardFace .vinylDisc").tap();
  await text(gold, "Waterloo");
  await button(host, "Pause").waitFor();
  await click(gold, "Hide song");
  assert(!(await blue.locator("body").innerText()).includes("Waterloo"));
  assert.equal(await button(blue, "Scan next card").count(), 0);
  assert(!(await screen.locator("body").innerText()).includes("Waterloo"));
  assert.equal(await screen.locator("button").count(), 0);
  const response = await screen.evaluate(async () => {
    const r = await fetch("/api/join-team", {
      method: "POST",
      headers: { "X-Spinroom": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ team: "Blue" }),
    });
    return [r.status, (await r.json()).error];
  });
  assert.deepEqual(response, [403, "The TV scoreboard is read-only."]);
  await click(blue, "Title hint");
  await click(blue, "Before 1980");
  await blue.getByPlaceholder("Optional team guess").fill("ABBA with a song");
  await click(blue, "Lock answer");
  await text(host, "ABBA with a song");
  await text(teammate, "ABBA with a song");
  assert.equal(await button(teammate, "Lock answer").count(), 0);
  await shot(blue, "your-turn");
  await shot(gold, "opponents");
  await shot(screen, "screen");
  await click(blue, "Flip to reveal & score");
  await text(blue, "Waterloo");
  await text(screen, "Waterloo");
  await text(host, "Before 1980 · 1974 fits");
  for (const verdict of ["Won", "Missed"])
    assert.equal(await button(host, verdict).count(), 0);
  await shot(host, "scoring");
  await text(blue, "Blue won the card");
  await shot(blue, "placement");
  await checkDj(gold, "Jo", "Kim");
  await checkDj(screen, "Jo", "Kim");
  await teamLabel(gold, "Up next", "Gold");
  await gameSettings();
  await click(host, "Game");
  await click(host, "Classic");
  await host.getByLabel("Reveal answers").selectOption("opponents");
  await host.getByText(/Start a new game and clear/).click();
  await click(host, "Start new game");
  await click(host, "Host only");
  await click(blue, "Join Blue");
  await click(teammate, "Join Blue");
  await click(gold, "Join Gold");
  await gold.getByRole("dialog").waitFor({ state: "detached" });
  const secondGold = await visit(390, "/?guest");
  await click(secondGold, "Join Gold");
  await secondGold.getByRole("dialog").waitFor({ state: "detached" });
  const copy = await blue.context().newPage();
  await copy.goto(url + "/?guest");
  await teamLabel(copy, "Your turn", "Blue");
  await deal(blue, "90001");
  await button(blue, "Flip for everyone").waitFor();
  assert.equal(await button(host, "Flip for everyone").count(), 0);
  assert.equal(await blue.getByText(/of \d+ ready/).count(), 0);
  for (let i = 0; i < 2; i++) {
    await click(gold, "Peek at answer");
    await text(gold, "Waterloo");
    assert.equal(await gold.locator(".cardFace .date").count(), 0);
    await click(gold, "Hide song");
  }
  await button(host, "Pause").waitFor();
  for (const phone of [blue, teammate, host, gold, secondGold, screen])
    assert(!/Waterloo|ABBA/.test(await phone.locator("body").innerText()));
  await shot(gold, "hidden-peek");
  await blue.getByPlaceholder("Title and artist").fill("unsubmitted draft");
  await blue.locator(".cardFace .vinylDisc").tap();
  await button(host, "Play").waitFor();
  for (const phone of [blue, copy, teammate, host, gold, secondGold, screen]) {
    await text(phone, "Waterloo");
    await text(phone, "ABBA");
    assert(!/1974|suggested/.test(await phone.locator("body").innerText()));
    assert.equal(await button(phone, "Lock answer").count(), 0);
  }
  await shot(gold, "classic-shared");
  await click(gold, "Hide song");
  assert(!(await gold.locator("body").innerText()).includes("Waterloo"));
  await text(teammate, "Waterloo");
  await click(gold, "Reveal song");
  await text(gold, "Waterloo");
  await blue.reload();
  await text(blue, "Waterloo");
  assert.equal(await button(blue, "Lock answer").count(), 0);
  await click(host, "End turn");
  await teamLabel(gold, "Up next", "Gold");

  // Standard guarded Classic still waits for each playing phone exactly once.
  await gameSettings();
  await click(host, "Rules");
  await host.getByLabel("Reveal answers").selectOption("private");
  await click(host, "Save game settings");
  await deal(gold, "90002");
  await text(blue, "0 of 4 ready");
  await click(blue, "Reveal song");
  await text(copy, "1 of 4 ready");
  await button(blue, "Waiting for everyone").waitFor();
  await copy.close();
  await blue.reload();
  await text(blue, "1 of 4 ready");
  await click(teammate, "Reveal song");
  await click(gold, "Reveal song");
  await text(blue, "3 of 4 ready");
  await shot(blue, "waiting-for-reveal");
  assert(!(await screen.locator("body").innerText()).includes("Bad Guy"));
  await secondGold.getByPlaceholder("Title and artist").fill("Last guess");
  await click(secondGold, "Lock answer");
  await text(gold, "Last guess");
  await click(secondGold, "Reveal song");
  await text(blue, "Bad Guy");
  await text(screen, "Bad Guy");
  assert.equal(await blue.locator(".cardFace .date").count(), 0);
  await click(host, "End turn");
  await secondGold.close();
  await gameSettings();
  await click(host, "Game");
  await click(host, "Buzzer");
  assert.equal(await host.getByLabel("Answer time").inputValue(), "10");
  await host.getByLabel("Answer time").selectOption("5");
  await host.getByText(/Start a new game and clear/).click();
  await click(host, "Start new game");
  await click(host, "Host only");
  await click(blue, "Join Blue");
  await click(gold, "Join Gold");
  await gold.getByRole("dialog").waitFor({ state: "detached" });
  await click(teammate, "Join Blue");
  await deal(host, "90002");
  assert.equal(await blue.locator(".mast .modeLabel").innerText(), "Buzzer");
  await blue.locator('.meter[data-direction="clockwise"]').waitFor();
  await blue.waitForFunction(
    () =>
      Number(
        document
          .querySelector(".meter circle:last-child")
          ?.getAttribute("stroke-dashoffset"),
      ) < 0,
  );
  await click(blue, "Buzz!");
  await text(gold, "Blue buzzed first");
  await blue.locator('.meter[data-direction="counterclockwise"]').waitFor();
  await shot(blue, "answer-time");
  assert.equal(
    await blue
      .locator(".meter circle:last-child")
      .getAttribute("stroke-dashoffset"),
    "0",
  );
  await blue
    .getByText("Answer provided on time?", { exact: true })
    .waitFor({ timeout: 9000 });
  await shot(blue, "confirm");
  for (const phone of [host, teammate, gold, screen]) {
    if (phone === screen) assert.equal(await button(phone, "Yes").count(), 0);
    else await button(phone, "Yes").waitFor();
    assert(!(await phone.locator("body").innerText()).includes("Bad Guy"));
  }
  assert(await button(host, "Play").isDisabled());
  await click(gold, "Yes");
  await text(blue, "Bad Guy");
  for (const phone of [host, teammate, gold, screen])
    assert(!(await phone.locator("body").innerText()).includes("Bad Guy"));
  await shot(blue, "judge");
  await click(blue, "Incorrect");
  await button(blue, "Out this song").waitFor();
  await shot(gold, "buzz");
  for (const phone of [host, blue, gold]) {
    assert(await button(phone, "Redraw 1 token").isDisabled());
    assert(await phone.locator(".buy").isDisabled());
  }
  await click(gold, "Buzz!");
  await text(blue, "Gold buzzed first");
  await click(gold, "Tap to check privately");
  await text(gold, "Bad Guy");
  assert(!(await blue.locator("body").innerText()).includes("Bad Guy"));
  await click(gold, "Correct");
  await text(blue, "Bad Guy");
  await text(screen, "Bad Guy");
  await shot(blue, "vote");
  await click(blue, "Correct");
  await text(blue, "Gold earns 1 point");
  // A second round takes the other path through timeout, in Sleeve.
  await click(host, "Host settings");
  await host.getByLabel("Card player layout").selectOption("sleeve");
  await blue.locator(".style-b").waitFor();
  await click(host, "Close");
  await deal(host, "90001");
  await click(teammate, "Buzz!");
  await teammate
    .getByText("Answer provided on time?", { exact: true })
    .waitFor({ timeout: 9000 });
  await teammate.reload();
  await text(teammate, "Answer provided on time?");
  await shot(teammate, "sleeve-timeout");
  await click(host, "No");
  await button(teammate, "Out this song").waitFor();
  await button(blue, "Out this song").waitFor();
  await text(screen, "Back in play");
  await text(screen, "1 team out");
  for (const p of [host, blue, teammate, gold, screen])
    assert(!(await p.locator("body").innerText()).includes("Waterloo"));
  await click(gold, "Buzz!");
  await click(gold, "Tap to check privately");
  await click(gold, "Incorrect");
  await text(teammate, "No point this turn");
  await gameSettings();
  await click(host, "Game");
  await click(host, "Timeline");
  assert.equal(
    await host.getByLabel("Reveal answers").inputValue(),
    "opponents",
  );
  assert.equal(
    await host
      .getByRole("switch", { name: "Free one-letter hints" })
      .getAttribute("aria-checked"),
    "true",
  );
  assert.equal(await host.getByLabel("Starter year 1").inputValue(), "");
  await host.getByRole("switch", { name: "Pass one phone around" }).click();
  await host.getByText(/Start a new game and clear/).click();
  await click(host, "Start new game");
  await click(host, "Deal random starters");
  await host.waitForFunction(
    () =>
      document.querySelectorAll(".scoreGrid li").length === 2 &&
      ![...document.querySelectorAll(".scoreGrid li")].some((n) =>
        n.innerText.includes("Starting card"),
      ),
  );
  await click(host, "Random card");
  await host.locator(".gaps button").first().click();
  await host.locator(".pickSummary strong").waitFor();
  await click(host, "Flip to reveal & score");
  await button(host, "Hide song").waitFor();
  assert.equal(await button(host, "Scan next card").count(), 0);
  await click(host, "Pass to Alex");
  await button(host, "Alex · Scan a card").waitFor();
  assert.equal(await button(host, "Hide song").count(), 0);
  await text(host, "Gold");
  await shot(host, "pass-phone");
  await click(host, "Alex · Scan a card");
  await host.getByLabel("Card link").waitFor();
  assert.equal(await host.locator("dialog .djLine strong").innerText(), "Alex");
  await click(host, "Close");
  await host.goto(url + "/?admin=1&panel=matches");
  const libraryTab = async (name) => {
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
  await libraryTab("Card years");
  await text(host, "5 / 6 dated");
  await click(host, "Match from saved data");
  await host.getByText(/suggestions matched/).waitFor();
  await host.setViewportSize({ width: 390, height: 844 });
  const input = host.getByLabel("Year for DEMO 90001");
  await input.fill("1975");
  await click(host, "Correct");
  await text(host, "DEMO 90001 · Saved 1975");
  await shot(host, "years");
  await host.reload();
  await host.waitForFunction(
    () =>
      document.querySelector('[aria-label="Year for DEMO 90001"]')?.value ===
      "1975",
  );
  await click(host, "Restore suggestion for DEMO 90001");
  await button(host, "Approve").first().waitFor();
  await host.waitForFunction(
    () =>
      document.querySelector('[aria-label="Year for DEMO 90001"]')?.value ===
      "1974",
  );
  await libraryTab("Packs");
  const extra = host.getByRole("checkbox", { name: "Bonus songs · EXTRA" });
  await extra.check();
  await libraryTab("Recordings");
  await libraryTab("Packs");
  assert(await extra.isChecked());
  await click(host, "Save owned packs");
  await text(host, "Pack selection saved.");
  await host.getByLabel("Packs to sync").selectOption("EXTRA");
  await host
    .getByRole("button", { name: /Match missing songs & years \(2\)/ })
    .click();
  await host.getByText(/Check complete · EXTRA · 2 \/ 2/).waitFor();
  await host.getByText(/2 cards · 2 linked · 2 dated/).waitFor();
  await shot(host, "packs");
  await extra.uncheck();
  await click(host, "Save owned packs");
  await text(host, "Pack selection saved.");
  await host.reload();
  await extra.waitFor();
  assert.equal(await extra.isChecked(), false);
  await extra.check();
  await click(host, "Save owned packs");
  await host.getByText(/2 cards · 2 linked · 2 dated/).waitFor();
  await libraryTab("Recordings");
  await host.getByText("of 8 cards linked").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "passed active-team reveal, guarded readiness, refresh, duplicate tabs, private peeks, shared guess, token redraw, DJ rotation, timeline, TV, buzzer, handoff, random deal and year administration in demo",
  );
} catch (e) {
  console.error("page errors", errors);
  for (const [i, page] of pages.entries())
    if (!page.isClosed())
      console.log(i, (await page.locator("body").innerText()).slice(0, 480));
  throw e;
} finally {
  await browser?.close();
  demo.kill();
}
