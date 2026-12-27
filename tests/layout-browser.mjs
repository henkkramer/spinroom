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
  const teamLabel = (page, label, name) =>
    button(page, "Team menu, " + label + " " + name).waitFor();

  const host = await visit(393, "/");
  await click(host, "Card player");
  const guest = await visit(393, "/?guest");
  await click(guest, "Host access");
  await guest.getByLabel("Host PIN").waitFor();
  assert.equal(await guest.getByLabel("Card player layout").count(), 0);
  await click(guest, "Close");
  const layout = async (name) => {
    await host.locator(".speakerGroup .hostLock").click();
    await host.getByLabel("Card player layout").selectOption(name);
    await guest.locator(name === "vinyl" ? ".style-a" : ".style-b").waitFor();
    await click(host, "Close");
  };
  const results = [];
  const measure = async (page, name, typing = false) => {
    await page.waitForFunction(
      () =>
        Math.abs(document.querySelector(".phone").clientHeight - innerHeight) <
        2,
    );
    await page.evaluate(() => document.fonts.ready);
    const checks = await page.evaluate((typing) => {
      const game = document.querySelector(".game");
      const rect = (sel) =>
        document.querySelector(sel)?.getBoundingClientRect();
      const clipped = [
        ...game.querySelectorAll(
          "button, .mast, .output b, .playRow, .hints, .answerField",
        ),
      ]
        .filter(
          (el) =>
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth + 2 &&
            el.getBoundingClientRect().width > 0,
        )
        .map((e) => e.className);
      const controls = [...game.querySelectorAll(".transportRow button")].map(
        (el) => el.getBoundingClientRect(),
      );
      const input = rect(".answerField");
      return {
        overflow: [
          game.scrollWidth - game.clientWidth,
          game.scrollHeight - game.clientHeight,
        ],
        clipped,
        answer:
          !!input &&
          input.height > 43 &&
          input.bottom <= innerHeight + 1 &&
          input.top > 0,
        menu:
          rect(".hostLock").right <= innerWidth &&
          rect(".wordmark").right <= rect(".turn").left + 1 &&
          rect(".turn").right <= rect(".output").left + 1 &&
          rect(".mast .modeLabel").top >= rect(".mast").top &&
          rect(".mast .modeLabel").bottom <= rect(".mast").bottom &&
          rect(".mast .modeLabel").right <= rect(".turn").left + 1 &&
          game.querySelector(".mast .modeLabel").textContent === "Timeline",
        controls:
          typing ||
          (controls.length === 3 &&
            controls.every((c) => c.top === controls[0].top && c.width > 40) &&
            controls[0].width < controls[1].width &&
            Math.abs(controls[1].width - controls[2].width) < 1),
      };
    }, typing);
    await shot(page, name);
    results.push({ checks, name });
  };
  await click(host, "Game menu");
  await click(host, "Game settings");
  await click(host, "Game");
  await click(host, "Timeline");
  await host.getByRole("switch", { name: "Use team tokens" }).click();
  await host.getByRole("switch", { name: "Free one-letter hints" }).click();
  await host.getByLabel("First listen").selectOption("0");
  await click(host, "People");
  for (const [i, name] of ["Blue", "Gold"].entries()) {
    await click(host, "Add team");
    await host.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
    await click(host, "Rules");
    await host.getByLabel("Starter year " + (i + 1)).fill("1994");
    await click(host, "People");
  }
  await click(host, "Rules");
  await click(host, "Save game settings");
  await click(host, "Join Blue");
  await click(guest, "Join Gold");
  await teamLabel(guest, "Current turn", "Blue");
  await guest.locator(".turn").click();
  await click(guest, "Join Blue");
  await teamLabel(guest, "Your turn", "Blue");
  await click(host, "Scan a card");
  await host.getByLabel("Card link").fill("hitstergame.com/nl/90002");
  await click(host, "Play link");
  await guest.locator(".answerField").waitFor();
  await guest.locator(".hints").getByText(/Free/).waitFor();
  await click(guest, "Artist hint");
  await guest.locator(".hints b").waitFor();
  await text(guest, "2/5");
  await guest.getByPlaceholder("Optional team guess").fill("Still here");
  await guest.getByPlaceholder("Optional team guess").blur();
  for (const name of ["vinyl", "sleeve"]) {
    if (name === "sleeve") await layout(name);
    await text(guest, "Full song");
    assert.equal(
      await guest.getByPlaceholder("Optional team guess").inputValue(),
      "Still here",
    );
    for (const [w, h] of [
      [393, 692],
      [320, 568],
    ]) {
      await guest.setViewportSize({ width: w, height: h });
      await measure(guest, name + "-" + w);
    }
    await host.setViewportSize({ width: 375, height: 635 });
    await measure(host, name + "-host");
    await guest.getByPlaceholder("Optional team guess").focus();
    await guest.setViewportSize({ width: 375, height: 345 });
    await measure(guest, name + "-keyboard", true);
    await guest.getByPlaceholder("Optional team guess").blur();
    await guest.setViewportSize({ width: 393, height: 692 });
  }
  // Safari's transient visual viewport offset must never pull the game down on a swipe.
  const shift = await guest.evaluate(() => {
    const vv = window.visualViewport;
    const frame = document.querySelector(".gameViewport");
    const start = frame.getBoundingClientRect().top;
    Object.defineProperty(vv, "offsetTop", { configurable: true, value: 57 });
    vv.dispatchEvent(new Event("scroll"));
    const moved = frame.getBoundingClientRect().top - start;
    delete vv.offsetTop;
    vv.dispatchEvent(new Event("scroll"));
    return moved;
  });
  assert.equal(shift, 0);
  // A short landscape viewport makes a real turn overflow. Test both directions.
  await guest.setViewportSize({ width: 470, height: 258 });
  const game = guest.locator(".game");
  await guest.waitForFunction(() => {
    const game = document.querySelector(".game");
    return game.scrollHeight - game.clientHeight > 30;
  });
  const position = () =>
    guest.locator(".mast").evaluate((el) => el.getBoundingClientRect().top);
  const before = await position();
  const session =
    engine === chromium ? await guest.context().newCDPSession(guest) : null;
  if (session)
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  async function swipe(up) {
    if (session) {
      const touch = (type, y) =>
        session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: y === null ? [] : [{ x: 125, y }],
        });
      await touch("touchStart", up ? 156 : 68);
      for (let i = 1; i <= 8; i++) {
        await touch("touchMove", up ? 156 - i * 11 : 68 + i * 11);
        await guest.waitForTimeout(22);
      }
      await touch("touchEnd", null);
    } else {
      await guest.mouse.move(125, 115);
      await guest.mouse.wheel(0, up ? 96 : -200);
    }
    await guest.waitForTimeout(440);
  }
  await swipe(true);
  assert(
    (await position()) < before - 12,
    "upward swipe must move the content up",
  );
  assert(await game.evaluate((el) => el.scrollTop > 0));
  const raised = await position();
  await swipe(false);
  const lowered = await position();
  console.log(
    engine.name(),
    "game top before, up, down",
    before,
    raised,
    lowered,
  );
  assert(lowered > raised + 12, "downward swipe must move the content down");
  if (session) await session.detach();
  await guest.setViewportSize({ width: 393, height: 692 });
  assert.equal(await button(guest, "Paper timeline").count(), 0);
  await click(guest, "Before 1994");
  await click(guest, "Change gap");
  await click(guest, "After 1994");
  await click(host, "Flip to check the song");
  await text(guest, "Artist and title correct?");
  await click(guest, "Correct");
  await text(host, "Blue · +1 token");
  await text(host, "Blue won the card");
  await text(guest, "Bad Guy");
  await shot(guest, "sleeve-flipped");
  await layout("vinyl");
  await text(guest, "Bad Guy");
  for (const { checks, name } of results)
    assert.deepEqual(
      checks,
      {
        overflow: [0, 0],
        clipped: [],
        answer: true,
        menu: true,
        controls: true,
      },
      name,
    );
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    "passed mobile layouts, shared settings, team changes, full song, keyboard, changed gap and host flip",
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
