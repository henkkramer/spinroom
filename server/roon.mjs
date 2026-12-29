import { EventEmitter } from "node:events";
import RoonApi from "node-roon-api";
import Browse from "node-roon-api-browse";
import Transport from "node-roon-api-transport";
import {
  albumReader,
  playlistDirectory,
  playlistReader,
  playlistTrack,
} from "./playlist-browse.mjs";
import { Problem, check, plain } from "./util.mjs";

const windowSize = 13;
const menus = {
  settings: ["Settings", "Instellingen"],
  profile: ["Profile", "Profiel", "Profiles", "Profielen"],
  library: ["Library", "Bibliotheek", "Mijn bibliotheek", "My Library"],
  playlists: ["Playlists", "Afspeellijsten", "Speellijsten"],
  albums: ["Albums", "My Albums", "Mijn albums"],
  tracks: ["Tracks", "Nummers", "Songs", "Liedjes"],
  queue: [
    "Queue",
    "Add to queue",
    "Wachtrij",
    "In wachtrij",
    "Toevoegen aan wachtrij",
    "In de wachtrij",
  ],
  now: ["Play Now", "Nu afspelen", "Speel nu af"],
};
function findMenu(items, kind) {
  const options = [
    process.env["ROON_MENU_" + kind.toUpperCase()],
    ...menus[kind],
  ]
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  return items.find(
    (item) =>
      item.item_key && options.includes(item.title?.trim().toLowerCase()),
  );
}
function invoke(service, method, args, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Problem(
            "Roon took too long. Check playback before retrying.",
            504,
          ),
        ),
      timeout,
    );
    service[method](...args, (err, data) => {
      clearTimeout(timer);
      if (err || data?.is_error)
        reject(
          new Problem(
            "Roon declined the request. Check the zone and try a fresh search.",
            502,
          ),
        );
      else resolve(data);
    });
  });
}

