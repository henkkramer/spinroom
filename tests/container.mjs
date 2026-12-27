import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import http from "node:http";

assert.deepEqual(readdirSync("/sys/class/net"), ["lo"]);
assert.notEqual(process.getuid(), 0);
const start = () =>
  spawn(process.execPath, ["server/main.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
let child = start();
try {
  const ready = Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("Server failed to start");
    }),
  ]);
  await ready;
  const proc = readFileSync("/proc/" + child.pid + "/status", "utf8");
  const cpus = proc.match(/Cpus_allowed_list:\s*(\S+)/)[1];
  assert.equal(cpus, process.env.EXPECT_CPUS || "0-1");
  function request(path, headers = {}, data) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: 3220,
          path,
          method: data ? "POST" : "GET",
          headers: {
            Host: "room.example.test",
            "X-Spinroom": "1",
            "Content-Type": "application/json",
            Origin: "https://room.example.test",
            ...headers,
          },
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () =>
            resolve({ status: res.statusCode, headers: res.headers, body }),
          );
        },
      );
      req.on("error", reject);
      req.end(data && JSON.stringify(data));
    });
  }
  assert.equal((await request("/healthz")).status, 200);
  const html = await request("/");
  assert.equal(html.status, 200);
  for (const font of readdirSync("dist/assets").filter((file) =>
    /\.woff2?$/.test(file),
  )) {
    const response = await request("/assets/" + font);
    assert.equal(response.status, 200, font);
    assert.equal(
      response.headers["content-type"],
      font.endsWith(".woff2") ? "font/woff2" : "font/woff",
    );
    assert(response.body.length > 0);
  }
  assert.equal(
    (await request(html.body.match(/src="(\/assets\/[^"]+.js)"/)[1])).status,
    200,
  );
  assert.equal(
    (await request("/", { Host: "other.example.test" })).status,
    403,
  );
  assert.equal((await request("/state/host.json")).status, 404);
  const session = await request("/api/join", {}, {});
  const cookie = session.headers["set-cookie"][0];
  assert.match(cookie, /HttpOnly; SameSite=Lax; Path=\/; Secure/);
  assert.equal(JSON.parse(session.body).host, false);
  const headers = { Cookie: cookie.split(";")[0] };
  assert.equal(
    (await request("/api/zone", headers, { id: "anything" })).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/api/unlock",
        { ...headers, Origin: "https://other.example.test" },
        { code: "12345678" },
      )
    ).status,
    403,
  );
  const code = JSON.parse(readFileSync("/state/host.json", "utf8"));
  const host = await request("/api/unlock", headers, { code });
  assert.equal(JSON.parse(host.body).host, true);
  assert.equal(JSON.parse(host.body).paired, false);
  const updated = await request("/api/change-pin", headers, {
    currentPin: code,
    newPin: "0012",
    confirmPin: "0012",
  });
  assert.equal(updated.status, 200);
  const saved = JSON.parse(readFileSync("/state/host.json", "utf8"));
  assert.equal(saved.format, "scrypt-v1");
  const stopped = once(child, "exit");
  child.kill();
  await stopped;
  child = start();
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("Server failed to restart");
    }),
  ]);
  const restarted = await request("/api/join", {}, {});
  const fresh = { Cookie: restarted.headers["set-cookie"][0].split(";")[0] };
  assert.equal((await request("/api/unlock", fresh, { code })).status, 403);
  assert.equal(
    (await request("/api/unlock", fresh, { code: "0012" })).status,
    200,
  );
  console.log("New PIN survives restart, old code rejected.");
  console.log(
    "Isolated image passed. Process CPUs " +
      cpus +
      ", non-root, writable state, host login, web assets, host and origin checks. No external network.",
  );
} finally {
  child.kill();
}
