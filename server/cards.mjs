import { check, plain, Problem } from "./util.mjs";
import { packDirectory } from "./packs.mjs";

const directory =
  "https://hitster.jumboplay.com/hitster-assets/gameset_database.json";
const idPattern = /^[a-zA-Z0-9]{22}$/;
const legacy = {
  nl: "aaaa0001",
  de: "aaaa0002",
  es: "aaaa0003",
  fr: "aaaa0004",
  uk: "aaaa0005",
  gb: "aaaa0005",
  it: "aaac0001",
  us: "aaaa0023",
  pl: "aaae0001",
  pt: "aaaa0009",
};

// A scan is an identifier. No part of a supplied URL is ever used as a host or followed.
export function parseCode(raw, editions = {}) {
  const invalid = "Use a Hitster card or a Spotify track link.";
  check(typeof raw === "string" && raw.length <= 600, invalid);
  const text = raw.trim();
  const spotify = (id) => ({ key: "spotify:" + id, id });
  if (/^spotify:track:[A-Za-z0-9]{22}$/.test(text))
    return spotify(text.slice(14));
  let url;
  try {
    // Printed Original cards can contain just the domain and path.
    const bareCard = /^(?:www\.)?hitstergame\.com\//i.test(text);
    url = new URL(bareCard ? "https://" + text : text);
  } catch {
    throw new Problem(invalid);
  }
  check(
    ["http:", "https:"].includes(url.protocol) &&
      !url.port &&
      !url.username &&
      !url.password,
    invalid,
  );
  const path = url.pathname.replace(/\/$/, "");
  if (url.hostname === "open.spotify.com") {
    const match = path.match(
      /^\/(?:intl-[a-z]{2}\/)?track\/([a-zA-Z0-9]{22})$/,
    );
    check(match, invalid);
    return spotify(match[1]);
  }
  check(
    ["www.hitstergame.com", "hitstergame.com"].includes(url.hostname),
    invalid,
  );
  const match = path
    .toLowerCase()
    .match(/^\/([a-z]{2}(?:-[a-z]{2})?)\/(?:([a-z]{4}\d{4})\/)?(\d{1,5})$/);
  check(match, invalid);
  const [, region, sku, number] = match;
  const edition = sku || editions[region] || legacy[region];
  const card = number.padStart(5, "0");
  return {
    key: [region, edition, card].filter(Boolean).join("/"),
    edition,
    card,
    region,
  };
}

