import { download, words, lineup, cleanTitle } from "./cards.mjs";
import {
  appleCountry,
  metadataHeaders,
  supportedArtist,
  validYear,
} from "./playlist-years.mjs";

// A record's original album is useful evidence. Later collections, special
// editions and re-recordings often have an entirely different date.
const collection =
  /\b(?:best of|hits|greatest|anthology|collection|compilation|singles collection|retrospective|essentials|deluxe|expanded|bonus|anniversary|collector s|remaster\w*|reissue|live|in concert|karaoke|tribute|cover versions?|soundtrack|remixes|unplugged|verzamel\w*|allerbeste|beste van|beste uit|grootste hits|jubileum|jaaroverzicht|alle liedjes|complete overzicht|\d+ jaar)\b/;
const differentTake =
  /\b(?:live|remix|karaoke|demo|acoustic|unplugged|remaster\w*|bonus track|re recorded)\b/;
const instrumental = /\b(?:instrumental|instrumentaal)\b/;
const various =
  /^(?:various(?: artists)?|diverse artiesten|verschillende artiesten|unknown artist|unknown|va)$/;
function usable({ album, albumArtist }) {
  const title = typeof album === "string" && words(album);
  const artist = typeof albumArtist === "string" && words(albumArtist);
  return (
    !!title && !!artist && !various.test(artist) && !collection.test(title)
  );
}
// Numbered albums can put the same volume before or after a title.
// Keep every title word and the complete number, including multi-digit volumes.
function albumKey({ album, albumArtist }) {
  const artist = words(albumArtist);
  let title = words(album);
  if (title.startsWith(artist + " ")) title = title.slice(artist.length + 1);
  const front = title.match(/^(?:(?:vol|volume|deel) )?(\d{1,3})(?: (.+))?$/);
  const end = title.match(/^(.+?) (?:vol |volume |deel )?(\d{1,3})$/);
  const number = front?.[1] ?? end?.[2];
  return JSON.stringify([
    lineup(albumArtist),
    number ?? "",
    number ? (front?.[2] ?? end?.[1] ?? "") : title,
  ]);
}
function yearOf(date) {
  if (typeof date !== "string" || !/^\d{4}(?:-|$)/.test(date)) return;
  const n = Number(date.slice(0, 4));
  return validYear(n) ? n : undefined;
}
function hint(album, year, source) {
  return {
    year,
    source: (source + " · " + album).slice(0, 80),
    review: true,
    alternatives: [],
  };
}
function catalogueDate(group, rows, source) {
  const dates = new Set();
  for (const { album, albumArtist, year } of rows) {
    if (!validYear(year) || !usable({ album, albumArtist })) continue;
    if (albumKey({ album, albumArtist }) !== albumKey(group)) continue;
    dates.add(year);
  }
  if (dates.size === 1) return hint(group.album, [...dates][0], source);
}
export async function musicBrainzAlbum(group, fetcher) {
  const url = new URL("https://musicbrainz.org/ws/2/release-group");
  url.search = new URLSearchParams({
    query:
      'releasegroup:"' +
      words(group.album) +
      '" AND artist:"' +
      words(group.albumArtist) +
      '" AND (primarytype:album OR primarytype:ep)',
    fmt: "json",
    limit: "25",
  });
  const result = JSON.parse(
    await download(fetcher, url.href, 1000000, 8000, metadataHeaders),
  );
  const groups = result["release-groups"];
  if (!Array.isArray(groups)) throw Error("Missing release groups");
  return catalogueDate(
    group,
    groups
      .filter(
        (row) =>
          ["Album", "EP"].includes(row?.["primary-type"]) &&
          !row["secondary-types"]?.length &&
          Array.isArray(row["artist-credit"]) &&
          !collection.test(words(row.disambiguation || "")),
      )
      .map((row) => ({
        album: row.title,
        albumArtist: row["artist-credit"]
          .map((p) => (p.name || p.artist?.name || "") + (p.joinphrase || ""))
          .join(""),
        year: yearOf(row["first-release-date"]),
      })),
    "MusicBrainz album",
  );
}
export async function appleAlbum(group, fetcher) {
  const url = new URL("https://itunes.apple.com/search");
  url.search = new URLSearchParams({
    term: words(group.album).startsWith(words(group.albumArtist) + " ")
      ? group.album
      : group.album + " " + group.albumArtist,
    country: appleCountry(),
    media: "music",
    entity: "album",
    limit: "50",
  });
  const result = JSON.parse(
    await download(fetcher, url.href, 750000, 8000, metadataHeaders),
  );
  if (!Array.isArray(result.results)) throw Error("Missing albums");
  return catalogueDate(
    group,
    result.results
      .filter((r) => r?.collectionType === "Album" && !r.isCompilation)
      .map((r) => ({
        album: r.collectionName,
        albumArtist: r.artistName,
        year: yearOf(r.releaseDate),
      })),
    "iTunes album",
  );
}