// Keep Roon's ephemeral item keys on the server and always in their originating session.
export class Session {
  constructor(service, zone, slot, valid) {
    this.service = service;
    this.zone = zone;
    this.base = { hierarchy: "browse", multi_session_key: "spinroom-" + slot };
    this.valid = valid;
    this.deadline = Date.now() + 10000;
  }
  async browse(options) {
    check(Date.now() < this.deadline, "Roon search expired. Try again.", 504);
    check(this.valid(), "The zone or connection changed. Try again.", 409);
    return invoke(this.service, "browse", [
      { ...this.base, zone_or_output_id: this.zone, ...options },
    ]);
  }
  async list(options, count = 24, requireComplete = false) {
    const result = await this.browse(options);
    if (result?.action !== "list") return [];
    check(this.valid(), "Roon disconnected.", 503);
    const page = await invoke(this.service, "load", [
      { ...this.base, offset: 0, count },
    ]);
    if (requireComplete) {
      check(
        (page.list?.count ?? result.list?.count ?? 0) <=
          (page.items?.length ?? 0),
        "Roon returned an incomplete profile list.",
        502,
      );
    }
    return page.items || [];
  }
  playlistRoot(profile) {
    return this.libraryRoot("playlists", profile);
  }
  albumRoot(profile) {
    return this.libraryRoot("albums", profile);
  }
  async libraryRoot(kind, profile) {
    if (profile) await this.selectProfile(profile);
    let rows = await this.list({ pop_all: true }, 100);
    const menu = (kind) =>
      findMenu(
        rows.filter((i) => i.hint === "list" || !i.hint),
        kind,
      );
    if (!menu(kind) && menu("library"))
      rows = await this.list({ item_key: menu("library").item_key }, 100);
    const entry = menu(kind);
    check(
      entry,
      "Roon’s " +
        menus[kind][0] +
        " menu is unavailable. Check your profile and menu language.",
      502,
    );
    return this.browse({ item_key: entry.item_key });
  }
  async page(offset, count) {
    check(this.valid(), "The Roon connection changed. Sync again.", 409);
    const page = await invoke(this.service, "load", [
      { ...this.base, offset, count },
    ]);
    check(this.valid(), "The Roon connection changed. Sync again.", 409);
    return page;
  }
  async profileMenu() {
    let rows = await this.list({ pop_all: true });
    const navigation = (items, kind) =>
      findMenu(
        items.filter((item) => item.hint === "list" || !item.hint),
        kind,
      );
    const library = navigation(rows, "library");
    if (!navigation(rows, "settings") && library)
      rows = await this.list({ item_key: library.item_key });
    const settings = navigation(rows, "settings");
    check(settings, "Roon’s Settings menu is unavailable.", 502);
    const profile = navigation(
      await this.list({ item_key: settings.item_key }),
      "profile",
    );
    check(profile, "Roon’s Profile menu is unavailable.", 502);
    return profile;
  }
  async profileRows(menu) {
    const items = await this.list({ item_key: menu.item_key }, 64, true);
    const rows = items.filter(
      (item) => item.hint === "action" && item.item_key && plain(item.title),
    );
    check(rows.length, "No selectable profiles found in Roon.", 502);
    return rows;
  }
  async profiles() {
    const menu = await this.profileMenu();
    const rows = await this.profileRows(menu);
    const names = rows.map((item) => plain(item.title));
    const current = plain(menu.subtitle);
    return {
      names: [...new Set(names)],
      current: names.includes(current) ? current : "",
    };
  }
  async selectProfile(name) {
    const menu = await this.profileMenu();
    const matching = (await this.profileRows(menu)).filter(
      (item) => plain(item.title) === name,
    );
    check(
      matching.length === 1,
      "Roon needs a unique, available profile. Choose another in Host settings.",
      409,
    );
    if (plain(menu.subtitle) === name) return;
    await this.browse({ item_key: matching[0].item_key });
    check(
      plain((await this.profileMenu()).subtitle) === name,
      "Roon could not confirm the selected profile.",
      409,
    );
  }
  async search(query, profile) {
    // Roon scopes profiles to the browse hierarchy and session. Select before
    // searching, since revisiting Settings would invalidate the track keys.
    if (profile) await this.selectProfile(profile);
    let rows = await this.list({ pop_all: true });
    const library = findMenu(rows, "library");
    if (library) rows = await this.list({ item_key: library.item_key });
    const box = rows.find((i) => i.input_prompt && i.item_key);
    check(
      box,
      "Roon's Library search is unavailable. Check the menu language.",
      502,
    );
    rows = await this.list({ item_key: box.item_key, input: query });
    const tracks = findMenu(rows, "tracks");
    if (tracks) rows = await this.list({ item_key: tracks.item_key }, 16);
    else if (rows.some((row) => row.hint === "list")) return [];
    return rows
      .filter((i) => i.hint === "action_list" && i.item_key && i.title)
      .slice(0, 16)
      .map((i) => ({
        title: plain(i.title),
        artist: plain(i.subtitle, 260),
        imageKey: i.image_key,
        key: i.item_key,
        session: this,
      }));
  }
  async actions(key) {
    let items = await this.list({ item_key: key });
    const opener = items.find((i) => i.hint === "action_list" && i.item_key);
    if (opener && !items.some((i) => i.hint === "action"))
      items = await this.list({ item_key: opener.item_key });
    return items.filter((i) => !i.hint || i.hint === "action");
  }
  async select(key, kind, immediate = false, beforePlay) {
    if (!immediate) this.deadline = Date.now() + 10000;
    check(kind === "queue" || kind === "now", "Unknown action");
    const action = findMenu(await this.actions(key), kind);
    check(
      action,
      "Could not identify the Roon action. Check the menu language.",
      502,
    );
    // invoke() checks the SDK error and is_error. After Play Now or Queue,
    // the response action only tells a browse UI what to display next.
    beforePlay?.();
    await this.browse({ item_key: action.item_key });
  }
}