export async function download(fetcher, url, maxBytes, timeout, headers) {
  const res = await fetcher(url, {
    signal: AbortSignal.timeout(timeout),
    ...(headers ? { headers } : {}),
    redirect: "error",
  });
  if (!res.ok || Number(res.headers.get("content-length")) > maxBytes) {
    const error = Error("Provider unavailable");
    const retry = res.headers.get("retry-after");
    if (retry && (res.status === 503 || res.status === 429)) {
      const ms = /^\d+$/.test(retry)
        ? Number(retry) * 1000
        : Date.parse(retry) - Date.now();
      if (Number.isFinite(ms) && ms > 0) error.retryMs = ms;
    }
    await res.body?.cancel?.().catch(() => {});
    throw error;
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw Error("Provider response exceeded size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function embedTrack(html, id) {
  const script = html.match(
    /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i,
  );
  const item = JSON.parse(script?.[1] || "{}").props?.pageProps?.state?.data
    ?.entity;
  const title = plain(item?.title || item?.name);
  const artists = [
    ...new Set(
      (item?.artists || []).map((a) => plain(a?.name)).filter(Boolean),
    ),
  ];
  if (item?.id !== id || !title || !artists.length)
    throw Error("Unrecognized metadata");
  const year = Number(
    /^([0-9]{4})-/.exec(item.releaseDate?.isoString ?? item.releaseDate)?.[1],
  );
  return {
    title,
    ...(year >= 1000 && year <= new Date().getFullYear() + 1 ? { year } : {}),
    artist: artists.join(", "),
    ...(artists.length > 1 ? { artists } : {}),
  };
}

export class CardLibrary {
  constructor({ store, online = true, fetcher = fetch, editions = {} }) {
    this.store = store;
    this.online = online;
    this.fetcher = fetcher;
    this.editions = editions;
    this.cache = store.read("tracks", {});
    // A prepared, private catalogue can seed a room without a network lookup per card.
    this.performers = store.read("performers", {});
    this.pendingPerformers = 0;
    this.matches = store.read("matches", {});
    this.overrides = store.read("cards", {});
  }
  parse(raw) {
    const code = parseCode(raw, this.editions);
    const region = this.regions?.get(code.edition);
    if (region && region !== code.region) {
      code.region = region;
      code.key = [region, code.edition, code.card].join("/");
    }
    return code;
  }
  // Only maintain a temporary index of identifiers in RAM. No audio or card images.
  async index() {
    if (this.expires > Date.now()) return this.pending;
    this.expires = Date.now() + 86400000;
    this.pending = download(this.fetcher, directory, 12_000_000, 6000)
      .then((text) => {
        const index = new Map();
        const { gamesets } = JSON.parse(text);
        for (const set of gamesets) {
          if (!set.sku || !Array.isArray(set.gameset_data?.cards)) continue;
          for (const row of set.gameset_data.cards) {
            if (idPattern.test(row.Spotify)) {
              index.set(
                set.sku.toLowerCase() +
                  "/" +
                  String(row.CardNumber).padStart(5, "0"),
                row.Spotify,
              );
            }
          }
        }
        if (!index.size) throw Error("No card identifiers");
        this.packs = packDirectory(gamesets);
        return index;
      })
      .catch(() => {
        this.expires = Date.now() + 15000;
        throw new Problem(
          "The edition list is unavailable. Try again or link this card manually.",
          502,
        );
      });
    return this.pending;
  }
  async directory(refresh = false) {
    check(this.online, "Online lookup is disabled.", 409);
    if (refresh) this.expires = 0;
    await this.index();
    return this.packs;
  }
  warm() {
    if (this.online) this.index().catch(() => {});
  }
  source(key) {
    return (
      this.playlistTracks?.get(key) || this.performers[key] || this.cache[key]
    );
  }
  async resolve(code) {
    const saved = this.overrides[code.key] || this.matches[code.key]?.match;
    if (saved?.artist && saved.title) return saved;
    return this.metadata(code);
  }
  flushPerformers() {
    if (!this.pendingPerformers) return;
    this.store.save("performers", this.performers);
    this.pendingPerformers = 0;
  }
  async metadata(
    code,
    refreshLegacy = false,
    missingYear = false,
    batch = false,
  ) {
    const cached = this.source(code.key);
    if (
      cached?.artist &&
      cached.title &&
      (!refreshLegacy ||
        !this.online ||
        (cached.sourceId && (!missingYear || cached.year)))
    )
      return cached;
    check(
      this.online,
      "This card has no saved track. Link it to a Roon result.",
      404,
    );
    check(
      code.id || code.edition,
      "Unknown edition. Link this card to a Roon result.",
      404,
    );
    const id =
      code.id || (await this.index()).get(code.edition + "/" + code.card);
    check(
      id && idPattern.test(id),
      "Card missing from this edition. Link it to a Roon result.",
      404,
    );
    let track;
    try {
      const html = await download(
        this.fetcher,
        "https://open.spotify.com/embed/track/" + id,
        2_000_000,
        4500,
      );
      track = embedTrack(html, id);
    } catch {
      throw new Problem(
        "Track details unavailable. Try again or link this card manually.",
        502,
      );
    }
    if (refreshLegacy) {
      // A year lookup must not overwrite previously curated performer names.
      if (
        missingYear &&
        cached?.title &&
        cached.artist &&
        cached.sourceId === id
      )
        track = { ...cached, ...(track.year ? { year: track.year } : {}) };
      this.performers[code.key] = { ...track, sourceId: id };
      // Batch jobs also flush on pause and completion. Avoid rewriting the entire
      // growing catalogue after every single lookup.
      this.pendingPerformers++;
      if (!batch || this.pendingPerformers >= 10) this.flushPerformers();
    } else {
      this.cache[code.key] = track;
      this.store.save("tracks", this.cache);
    }
    return track;
  }
  link(code, { title, artist, query, performer, artwork }) {
    check(title && artist, "Choose a result with an artist and title.");
    const saved = {
      ...this.overrides,
      [code.key]: {
        title,
        artist,
        ...(query ? { query } : {}),
        ...(performer ? { performer } : {}),
        ...(artwork ? { artwork } : {}),
      },
    };
    this.store.save("cards", saved);
    this.overrides = saved;
  }
  unlink(key) {
    const saved = { ...this.overrides };
    delete saved[key];
    this.store.save("cards", saved);
    this.overrides = saved;
  }
}

export function words(value) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’‘\x60]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export const cleanTitle = (value) =>
  words(
    value
      .replace(/\s*[(\[]feat(?:uring)?\.?\s+[^)\]]+[)\]]/gi, "")
      .replace(
        /\s*(?:[-–—([]\s*)?(?:\d{4}\s*)?(?:(?:digital(?:ly)?|stereo)\s+)?remaster(?:ed)?(?:\s*\d{4})?\s*[)\]]?$/i,
        "",
      ),
  );
