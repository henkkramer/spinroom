import { Roon } from "../server/roon.mjs";
import { Room } from "../server/room.mjs";
import { DeviceAudio } from "../server/device.mjs";
import { CardLibrary } from "../server/cards.mjs";
import { web } from "../server/http.mjs";
export const key = "d".repeat(64);
export const song = "Blue Monday";
export function fixture(socket, origin, initial = {}) {
  const logs = [];
  const data = {
    room: { mode: "cards", id: "home" },
    cards: { "nl/aaaa0001/00001": { title: song, artist: "New Order" } },
    ...initial,
  };
  const store = {
    read: (k, d) => data[k] ?? d,
    save: (k, v) => {
      data[k] = v;
    },
  };
  const player = new Roon({ store });
  const local = {
    display_name: "Home system",
    zone_id: "home",
    state: "paused",
    outputs: [{ output_id: "hifi" }],
  };
  const virtual = {
    display_name: "Spinroom Remote",
    zone_id: "remote",
    state: "stopped",
    outputs: [{ output_id: "phone" }],
    is_play_allowed: true,
    is_pause_allowed: true,
    is_next_allowed: true,
  };
  player.zones.set("home", local);
  const pages = {
    root: [
      { title: "Search", input_prompt: "Search", item_key: "search" },
      { title: "Settings", hint: "list", item_key: "settings" },
    ],
    settings: [
      {
        title: "Profile",
        hint: "list",
        item_key: "profile",
        subtitle: "Default",
      },
    ],
    profile: [{ title: "Default", hint: "action", item_key: "default" }],
    search: [
      {
        title: song,
        subtitle: "New Order",
        item_key: "track",
        hint: "action_list",
      },
    ],
    track: [
      { title: "Play Now", item_key: "play", hint: "action" },
      { title: "Queue", item_key: "queue", hint: "action" },
    ],
  };
  let at;
  const browse = {
    browse(body, cb) {
      logs.push(body);
      if (body.item_key === "play") {
        virtual.now_playing = {
          three_line: { line1: song, line2: "New Order" },
          length: 100,
        };
        virtual.state = "playing";
        player.emit("change");
        return cb(false, {});
      }
      at = body.pop_all ? "root" : body.item_key;
      cb(false, { action: "list", list: { count: pages[at]?.length ?? 0 } });
    },
    load(body, cb) {
      cb(false, { items: pages[at] ?? [] });
    },
  };
  player.core = { core_id: "core", services: { RoonApiBrowse: browse } };
  player.transport = {
    subscribe_queue() {
      return { unsubscribe() {} };
    },
    control(z, action, cb) {
      logs.push({ id: z.zone_id, action });
      z.state = action === "pause" ? "paused" : "playing";
      player.emit("change");
      cb(false, {});
    },
  };
  const home = new Room({
    player,
    store,
    cards: new CardLibrary({ store, online: false }),
  });
  const device = new DeviceAudio(home, { socket, routeKey: key });
  const server = web({ room: home, hostCode: "12345678", origin, device });
  const show = (visible) => {
    if (visible) player.zones.set(virtual.zone_id, virtual);
    else player.zones.delete(virtual.zone_id);
    player.emit("change");
  };
  return {
    home,
    device,
    server,
    data,
    logs,
    local,
    virtual,
    player,
    show,
    browse,
  };
}
