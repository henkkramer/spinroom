import { randomInt } from "node:crypto";
import { disk, check } from "./util.mjs";
import { validCredential } from "./pin.mjs";
import { CardLibrary } from "./cards.mjs";
import { Demo, demoCards } from "./demo.mjs";
import { Room } from "./room.mjs";
import { web } from "./http.mjs";
import { Roon } from "./roon.mjs";
import { DeviceAudio } from "./device.mjs";
import { readFileSync } from "node:fs";

const demo = process.argv.includes("--demo");
const env = process.env;
const port = Number(env.PORT || 3220);
const bind = demo ? "127.0.0.1" : env.BIND || "127.0.0.1";
const origin =
  !demo && env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : undefined;
const state = env.STATE_DIR || ".state";
const demoState = new Map([["tracks", { ...demoCards }]]);
const store = demo
  ? {
      read: (key, fallback) => demoState.get(key) ?? fallback,
      save: (key, value) => demoState.set(key, structuredClone(value)),
    }
  : disk(state);
if (!demo) check(env.ROON_HOST, "Set ROON_HOST in .env or run npm run demo.");
let hostCode = demo ? "12345678" : store.read("host", null);
if (!hostCode) {
  hostCode = String(randomInt(10000000, 100000000));
  store.save("host", hostCode);
}
check(validCredential(hostCode), "Invalid host credential in host.json.");
const player = demo
  ? new Demo()
  : new Roon({
      store,
      host: env.ROON_HOST,
      port: Number(env.ROON_PORT || 9330),
    });
const cards = new CardLibrary({
  store,
  online: !demo && env.ONLINE_LOOKUP !== "false",
  editions: JSON.parse(env.LEGACY_EDITIONS || "{}"),
});
// Existing rooms keep their configured selection. Fresh hosts choose their own packs.
if (
  !demo &&
  !env.CARD_DECKS &&
  !store.read("room", null) &&
  !store.read("enabled-packs", null)
)
  store.save("enabled-packs", []);
const room = new Room({
  store,
  player,
  cards,
  demo,
  decks: !demo && env.CARD_DECKS ? JSON.parse(env.CARD_DECKS) : undefined,
});
const device =
  !demo && env.DEVICE_SOCKET
    ? new DeviceAudio(room, {
        socket: env.DEVICE_SOCKET,
        name: env.DEVICE_NAME || undefined,
        routeKey: readFileSync(env.DEVICE_ROUTE_FILE, "utf8").trim(),
      })
    : undefined;
const server = web({ room, hostCode, origin, device });
server.listen(port, bind, () => {
  console.log(
    "Spinroom " +
      (demo ? "(simulation) " : "") +
      (origin || "http://" + bind + ":" + server.address().port),
  );
  if (!demo) {
    console.log("Host code file " + state + "/host.json");
    player.connect();
    room.library.playlists.resumeYears();
  }
});
function shutdown() {
  room.clock?.close();
  device?.end();
  room.activity.close();
  room.library.pause("", true);
  player.close?.();
  server.close();
  server.closeAllConnections();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