const stripThe = (value) => words(value).replace(/^the /, "");
const credits = (s) => s.split(/,\s+|\s+[•·|]\s+/).map(stripThe);
export const lineup = (s) => credits(s).sort().join("|");
const versionTitle = (s) =>
  cleanTitle(
    s.replace(
      /\s*(?:[-–—([]\s*)(?:single|album|radio|original)\s+(?:version|edit|mix)\s*[)\]]?$/i,
      "",
    ),
  );
// A band name (including commas or "&") is one artist. Never split the
// provider's performer array into individual words or infer roles by position.
const nameKey = (s) => stripThe(s).replace(/\s/g, "");
export function hasCredit(line, name) {
  const wanted = nameKey(name);
  if (!wanted) return false;
  if (nameKey(line) === wanted) return true;
  const parts = line.split(
    /,\s+|\s+(?:feat(?:uring)?\.?|ft\.?|with|[•·–—|&]|and)\s+/i,
  );
  for (let i = 0; i < parts.length; i++) {
    for (let n = 1; n <= Math.min(6, parts.length - i); n++) {
      const piece = parts.slice(i, i + n);
      if (
        nameKey(piece.join(" ")) === wanted ||
        nameKey(piece.join(" & ")) === wanted
      )
        return true;
    }
  }
  // Keep the boundaries of band names such as Earth, Wind & Fire intact.
  return (", " + line + ", ")
    .toLowerCase()
    .includes(", " + name.toLowerCase() + ", ");
}
export function performerNames(source) {
  return source.artists?.length ? source.artists : [source.artist];
}
// Compare a complete name up to a credit boundary. A comma in a band's
// name is part of the name even when more names precede or follow it.
export function edgeCredit(line, name, end = false) {
  const count = name.split(/,\s+/).length;
  const parts = line.split(/,\s+/);
  const piece = (end ? parts.slice(-count) : parts.slice(0, count)).join(", ");
  return nameKey(piece) === nameKey(name);
}
// A cover may credit the original singer as its writer. Its title can be
// identical, with the only indication of another rendition in the subtitle.
const versionCredit =
  /\b(acoustic|unplugged|karaoke|tribute|cover|covers|instrumental|lullaby|in the style of|made famous by|backing tracks?|piano versions?)\b/;
