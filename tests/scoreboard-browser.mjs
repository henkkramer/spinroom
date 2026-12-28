// Feed the production TV component only public screen snapshots. Private
// projections, scoring and the live event stream have separate integration tests.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { chromium, webkit } from "playwright-core";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const demo = spawn(process.execPath, ["server/main.mjs", "--demo"], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
const teams = [
  "Night Owls",
  "The Echoes",
  "Side B",
  "Stereo Club",
  "Blue Notes",
  "The Longest Team Name",
  "Pop Quiz",
  "Gold",
  "Silver",
  "Lemon",
  "Disco",
  "Blue",
  "Green",
  "Purple",
  "The Long Way Home",
  "Red",
];
const answer = { title: "Paper Moons", artist: "The Blue Hours", year: 1994 };
const charts = {
  decks: 2,
  lists: 0,
  today: [13, 11, 9].map((score, i) => ({
    team: teams[i + 1],
    score,
    label: "16:54",
    rank: i + 1,
  })),
  allTime: [18, 16, 14].map((score, i) => ({
    team: teams[i + 3],
    score,
    label: "17 Oct",
    rank: i + 1,
  })),
};
const summary = (style, session, extra = {}, n = 3) => ({
  mode: "cards",
  round: 5,
  team: teams[0],
  nextTeam: teams[1],
  game: {
    rules: {
      style,
      credits: "both",
      clockMode: "fixed",
      minutes: 3,
      challenges: true,
      target: 10,
      guard: true,
      rounds: 5,
    },
  },
  timer: { seconds: 30, remainingMs: 18000, running: false },
  board: {
    songNumber: 5,
    session: session && {
      done: 4,
      current: teams[0],
      total: n,
      locked: n - 1,
      ...session,
    },
    scores: teams.slice(0, n).map((team, i) => ({ team, count: 8 - (i % 6) })),
    out: [],
    ...extra,
  },
});
const revealed = { answer, released: true, result: "ended" };
const failures = [];
let browser;
try {
  const url = (await once(demo.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .at(-1);
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (e) => failures.push(e.message));
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() {
        super();
        window.feed = this;
      }
      close() {}
    };
  });
  await page.goto(url + "/?tv=1");
  await page.waitForFunction(() => window.feed?.onmessage != null);
  await page.evaluate(() => document.fonts.ready);
  mkdirSync("test-results", { recursive: true });
  async function check(name, room, expected) {
    await page.evaluate(async (r) => {
      window.feed.onmessage({ data: JSON.stringify(r) });
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    }, room);
    try {
      await page.getByText(expected).first().waitFor();
    } catch (error) {
      console.error(name, failures, await page.locator("body").innerText());
      throw error;
    }
    await page.evaluate(() => document.fonts.ready);
    const problems = await page.evaluate(() => {
      const box = (q) => document.querySelector(q)?.getBoundingClientRect();
      const stage = box(".tvStage"),
        header = box(".tvHeader"),
        credits = box(".tvCredits"),
        ink = box(".tvCreditsText");
      const errors = [];
      if (document.querySelector("button,input")) errors.push("interactive");
      if (
        document.documentElement.scrollHeight > innerHeight + 1 ||
        document.documentElement.scrollWidth > innerWidth + 1
      )
        errors.push("scroll");
      if (
        credits &&
        (ink.top < credits.top + 5 ||
          ink.bottom > credits.bottom - 5 ||
          getComputedStyle(document.querySelector(".tvCredits h1"))
            .textAlign !== "center")
      )
        errors.push("credits clipped or off centre");
      for (const node of document.querySelectorAll(".tvMessage>*,.tvDisc")) {
        const r = node.getBoundingClientRect();
        if (r.top < header.bottom - 1 || r.bottom > stage.bottom + 1)
          errors.push([
            node.className,
            Math.round(r.top - header.bottom),
            Math.round(stage.bottom - r.bottom),
          ]);
      }
      for (const el of document.querySelectorAll(".tvFit")) {
        if (
          el.scrollWidth > el.clientWidth + 2 ||
          el.offsetHeight > parseFloat(getComputedStyle(el).maxHeight) + 2
        )
          errors.push("text overflow " + el.textContent);
      }
      if (
        document.querySelector(".tvTeam:last-child")?.getBoundingClientRect()
          .bottom > innerHeight
      )
        errors.push("last team");
      return errors;
    });
    if (problems.length) failures.push([name, ...problems]);
    await page.screenshot({
      path: "test-results/" + engine.name() + "-scoreboard-" + name + ".png",
    });
  }
  await check("missing", summary("clock", undefined), "Waiting for the clock");
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /first to|Night Owls/i,
  );
  const bank = { phase: "listen", bank: 72000, totalMs: 180000, charts };
  await check("charts", summary("clock", bank), "1 point to tie third today");
  assert.equal(await page.locator(".tvPlace").count(), 6);
  assert.equal(await page.locator(".tvLabel strong").innerText(), "1:12");
  await check(
    "clock",
    summary("clock", { ...bank, phase: "checking" }, revealed),
    answer.title,
  );
  assert.equal(await page.locator(".tvPlace").count(), 6);
  assert.doesNotMatch(await page.locator("body").innerText(), /1994|first to/i);
  await check("classic", summary("classic", null, revealed), answer.title);
  assert.doesNotMatch(await page.locator("body").innerText(), /1994/);
  await check(
    "timeline",
    summary("timeline", null, {
      ...revealed,
      result: "won",
      awarded: teams[0],
      timelineYears: [1979, 1986, 1994, 1994, 2012],
      inserted: { index: 2 },
      challenge: {
        phase: "settled",
        claims: [{ team: teams[1], valid: true }],
      },
    }),
    "Both gaps fit",
  );
  assert.equal(await page.locator(".tvYears .marked").innerText(), "1994");
  await check(
    "vote",
    summary("buzz", null, {
      ...revealed,
      result: undefined,
      buzz: teams[0],
      contest: { phase: "vote", waiting: [teams[2]], voted: 1, total: 2 },
    }),
    "Team vote",
  );
  await page.evaluate(() => window.feed.onerror());
  await page.getByText("Reconnecting…").waitFor();
  await check(
    "private",
    summary(
      "buzz",
      null,
      { buzz: teams[1], contest: { phase: "private" } },
      16,
    ),
    "Checking privately",
  );
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /Paper Moons|Blue Hours|1994/,
  );
  const long = {
    ...answer,
    title:
      "A City at the Other End of the World (The Long Way Home, Live at the Grand Theatre)",
    artist:
      "The Blue Hours, The Starlight Orchestra, Marina & The Blue Moon Singers",
  };
  await check(
    "long",
    summary(
      "timeline",
      null,
      {
        ...revealed,
        answer: long,
        result: "won",
        awarded: teams[0],
        timelineYears: [1979, 1986, 1994, 1994, 2000, 2003, 2005, 2012],
        inserted: { index: 2 },
      },
      16,
    ),
    long.title,
  );
  const bets = teams.slice(0, 8).map((team, i) => ({
    team,
    year: 1994 - i,
    margin: i === 0 ? 0 : 5,
    points: i === 0 ? 4 : i < 6 ? 1 : 0,
    distance: i,
    double: i === 0,
  }));
  await check(
    "close",
    summary(
      "close",
      { phase: "result", goal: 8, lines: bets.slice(0, 3) },
      revealed,
    ),
    answer.title,
  );
  await check(
    "close8",
    summary(
      "close",
      { phase: "result", goal: 8, lines: bets },
      { ...revealed, winner: teams[0] },
      8,
    ),
    answer.title,
  );
  await check(
    "stack",
    summary(
      "stack",
      {
        phase: "bank",
        roundNumber: 3,
        creditStep: true,
        stackSize: 2,
        atRisk: 3,
      },
      { answer, released: true },
    ),
    "Bank or risk it?",
  );
  assert.doesNotMatch(await page.locator("body").innerText(), /first to/i);
  await check(
    "writing",
    summary("bluff", { phase: "invent", goal: 6, remainingMs: 23000 }),
    "Invent a title",
  );
  assert.equal(await page.locator(".tvLabel span").textContent(), "Write");
  await check(
    "titles",
    summary(
      "bluff",
      {
        phase: "vote",
        goal: 6,
        titles: teams.slice(0, 9).map((t) => t + " in the Morning"),
      },
      {},
      8,
    ),
    "Spot the real title",
  );
  const lines = [
    { team: teams[0], title: "Summer", voters: [] },
    { team: teams[2], title: "Satellite Summer", voters: [teams[1]] },
    { real: true, title: answer.title, voters: [teams[0], teams[2]] },
  ];
  await check(
    "bluff",
    summary("bluff", { phase: "result", goal: 6, lines }, revealed),
    "Real title",
  );
  await check(
    "extra",
    summary("sale", {
      phase: "extra",
      goal: 8,
      price: 7,
      extraSeconds: 4,
      group: teams.slice(0, 2),
    }),
    "4 more seconds",
  );
  await check(
    "sale",
    summary(
      "sale",
      {
        phase: "result",
        goal: 8,
        price: 7,
        saleWinners: [teams[1]],
        summary: "The Echoes · +2 each",
      },
      revealed,
    ),
    "Winning bid",
  );
  const songs = ["Hold the Light", "Velvet Radio", "Summer Well", answer.title];
  await check(
    "split",
    summary(
      "selectors",
      {
        phase: "split",
        goal: 8,
        finale: 4,
        lines: songs.map((title) => ({
          title,
          tally: teams.slice(0, 4).map((team) => ({ team, count: 1 })),
        })),
      },
      revealed,
      4,
    ),
    "Includes decoy",
  );
  assert.equal(await page.locator(".tvIdentified").count(), 0);
  await check(
    "selectors",
    summary(
      "selectors",
      {
        phase: "finale",
        goal: 8,
        lines: songs.map((title, i) => ({
          title,
          team: teams[i],
          guessers: [teams[(i + 1) % 4]],
          bonus: i !== 2,
        })),
      },
      revealed,
      4,
    ),
    "Guessed by",
  );
  await page.setViewportSize({ width: 1920, height: 1080 });
  await check(
    "fullhd",
    summary(
      "clock",
      { ...bank, phase: "result", bank: 0 },
      { ...revealed, winner: teams[0], answer: long },
    ),
    "Time’s up",
  );
  await page.setViewportSize({ width: 1024, height: 768 });
  await check(
    "window",
    summary("classic", null, { phones: { ready: 2, total: 3 } }),
    "One more tap",
  );
  assert.deepEqual(failures, []);
  console.log("TV layout and privacy checks passed on " + engine.name());
} finally {
  await browser?.close();
  demo.kill();
}
