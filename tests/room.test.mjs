import { test } from "node:test";
import assert from "node:assert/strict";
import { Demo, demoCards, sample } from "../server/demo.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { Room } from "../server/room.mjs";
import { disk, Problem } from "../server/util.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const guest = { host: false },
  other = { host: false },
  host = { host: true };
const setup = (
  store = {
    read: (name, fallback) => (name === "tracks" ? { ...demoCards } : fallback),
    save: () => {},
  },
) => {
  const player = new Demo();
  const room = new Room({
    store,
    player,
    cards: new CardLibrary({ store, online: false }),
    demo: true,
  });
  const run = (action, body = {}, as = host) => room.run(as, action, body);
  return { room, player, run };
};
test("a guest may submit one of their own search results just once", async () => {
  const { run, room, player } = setup();
  for (const command of [
    "zone",
    "mode",
    "open",
    "clear",
    "reveal",
    "check",
    "control",
    "scan",
    "link",
    "profiles",
    "profile",
    "save-profile",
    "mappings",
    "remap",
    "unlink",
    "guest-scans",
  ])
    await assert.rejects(run(command, {}, guest), { status: 403 });
  const { results } = await run("search", { query: "Waterloo" }, guest);
  const entry = { token: results[0].token, name: "Rita", title: "Altered" };
  await assert.rejects(run("queue", entry, other), { status: 409 });
  await run("queue", entry, guest);
  await assert.rejects(run("queue", entry, guest), { status: 409 });
  assert.equal(player.current.title, "Midnight City");
  assert.equal(player.queue.at(-1).title, "Waterloo");
  assert.equal(room.snapshot(guest).requests[0].name, "Rita");
  assert.equal(room.snapshot(guest).zones, undefined);
  await run("open", { open: false });
  assert.equal(room.snapshot(guest).now, undefined);
  await assert.rejects(run("search", { query: "ABBA" }, guest), {
    status: 403,
  });
});
test("a switch closes requests, hides metadata from all snapshots and expires old searches", async () => {
  const { room, run } = setup();
  const result = (await run("search", { query: "ABBA" }, guest)).results[0];
  await run("mode", { mode: "cards" });
  await assert.rejects(run("search", { query: "Waterloo" }, guest), {
    status: 403,
  });
  await assert.rejects(run("queue", result, guest), { status: 403 });
  await run("scan", { code: sample });
  for (const user of [host, guest]) {
    const snapshot = room.snapshot(user);
    assert(!snapshot.open);
    assert.equal(snapshot.now, undefined);
    assert.equal(snapshot.requests, undefined);
    assert.equal(snapshot.upNext, undefined);
    assert(!JSON.stringify(snapshot).includes("September"));
  }
  assert.equal(
    (await run("reveal", { round: room.snapshot(host).round })).title,
    "September",
  );
  assert(!JSON.stringify(room.snapshot(guest)).includes("September"));
  await assert.rejects(run("control", { action: "next" }));
  await run("mode", {
    mode: "party",
    confirm: true,
    round: room.snapshot(host).round,
  });
  await assert.rejects(run("queue", result, guest), { status: 403 });
  await run("zone", { id: "kitchen" });
  assert(!room.snapshot(guest).open);
  assert.equal(room.snapshot(host).requests.length, 0);
});
test("two simultaneous scans and a repeated frame send only one playback command", async () => {
  const { run, player } = setup();
  await run("mode", { mode: "cards" });
  let calls = 0;
  player.select = async () => {
    calls++;
  };
  const results = await Promise.allSettled([
    run("scan", { code: sample }),
    run("scan", { code: sample }),
  ]);
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  assert.equal((await run("scan", { code: sample })).duplicate, true);
  assert.equal(calls, 1);
});
test("no tentative playback on a miss, manual links re-resolve by text", async () => {
  const { run, room, player } = setup();
  const code = "https://hitstergame.com/nl/99999";
  await run("mode", { mode: "cards" });
  assert.deepEqual((await run("scan", { code })).choices, {
    query: "",
    results: [],
  });
  assert.equal(player.current.title, "Midnight City");
  const selection = (await run("search", { code, query: "Waterloo" }))
    .results[0];
  await run("link", { code, token: selection.token });
  assert.equal(player.current.title, "Waterloo");
  room.card = null;
  await run("scan", { code });
  assert.equal(player.current.title, "Waterloo");
  player.search = async () => [{ title: "Waterloo", artist: "Another Group" }];
  room.card = null;
  assert.equal(
    (await run("scan", { code })).choices.results[0].artist,
    "Another Group",
  );
});
test("search bursts run one at a time and the backlog is bounded", async () => {
  const { run, player } = setup();
  let running = 0,
    peak = 0;
  player.search = async () => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, 3));
    running--;
    return [];
  };
  const results = await Promise.allSettled(
    Array.from({ length: 25 }, () => run("search", { query: "test" }, guest)),
  );
  assert.equal(peak, 1);
  assert.equal(results.filter((r) => r.reason?.status === 429).length, 20);
});
test("card controls cannot pause a different track started in Roon", async () => {
  const { room, player, run } = setup();
  await run("mode", { mode: "cards" });
  await run("scan", { code: sample });
  assert(room.snapshot(host).active);
  const { round } = room.snapshot(host);
  await run("control", { action: "pause", round });
  assert.equal(player.state, "paused");
  await player.select(
    { title: "Other recording", artist: "Other artist", duration: 20 },
    "now",
  );
  assert.equal(room.snapshot(host).active, false);
  await assert.rejects(run("control", { action: "pause", round }), {
    status: 409,
  });
  assert.equal(player.state, "playing");
});
test("ambiguous candidates stay with the scanning host and can be selected without a second search", async () => {
  const { run, player, room } = setup();
  await run("mode", { mode: "cards" });
  let searches = 0;
  player.search = async () => {
    searches++;
    return [
      {
        title: "September (Live)",
        artist: "Earth, Wind & Fire",
        duration: 225,
      },
    ];
  };
  const { choices } = await run("scan", { code: sample });
  assert.equal(choices.results[0].title, "September (Live)");
  assert.equal(player.current.title, "Midnight City");
  assert(!JSON.stringify(room.snapshot(guest)).includes("September"));
  await assert.rejects(run("options", { code: sample }, guest), {
    status: 403,
  });
  assert.deepEqual(await run("options", { code: sample }, { host: true }), {});
  const { results } = await run("options", { code: sample });
  const { token } = results[0];
  await assert.rejects(
    run("link", { code: "http://hitstergame.com/nl/00001", token }),
    { status: 409 },
  );
  await run("link", { code: sample, token });
  assert.equal(searches, 1);
  assert.equal(player.current.title, "September (Live)");
  assert.deepEqual(await run("options", { code: sample }), {});
});
test("guest scans play once in card mode, with an independent reveal for the current round", async () => {
  const { room, player, run } = setup();
  const first = "www.hitstergame.com/nl/90001";
  const second = "www.hitstergame.com/nl/90002";
  await run("open", { open: false });
  await run("mode", { mode: "cards" });
  assert.equal(room.snapshot(guest).guestScans, true);
  await assert.rejects(run("scan", { code: sample }, guest), { status: 403 });
  for (const action of [
    "check",
    "control",
    "profile",
    "guest-scans",
    "options",
    "link",
    "mode",
    "zone",
    "profiles",
  ])
    await assert.rejects(run(action, { code: first }, guest), { status: 403 });
  assert.equal(player.current.title, "Midnight City");
  const requests = await Promise.allSettled([
    run("scan", { code: first }, guest),
    run("scan", { code: second }, other),
  ]);
  assert.deepEqual(
    requests.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  const { round } = room.snapshot(guest);
  assert(round);
  assert.equal(player.current.title, "Waterloo");
  assert(!JSON.stringify(requests).includes("Waterloo"));
  assert.deepEqual(await run("reveal", { round }, guest), {
    title: "Waterloo",
    artist: "ABBA",
  });
  assert(!JSON.stringify(room.snapshot(other)).includes("Waterloo"));
  await assert.rejects(run("scan", { code: second }, other), { status: 409 });
  assert.equal(
    (await run("scan", { code: first, round }, guest)).duplicate,
    true,
  );
  await run("scan", { code: second, round }, other);
  const updated = room.snapshot(other).round;
  assert.notEqual(updated, round);
  await assert.rejects(run("reveal", { round }, guest), { status: 409 });
  assert.equal(
    (await run("reveal", { round: updated }, guest)).title,
    "Bad Guy",
  );
  await run("guest-scans", { enabled: false });
  await assert.rejects(run("reveal", { round: updated }, other), {
    status: 403,
  });
  await assert.rejects(run("scan", { code: first, round: updated }, guest), {
    status: 403,
  });
  assert.equal((await run("reveal", { round: updated })).title, "Bad Guy");
  await run("mode", {
    mode: "party",
    confirm: true,
    round: room.snapshot(host).round,
  });
  await assert.rejects(run("scan", { code: first }, guest), { status: 403 });
  assert.equal(room.snapshot(guest).open, false);
});

test("profile changes clear pending results and apply to both new guest commands", async () => {
  const { room, run, player } = setup();
  const { results } = await run("search", { query: "Waterloo" }, guest);
  assert.deepEqual((await run("profiles")).names, ["Alex", "Sam", "Party"]);
  await assert.rejects(run("profile", { name: "Missing" }), { status: 409 });
  await run("profile", { name: "Party" });
  await assert.rejects(run("queue", results[0], guest), { status: 409 });
  assert.equal(room.snapshot(host).profile, "Party");
  assert.equal(room.snapshot(guest).profile, undefined);
  player.currentProfile = "Alex";
  const pick = (await run("search", { query: "Waterloo" }, guest)).results[0];
  await run("queue", { ...pick, profile: "Sam" }, guest);
  assert.equal(player.currentProfile, "Party");
  player.currentProfile = "Sam";
  await run("mode", { mode: "cards" });
  await run(
    "scan",
    { code: "www.hitstergame.com/nl/90001", profile: "Alex" },
    guest,
  );
  assert.equal(player.currentProfile, "Party");
  assert.equal(player.current.title, "Waterloo");
});

function privateStore(t) {
  const dir = mkdtempSync(join(tmpdir(), "spinroom-room-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = disk(dir);
  store.save("tracks", demoCards);
  return store;
}

test("the saved room default survives temporary selections, mode changes, restart and reset", async (t) => {
  const store = privateStore(t);
  const first = setup(store);
  await first.run("profile", { name: "Party" });
  await assert.rejects(first.run("save-profile", { name: "Sam" }), {
    status: 409,
  });
  await assert.rejects(first.run("save-profile", { name: "Party" }, guest), {
    status: 403,
  });
  await first.run("save-profile", { name: "Party" });
  await first.run("profile", { name: "Sam" });
  await first.run("mode", { mode: "cards" });
  assert.equal(first.room.snapshot(host).profile, "Sam");
  assert.equal(first.room.snapshot(host).defaultProfile, "Party");
  assert.equal(first.room.snapshot(guest).defaultProfile, undefined);
  const second = setup(store);
  assert.equal(second.room.snapshot(host).profile, "Party");
  await second.run("scan", { code: "www.hitstergame.com/nl/90001" }, guest);
  assert.equal(second.player.currentProfile, "Party");
  await second.run("profile", { name: "" });
  await second.run("save-profile", { name: "" });
  assert.equal(setup(store).room.snapshot(host).defaultProfile, "");
});

const ambiguous = "www.hitstergame.com/nl/90003";
const unknown = "https://hitstergame.com/nl/aaaa0006/09000";

test("only the guest who missed gets usable choices, scoped to that card and round", async () => {
  const { room, run, player } = setup();
  await run("mode", { mode: "cards" });
  await run("profile", { name: "Party" });
  const { round } = await run(
    "scan",
    { code: "hitstergame.com/nl/90001" },
    guest,
  );
  const code = ambiguous;
  const { choices } = await run("scan", { code, round }, guest);
  assert.equal(choices.results.length, 3);
  assert.equal(player.current.title, "Waterloo");
  for (const viewer of [guest, other, host])
    assert(!JSON.stringify(room.snapshot(viewer)).includes("Daft Punk"));
  const { token } = choices.results[0];
  for (const action of ["search", "link"]) {
    const body = { query: "M83", code, round, token };
    await assert.rejects(run(action, body, other), { status: 403 });
    await assert.rejects(run(action, { ...body, code: unknown }, guest), {
      status: 403,
    });
    await assert.rejects(run(action, { ...body, round: "outdated" }, guest), {
      status: 409,
    });
    await assert.rejects(run(action, { ...body, code: sample }, guest), {
      status: 403,
    });
  }
  await assert.rejects(run("search", { query: "Waterloo" }, guest), {
    status: 403,
  });
  await assert.rejects(
    run("search", { query: "Waterloo", mapping: "nl/aaaa0001/90003" }, guest),
    { status: 403 },
  );
  const result = await run(
    "link",
    { code, token, round, title: "Spoofed" },
    guest,
  );
  assert.notEqual(result.round, round);
  assert.equal(player.current.title, choices.results[0].title);
  assert.equal(player.currentProfile, "Party");
  assert(!JSON.stringify(room.snapshot(other)).includes("Daft Punk"));
  assert.equal(room.snapshot(other).mappingCount, undefined);
  assert.equal(room.snapshot(host).mappingCount, 1);
  assert.equal(
    (await run("reveal", { round: result.round }, other)).title,
    choices.results[0].title,
  );
  await assert.rejects(
    run("link", { code, token, round: result.round }, guest),
    { status: 403 },
  );
});

test("guest manual lookup and silent host remap persist across restarts and stale edits cannot win", async (t) => {
  const store = privateStore(t);
  const { room, run, player } = setup(store);
  const code = unknown;
  await run("mode", { mode: "cards" });
  const { choices } = await run("scan", { code }, guest);
  assert.deepEqual(choices, { query: "", results: [] });
  assert.equal(player.current.title, "Midnight City");
  const { results } = await run("search", { code, query: "ABBA" }, guest);
  const { round } = await run("link", { code, token: results[0].token }, guest);
  const previous = (await run("mappings")).mappings[0];
  assert.equal(previous.title, "Dancing Queen");
  assert.equal(previous.key, "nl/aaaa0006/09000");
  const restarted = setup(store);
  await restarted.run("scan", { code }, other);
  assert.equal(restarted.player.current.title, "Dancing Queen");
  const mapping = previous.key;
  const edit = { mapping, previous };
  const candidate = (await run("search", { query: "M83", mapping })).results[0];
  for (const cmd of ["mappings", "remap", "unlink"])
    await assert.rejects(run(cmd, { ...edit, token: candidate.token }, guest), {
      status: 403,
    });
  await assert.rejects(run("link", { code, token: candidate.token }), {
    status: 409,
  });
  await run("remap", { ...edit, token: candidate.token });
  assert.equal(player.current.title, "Dancing Queen");
  assert.equal(room.snapshot(host).round, round);
  assert.equal((await run("reveal", { round }, guest)).title, "Dancing Queen");
  await assert.rejects(run("unlink", edit), { status: 409 });
  const fixed = setup(store);
  const change = (await fixed.run("mappings")).mappings[0];
  assert.equal(change.title, "Midnight City");
  await fixed.run("scan", { code }, guest);
  assert.equal(fixed.player.current.title, "Midnight City");
  assert.equal(fixed.room.snapshot(guest).played, true);
  await fixed.run("mode", {
    mode: "party",
    confirm: true,
    round: fixed.room.snapshot(host).round,
  });
  await fixed.run("unlink", { mapping, previous: change });
  assert.deepEqual((await setup(store).run("mappings")).mappings, []);
  assert.equal(store.read("cards")[mapping], undefined);
});

test("pending guest mapping expires on a newer scan, closed scans, profile changes or timeout", async () => {
  for (const action of ["scan", "guest-scans", "profile", "timeout"]) {
    const { room, run } = setup();
    await run("mode", { mode: "cards" });
    const code = ambiguous;
    const { choices } = await run("scan", { code }, guest);
    if (action === "scan") await run(action, { code: unknown }, other);
    if (action === "guest-scans") {
      await run(action, { enabled: false });
      await assert.rejects(run("search", { code, query: "M83" }, guest), {
        status: 403,
      });
      await run(action, { enabled: true });
    }
    if (action === "profile") await run(action, { name: "Sam" });
    if (action === "timeout") room.slots.at(-1).until = 0;
    await assert.rejects(run("search", { code, query: "M83" }, guest), {
      status: 403,
    });
    await assert.rejects(
      run("link", { code, token: choices.results[0].token }, guest),
      { status: 403 },
    );
  }
});

test("a title-only fallback offers results once and a failed play cannot save a link", async () => {
  const { run, player } = setup();
  const code = "www.hitstergame.com/nl/90001";
  await run("mode", { mode: "cards" });
  const searches = [];
  player.search = async (query) => {
    searches.push(query);
    return searches.length === 1
      ? []
      : [{ title: "Waterloo", artist: "Another Group" }];
  };
  const { choices } = await run("scan", { code }, guest);
  assert.deepEqual(searches, ["ABBA waterloo", "Waterloo"]);
  assert.equal(player.current.title, "Midnight City");
  assert.equal(choices.results[0].artist, "Another Group");
  player.select = async () => {
    throw new Problem("Roon declined", 502);
  };
  await assert.rejects(
    run("link", { code, token: choices.results[0].token }, guest),
    /declined/,
  );
  assert.equal((await run("mappings")).mappings.length, 0);
  player.search = player.select;
  await assert.rejects(run("scan", { code }, guest), /declined/);
  await assert.rejects(run("search", { code, query: "M83" }, guest), {
    status: 403,
  });
});

test("a disk write failure after playback still returns the round and leaves the previous links intact", async (t) => {
  const store = privateStore(t);
  const { room, run, player } = setup(store);
  await run("mode", { mode: "cards" });
  const { choices } = await run("scan", { code: ambiguous }, guest);
  store.save = () => {
    throw Object.assign(new Error("Cannot write"), { code: "ENOSPC" });
  };
  const log = t.mock.method(console, "error", () => {});
  const result = await run(
    "link",
    { code: ambiguous, token: choices.results[0].token },
    guest,
  );
  assert.equal(result.saved, false);
  assert.equal(result.round, room.snapshot(guest).round);
  assert.equal(player.current.title, choices.results[0].title);
  assert.equal((await run("mappings")).mappings.length, 0);
  assert.equal(log.mock.calls[0].arguments[1], "ENOSPC");
});
