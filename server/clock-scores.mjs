import { check } from "./util.mjs";

// Resolve names once when a card enters play. Later library changes must not
// change a finished run. Never retain the recording, URL or playlist ID.
export function clockSource(library, card) {
  const item = library.items.get(card.key);
  const playlist = card.source?.playlist ?? item?.track?.playlist;
  if (playlist) {
    const list = library.playlists.saved.lists.find((l) => l.id === playlist);
    return list ? "Playlist · " + list.name : "Roon playlist";
  }
  const sku = card.key.match(/^[a-z-]+\/([a-z]{4}\d{4})\//)?.[1];
  const deck = item
    ? library.decks.find((d) => d.id === item.deck)
    : sku && [...library.available().values()].find((d) => d.sku === sku);
  if (deck) return "Deck · " + deck.name + " (" + deck.id + ")";
  return sku ? "Deck · " + sku : "Scanned card";
}

export function bestRun(store, key) {
  return store
    .read("clock-records", [])
    .reduce(
      (best, row) =>
        row.key === key && (!best || row.score > best.score) ? row : best,
      undefined,
    );
}

export function saveRun(store, run) {
  const records = store.read("clock-records", []);
  // Keep the pace trace only for the best comparable run.
  const previous = records.find((r) => r.key === run.key && r.pace);
  const withoutPace = ({ pace, ...entry }) => entry;
  if (previous && previous.score > run.score)
    store.save("clock-records", [withoutPace(run), ...records]);
  else
    store.save("clock-records", [
      run,
      ...records.map((r) => (r === previous ? withoutPace(r) : r)),
    ]);
}

// Pre-leaderboard records contain just a JSON comparison key, score and pace.
// Include those known scores without inventing dates or deck names.
function scoreRow(row) {
  const [roster, credits, mode, level] = JSON.parse(row.key);
  return {
    team:
      row.team ||
      (Array.isArray(roster) ? roster.join(" + ") : roster) ||
      "Together",
    credits,
    mode,
    level,
    score: row.score,
    date: row.date ?? null,
    sources: row.sources ?? [],
  };
}

export function clockScores(
  store,
  { mode = "", credits = "", level = 0, offset = 0 },
) {
  check(
    ["", "fixed", "earn"].includes(mode) &&
      ["", "artist", "title", "both"].includes(credits) &&
      [0, 1, 3, 5].includes(level) &&
      Number.isSafeInteger(offset) &&
      offset >= 0,
    "Check the high score filters.",
  );
  const rows = store
    .read("clock-records", [])
    .map(scoreRow)
    .filter(
      (r) =>
        (!mode || mode === r.mode) &&
        (!credits || credits === r.credits) &&
        (!level || level === r.level),
    )
    .sort((a, b) => b.score - a.score || (b.date ?? 0) - (a.date ?? 0));
  let rank = 0;
  const page = [];
  for (let i = 0; i < Math.min(rows.length, offset + 20); i++) {
    if (i === 0 || rows[i].score !== rows[i - 1].score) rank = i + 1;
    if (i >= offset) page.push({ ...rows[i], rank });
  }
  return { rows: page, total: rows.length };
}
