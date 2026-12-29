import { randomUUID } from "node:crypto";

const idle = 30 * 60 * 1000;
const fields = ["sessions", "games", "teams", "gameMs", "musicMs"];
const home = { id: "home", name: "Home", kind: "home" };
const blank = ({ id, name, kind }) => ({
  id,
  name,
  kind,
  sessions: 0,
  games: 0,
  teams: 0,
  gameMs: 0,
  musicMs: 0,
  first: null,
  last: null,
});

// Only totals survive a restart. No users, team rosters, credentials, song
// history or browser events are stored. A room ID identifies a definition,
// never an invitation or a live receiver.
export class Analytics {
  playing = new Set();
  constructor(store, now = Date.now) {
    this.store = store;
    this.now = now;
    this.rows = new Map();
    try {
      const data = store.read("game-analytics", { version: 1, rooms: [] });
      if (data.version !== 1 || !Array.isArray(data.rooms)) throw Error();
      for (const row of data.rooms) {
        if (
          !["home", "permanent", "invitation"].includes(row.kind) ||
          typeof row.id !== "string" ||
          typeof row.name !== "string" ||
          this.rows.has(row.id) ||
          !fields.every((k) => Number.isSafeInteger(row[k]) && row[k] >= 0) ||
          !Number.isSafeInteger(row.first) ||
          !Number.isSafeInteger(row.last)
        )
          throw Error();
        this.rows.set(row.id, row);
      }
    } catch {
      // Preserve an unreadable file and keep the game operational.
      this.unavailable = true;
    }
  }
  track(room = home) {
    return new Activity(this, {
      id: room.id ?? randomUUID(),
      kind: room.kind,
      name: room.name,
    });
  }
  schedule() {
    if (this.unavailable || this.write) return;
    // Coalesce bursts of votes and transport changes outside the audio path.
    this.write = setTimeout(() => this.flush(), 1000);
    this.write.unref();
  }
  flush() {
    clearTimeout(this.write);
    this.write = null;
    if (this.unavailable || !this.dirty) return;
    try {
      this.store.save("game-analytics", {
        version: 1,
        rooms: [...this.rows.values()],
      });
      this.dirty = this.failed = false;
    } catch {
      this.failed = true;
    }
  }
  report(permanent) {
    if (this.unavailable) return { unavailable: true };
    const now = this.now();
    const available = new Map([
      [home.id, home.name],
      ...(permanent ?? []).map(({ id, name }) => [id, name]),
    ]);
    const rows = new Map(
      [...available].map(([id, name]) => [
        id,
        blank({ id, name, kind: id === home.id ? "home" : "permanent" }),
      ]),
    );
    for (const [id, row] of this.rows)
      rows.set(id, { ...row, name: available.get(id) ?? row.name });
    for (const channel of this.playing) {
      const row = rows.get(channel.room.id);
      const delta = Math.max(0, now - channel.at);
      row.gameMs += delta;
      row.musicMs += delta;
      row.last = now;
    }
    return {
      asOf: now,
      multiRoom: Array.isArray(permanent),
      unsaved: !!this.failed,
      rooms: [...rows.values()].map(
        ({
          id,
          name,
          kind,
          sessions,
          games,
          teams,
          gameMs,
          musicMs,
          first,
          last,
        }) => ({
          name,
          kind,
          sessions,
          games,
          teams,
          gameMs,
          musicMs,
          first,
          last,
          archived: kind === "permanent" && !available.has(id),
        }),
      ),
    };
  }
}

// One channel per server-side table. Phones, displays, reconnects and audio
// handovers all observe that same table.
class Activity {
  seen = new Set();
  constructor(log, room) {
    this.log = log;
    this.room = room;
  }
  card(teams) {
    if (this.closed) return;
    this.teams = teams;
    this.record(true);
  }
  record(card = false) {
    if ((!this.game && !card) || this.closed || this.log.unavailable) return;
    const now = this.log.now();
    const row = this.log.rows.get(this.room.id) ?? blank(this.room);
    if (row.first === null) {
      row.first = now;
      this.log.rows.set(this.room.id, row);
    }
    row.name = this.room.name;
    const elapsed = Math.max(0, now - (this.at ?? now));
    if (this.at == null || (!this.playing && elapsed >= idle)) {
      if (!card && !this.playing) return;
      row.sessions++;
      this.seen.clear();
    } else if (this.game) {
      // Unattended time is never added just because the page is open.
      row.gameMs += elapsed;
      if (this.playing) row.musicMs += elapsed;
    }
    if (!this.game) row.games++;
    for (const team of this.teams) {
      const key = team.trim().normalize().toLowerCase();
      if (key && !this.seen.has(key)) {
        this.seen.add(key);
        row.teams++;
      }
    }
    this.game = true;
    row.last = this.at = now;
    this.log.dirty = true;
    this.log.schedule();
  }
  music(on) {
    if (!this.game || !!this.playing === on || this.closed) return;
    // A real resume after a long pause starts a session, not a new game.
    this.record(on);
    this.playing = on;
    if (on) {
      this.log.playing.add(this);
      this.checkpoint = setInterval(() => this.record(), 30000);
      this.checkpoint.unref();
    } else {
      this.log.playing.delete(this);
      clearInterval(this.checkpoint);
    }
  }
  finish() {
    if (!this.game) return;
    if (this.playing) this.music(false);
    else this.record();
    this.game = false;
  }
  endSession() {
    this.music(false);
    this.game = false;
    this.at = null;
    this.seen.clear();
    this.teams = [];
    this.log.flush();
  }
  close() {
    this.endSession();
    this.closed = true;
  }
}
