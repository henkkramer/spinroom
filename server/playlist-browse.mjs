import { createHash } from "node:crypto";
import { check, plain } from "./util.mjs";

const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
export const songKey = (track) =>
  "roon:" + digest([track.title, track.artist, track.artwork || ""]);
const changed = "The playlist changed in Roon. Refresh and sync it again.";
const pageSize = 100;
export const trackLimit = 10000;

// Browse keys belong to a single Roon session. Reopen named lists and verify
// the actual recording at its stored offset before using a new action menu.
function reader(session, response, max) {
  check(
    response?.action === "list",
    "Roon did not open a playlist. Refresh the list.",
    502,
  );
  let total = response.list?.count;
  return async (offset = 0, count = pageSize) => {
    check(
      !Number.isInteger(total) || total <= max,
      "This Roon list exceeds the sync limit of " + max + " entries.",
      413,
    );
    const page = await session.page(offset, count);
    const rows = page.items;
    const size = page.list?.count ?? total;
    check(
      Array.isArray(rows) &&
        rows.length <= count &&
        (page.offset == null || page.offset === offset) &&
        (total == null || size === total),
      changed,
      409,
    );
    if (size != null) {
      check(
        Number.isSafeInteger(size) && size >= 0 && size <= max,
        "This Roon list is too large to sync.",
        413,
      );
      check(
        offset + rows.length <= size && (rows.length || offset === size),
        changed,
        409,
      );
      total = size;
    }
    const next = offset + rows.length;
    check(next <= max, "This Roon list is too large to sync.", 413);
    return {
      rows,
      next,
      done: total == null ? !rows.length : next === total,
      total,
    };
  };
}

async function entries(session, profile) {
  const page = reader(session, await session.playlistRoot(profile), 5000);
  const items = [];
  let pos = 0;
  for (;;) {
    const { rows, next, done } = await page(pos);
    items.push(
      ...rows.filter(
        (r) => r.item_key && plain(r.title) && (!r.hint || r.hint === "list"),
      ),
    );
    if (done) break;
    pos = next;
  }
  // Identical titles without a unique discriminator are unsafe to auto-select.
  const totals = new Map();
  for (const row of items)
    totals.set(row.title, (totals.get(row.title) || 0) + 1);
  const ids = new Set(),
    duplicates = new Set();
  const lists = items.map((row) => {
    const same = totals.get(row.title) > 1;
    const id = digest([
      session.serverId,
      row.title,
      same ? [row.subtitle, row.image_key] : null,
    ]);
    if (ids.has(id)) duplicates.add(id);
    ids.add(id);
    return {
      id,
      name: plain(row.title),
      detail: plain(row.subtitle),
      key: row.item_key,
    };
  });
  return {
    lists: lists.filter((l) => !duplicates.has(l.id)),
    ambiguous: lists.filter((l) => duplicates.has(l.id)).length,
  };
}
export async function playlistDirectory(session, profile) {
  const { lists, ambiguous } = await entries(session, profile);
  return { lists: lists.map(({ key, ...list }) => list), ambiguous };
}
function asTrack(row, offset) {
  if (row.hint !== "action_list" || !row.item_key || !plain(row.subtitle))
    return;
  const title = plain(row.title).replace(/^\d{1,5}\.\s+/, "");
  if (!title) return;
  const year = Number(row.release_year ?? row.year);
  const album = plain(row.album?.title || row.album_title || row.album);
  const albumArtist = plain(row.album_artist || row.album?.artist, 260);
  const albumYear = Number(
    row.album_year ?? row.album?.release_year ?? row.album?.year,
  );
  return {
    title,
    artist: plain(row.subtitle, 260),
    offset,
    ...(row.image_key ? { artwork: row.image_key } : {}),
    ...(album ? { album } : {}),
    ...(album && albumArtist ? { albumArtist } : {}),
    ...(album &&
    Number.isInteger(albumYear) &&
    albumYear >= 1000 &&
    albumYear <= new Date().getFullYear() + 1
      ? { albumYear }
      : {}),
    ...(Number.isInteger(year) &&
    year >= 1000 &&
    year <= new Date().getFullYear() + 1
      ? { year }
      : {}),
  };
}
// Roon's library supplies the album names that are often absent on playlist
// rows. Only load pages of metadata. Never open an album's action menu.
export async function albumReader(session, profile) {
  const read = reader(session, await session.albumRoot(profile), 100000);
  return async (offset = 0) => {
    const { rows, ...page } = await read(offset, 250);
    const albums = [];
    for (const row of rows) {
      if (!row.image_key || (row.hint && row.hint !== "list")) continue;
      const album = plain(row.title);
      const albumArtist = plain(row.subtitle, 260);
      if (!album || !albumArtist) continue;
      const year = Number(row.release_year ?? row.year);
      albums.push({
        artwork: row.image_key,
        album,
        albumArtist,
        ...(Number.isInteger(year) &&
        year >= 1000 &&
        year <= new Date().getFullYear() + 1
          ? { albumYear: year }
          : {}),
      });
    }
    return { ...page, albums };
  };
}
async function open(session, id, profile) {
  const { lists } = await entries(session, profile);
  const list = lists.find((l) => l.id === id);
  check(
    list,
    "Playlist unavailable in this Roon profile. Refresh the list or deselect it.",
    409,
  );
  return reader(
    session,
    await session.browse({ item_key: list.key }),
    trackLimit + 10,
  );
}
export async function playlistReader(session, id, profile) {
  const read = await open(session, id, profile);
  return async (offset = 0) => {
    const { rows, ...page } = await read(offset);
    const tracks = [];
    let skipped = 0;
    for (const [i, row] of rows.entries()) {
      const track = asTrack(row, offset + i);
      if (track) tracks.push(track);
      else if (
        row.hint !== "header" &&
        row.hint !== "action" &&
        !(
          row.hint === "action_list" &&
          !row.subtitle &&
          /^(play|shuffle|afspelen)/i.test(row.title)
        )
      )
        skipped++;
    }
    return { ...page, tracks, skipped };
  };
}
export async function playlistTrack(session, expected, profile) {
  const read = await open(session, expected.playlist, profile);
  const { rows } = await read(expected.offset, 1);
  const current = rows[0] && asTrack(rows[0], expected.offset);
  check(current && songKey(current) === songKey(expected), changed, 409);
  return {
    title: current.title,
    artist: current.artist,
    imageKey: current.artwork,
    key: rows[0].item_key,
    session,
  };
}
