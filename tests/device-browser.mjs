import { chromium, webkit } from "playwright-core";
import { createServer } from "node:https";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fixture, key, song } from "./device-fixture.mjs";

const dir = mkdtempSync(join(tmpdir(), "spinroom-local-"));
mkdirSync("test-results", { recursive: true });
const socket = join(dir, "receiver.sock");
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
let worker, server, b, sys, poll;
try {
  worker = spawn(
    "python3",
    ["-I", "-B", "tests/receiver.py", "--fixture", socket],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  await once(worker.stdout, "data");
  const cert = join(dir, "local.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-days",
      "1",
      "-keyout",
      cert,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  server = createServer({ key: readFileSync(cert), cert: readFileSync(cert) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = "https://127.0.0.1:" + server.address().port;
  sys = fixture(socket, root);
  for (const name of ["request", "upgrade"])
    server.on(name, (req, ...args) => {
      req.headers["x-spinroom-route"] = key;
      sys.server.emit(name, req, ...args);
    });
  poll = setInterval(() => {
    const live = sys.device.live;
    if (
      Boolean(live?.piped && live.phase !== "unplug") !==
      sys.player.zones.has("remote")
    )
      sys.show(!sys.player.zones.has("remote"));
  }, 20);
  b = await engine.launch({ executablePath: process.env.BROWSER_PATH });
  const page = async () => {
    const p = await b.newPage({
      viewport: { width: 375, height: 720 },
      ignoreHTTPSErrors: true,
    });
    p.setDefaultTimeout(11000);
    p.on("pageerror", (err) => console.error("Page error", err.message));
    p.on("console", (e) => {
      if (e.type() === "error") console.error(e.text().slice(0, 200));
    });
    return p;
  };
  const host = await page();
  if (process.env.SPINROOM_TEST_BURST)
    await host.addInitScript(() => {
      // Simulate Safari delivering the first 16 binary messages in a single task.
      const msg = Object.getOwnPropertyDescriptor(
        WebSocket.prototype,
        "onmessage",
      );
      Object.defineProperty(WebSocket.prototype, "onmessage", {
        ...msg,
        set(handler) {
          let backlog = [],
            sent = false;
          msg.set.call(this, (e) => {
            if (!sent && typeof e.data !== "string") {
              backlog.push(e);
              if (backlog.length === 16) {
                sent = true;
                window.burstDelivered = true;
                for (const delayed of backlog) handler.call(this, delayed);
                backlog = [];
              }
            } else handler.call(this, e);
          });
        },
      });
    });
  // Observe actual samples before a silent sink. No real camera or speakers.
  await host.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (node, ...args) {
      if (this instanceof AudioWorkletNode) {
        const analyser = this.context.createAnalyser();
        const silent = this.context.createGain();
        silent.gain.value = 0;
        connect.call(this, analyser);
        analyser.connect(silent).connect(node);
        const pcm = new Float32Array(analyser.fftSize);
        window.signal = () => {
          analyser.getFloatTimeDomainData(pcm);
          return pcm.some((v) => Math.abs(v) > 0.04);
        };
        return node;
      }
      return connect.call(this, node, ...args);
    };
  });
  const button = (p, name) =>
    p.getByRole("button", { name, exact: true }).first();
  const click = (name) => button(host, name).click();
  await host.goto(root, { waitUntil: "domcontentloaded" });
  await click("Host access");
  await host.getByLabel("Host PIN").fill("12345678");
  await click("Unlock host controls");
  await click("Host settings");
  await click("Play on this device");
  try {
    await button(host, "End session").waitFor();
    assert.equal(sys.device.live.room.settings.id, "remote");
    // Opening the home settings panel reads profiles from the home target.
    assert(
      sys.logs.every(
        (x) =>
          x.multi_session_key === "spinroom-profiles" &&
          x.zone_or_output_id === "home",
      ),
    );
    sys.logs.length = 0;
    console.log("Listener ready", engine.name(), sys.device.live.codec);
    await click("Host settings");
    await click("Card library");
    await host.getByRole("heading", { name: "Match cards" }).waitFor();
    await click("Play NL01 001 match");
    await host.waitForFunction(() => window.signal?.());
    await host.getByText("Playing on this device", { exact: true }).waitFor();
    assert.equal(sys.virtual.state, "playing");
    assert.equal(sys.local.state, "paused");
    await click("Pause recording");
    await host.waitForFunction(() => !window.signal());
    await host.getByRole("link", { name: "Back to room" }).click();
    await button(host, "End session").waitFor();
    assert.equal(sys.virtual.state, "paused");
    console.log(
      "Library playback on the same simulated private listener passed",
    );
    await click("Game menu");
    await click("Game settings");
    const dialog = host.getByRole("dialog");
    await click("Rules");
    await dialog.getByLabel("First listen").selectOption("5");
    await dialog.getByLabel("Extra time").selectOption("10");
    await click("People");
    for (const [i, name] of ["Blue", "Orange"].entries()) {
      await click("Add team");
      await dialog.getByLabel("Team " + (i + 1), { exact: true }).fill(name);
    }
    await click("Rules");
    await click("Save game settings");
    await click("Join Blue");
    await host.locator(".turn strong").getByText("Blue").waitFor();
    assert(!sys.home.settings.game);
    const shot = (name) =>
      host.screenshot({
        path: "test-results/" + engine.name() + "-game-" + name + ".png",
        fullPage: true,
      });
    const guest = await page();
    await guest.goto(
      root +
        "/?guest#join=" +
        sys.device.live.id +
        "." +
        sys.device.live.invite,
      { waitUntil: "domcontentloaded" },
    );
    await guest.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw Error("simulated");
      };
    });
    await button(guest, "Join Blue").click();
    await button(guest, "Scan a card").click();
    await guest.locator("dialog .teamTurn strong").getByText("Blue").waitFor();
    await guest.getByText(/Camera unavailable/).waitFor();
    await guest
      .getByPlaceholder("Paste a card link")
      .fill("https://www.hitstergame.com/nl/00001");
    const start = Date.now();
    await guest.getByPlaceholder("Paste a card link").press("Enter");
    await host.waitForFunction(() => window.signal?.());
    if (process.env.SPINROOM_TEST_BURST) {
      assert(await host.evaluate(() => window.burstDelivered));
      console.log("The listener survived a 320 ms packet burst");
    }
    console.log(
      "Speaker signal detected after simulated guest submit",
      Date.now() - start,
      "ms",
    );
    await button(host, "Reveal song").waitFor();
    await button(host, "Pause").waitFor();
    await host.locator(".turn").click();
    await host.getByText("Next turn · Orange").waitFor();
    await click("Close");
    await shot("playing");
    assert.equal(await host.locator(".back").isVisible(), false);
    await click("Pause");
    await button(host, "Play").waitFor();
    const paused = await guest.getByRole("timer").innerText();
    await host.waitForTimeout(1100);
    assert.equal(await guest.getByRole("timer").innerText(), paused);
    await click("Play");
    await guest.locator(".buyTimeActive").waitFor();
    assert.equal(sys.virtual.state, "paused");
    await host.waitForFunction(() => !window.signal());
    assert.equal(await host.getByRole("timer").innerText(), "0:00");
    await shot("token");
    await guest.locator(".buyTimeActive").click();
    await host.waitForFunction(() => window.signal());
    assert.equal(sys.virtual.state, "playing");
    assert.equal(sys.device.live.room.clock.purchases, 1);
    assert.equal(sys.device.live.room.clock.seconds, 10);
    assert.equal(await guest.locator(".turn strong").innerText(), "Blue");
    console.log(
      "Private timer, manual pause, timed stop and guest token resume passed",
    );
    assert(!(await host.locator("body").innerText()).includes(song));
    await button(guest, "Reveal song").click();
    await guest.getByText(song, { exact: true }).waitFor();
    await button(host, "Play").waitFor();
    assert.equal(sys.virtual.state, "paused");
    await host.waitForFunction(() => !window.signal());
    assert(!(await host.locator("body").innerText()).includes(song));
    assert(
      await host.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    sys.local.state = "playing";
    sys.player.emit("change");
    await button(host, "Resume audio").waitFor();
    await guest.getByText("The game has ended").waitFor();
    assert(!sys.device.live);
    assert(
      sys.logs.every(
        (x) => x.zone_or_output_id === "remote" || x.id === "remote",
      ),
    );
    console.log("Hidden answers, guest flip and priority shutdown passed");
  } catch (e) {
    console.error((await host.locator("body").innerText()).slice(0, 500));
    throw e;
  }
} finally {
  clearInterval(poll);
  await b?.close();
  sys?.device.end();
  sys?.server.close();
  server?.closeAllConnections();
  server?.close();
  worker?.kill();
  rmSync(dir, { recursive: true, force: true });
}
