import { createHash, randomUUID } from "node:crypto";
import { dated } from "./modes.mjs";
import { check } from "./util.mjs";

// A room owns its draw filter, never the owner's catalogue or sync switches.
// No selection means follow the original library source mode, including future additions.
export function poolFor(room, chosen = room.settings.gameSources, defaults) {
  const { decks, playlists } = room.sources;
  const { enabled } = playlists.saved;
  const mode = defaults ?? playlists.saved.mode;
  const packs = decks
    .map((d) => d.id)
    .filter((id) => (chosen ? chosen.includes(id) : mode !== "playlists"));
  const lists = enabled.filter((id) =>
    chosen ? chosen.includes("Roon/" + id) : mode !== "packs",
  );
  return {
    packs,
    lists,
    allowed: new Set([...packs, ...lists.map((id) => "Roon/" + id)]),
    custom: !!chosen,
  };
}

export function accepts(pool, item) {
  return (
    !!item &&
    (item.lists
      ? item.lists.some((id) => pool.allowed.has(id))
      : pool.allowed.has(item.deck))
  );
}

// The same track may occur at different positions in multiple playlists.
// Use a row from an included playlist, even when a different one was indexed first.
export function selectedTrack(item, pool) {
  if (!item?.alternates || pool.allowed.has("Roon/" + item.track.playlist))
    return item?.track;
  return item.alternates.find((row) =>
    pool.allowed.has("Roon/" + row.playlist),
  );
}

const hash = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export function gameSources(room, user, change, preview = false, rules) {
  check(
    user.host && (!room.delegated || user.chooseSources === true),
    "The owner must allow game selection for this invitation.",
    403,
  );
  const library = room.sources;
  const { saved } = library.playlists;
  const pool = poolFor(room);
  const counts = new Map();
  const owner = !room.home && !room.delegated;
  for (const [key, item] of library.items) {
    if (room.table.tools.held(key)) continue;
    if (!item.track && !room.table.readyTrack(key, item)) continue;
    for (const id of item.lists ?? [item.deck])
      counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  room.sourceSalt ??= randomUUID();
  const byToken = new Map();
  const options = [];
  function add(id, name, kind, total) {
    const linked = counts.get(id) ?? 0;
    if (room.delegated && !linked) return;
    // A compact index keeps even 100 playlist choices below the request limit.
    // The version binds every index to this room and its ordered inventory.
    const token = options.length.toString(36);
    byToken.set(token, id);
    options.push({
      token,
      // A stable reference lets the UI reconcile a draft when token positions change.
      ref: hash([room.sourceSalt, id]).slice(0, 24),
      name,
      kind,
      linked,
      total,
      selected: pool.allowed.has(id),
    });
  }
  for (const d of library.decks)
    add(d.id, d.name + " · " + d.id, "pack", d.count);
  for (const l of saved.lists)
    if (l.tracks.length && saved.enabled.includes(l.id))
      add("Roon/" + l.id, l.name, "playlist", l.tracks.length);
  const version = hash([
    room.sourceSalt,
    options.map((o) => [byToken.get(o.token), o.selected]),
    pool.custom,
    saved.mode,
  ]);
  const stats = (pool) => {
    const timeline = dated(rules?.style ?? room.table.rules.style);
    const complete = rules?.completeOnly ?? room.table.rules.completeOnly;
    const requireYear = timeline || !!complete;
    const tracks = room.table.pool(timeline, complete, pool);
    const statistics = { ready: tracks.length, requireYear };
    if (owner) {
      let missing = 0,
        unlinked = 0,
        held = 0;
      for (const [key, item] of library.items) {
        if (!accepts(pool, item)) continue;
        if (room.table.tools.held(key)) {
          held++;
          continue;
        }
        const entry = library.cards.matches[key];
        const link =
          room.table.readyTrack(key, item, pool) ??
          (complete && !entry?.error && entry?.options?.[0]);
        if (
          !link?.title?.trim() ||
          !link.artist?.trim() ||
          (complete &&
            library.hasYear(key) &&
            !room.table.completeTrack(key, item, pool))
        )
          unlinked++;
        if (requireYear && !library.hasYear(key)) missing++;
      }
      Object.assign(statistics, { missing, unlinked, held });
    }
    return statistics;
  };
  if (!change)
    return {
      options,
      version,
      custom: pool.custom,
      ...(!room.delegated ? { mode: saved.mode } : {}),
      ...stats(pool),
    };
  if (!preview)
    check(
      !room.scanning &&
        !room.table.live &&
        !room.table.tools.opening &&
        !(
          room.table.session?.isClock &&
          room.table.session.poolAtStart &&
          !room.table.winner
        ),
      "Finish the current card or clock run before changing sources.",
      409,
    );
  check(
    change.version === version,
    "The source list changed. Check your choices before saving.",
    409,
  );
  const { tokens, mode } = change;
  check(
    mode === undefined ||
      (owner &&
        tokens === null &&
        ["both", "packs", "playlists"].includes(mode)),
    "Only Home can edit library defaults.",
    403,
  );
  check(
    (tokens === null && !room.delegated) ||
      (Array.isArray(tokens) &&
        (tokens.length || preview) &&
        tokens.length <= options.length &&
        new Set(tokens).size === tokens.length &&
        tokens.every((t) => byToken.has(t))),
    "Choose at least one source from this room.",
  );
  const ids = tokens?.map((t) => byToken.get(t)) ?? null;
  if (preview) return stats(poolFor(room, ids, mode));
  const settings = { ...room.settings };
  if (ids === null) delete settings.gameSources;
  else settings.gameSources = ids;
  if (mode && mode !== saved.mode) {
    library.playlists.setMode(mode);
  }
  room.store.save("room", settings);
  room.settings = settings;
  library.readyCache = undefined;
  room.mappingVersion++;
  room.changed();
  return gameSources(room, user);
}
