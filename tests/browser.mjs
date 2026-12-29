import { chromium, webkit } from "playwright-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { mkdirSync } from "node:fs";

import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { checkHomeIcons } from "./icons.mjs";
import { sample } from "../server/demo.mjs";

mkdirSync("test-results", { recursive: true });
const urlFromDemo = async (child) => {
  const [line] = await once(child.stdout, "data");
  return String(line).trim().split(" ").at(-1);
};
const child = spawn(process.execPath, ["server/main.mjs", "--demo"], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = await urlFromDemo(child);
  const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
  browser = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const prefix = engine === webkit ? "webkit-" : "";
  const errors = [];
  async function visit(width, height, path = "") {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        !msg.text().includes("Failed to load resource")
      )
        errors.push(msg.text());
    });
    await page.goto(url + path);
    await page.waitForSelector("h1");
    await page.evaluate(() => document.fonts.ready);
    return page;
  }
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true }).first();
  const capture = async (page, name) => {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "Overflow " + name,
    );
    await page.screenshot({
      path: "test-results/" + prefix + name + ".png",
      fullPage: true,
    });
  };
  const host = await visit(1366, 920);
  const guest = await visit(390, 844, "/?guest");
  await checkHomeIcons(guest, { manifest: true });
  await host.locator("header .lucide-lock-keyhole-open").waitFor();
  await guest.locator("header .lucide-lock-keyhole").waitFor();
  await capture(host, "desktop");
  await capture(guest, "guest");
  await host.setViewportSize({ width: 375, height: 667 });
  await capture(host, "phone");
  assert.equal(await button(guest, "Pause").count(), 0);
  await button(guest, "Request a song").click();
  await guest.getByPlaceholder("Song title or artist").fill("Daft Punk");
  await guest.getByPlaceholder("Guest").fill("Nina");
  await button(guest, "Search Roon").click();
  await guest.getByText("Instant Crush", { exact: true }).click();
  await host.getByText("Instant Crush", { exact: true }).waitFor();
  await button(host, "Requests").click();
  await host.getByText("Nina", { exact: true }).waitFor();
  await button(host, "Pause").click();
  await button(host, "Play").click();
  await button(host, "Card player").click();
  await button(guest, "Scan a card").waitFor();
  await host.locator(".hostLock .lucide-lock-keyhole-open").waitFor();
  await guest.locator(".hostLock .lucide-lock-keyhole").waitFor();
  assert.equal(await button(guest, "Check without playing").count(), 0);
  for (const phone of [host, guest]) {
    const header = phone.locator(".mast");
    assert.equal(await header.locator(".modeLabel").innerText(), "Classic");
    assert.equal(
      await phone
        .locator(".game .lucide-qr-code, .game .lucide-sliders-horizontal")
        .count(),
      0,
    );
    assert.equal(await phone.locator(".meta").isVisible(), false);
  }
  await guest.locator(".mast .modeLabel").tap();
  await guest.getByRole("dialog", { name: "Game menu" }).waitFor();
  assert.equal(await button(guest, "Invite guests").count(), 0);
  assert.equal(await button(guest, "Game settings").count(), 0);
  await button(guest, "Close").click();
  await host.locator(".mast .modeLabel").tap();
  await button(host, "Game settings").waitFor();
  await button(host, "Invite guests").click();
  await host.getByText("Join the game").waitFor();
  await host.locator("dialog .qr svg").waitFor();
  await button(host, "Close").click();
  await button(host, "Host settings").click();
  await button(host, "Invite guests").click();
  await host.locator("dialog .qr svg").waitFor();
  await button(host, "Close").click();
  await button(host, "Host settings").click();
  await button(host, "Change PIN").click();
  await host.getByLabel("Current PIN").waitFor();
  await capture(host, "pin-settings");
  await button(host, "Close").click();
  const profiles = host.getByRole("combobox", { name: "Roon profile" });
  await profiles.selectOption("Party");
  await capture(host, "profile-choice");
  await button(host, "Save as default").click();
  await host
    .locator(".defaultProfile strong")
    .getByText("Party", { exact: true })
    .waitFor();
  await profiles.selectOption("Sam");
  await button(host, "Save as default").waitFor();
  assert.equal(
    await host.locator(".defaultProfile strong").innerText(),
    "Party",
  );
  await profiles.selectOption("Party");
  await host.waitForFunction(
    () => document.querySelector("#profileChoice")?.value === "Party",
  );
  await capture(host, "profiles");
  const guestSwitch = host.getByRole("switch", { name: "Guest scans" });
  await guestSwitch.click();
  await guest.getByText(/Guest scans are paused/).waitFor();
  assert.equal(await button(guest, "Scan a card").count(), 0);
  await guestSwitch.click();
  await button(guest, "Scan a card").waitFor();
  await button(host, "Close").click();
  await capture(guest, "guest-scan");
  assert(
    !/Instant Crush|Midnight City|Daft Punk/.test(
      await guest.locator("body").innerText(),
    ),
  );
  await capture(host, "cards");
  await button(host, "Game menu").click();
  await button(host, "Check without playing").click();
  await host.getByLabel("Card link").fill(sample);
  await button(host, "Check link").click();
  await host.getByText("September", { exact: true }).waitFor();
  await host.getByText(/Playback is unchanged/).waitFor();
  assert(!(await guest.locator("body").innerText()).includes("September"));
  await button(host, "Done").click();
  await button(host, "Scan a card").waitFor();
  await button(host, "Game menu").click();
  await button(host, "Try a sample").click();
  let flips = 0;
  host.on("request", (r) => {
    if (r.url().endsWith("/api/reveal")) flips++;
  });
  await host.locator(".cardFace .vinylDisc").tap();
  await host.getByText("September", { exact: true }).waitFor();
  await button(host, "Play").waitFor();
  await host.waitForTimeout(380);
  assert.equal(flips, 1);
  assert(await button(host, "Hide song").isVisible());
  assert(!(await guest.locator("body").innerText()).includes("September"));
  await button(host, "Hide song").tap();
  await button(host, "Reveal song").waitFor();
  assert.equal(flips, 1);
  await button(guest, "Reveal song").click();
  await guest.getByText("September", { exact: true }).waitFor();
  assert(!(await host.locator("body").innerText()).includes("September"));
  // Render an original QR locally. Feed it through a synthetic camera and through a photo upload.
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, {
      xmlns: "http://www.w3.org/2000/svg",
      value: "www.hitstergame.com/nl/90001",
      level: "M",
      size: 320,
      marginSize: 4,
    }),
  );
  const qr = await guest.evaluate(async (svg) => {
    const img = new Image();
    img.src = "data:image/svg+xml;base64," + btoa(svg);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 600;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 600, 600);
    const result = canvas.captureStream(12);
    navigator.mediaDevices.getUserMedia = async () => result;
    window.mockCamera = result;
    const interval = setInterval(() => {
      ctx.drawImage(img, 140, 140);
      if (!result.active) clearInterval(interval);
    }, 70);
    ctx.drawImage(img, 140, 140);
    return canvas.toDataURL().split(",")[1];
  }, svg);
  await button(guest, "Scan next card").click();
  await guest.locator("dialog").waitFor();
  await guest.locator("dialog").waitFor({ state: "detached" });
  await guest.waitForFunction(() => !window.mockCamera.active);
  await button(guest, "Reveal song").waitFor();
  assert(
    !/Waterloo|September|ABBA/.test(await guest.locator("body").innerText()),
  );
  await capture(guest, "face-down");
  await guest.locator(".cardFace").click();
  await guest.getByText("Waterloo", { exact: true }).waitFor();
  await guest.getByText("ABBA", { exact: true }).waitFor();
  assert(!(await host.locator("body").innerText()).includes("Waterloo"));
  await capture(guest, "face-up");
  await capture(host, "host-card");
  await guest.setViewportSize({ width: 320, height: 568 });
  await capture(guest, "small-card");
  await guest.setViewportSize({ width: 390, height: 844 });
  await host.evaluate(
    () =>
      (navigator.mediaDevices.getUserMedia = async () => {
        throw new Error("No camera");
      }),
  );
  await button(host, "Scan next card").click();
  await host.getByText(/Camera unavailable/).waitFor();
  await host.locator("input[type=file]").setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: Buffer.from(qr, "base64"),
  });
  await host.locator("dialog").waitFor({ state: "detached" });
  await guest.evaluate(
    () =>
      (navigator.mediaDevices.getUserMedia = async () => {
        throw new Error("No camera");
      }),
  );
  const pasteCard = async (page, code) => {
    await button(page, "Scan next card").click();
    await page.getByLabel("Card link").fill(code);
    await button(page, "Play link").click();
  };
  await pasteCard(guest, "www.hitstergame.com/nl/90003");
  await guest.getByText("One More Time", { exact: true }).waitFor();
  assert.equal(await guest.locator("dialog .result").count(), 3);
  assert(!(await host.locator("body").innerText()).includes("Daft Punk"));
  await capture(guest, "guest-choices");
  await guest.getByText("One More Time", { exact: true }).click();
  await guest.locator("dialog").waitFor({ state: "detached" });
  await button(guest, "Reveal song").click();
  await guest.getByText("One More Time", { exact: true }).waitFor();
  assert(!(await host.locator("body").innerText()).includes("One More Time"));
  const unknown = "www.hitstergame.com/nl/aaaa0006/09000";
  await pasteCard(guest, unknown);
  await guest.getByText(/No song details/).waitFor();
  await guest.getByPlaceholder("Song title or artist").fill("ABBA");
  await button(guest, "Search Roon").click();
  await guest.getByText("Waterloo", { exact: true }).click();
  await guest.locator("dialog").waitFor({ state: "detached" });
  await button(host, "Host settings").click();
  await host.getByRole("button", { name: /^Saved mappings 2/ }).click();
  await host.locator(".mapping").filter({ hasText: "Waterloo" }).waitFor();
  assert(
    await host
      .locator("dialog .mapping")
      .first()
      .locator("..")
      .locator(".sampleButton")
      .isDisabled(),
  );
  await capture(host, "mappings");
  await host.getByLabel("Filter card mappings").fill("09000");
  assert.equal(await host.locator(".mapping").count(), 1);
  await host.locator(".mapping").click();
  await host.getByPlaceholder("Song title or artist").fill("ABBA");
  await button(host, "Search Roon").click();
  await host.getByText("Dancing Queen", { exact: true }).waitFor();
  await capture(host, "remap");
  await host.getByText("Dancing Queen", { exact: true }).click();
  await host.locator(".mapping").filter({ hasText: "Dancing Queen" }).waitFor();
  await button(guest, "Reveal song").click();
  await guest.getByText("Waterloo", { exact: true }).waitFor();
  await pasteCard(guest, unknown);
  await button(guest, "Reveal song").click();
  await guest.getByText("Dancing Queen", { exact: true }).waitFor();
  await host.locator(".mapping").filter({ hasText: "Dancing Queen" }).click();
  await button(host, "Remove mapping").click();
  await button(host, "Remove link").click();
  await host.getByText(/Mapping removed/).waitFor();
  await button(host, "Back to Host settings").click();
  await button(host, "Close").click();
  await button(host, "Scan next card").click();
  await host
    .getByLabel("Card link")
    .fill("www.hitstergame.com/nl/aaaa0006/09000");
  await button(host, "Play link").click();
  await host.getByText(/No song details/).waitFor();
  await host.getByPlaceholder("Song title or artist").fill("ABBA");
  await button(host, "Search Roon").click();
  await host.getByText("Waterloo", { exact: true }).click();
  await button(host, "Reveal song").click();
  await host.getByText("Waterloo", { exact: true }).waitFor();
  await button(host, "Game menu").click();
  await button(host, "Guest playlist").click();
  await button(host, "Keep playing").click();
  await button(host, "Game menu").click();
  await button(host, "Guest playlist").click();
  await button(host, "End game and open playlist").click();
  await guest.getByText("Welcome in").waitFor();
  assert(!(await guest.locator("body").innerText()).includes("Waterloo"));
  await button(host, "Host settings").click();
  await host.getByText("Switch to guest view").click();
  await button(host, "Host access").click();
  await host.getByLabel("Host PIN").fill("12345678");
  await button(host, "Unlock host controls").click();
  await button(host, "Open requests").click();
  await guest.getByText("Waterloo", { exact: true }).waitFor();
  for (const width of [320, 390, 600, 768, 812, 1024]) {
    await host.setViewportSize({ width, height: 720 });
    await capture(host, "layout-" + width);
  }
  await button(host, "Host settings").click();
  await host.getByRole("link", { name: "Songs for this game" }).click();
  await button(host, "Recordings").click();
  await button(host, "Review DEMO 90003").click();
  await button(host, "Remove manual match").click();
  await button(host, "Remove link").click();
  await host.getByText(/Manual link removed/).waitFor();
  await host
    .getByRole("button", { name: /^Check \d+ unchecked or failed/ })
    .click();
  await host.getByText(/Check complete/).waitFor();
  await host.setViewportSize({ width: 1366, height: 930 });
  await capture(host, "library");
  await host.getByRole("button", { name: /^Needs review/ }).click();
  assert.equal(await host.locator("article").count(), 1);
  const saves = [];
  host.on("request", (r) => {
    if (r.url().endsWith("/api/match-save")) saves.push(r.postDataJSON());
  });
  const choices = host.getByRole("radiogroup", {
    name: "Suggestions for DEMO 90003",
  });
  const approve = button(host, "Approve DEMO 90003");
  const override = button(host, "Override DEMO 90003");
  assert.equal(await choices.getByRole("radio").count(), 2);
  assert(await choices.getByRole("radio").first().isChecked());
  host.on("dialog", async (dialog) => {
    assert.match(dialog.message(), /Replace the music playing on/);
    await dialog.accept();
  });
  await button(host, "Play DEMO 90003 suggestion 2").click();
  await button(host, "Pause DEMO 90003 suggestion 2").waitFor();
  assert(await choices.getByRole("radio").first().isChecked());
  assert.equal(saves.length, 0);
  await button(host, "Pause recording").click();
  await button(host, "Resume recording").waitFor();
  await button(host, "Play DEMO 90003 suggestion 1").click();
  await button(host, "Pause DEMO 90003 suggestion 1").waitFor();
  assert.equal(saves.length, 0);
  await capture(host, "library-suggestions");
  await approve.click();
  await host.getByText(/90003 · Approved/).waitFor();
  assert.equal(await host.locator("dialog").count(), 0);
  assert.equal(await host.locator("article").count(), 0);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].index, 0);
  await button(host, "Pause recording").click();
  await button(host, "Resume recording").waitFor();
  await button(host, "Undo").click();
  await approve.waitFor();
  assert(saves[1].remove);
  await host.getByLabel("Show all suggestions").uncheck();
  assert.equal(await choices.count(), 0);
  await button(host, "1 alternative").click();
  await choices.getByRole("radio").last().check();
  await override.waitFor();
  await choices.getByRole("radio").first().check();
  await approve.waitFor();
  await button(host, "Search Roon for DEMO 90003").click();
  await host.getByLabel("Search Roon manually").waitFor();
  await button(host, "Close").click();
  await host.setViewportSize({ width: 320, height: 680 });
  await choices.getByText("One More Time (Live)", { exact: true }).click();
  assert.equal(saves.length, 2);
  await capture(host, "library-alternative");
  await override.click();
  await host.getByText(/90003 · Overridden/).waitFor();
  assert.equal(saves.length, 3);
  assert.equal(saves[2].index, 1);
  assert.equal(await host.locator("dialog").count(), 0);
  await host.getByLabel("Recording status").selectOption("all");
  const linked = host.getByRole("article", { name: "DEMO 90003" });
  await linked
    .locator(".libRecording")
    .getByText("The Weekend Players")
    .waitFor();
  await linked.getByText("Manual", { exact: true }).waitFor();
  await host.setViewportSize({ width: 375, height: 720 });
  await button(host, "Play DEMO 90003 match").click();
  await button(host, "Pause DEMO 90003 match").waitFor();
  await capture(host, "library-phone");
  await host.getByLabel("Filter cards").fill("90004");
  await host
    .locator(".libRecording")
    .getByText("Khruangbin, Leon Bridges")
    .waitFor();
  await button(host, "Review DEMO 90004").click();
  await host.getByLabel("Search Roon manually").fill("M83");
  await button(host, "Search Roon").click();
  await button(host, "Play search result 1").click();
  await button(host, "Pause search result 1").waitFor();
  assert.equal(await button(host, "Save match").count(), 0);
  await host.getByRole("button", { name: /Midnight City/ }).click();
  await capture(host, "library-save");
  await button(host, "Save match").click();
  await host.locator(".libRecording").getByText("Midnight City").waitFor();
  await button(host, "Pause DEMO 90004 match").click();
  await button(host, "Resume DEMO 90004 match").waitFor();
  await host.getByLabel("Filter cards").fill("90005");
  await button(host, "Review DEMO 90005").click();
  await host.getByLabel("Search Roon manually").fill("Tadow");
  await button(host, "Search Roon").click();
  await host.getByText("Artist unconfirmed").waitFor();
  const credits = host.getByText("Masego, FKJ", { exact: true });
  assert(!(await credits.isVisible()));
  await host.getByText("Roon credits", { exact: true }).click();
  await credits.waitFor();
  await host.getByRole("button", { name: /Tadow/ }).click();
  assert(await button(host, "Save match").isDisabled());
  await button(host, "Use printed artist").click();
  assert.equal(
    await host.getByLabel("Performers shown on the card").inputValue(),
    "West Grove",
  );
  await button(host, "Close").click();
  await host.setViewportSize({ width: 320, height: 650 });
  await capture(host, "library-narrow");
  await guest.goto(url + "/?admin=1&panel=matches");
  await guest.getByRole("dialog", { name: "Host access" }).waitFor();
  assert.equal(await guest.locator(".libTable").count(), 0);
  assert.equal(await button(guest, "Change PIN").count(), 0);
  await button(host, "Change PIN").click();
  await host.getByLabel("Current PIN").fill("12345678");
  await host.getByLabel("New PIN", { exact: true }).fill("0009");
  await host.getByLabel("Confirm new PIN").fill("0008");
  await button(host, "Save PIN").click();
  await host.getByText("The new PINs don’t match.").waitFor();
  await host.getByLabel("Confirm new PIN").fill("0009");
  await button(host, "Save PIN").click();
  await host.getByRole("dialog", { name: "PIN changed" }).waitFor();
  await button(host, "Done").click();
  await guest.getByLabel("Host PIN").fill("0009");
  await button(guest, "Unlock host controls").click();
  await guest.getByRole("heading", { name: "Recordings" }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    engine.name() +
      " passed • guest scans, private flips, next round reset, saved profile, guest suggestions, silent remap, match playback before and after saving, removal, invitations, requests, controls, synthetic camera, photo, paste, host unlock, 320–1366 px",
  );
} finally {
  await browser?.close();
  child.kill();
}