function song(item) {
  const lines = [item?.three_line, item?.two_line, item?.one_line].find(
    (l) => l?.line1,
  );
  if (!lines?.line1) return null;
  return {
    title: plain(lines.line1),
    artist: plain(
      lines.line2 ||
        (item.two_line?.line1 === lines.line1 ? item.two_line.line2 : ""),
    ),
    duration: item.length || 0,
    position: item.seek_position || 0,
  };
}
export class Roon extends EventEmitter {
  constructor({ store, host, port = 9330 }) {
    super();
    this.store = store;
    this.host = host;
    this.port = port;
    this.zones = new Map();
    this.items = [];
    this.generation = 0;
    this.backoff = 3000;
    this.queueVisible = true;
  }
  connect() {
    this.sdk = new RoonApi({
      extension_id: process.env.ROON_EXTENSION_ID || "org.spinroom.player",
      display_name: "Spinroom",
      display_version: "0.1.0",
      publisher: "Spinroom",
      email: process.env.CONTACT_EMAIL || "spinroom@localhost",
      log_level: "none",
      get_persisted_state: () => this.store.read("pairing", {}),
      set_persisted_state: (state) => this.store.save("pairing", state),
      core_paired: (core) => this.paired(core),
      core_unpaired: (core) => {
        if (this.core === core) this.lost();
      },
    });
    this.sdk.init_services({
      required_services: [Browse, Transport],
      provided_services: [],
    });
    this.dial();
  }
  dial() {
    let finished = false;
    const retry = () => {
      if (finished) return;
      finished = true;
      this.lost();
      if (this.closed) return;
      this.timer = setTimeout(() => this.dial(), this.backoff);
      this.backoff = Math.min(60000, this.backoff * 2);
    };
    // A failed TCP handshake may only deliver onerror in the Roon SDK.
    this.channel = this.sdk.ws_connect({
      host: this.host,
      port: this.port,
      onclose: retry,
      onerror: (moo) => {
        queueMicrotask(() => {
          if (!finished) {
            moo.transport.close();
            retry();
          }
        });
      },
    });
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.channel?.transport.close();
  }
  lost() {
    this.core = null;
    this.zones.clear();
    this.generation++;
    this.queueHandle = null;
    this.items = [];
    this.emit("change");
  }
  paired(core) {
    this.core = core;
    this.transport = core.services.RoonApiTransport;
    this.transport.subscribe_zones((event, data) => {
      if (this.core !== core) return;
      if (event !== "Subscribed" && event !== "Changed") {
        queueMicrotask(() => {
          if (this.core === core) this.channel.transport.close();
        });
        return;
      }
      this.backoff = 3000;
      const had = this.zones.has(this.target);
      for (const id of data.zones_removed || []) this.zones.delete(id);
      for (const z of [
        ...(data.zones || []),
        ...(data.zones_added || []),
        ...(data.zones_changed || []),
      ])
        this.zones.set(z.zone_id, z);
      if (had !== this.zones.has(this.target) || event === "Subscribed")
        this.watchQueue();
      // The SDK updates seek positions in place. Never broadcast per-second ticks.
      if (
        event === "Subscribed" ||
        data.zones_added ||
        data.zones_removed ||
        data.zones_changed
      )
        this.emit("change");
    });
  }
  selectZone(id) {
    if (id === this.target) return;
    this.target = id;
    this.watchQueue();
  }
  setQueueVisible(visible) {
    if (visible === this.queueVisible) return;
    this.queueVisible = visible;
    this.watchQueue();
  }
  watchQueue() {
    const generation = ++this.generation;
    this.queueHandle?.unsubscribe();
    this.queueHandle = null;
    this.items = [];
    if (!this.queueVisible || !this.core || !this.zones.has(this.target))
      return;
    this.queueHandle = this.transport.subscribe_queue(
      this.target,
      windowSize,
      (event, data) => {
        if (generation !== this.generation) return;
        if (event === "Subscribed")
          this.items = (data.items || []).slice(0, windowSize);
        else if (event === "Changed") {
          for (const edit of data.changes || []) {
            if (edit.operation === "remove")
              this.items.splice(edit.index, edit.count);
            if (edit.operation === "insert")
              this.items.splice(edit.index, 0, ...edit.items);
          }
          this.items.length = Math.min(this.items.length, windowSize);
        } else this.items = [];
        this.emit("change");
      },
    );
  }
  status() {
    const z = this.zones.get(this.target);
    const now = song(z?.now_playing);
    const list = this.items.map(song).filter(Boolean);
    if (now && list[0]?.title === now.title) list.shift();
    return {
      paired: Boolean(this.core),
      zones: Array.from(this.zones.values())
        .filter((z) => !this.reserved?.(z))
        .map((z) => ({
          id: z.zone_id,
          name: z.display_name,
        })),
      zone: z?.display_name || "",
      // Used only inside the room. A regrouped zone can keep its zone ID.
      outputKey: JSON.stringify([
        this.target,
        z?.outputs?.map((o) => o.output_id).sort(),
      ]),
      itemId: z?.now_playing?.queue_item_id,
      imageKey: z?.now_playing?.image_key,
      state: z?.state || "stopped",
      now,
      upNext: list.slice(0, 12),
      canNext: !!z?.is_next_allowed,
    };
  }
  session(slot) {
    const gen = this.generation;
    check(
      this.core && this.zones.has(this.target),
      "Select an available Roon zone.",
      409,
    );
    return new Session(
      this.core.services.RoonApiBrowse,
      this.target,
      (this.slotPrefix || "") + slot,
      () => gen === this.generation && (!this.valid || this.valid()),
    );
  }
  activeZones() {
    return [...this.zones.values()].filter((z) =>
      ["playing", "loading"].includes(z.state),
    );
  }
  playing() {
    return this.activeZones().length > 0;
  }
  profiles() {
    return this.session("profiles").profiles();
  }
  selectProfile(name) {
    return this.session("selection").selectProfile(name);
  }
  search(query, slot, profile) {
    // Keep sessions that use Roon's default separate from explicit selections.
    return this.session(profile ? "selected-" + slot : slot).search(
      query,
      profile,
    );
  }
  playlistSession(slot, profile) {
    const session = this.session((profile ? "selected-" : "") + slot);
    session.serverId = this.core.core_id;
    return session;
  }
  playlists(profile) {
    return playlistDirectory(
      this.playlistSession("playlist-names", profile),
      profile,
    );
  }
  playlistReader(id, profile, slot = "playlist-sync") {
    return playlistReader(this.playlistSession(slot, profile), id, profile);
  }
  albumReader(profile) {
    return albumReader(
      this.playlistSession("playlist-albums", profile),
      profile,
    );
  }
  playlistTrack(track, profile) {
    return playlistTrack(
      this.playlistSession("playlist-play", profile),
      track,
      profile,
    );
  }
  async select(track, kind, immediate = false, beforePlay) {
    await track.session.select(track.key, kind, immediate, beforePlay);
  }
  async checkActions(track) {
    const actions = await track.session.actions(track.key);
    return {
      play: Boolean(findMenu(actions, "now")),
      queue: Boolean(findMenu(actions, "queue")),
    };
  }
  canReplay() {
    const z = this.zones.get(this.target);
    return Boolean(
      z?.is_seek_allowed && z?.now_playing?.length && this.transport?.seek,
    );
  }
  async restart() {
    this.ensureReady?.();
    check(this.canReplay(), "This player cannot restart this track.", 409);
    await invoke(this.transport, "seek", [
      this.zones.get(this.target),
      "absolute",
      0,
    ]);
  }
  async control(action) {
    this.ensureReady?.();
    const z = this.zones.get(this.target);
    check(
      z &&
        ["play", "pause", "next"].includes(action) &&
        z["is_" + action + "_allowed"] !== false,
      "Control unavailable in this zone.",
      409,
    );
    await invoke(this.transport, "control", [z, action]);
  }
}