export function alternateCredit(source, line) {
  const marker = words(line).match(versionCredit)?.[0];
  return (
    !!marker && !words(source.artist + " " + source.title).includes(marker)
  );
}
export function displayTrack(track, source) {
  const { title, artist } = track;
  if (track.performer) return { title, artist: track.performer };
  if (!source || !artist) return { title, artist };
  if (alternateCredit(source, artist)) {
    const act = artist
      .split(/,\s+/)
      .find((name) => alternateCredit(source, name));
    if (act) return { title, artist: act };
  }
  const names = performerNames(source);
  const heard = names.filter((name) => hasCredit(artist, name));
  return { title, artist: heard.length ? heard.join(", ") : artist };
}
// A recording can have a different Roon credit line from the printed answer.
// An explicit host label wins, including for a replacement song.
export function cardAnswer(track, source) {
  if (
    source &&
    !track.performer &&
    cleanTitle(track.title) === cleanTitle(source.title)
  )
    return { title: track.title, artist: source.artist };
  return displayTrack(track, source);
}
// Roon's Browse subtitle can mix artists and writers without identifying
// their roles. Make ambiguous credits available to the host on demand.
export function reviewTrack(track, source, linked = false) {
  const shown = displayTrack(track, source);
  if (!source || track.performer || credits(track.artist).length < 2)
    return shown;
  const names = performerNames(source);
  if (
    names.every((name) => hasCredit(track.artist, name)) &&
    (linked || lineup(track.artist) === lineup(shown.artist))
  )
    return shown;
  return {
    ...(linked ? cardAnswer(track, source) : shown),
    credits: track.artist,
  };
}
export function pickTrack(expected, tracks) {
  // A host explicitly picked one of several otherwise identical releases.
  if (expected.artwork)
    tracks = tracks.filter((t) => t.imageKey === expected.artwork);
  const title = cleanTitle(expected.title);
  const names = performerNames(expected);
  const artist = stripThe(names[0]);
  if (!title || !artist) return;
  const exact = tracks.filter(
    (track) =>
      cleanTitle(track.title) === title &&
      !alternateCredit(expected, track.artist) &&
      (names.length === 1 ||
        names.every((name) => hasCredit(track.artist, name))),
  );
  const identical = exact.find(
    (t) =>
      words(t.title) === words(expected.title) &&
      stripThe(t.artist) === stripThe(expected.artist),
  );
  if (identical) return identical;
  if (expected.query) {
    // Roon may reorder credits between the review session and the scan.
    const previous = exact.find(
      (t) =>
        words(t.title) === words(expected.title) &&
        lineup(t.artist) === lineup(expected.artist),
    );
    if (previous) return previous;
  }
  const candidates = exact.filter((track) => {
    const credit = stripThe(track.artist);
    const primary = stripThe(
      track.artist.split(
        /\s+(?:feat(?:uring)?\.?|ft\.?|with|[•·–—|])\s+|,\s+/i,
      )[0],
    );
    return (
      credit === artist ||
      primary === artist ||
      (names[0].includes(",") && edgeCredit(track.artist, names[0])) ||
      names.length > 1 ||
      nameKey(track.artist) === nameKey(names[0])
    );
  });
  if (candidates.length)
    return (
      candidates.find(
        (t) =>
          words(t.title) === words(expected.title) &&
          stripThe(t.artist) === artist,
      ) || candidates[0]
    );
  // Browse sometimes lists composers first. A lone secondary credit could
  // just be the writer of a cover. Require an unambiguous title and a second
  // version with the same full set of contributors, in a different order.
  const [only] = exact;
  if (exact.length !== 1 || !credits(only.artist).includes(artist)) return;
  const confirmed = tracks.some(
    (t) =>
      versionTitle(t.title) === title &&
      words(t.artist) !== words(only.artist) &&
      lineup(t.artist) === lineup(only.artist),
  );
  if (confirmed) return only;
}
export const searchTerms = ({ title, artist, artists, query }) =>
  plain(query || (artists?.[0] || artist) + " " + cleanTitle(title), 120);
// Browse and Transport can use different separators and ordering for the
// same collaboration. Compare the whole line before checking shorter credits.
const collaborators = (s) =>
  s
    .split(/,\s+|\s+(?:feat(?:uring)?\.?|ft\.?|with|[•·–—|&/]|and)\s+/i)
    .map(stripThe)
    .sort()
    .join("|");
export function sameRecording(card, playing, imageKey) {
  if (!card || !playing || cleanTitle(card.title) !== cleanTitle(playing.title))
    return false;
  if (!playing.artist) return false;
  if (
    card.fromPlaylist &&
    imageKey &&
    card.imageKey &&
    imageKey !== card.imageKey
  )
    return false;
  if (card.credits && lineup(card.credits) === lineup(playing.artist))
    return true;
  if (card.fromPlaylist && card.credits) {
    // playlistTrack already checked the exact saved entry at its offset.
    // Browse mixes writers with performers in any order. For a shorter
    // Transport line require the same artwork, title and whole credited names.
    if (collaborators(card.credits) === collaborators(playing.artist))
      return true;
    if (
      !imageKey ||
      imageKey !== card.imageKey ||
      words(card.title) !== words(playing.title)
    )
      return false;
    const listed = credits(card.credits);
    const heard = playing.artist.split(/\s+\/\s+/).flatMap(credits);
    return heard.every((name) => name && listed.includes(name));
  }
  // Only accept a shortened Browse credit with the same artwork.
  if (imageKey && imageKey === card.imageKey && card.credits) {
    // A manual link may play a different lead act from the printed answer.
    if (edgeCredit(card.credits, playing.artist)) return true;
    // Transport can list the performers as "Act / Guest" while Browse
    // includes writers too. Keep band names containing "&" or "/" intact.
    const acts = playing.artist.split(/\s+\/\s+/).map(stripThe);
    if (acts.length > 1) {
      const selected = credits(card.credits);
      if (
        acts.every((act) => act && selected.includes(act)) &&
        credits(card.artist).every((act) => acts.includes(act))
      )
        return true;
    }
  }
  const heard = collaborators(playing.artist);
  if ([card.artist, card.credits].some((s) => s && collaborators(s) === heard))
    return true;
  const lead = (s) =>
    stripThe(s.split(/,\s+|\s+(?:ft\.?|feat\.?|[•·–—|])\s+/i)[0]);
  return lead(card.artist) === lead(playing.artist);
}
