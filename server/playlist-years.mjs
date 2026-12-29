import {
  cleanTitle,
  download,
  lineup,
  words,
  hasCredit,
  alternateCredit,
} from "./cards.mjs";

export const validYear = (value) =>
  Number.isInteger(value) &&
  value >= 1000 &&
  value <= new Date().getFullYear() + 1;
// Saved recordings are immutable. Reuse the normalized credits on frequent
// score and timer updates while the year job is running.
const identities = new WeakMap();
export function identity(track) {
  if (!track?.title || !track.artist) return;
  if (!identities.has(track)) {
    const title = cleanTitle(track.title);
    identities.set(
      track,
      title ? title + " / " + lineup(track.artist) : undefined,
    );
  }
  return identities.get(track);
}

function suggested(years, source) {
  const dates = [...new Set(years.filter(validYear))].sort((a, b) => a - b);
  if (!dates.length) return;
  return {
    year: dates[0],
    source,
    review: true,
    alternatives: dates.slice(1, 6),
  };
}

// Roon's subtitle can contain the performer plus several writers. Match
// complete artist names, never a shared surname or the title alone.
const titleForDate = (s) =>
  cleanTitle(
    s.replace(
      /\s*(?:[-–—([]\s*)(?:(?:single|album|original|radio|main|studio|7["″])\s+(?:edit|version)|(?:\d{4}\s*)?remaster(?:ed)?(?:\s+(?:version|\d{4}))*)\s*[)\]]?$/i,
      "",
    ),
  );
const titleKey = (s) => titleForDate(s).replaceAll(" ", "");
export function supportedArtist(track, artist) {
  if (!artist || alternateCredit({ title: track.title, artist }, track.artist))
    return false;
  const credits = track.artist.replace(/\s+\/\s+/g, ", ");
  if (hasCredit(credits, artist)) return true;
  if (
    artist.includes(" & ") &&
    hasCredit(credits, artist.replaceAll(" & ", " en "))
  )
    return true;
  if (
    / en /i.test(artist) &&
    hasCredit(credits, artist.replace(/ en /gi, " & "))
  )
    return true;
  const partners = artist.split(
    /\s+(?:feat(?:uring)?\.?|ft\.?|with|&|\+|x|vs\.?)\s+|;\s*/i,
  );
  return (
    partners.length > 1 && partners.every((name) => hasCredit(credits, name))
  );
}

// A chart may include a parenthesized subtitle that Roon omits. Keep
// performance and edition markers distinct from ordinary subtitles.
function withoutSubtitle(title) {
  const base = title.replace(/\s+\(([^()]*)\)\s*$/, (whole, label) =>
    /\b(live|studio|edit|version|mix|remix|karaoke|cover|demo|acoustic|unplugged|instrumental|mono|stereo|extended|reissue|remaster\w*|part|pt|\d+)\b/.test(
      words(label),
    )
      ? whole
      : "",
  );
  const key = titleKey(base);
  return key.length >= 6 ? key : titleKey(title);
}
function catalogueIndex(library) {
  const index = new Map(),
    subtitles = new Map();
  function add(row, source) {
    if (
      typeof row?.title !== "string" ||
      typeof row.artist !== "string" ||
      !validYear(row.year)
    )
      return;
    const key = titleKey(row.title);
    if (!key || !words(row.artist)) return;
    if (!index.has(key)) index.set(key, []);
    const candidate = { artist: row.artist, year: row.year, source, key };
    index.get(key).push(candidate);
    const base = withoutSubtitle(row.title);
    if (base !== key) {
      if (!subtitles.has(base)) subtitles.set(base, []);
      subtitles.get(base).push(candidate);
    }
  }
  // Catalogue entries are private metadata. The public image ships without one.
  for (const file of ["playlist-catalogue", "playlist-catalogue-extra"]) {
    const entries = library.room.store.read(file, []);
    if (Array.isArray(entries)) {
      for (const row of entries)
        add(
          row,
          typeof row?.source === "string" && row.source.trim()
            ? row.source.trim().slice(0, 80)
            : "Local catalogue",
        );
    }
  }
  return {
    add,
    find(track) {
      const key = titleKey(track.title);
      const base = withoutSubtitle(track.title);
      const rows = index.get(key) ?? [];
      let candidates = rows.filter((r) => supportedArtist(track, r.artist));
      if (!candidates.length) {
        // Drop at most one subtitle and require the other title in full.
        const others = base !== key ? index.get(base) : subtitles.get(key);
        if (!others) return;
        candidates = others.filter((r) => supportedArtist(track, r.artist));
      }
      const exact = candidates.filter(
        (r) => lineup(r.artist) === lineup(track.artist),
      );
      const matches = exact.length ? exact : candidates;
      // Different renditions can credit the same writer. Never pick an
      // arbitrary year when more than one matching version is on file.
      if (new Set(matches.map((r) => r.year)).size !== 1) return;
      return suggested([matches[0].year], matches[0].source);
    },
  };
}

// Index once per sync, including editions that have since been disabled.
// Raw Roon credits can match the card's saved recording even when its
// performer-only printed credit is different.
export function localYears(library) {
  const { cards, years } = library;
  const known = new Map();
  const catalogue = catalogueIndex(library);
  function add(track, date, verified) {
    const id = identity(track);
    if (!id || !validYear(date)) return;
    if (!known.has(id))
      known.set(id, { approved: new Set(), hints: new Set() });
    const result = known.get(id);
    (verified ? result.approved : result.hints).add(date);
  }
  for (const key of new Set([
    ...Object.keys(cards.performers),
    ...Object.keys(cards.cache),
    ...Object.keys(years),
  ])) {
    const source = cards.source(key);
    const date = years[key] || library.yearHint(key);
    if (!date || (key.startsWith("roon:") && !date.verified)) continue;
    add(source, date.year, date.verified);
    if (source && !key.startsWith("roon:"))
      catalogue.add({ ...source, year: date.year }, "Card title and performer");
    const recording = cards.overrides[key] || cards.matches[key]?.match;
    if (
      recording &&
      (!source || cleanTitle(source.title) === cleanTitle(recording.title))
    )
      add(recording, date.year, date.verified);
  }
  return (track) => {
    const found = known.get(identity(track));
    if (found?.approved.size === 1)
      return suggested([...found.approved], "Approved title and artist");
    if (validYear(track.year)) return suggested([track.year], "Roon metadata");
    if (found && !found.approved.size && found.hints.size === 1)
      return suggested([...found.hints], "Matching title and artist");
    if (!found) return catalogue.find(track);
  };
}

function quote(s) {
  return '"' + s.replace(/["\\]/g, "\\$&") + '"';
}
export const metadataHeaders = {
  "User-Agent": "Spinroom/0.1.0 (https://github.com/henkkramer/spinroom)",
  Accept: "application/json",
};

export async function musicBrainzYear(track, fetcher) {
  const title = titleForDate(track.title),
    artist = words(track.artist);
  if (!title || !artist) return;
  const url = new URL("https://musicbrainz.org/ws/2/recording");
  const credits = [
    ...new Set(
      track.artist
        .split(/,\s+|\s+[•·|/]\s+/)
        .map(words)
        .filter(Boolean),
    ),
  ];
  const clause =
    credits.length > 1
      ? "(" +
        [...new Set([...credits.slice(0, 8), ...credits.slice(-8)])]
          .map((name) => "artistname:" + quote(name))
          .join(" OR ") +
        ")"
      : "(artist:" + quote(artist) + " OR artistname:" + quote(artist) + ")";
  url.search = new URLSearchParams({
    query: "recording:" + quote(title) + " AND " + clause,
    fmt: "json",
    limit: "15",
  });
  const data = JSON.parse(
    await download(fetcher, url.href, 1500000, 8000, metadataHeaders),
  );
  if (!Array.isArray(data.recordings)) throw Error("Missing recordings");
  return recordingYears(track, data.recordings, "MusicBrainz");
}

// Both catalogues use the same local identity and edition checks. A search
// ranking is never proof that two recordings have the same performers.
function recordingYears(track, rows, source) {
  const title = titleForDate(track.title),
    artist = words(track.artist);
  const years = [];
  const partial = new Map();
  for (const row of rows) {
    if (
      typeof row?.title !== "string" ||
      row.video ||
      titleKey(row.title) !== title.replaceAll(" ", "") ||
      !Array.isArray(row["artist-credit"])
    )
      continue;
    const names = row["artist-credit"].map(
      (p) => p.name || p.artist?.name || "",
    );
    const joined = row["artist-credit"]
      .map((p, i) => names[i] + (p.joinphrase || ""))
      .join("");
    if (!names.length || !names.every(Boolean)) continue;
    const exact =
      words(joined) === artist ||
      lineup(names.join(", ")) === lineup(track.artist);
    if (
      !exact &&
      !supportedArtist(track, joined) &&
      !names.every((name) => supportedArtist(track, name))
    )
      continue;
    // Do not attribute a concert, cover or karaoke edition to the studio recording.
    const variant = words(row.disambiguation || "").match(
      /\b(live|remix|karaoke|cover|demo|acoustic|instrumental)\b/,
    );
    if (variant && !title.split(" ").includes(variant[0])) continue;
    const first = row["first-release-date"];
    for (const date of first
      ? [first]
      : (row.releases ?? []).map(
          (r) => r["release-group"]?.["first-release-date"] || r.date,
        )) {
      if (!/^\d{4}(?:-|$)/.test(date)) continue;
      const year = Number(date.slice(0, 4));
      if (!validYear(year)) continue;
      if (exact) years.push(year);
      else {
        const name = lineup(names.join(", "));
        if (!partial.has(name)) partial.set(name, []);
        partial.get(name).push(year);
      }
    }
  }
  if (!years.length && partial.size === 1)
    return suggested(
      [...partial.values()][0],
      source + " · credited performer",
    );
  return suggested(years, source);
}

// Optional second source. For long Roon credit lists a query with every
// writer hides most hits. Fetch title candidates and check the credits here.
export const appleCountry = () =>
  /^[a-z]{2}$/i.test(process.env.ITUNES_COUNTRY || "")
    ? process.env.ITUNES_COUNTRY.toUpperCase()
    : "NL";
export async function appleYear(track, fetcher) {
  const title = titleForDate(track.title);
  if (!title || !words(track.artist)) return;
  const many = /,\s+|\s+[•·|/]\s+/.test(track.artist);
  const url = new URL("https://itunes.apple.com/search");
  url.search = new URLSearchParams({
    term: many ? title : title + " " + words(track.artist),
    country: appleCountry(),
    media: "music",
    entity: "song",
    limit: "50",
  });
  const result = JSON.parse(
    await download(fetcher, url.href, 750000, 8000, metadataHeaders),
  );
  if (!Array.isArray(result.results)) throw Error("Missing songs");
  const rows = result.results
    .filter(
      (r) =>
        r?.kind === "song" &&
        typeof r.artistName === "string" &&
        r.artistName.trim() &&
        typeof r.releaseDate === "string" &&
        !/^(?:various artists|karaoke|tribute)/i.test(
          r.collectionArtistName || r.artistName,
        ),
    )
    .map((r) => ({
      title: r.trackName,
      "artist-credit": [{ name: r.artistName }],
      "first-release-date": r.releaseDate,
    }));
  return recordingYears(track, rows, "iTunes");
}
