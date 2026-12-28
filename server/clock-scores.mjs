import { createHash } from "node:crypto";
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
      [0, 1, 3, 5, 8].includes(level) &&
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

// A run's starting pool can be much larger than the songs actually heard.
// Compare the enabled IDs without retaining IDs or exposing them to a TV.
export function clockSelection(library, rules, device, pool) {
  const { mode, enabled } = library.playlists.saved;
  const decks = (
    pool?.packs ?? (mode === "playlists" ? [] : library.decks.map((d) => d.id))
  )
    .slice()
    .sort();
  const lists = (pool?.lists ?? (mode === "packs" ? [] : enabled))
    .slice()
    .sort();
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        device,
        rules.clockMode,
        rules.clockMode === "earn" ? rules.bonus : rules.minutes,
        rules.credits,
        decks,
        lists,
      ]),
    )
    .digest("hex");
  return { key, decks: decks.length, lists: lists.length };
}

const zone = process.env.SPINROOM_TIME_ZONE || undefined;
const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone });
const hour = new Intl.DateTimeFormat("en-GB", {
  timeZone: zone,
  hour: "2-digit",
  minute: "2-digit",
});
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: zone,
  day: "numeric",
  month: "short",
});
export const clockDay = (now = Date.now()) => day.format(now);

export function clockCharts(store, selection, today, finished) {
  const rows = store
    .read("clock-records", [])
    .filter((r) => r.selection === selection.key && r.date != null)
    .sort((a, b) => b.score - a.score || b.date - a.date);
  function leaders(list, daily) {
    let rank = 0;
    return list.slice(0, 3).map((row, i) => {
      if (!i || list[i - 1].score !== row.score) rank = i + 1;
      return {
        rank,
        team: row.team,
        score: row.score,
        label: daily
          ? hour.format(row.date)
          : clockDay(row.date) === today
            ? "Today"
            : date.format(row.date),
        current: row.date === finished,
      };
    });
  }
  return {
    decks: selection.decks,
    lists: selection.lists,
    today: leaders(
      rows.filter((row) => clockDay(row.date) === today),
      true,
    ),
    allTime: leaders(rows, false),
  };
}
