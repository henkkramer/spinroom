import { useState, useEffect, type ReactNode } from "react";
import {
  ChartColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Headphones,
  ListMusic,
  Disc3,
  CalendarDays,
  Library,
  SlidersHorizontal,
  Search,
} from "lucide-react";
import { api, message } from "./api";
import "./admin-pages.css";

// This order is the navigation contract. Flags are a cross-page inbox.
// Keep the original matches URL as a bookmark to the recording editor.
export const adminPages = [
  [
    "selection",
    "Game selection",
    "Choose what goes into play",
    "Pick from your enabled packs and synced playlists. Saved matches and years stay in the library.",
    SlidersHorizontal,
  ],
  [
    "playlists",
    "Playlists",
    "Roon playlists",
    "Import and refresh songs from your Roon server. Disabled lists keep their saved tracks.",
    ListMusic,
  ],
  [
    "packs",
    "Packs",
    "Your packs",
    "Refresh the Hitster catalogue, then choose the editions you own.",
    Library,
  ],
  [
    "recordings",
    "Recordings",
    "Match cards",
    "Match cards to Roon recordings. Listen to a suggestion or choose a different song.",
    Headphones,
  ],
  [
    "albums",
    "Albums",
    "Album lookup",
    "Fill gaps in synced playlists using Roon album credits. Review reissues before approving dates.",
    Disc3,
  ],
  [
    "years",
    "Card years",
    "Card years",
    "Review release years independently of your Roon recordings.",
    CalendarDays,
  ],
] as const;
export type AdminPage = (typeof adminPages)[number][0] | "flags" | "analytics";
export const pageDetails = (page: AdminPage) =>
  page === "analytics"
    ? ([
        "analytics",
        "Analytics",
        "Room analytics",
        "Game and music time across your rooms. Only the Home owner can see these totals.",
        ChartColumn,
      ] as const)
    : (adminPages.find(([key]) => page === key) ??
      ([
        "flags",
        "Game flags",
        "Game flags",
        "Review disputed years, recordings and pile labels. Resolving a flag leaves game scores alone.",
        Flag,
      ] as const));
export function initialPage(analytics = false): AdminPage {
  const params = new URLSearchParams(location.search);
  if (analytics && params.has("analytics")) return "analytics";
  return params.has("flags")
    ? "flags"
    : (adminPages.find(([key]) => params.has(key))?.[0] ?? "recordings");
}
export function AdminNav({
  page,
  go,
  count,
  analytics,
  device,
}: {
  page: AdminPage;
  go: (p: AdminPage) => void;
  count: number;
  analytics?: boolean;
  device?: boolean;
}) {
  return (
    <div
      role="navigation"
      className="adminNav"
      aria-label="Library pages"
      data-device={!!device}
      data-analytics={!!analytics}
    >
      {adminPages.map(([id, label, , , Icon], i) =>
        device && id !== "recordings" && id !== "selection" ? null : (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-current={page === id ? "page" : undefined}
            aria-pressed={page === id}
            onClick={() => go(id)}
          >
            <span>
              <Icon size={18} />
              {!device && <small aria-hidden>0{i + 1}</small>}
            </span>
            {id === "selection" ? "Selection" : label}
          </button>
        ),
      )}
      {analytics && !device && (
        <button
          type="button"
          className="adminAnalytics"
          aria-pressed={page === "analytics"}
          aria-current={page === "analytics" ? "page" : undefined}
          onClick={() => go("analytics")}
        >
          <ChartColumn size={18} /> Analytics
        </button>
      )}
      {!device && (
        <button
          className="adminFlags"
          aria-pressed={page === "flags"}
          onClick={() => go("flags")}
        >
          <Flag size={16} />
          Game flags <b>{count}</b>
        </button>
      )}
    </div>
  );
}

