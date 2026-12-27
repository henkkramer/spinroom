import { EventEmitter } from "node:events";
import { check } from "./util.mjs";

const songs = [
  ["Midnight City", "M83", 243],
  ["Tadow", "Masego, FKJ", 301],
  ["Pink + White", "Frank Ocean", 184],
  ["The Less I Know the Better", "Tame Impala", 216],
  ["You & Me", "Disclosure, Eliza Doolittle", 329],
  ["Something About Us", "Daft Punk", 232],
  ["Sunset Lover", "Petit Biscuit", 237],
  ["One More Time", "Daft Punk", 320],
  ["Instant Crush", "Daft Punk, Julian Casablancas", 337],
  ["Feel Good Inc.", "Gorillaz", 221],
  ["September", "Earth, Wind & Fire", 215],
  ["Bad Guy", "Billie Eilish", 194],
  ["Respect", "Aretha Franklin", 148],
  ["Texas Sun", "Khruangbin, Leon Bridges", 252],
  ["Electric Feel", "MGMT", 229],
  ["Time to Pretend", "MGMT", 261],
  ["De muziek gaat door", "Mama's Jasje", 210],
  ["Dancing Queen", "ABBA", 230],
  ["Waterloo", "ABBA", 162],
  ["Iedereen is van de wereld", "The Scene", 230],
  ["Zoutelande", "BLØF, Geike Arnaert", 221],
  ["One More Time (Live)", "The Weekend Players", 315],
].map(([title, artist, duration]) => ({ title, artist, duration }));
export const sample = "spotify:track:0000000000000000000000";
export const demoYears = Object.fromEntries(
  [1974, 2019, 2000, 2019, undefined, 2013].map((year, i) => [
    "nl/aaaa0001/" + (90001 + i),
    { year, source: "Demo" },
  ]),
);
export const demoCards = {
  "gb/test0002/00001": { ...songs[8], year: 2013 },
  "gb/test0002/00002": { ...songs[17], year: 1976 },
  "spotify:0000000000000000000000": songs[10],
  "nl/aaaa0001/90001": songs[18],
  "nl/aaaa0001/90002": songs[11],
  "nl/aaaa0001/90003": {
    artist: "Daft Punk",
    title: "One More Time (Radio Edit)",
    query: "Daft Punk",
  },
  "nl/aaaa0001/90004": {
    title: "Texas Sun",
    artist: "Khruangbin, Leon Bridges",
    artists: ["Khruangbin", "Leon Bridges"],
  },
  "nl/aaaa0001/90005": { title: "Across the Meadow", artist: "West Grove" },
  "nl/aaaa0001/90006": songs[4],
};
export const demoRequests = songs
  .slice(1, 5)
  .map((t, i) => ({ ...t, name: ["Alex", "Mia", "Sam", "Noah"][i] }));
export class Demo extends EventEmitter {
  currentProfile = "Alex";
  async profiles() {
    return { names: ["Alex", "Sam", "Party"], current: this.currentProfile };
  }
  async selectProfile(name) {
    check(
      (await this.profiles()).names.includes(name),
      "Unknown profile.",
      409,
    );
    this.currentProfile = name;
  }
  zones = [
    { id: "lounge", name: "Living Room" },
    { id: "kitchen", name: "Kitchen" },
  ];
  queue = songs.slice(1, 7);
  state = "playing";
  current = songs[0];
  start = Date.now() - 84000;
  position = 84;
  selectZone(id) {
    this.id = id;
  }
  status() {
    const elapsed =
      this.state === "playing"
        ? Math.floor((Date.now() - this.start) / 1000)
        : this.position;
    return {
      paired: true,
      zones: this.zones,
      zone: this.zones.find((z) => z.id === this.id)?.name || "",
      state: this.state,
      now: { ...this.current, position: elapsed % this.current.duration },
      upNext: this.queue.slice(0, 12),
      canNext: this.queue.length > 0,
    };
  }
  async playlists() {
    return {
      lists: [
        { id: "sample-pop", name: "Dance floor", detail: "3 tracks" },
        { id: "sample-soul", name: "Sunday favourites", detail: "3 tracks" },
      ],
      ambiguous: 0,
    };
  }
  async playlistReader(id) {
    const sample =
      id === "sample-pop"
        ? [
            [18, 1974],
            [0, 2011],
            [11, 2019],
          ]
        : [
            [18, 1974],
            [12, 1967],
            [10, 1978],
          ];
    return async () => ({
      tracks: sample.map(([index, year], offset) => ({
        ...songs[index],
        offset,
        year,
      })),
      skipped: 0,
      next: 3,
      done: true,
    });
  }
  async playlistTrack(track) {
    const result = songs.find(
      (t) => t.title === track.title && t.artist === track.artist,
    );
    check(result, "Refresh the playlist.", 409);
    return result;
  }
  async search(query, slot, profile) {
    if (profile) await this.selectProfile(profile);
    const normalize = (s) => s.toLowerCase().replace(/&/g, "and");
    return songs.filter((song) =>
      normalize(query)
        .split(/\s+/)
        .every((word) =>
          normalize(song.title + " " + song.artist).includes(word),
        ),
    );
  }
  async select({ title, artist, duration }, kind) {
    const track = { title, artist, duration };
    if (kind === "queue") this.queue.push(track);
    else {
      this.current = track;
      this.position = 0;
      this.start = Date.now();
      this.state = "playing";
    }
    this.emit("change");
  }
  canReplay() {
    return true;
  }
  async restart() {
    this.position = 0;
    this.start = Date.now();
    this.emit("change");
  }
  async control(action) {
    if (action === "next") {
      check(this.queue.length, "Queue is empty.");
      return this.select(this.queue.shift(), "now");
    }
    if (action === "pause") this.position = this.status().now.position;
    else this.start = Date.now() - this.position * 1000;
    this.state = action === "pause" ? "paused" : "playing";
    this.emit("change");
  }
}
