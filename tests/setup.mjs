import {
  readFileSync,
  mkdtempSync,
  statSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const cwd = mkdtempSync(join(tmpdir(), "spinroom-setup-"));
try {
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [resolve("scripts/configure.mjs"), "--defaults", ...args],
      { cwd, encoding: "utf8" },
    );
  const env = join(cwd, ".env");
  for (const params of [
    ["--host", "invalid\nBIND=bad"],
    ["--cpus", "2-0"],
    ["--origin", "http://music.example.net"],
    ["--origin", "https://music.example.net/path"],
    ["--port", "65536"],
  ]) {
    assert.notEqual(run(...params).status, 0);
    assert(!existsSync(env));
  }
  const install = run(
    "--host",
    "roon.example.net",
    "--cpus",
    "0",
    "--origin",
    "https://music.example.net/",
    "--offline",
    "--port",
    "8111",
  );
  assert.equal(install.status, 0, install.stderr);
  const config = readFileSync(env, "utf8");
  assert.equal(
    config,
    "ROON_HOST=roon.example.net\nROON_PORT=9330\nBIND=127.0.0.1\nPORT=8111\nPUBLIC_ORIGIN=https://music.example.net\nCPUSET=0\nONLINE_LOOKUP=false\n",
  );
  assert.equal(statSync(env).mode & 0o077, 0);
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(env, "utf8"), config);
  console.log(
    "Private setup, custom options, validation and overwrite protection passed.",
  );
} finally {
  rmSync(cwd, { recursive: true });
}