// Store only matches to artwork already in the selected playlist. An image
// key can be shared by different editions, so wait for the full album list.
export class PlaylistAlbums {
  wanted = new Set();
  covers = new Map();
  constructor(tracks) {
    this.tracks = tracks;
    for (const track of tracks.values()) {
      if (
        track.artwork &&
        (!track.album || !track.albumArtist || !track.albumYear)
      )
        this.wanted.add(track.artwork);
    }
  }
  collect(albums) {
    for (const row of albums) {
      if (!this.wanted.has(row.artwork)) continue;
      const previous = this.covers.get(row.artwork);
      if (previous === null) continue;
      if (
        previous &&
        (albumKey(previous) !== albumKey(row) ||
          (previous.albumYear &&
            row.albumYear &&
            row.albumYear !== previous.albumYear))
      ) {
        this.covers.set(row.artwork, null);
      } else if (!previous || row.albumYear) this.covers.set(row.artwork, row);
    }
  }
  groups(date, catalogue = []) {
    const groups = new Map();
    // Streaming albums need not be in the Roon library. A private catalogue
    // can identify an otherwise missing cover. Never resolve a conflict or
    // replace a library entry with this fallback.
    const rows = Array.isArray(catalogue) ? catalogue : [];
    const offline = new Map();
    for (const row of rows) {
      if (!row?.artwork || !this.wanted.has(row.artwork)) continue;
      const cover = { album: row.album, albumArtist: row.artist };
      if (!usable(cover) || !validYear(row.year)) continue;
      const previous = offline.get(row.artwork);
      if (previous === null) continue;
      offline.set(
        row.artwork,
        previous && albumKey(previous) !== albumKey(cover) ? null : cover,
      );
    }
    for (const [key, track] of this.tracks) {
      const title = words(track.title);
      if (differentTake.test(title)) continue;
      const cover = this.covers.has(track.artwork)
        ? this.covers.get(track.artwork)
        : offline.get(track.artwork);
      if (cover && track.album && words(track.album) !== words(cover.album))
        continue;
      if (
        cover &&
        track.albumArtist &&
        lineup(cover.albumArtist) !== lineup(track.albumArtist)
      )
        continue;
      const album = track.album || cover?.album;
      const albumArtist =
        track.albumArtist ||
        cover?.albumArtist ||
        (track.album && !/,\s+|\s+[•·|/]\s+/.test(track.artist)
          ? track.artist
          : "");
      if (
        !usable({ album, albumArtist }) ||
        !supportedArtist(track, albumArtist)
      )
        continue;
      const id = albumKey({ album, albumArtist });
      if (!groups.has(id))
        groups.set(id, {
          album,
          albumArtist,
          keys: new Set(),
          instrumentals: new Set(),
          dates: new Set(),
          siblings: new Set(),
          knownDates: new Set(),
        });
      const g = groups.get(id);
      const known = date(key);
      // Some studio albums include a second disc of backing tracks. Use an
      // explicit album date for these, never an inference from vocal tracks.
      if (instrumental.test(title)) {
        if (!known) g.instrumentals.add(key);
      } else if (!known) g.keys.add(key);
      else if (validYear(known.year)) {
        g.siblings.add(cleanTitle(track.title));
        g.knownDates.add(known.year);
      }
      for (const value of [track.albumYear, cover?.albumYear])
        if (validYear(value)) g.dates.add(value);
    }
    // A private album catalogue is optional. Only retain entries relevant
    // to this playlist, and never prefer one of two conflicting years.
    for (const row of rows) {
      if (!validYear(row?.year)) continue;
      const album = { album: row.album, albumArtist: row.artist };
      if (!usable(album)) continue;
      const g = groups.get(albumKey(album));
      if (!g) continue;
      g.dates.add(row.year);
      g.catalogue =
        typeof row.source === "string" && row.source.trim()
          ? row.source.trim().slice(0, 40)
          : "Local album catalogue";
    }
    for (const [id, g] of groups) {
      if (g.dates.size === 1)
        for (const key of g.instrumentals) g.keys.add(key);
      if (!g.keys.size || g.dates.size > 1) {
        groups.delete(id);
        continue;
      }
      if (g.dates.size === 1)
        g.local = hint(g.album, [...g.dates][0], g.catalogue || "Roon album");
      else if (g.siblings.size >= 2 && g.knownDates.size === 1)
        g.local = hint(
          g.album,
          g.knownDates.values().next().value,
          "Other tracks on album",
        );
    }
    return groups;
  }
}
