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
    page.setDefaultTimeout(10000);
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

  const tv = await visit(1280, "/?tv=1");
  const pick = async (name, options = async () => {}) => {
    await click(host, "Game");
    await click(host, name);
    await options();
    if (await host.locator(".restartGame").count()) {
      await host.locator(".restartGame").click();
      await click(host, "Start new game");
    } else await click(host, "Save game settings");
    await host
      .locator("dialog.gameForm, dialog:has(.gameForm)")
      .waitFor({ state: "detached" });
    await host
      .locator(".mast .modeLabel")
      .getByText(name, { exact: true })
      .or(host.locator(".mast .modeLabel", { hasText: name }))
      .first()
      .waitFor();
  };
  const game = async (name, options) => {
    await setup();
    await pick(name, options);
  };
  const draw = async () => {
    await click(host, "Random card");
    await host.waitForFunction(
      () =>
        !!document.querySelector(".partyControls") &&
        !document.querySelector(".deal"),
    );
  };
  const phone = async (width = 390, height = 844) =>
    host.setViewportSize({ width, height });
  const fit = async () => {
    assert(
      await host
        .locator("dialog")
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.querySelector(".setupPane").scrollWidth <=
              el.querySelector(".setupPane").clientWidth + 1,
        ),
    );
  };
  await setup();
  await click(host, "One phone");
  for (const [i, name] of ["Blue", "Gold", "Green", "Red"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
  }
  await phone(1366, 850);
  await click(host, "People");
  await shot(host, "guided-desktop");
  await fit();
  await click(host, "Game");
  await shot(host, "shelf-desktop");
  await fit();
  await phone(320, 568);
  await fit();
  await shot(host, "shelf-compact");
  await phone();
  await click(host, "People");
  await shot(host, "guided-phone");
  await pick("Beat the Clock", async () => {
    await host.getByLabel("Team name", { exact: true }).fill("Night Owls");
    await host.getByText(/Everyone can help. After each card/).waitFor();
    await click(host, "Earn time");
    await click(host, "Easy +8");
    await fit();
    await shot(host, "clock-settings");
  });
  await draw();
  await button(host, "Buzz!").waitFor();
  await shot(host, "shared-clock");
  assert(await host.locator(".cardFace").isDisabled());
  await click(host, "Buzz!");
  await text(tv, "Say your answer");
  await tv.locator('.tvArc[data-direction="counterclockwise"]').waitFor();
  await host.locator('.meter[data-direction="counterclockwise"]').waitFor();
  assert.equal(await host.locator(".back").count(), 0);
  assert.equal(await tv.locator(".tvMessage.tvAnswer").count(), 0);
  await shot(host, "clock-buzz");
  await click(host, "Flip to check the answer");
  await host.locator(".back .artist").waitFor();
  assert.equal(await host.locator(".back .date").count(), 0);
  await click(host, "Correct");
  await text(host, "New record! First run");
  await shot(tv, "tv-clock");
  await draw();
  await click(host, "Pass · once per run");
  await text(host, "Passed · No point");
  await setup();
  await click(host, "One phone");
  await pick("Close Call", async () => {
    await host.getByLabel("Rounds", { exact: true }).fill("4");
    await host.getByLabel("Multiplier ×", { exact: true }).fill("3");
    await host.getByLabel("Uses per team", { exact: true }).fill("2");
    await host.getByRole("switch", { name: "Sudden death" }).click();
    await fit();
    await shot(host, "close-rules");
  });
  await draw();
  await host.getByRole("checkbox", { name: /×3 points · 2 left/ }).check();
  await click(host, "Previous year");
  assert.equal(await host.getByLabel("Year guess").inputValue(), "1994");
  await shot(host, "sealed-year");
  for (const name of ["Blue", "Gold", "Green", "Red"]) {
    const btn = host.getByRole("button", {
      name: new RegExp("Seal .* for " + name),
    });
    await btn.click();
  }
  await text(host, "Guesses locked · Year in three beats");
  await shot(tv, "tv-ranges");
  await button(host, "Dispute year").waitFor();
  await shot(tv, "tv-year");
  await tv
    .locator(".tvBet b")
    .getByText("×3", { exact: true })
    .or(tv.locator(".tvBet b", { hasText: "×3" }))
    .first()
    .waitFor();
  await click(host, "Dispute year");
  await host.getByLabel("Corrected year").fill("1995");
  await click(host, "Rescore");
  await button(host, "Random card").waitFor();
  await setup();
  await click(host, "One phone");
  await pick("Title Bluff", async () =>
    host.getByRole("switch", { name: "Read titles like a DJ" }).click(),
  );
  await draw();
  await click(host, "Start writing · 25s");
  for (const name of ["Almost", "Bright light", "On a train", "The fog"]) {
    await host.getByLabel("Invented title").fill(name);
    await click(host, "Seal");
    await host.waitForFunction(
      () => !document.querySelector(".privateEntry input")?.value,
    );
  }
  await shot(tv, "tv-title");
  for (let i = 1; i <= 5; i++) {
    await click(
      host,
      "Title " + i + " of 5 · " + (i === 5 ? "Open voting" : "Next"),
    );
  }
  await text(host, "Which title is real?");
  await shot(host, "vote-titles");
  await shot(tv, "tv-titles");
  for (let i = 0; i < 4; i++) {
    await host.locator(".partyControls>button.light:enabled").first().click();
    await host.waitForFunction(
      (prev) =>
        document
          .querySelector(".partyInfo")
          ?.innerText.includes(prev + 1 + " / 4 locked") ||
        !!document.querySelector(".roundLines"),
      i,
    );
  }
  await button(host, "Random card").waitFor();
  await setup();
  await click(host, "One phone");
  await pick("Seconds for Sale", async () =>
    host.getByRole("switch", { name: "Seller’s choice" }).click(),
  );
  await draw();
  await text(host, "Lock all bids");
  for (const [i, n] of [0, 3, 7, 12].entries())
    await host
      .locator(".partyControls .ruleSwitch")
      .nth(i)
      .getByRole("button", { name: n + "s", exact: true })
      .click();
  await shot(host, "auction");
  await click(host, "Lock all bids");
  await host.getByPlaceholder("Artist and title").fill("Table guess");
  await click(host, "Seal");
  await host.getByText("DJ only", { exact: false }).first().click();
  await click(host, "Correct");
  await button(host, "Random card").waitFor();
  await setup();
  await click(host, "One phone");
  await pick("Risk the Stack", async () => {
    await host.getByLabel("Rounds", { exact: true }).fill("7");
    await host.getByRole("switch", { name: "Change every third card" }).click();
    await host.getByRole("switch", { name: "Other teams vote" }).click();
    await fit();
  });
  await text(host, "Round 1 of 7");
  await text(tv, "Round 1 of 7");
  assert.doesNotMatch(await tv.locator("body").innerText(), /first to/i);
  await draw();
  await click(host, "Lock decade");
  await button(host, "Dispute year").waitFor();
  await click(host, "Dispute year");
  await host.getByLabel("Corrected year").fill("1994");
  await click(host, "Rescore");
  await shot(host, "bank-or-risk");
  await click(host, "Bank 1");
  await text(host, "Blue banked 1");
  await setup();
  await click(host, "One phone");
  await pick("Secret Selectors");
  await host.getByLabel("Find a song").fill("Waterloo");
  await click(host, "Find");
  await click(host, "Waterloo · ABBA");
  await host.getByText("1 / 8 nominations").waitFor();
  assert(!/Waterloo|ABBA/.test(await tv.locator("body").innerText()));
  await shot(host, "nominations");
  await game("Timeline", async () => {
    await host.getByRole("switch", { name: "Beat the box together" }).click();
    await host.getByLabel("Starter year 1").fill("1994");
  });
  await click(host, "Join Blue");
  await click(host, "Random card");
  await click(host, "Game menu");
  await click(host, "Full timeline");
  await phone(844, 390);
  await shot(host, "long-row");
  await click(host, "Gap 1");
  await host.getByRole("button", { name: /^Place card/ }).click();
  await host.locator(".dragSleeve").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "Guided setup and nine-game shelf, six new games, public TV, landscape timeline passed.",
  );
} catch (error) {
  console.error(errors);
  for (const page of pages) {
    console.error(
      (await page.locator("body").innerText({ timeout: 2000 })).slice(-950),
    );
    await shot(page, "games-error" + pages.indexOf(page));
  }
  throw error;
} finally {
  await browser?.close();
  demo.kill();
}