export function usePages<T>(rows: T[], key: string, size = 18) {
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [key]);
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    index = Math.min(offset, pages - 1);
  return {
    visible: rows.slice(index * size, (index + 1) * size),
    pager: pages > 1 && (
      <div className="adminPager">
        <button
          className="soft"
          type="button"
          disabled={!index}
          aria-label="Previous page"
          onClick={() => setOffset(index - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <span aria-live="polite">
          {index + 1} / {pages} · {rows.length} results
        </span>
        <button
          className="soft"
          type="button"
          disabled={index + 1 >= pages}
          aria-label="Next page"
          onClick={() => setOffset(index + 1)}
        >
          <ChevronRight size={17} />
        </button>
      </div>
    ),
  };
}
export function Filters({
  tabs,
  active,
  choose,
  query,
  search,
  label,
}: {
  tabs: string[];
  active: string;
  choose: (s: string) => void;
  query: string;
  search: (s: string) => void;
  label: string;
}) {
  return (
    <div className="adminFilters">
      <label className="packSearch">
        <Search size={17} />
        <input
          aria-label={label}
          placeholder={label}
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div role="group" aria-label={label + " filters"}>
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab}
            aria-pressed={active === tab}
            onClick={() => choose(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
    </div>
  );
}

type Source = {
  name: string;
  kind: "pack" | "playlist";
  token: string;
  selected: boolean;
  linked: number;
  total: number;
};
type Sources = { options: Source[]; version: string; custom: boolean };
export function GameSelection({
  active = true,
  external = false,
  refresh,
  empty,
}: {
  active?: boolean;
  external?: boolean;
  refresh?: number;
  empty?: ReactNode;
}) {
  const [data, setData] = useState<Sources>(),
    [draft, edit] = useState<string[]>(),
    [stale, conflict] = useState(false);
  const [tab, choose] = useState("All"),
    [query, search] = useState(""),
    [busy, setBusy] = useState(false);
  const [error, warn] = useState(""),
    [notice, notify] = useState("");
  useEffect(() => {
    if (!active || busy) return;
    let here = true;
    api<Sources>("game-sources")
      .then((next) => {
        if (!here) return;
        if (draft && next.version !== data?.version) conflict(true);
        else if (!draft) setData(next);
      })
      .catch((e) => {
        if (here) warn(message(e));
      });
    return () => {
      here = false;
    };
  }, [active, refresh, busy, !!draft]);
  const options = data?.options ?? [],
    chosen = new Set(
      draft ?? options.filter((x) => x.selected).map((x) => x.token),
    );
  const rows = options.filter(
    (x) =>
      (tab === "All" ||
        (tab === "Selected" && chosen.has(x.token)) ||
        tab === (x.kind === "pack" ? "Packs" : "Playlists")) &&
      x.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const { visible, pager } = usePages(rows, tab + query);
  function reset() {
    edit(undefined);
    conflict(false);
    notify("");
    warn("");
  }
  async function save(tokens: string[] | null) {
    setBusy(true);
    warn("");
    notify("");
    try {
      const next = await api<Sources>("game-sources-save", {
        version: data?.version,
        tokens,
      });
      reset();
      setData(next);
      notify(tokens ? "Game selection saved." : "Following library defaults.");
    } catch (e) {
      warn(message(e));
    } finally {
      setBusy(false);
    }
  }
  const picked = options.filter((x) => chosen.has(x.token)),
    packs = picked.filter((x) => x.kind === "pack").length;
  return (
    <section className="sourcePicker">
      <div className="adminSummary">
        <div>
          <strong>
            {packs} {packs === 1 ? "pack" : "packs"} · {picked.length - packs}{" "}
            {picked.length - packs === 1 ? "playlist" : "playlists"}
          </strong>
          <p>
            {external
              ? "Only this invitation. Your choices expire with the room."
              : draft || data?.custom
                ? "Custom selection · Applies to draws, starters and scanned cards."
                : "Following library defaults · Printed cards stay open."}
          </p>
        </div>
        <button
          type="button"
          className="primary"
          disabled={!draft || !chosen.size || busy || stale}
          onClick={() => save([...chosen])}
        >
          <Check size={18} />
          Save selection
        </button>
      </div>
      {error && (
        <p className="adminError" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!data && !error ? (
        <p>Loading available sources…</p>
      ) : !options.length ? (
        (empty ?? (
          <p>
            No synced sources are available. Ask the owner to sync a pack or
            playlist.
          </p>
        ))
      ) : (
        <>
          <div className="adminChanges">
            {draft && (
              <button
                type="button"
                className="textBtn"
                disabled={busy}
                onClick={reset}
              >
                Discard changes
              </button>
            )}
            {!external && data?.custom && !draft && (
              <button
                type="button"
                className="textBtn"
                disabled={busy}
                onClick={() => save(null)}
              >
                Follow library defaults
              </button>
            )}
            {stale ? (
              <span role="alert">
                Available sources changed. Discard changes to refresh.
              </span>
            ) : !chosen.size ? (
              <span>Choose at least one source.</span>
            ) : (
              draft && <span>Unsaved changes</span>
            )}
          </div>
          <Filters
            {...{ query, search, choose }}
            active={tab}
            label="Find a pack or playlist"
            tabs={["All", "Packs", "Playlists", "Selected"]}
          />
          {rows.length > 1 && (
            <div className="adminChanges">
              {[true, false].map((on) => (
                <button
                  type="button"
                  className="textBtn"
                  key={String(on)}
                  disabled={busy || stale}
                  onClick={() => {
                    for (const x of rows)
                      if (on) chosen.add(x.token);
                      else chosen.delete(x.token);
                    edit([...chosen]);
                    notify("");
                    warn("");
                  }}
                >
                  {on ? "Select" : "Clear"} filtered ({rows.length})
                </button>
              ))}
            </div>
          )}
          {!visible.length && <p>No sources match these filters.</p>}
          <div className="packGrid">
            {visible.map((x) => {
              const on = chosen.has(x.token);
              return (
                <label
                  key={x.token}
                  className={"packOption" + (on ? " enabled" : "")}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={busy || stale}
                    aria-label={x.name}
                    onChange={() => {
                      if (on) chosen.delete(x.token);
                      else chosen.add(x.token);
                      edit([...chosen]);
                      notify("");
                      warn("");
                    }}
                  />
                  <span>
                    <small>
                      {x.kind === "pack" ? "Hitster pack" : "Roon playlist"}
                    </small>
                    <strong>{x.name}</strong>
                    <small>
                      {x.linked} of {x.total} linked
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          {pager}
        </>
      )}
    </section>
  );
}

const kinds = { year: "Year", song: "Song", held: "Set aside", pile: "Pile" };
type Issue = {
  id: string;
  key: string;
  kind: keyof typeof kinds;
  stamp: string;
  title?: string;
  artist?: string;
  note: string;
  year?: number;
  at?: number;
};
type Review = { flags: Issue[] };
export function useFlags(active: boolean, version?: number) {
  const [flags, update] = useState<Issue[]>([]),
    [error, warn] = useState(""),
    [rev, reload] = useState(0);
  useEffect(() => {
    if (!active) return;
    let here = true;
    api<Review>("review-flags")
      .then((r) => {
        if (here) {
          update(r.flags);
          warn("");
        }
      })
      .catch((e) => {
        if (here) warn(message(e));
      });
    return () => {
      here = false;
    };
  }, [active, version, rev]);
  async function resolve({ id, stamp }: Issue) {
    try {
      const next = await api<Review>("resolve-flag", { id, stamp });
      update(next.flags);
      warn("");
    } catch (e) {
      warn(message(e));
    } finally {
      reload((x) => x + 1);
    }
  }
  return { flags, error, resolve, reload: () => reload((x) => x + 1) };
}
export function FlagInbox({
  review,
  rows,
  open,
}: {
  review: ReturnType<typeof useFlags>;
  rows: {
    key: string;
    number: number;
    deck: string;
    date?: { year: number };
  }[];
  open: (key: string, year: boolean) => void;
}) {
  const [tab, choose] = useState("All"),
    [query, search] = useState("");
  const cards = new Map(rows.map((r) => [r.key, r]));
  const filtered = review.flags.filter(
    (x) =>
      (tab === "All" || tab === kinds[x.kind]) &&
      [
        x.key,
        x.title,
        x.artist,
        x.note,
        x.year,
        cards.get(x.key)?.deck,
        cards.get(x.key)?.number,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const { visible, pager } = usePages(filtered, tab + query, 12);
  return (
    <>
      <Filters
        {...{ query, search, choose }}
        active={tab}
        label="Find a game flag"
        tabs={["All", ...Object.values(kinds)]}
      />
      {review.error && <p role="alert">{review.error}</p>}
      {!visible.length && (
        <p>
          {review.flags.length ? "No matching flags." : "No open game flags."}
        </p>
      )}
      {visible.map((x) => {
        const row = cards.get(x.key);
        return (
          <article className="adminRow" key={x.id}>
            <div>
              <small>
                {kinds[x.kind]} · {row ? row.deck + " " + row.number : x.key}
                {x.at && " · " + new Date(x.at).toLocaleDateString()}
              </small>
              <strong>
                {[x.title, x.artist].filter(Boolean).join(" · ") ||
                  "Check card"}
              </strong>
              <p>
                {x.note}
                {x.year ? " · " + x.year : ""}
                {x.kind === "year" &&
                  row?.date &&
                  " · Library " + row.date.year}
              </p>
              {!row && <p>Enable the original source to review this card.</p>}
              {x.kind === "pile" && (
                <p>Confirm the printed pile in Timeline’s table tools.</p>
              )}
            </div>
            <div>
              {row && x.kind !== "pile" && (
                <button
                  className="soft"
                  onClick={() => open(x.key, x.kind === "year")}
                >
                  {x.kind === "year" ? "Review year" : "Review song"}
                </button>
              )}
              <button className="soft" onClick={() => review.resolve(x)}>
                {x.kind === "held" ? "Return to play" : "Resolve"}
              </button>
            </div>
          </article>
        );
      })}
      {pager}
    </>
  );
}
