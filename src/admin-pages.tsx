import { useState, useEffect, useRef, type ReactNode } from "react";
import { useDraft, useEdits, Bulk, SaveBar, same } from "./admin-drafts";
import {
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
import { api, message, cardName } from "./api";
import "./admin-pages.css";

// This order is the navigation contract. Flags are a cross-page inbox.
// Keep the original matches URL as a bookmark to the recording editor.
export const adminPages = [
  [
    "selection",
    "Game selection",
    "Songs for this game",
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
    "Recordings",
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
export type AdminPage = (typeof adminPages)[number][0] | "flags";
export const pageDetails = (page: AdminPage) =>
  adminPages.find(([key]) => page === key) ??
  ([
    "flags",
    "Game flags",
    "Game flags",
    "Review disputed years, recordings and pile labels. A last-turn year correction can change the score.",
    Flag,
  ] as const);
export function initialPage(): AdminPage {
  const params = new URLSearchParams(location.search);
  return params.has("flags")
    ? "flags"
    : (adminPages.find(([key]) => params.has(key))?.[0] ?? "recordings");
}
export function AdminNav({
  page,
  go,
  count,
  device,
}: {
  page: AdminPage;
  go: (p: AdminPage) => void;
  count: number;
  device?: boolean;
}) {
  const { pending } = useEdits();
  const [expanded, toggle] = useState(false);
  return (
    <div
      data-expanded={expanded}
      role="navigation"
      className="adminNav"
      aria-label="Library pages"
      data-device={!!device}
    >
      <button
        className="pageChooser"
        aria-label="Choose library page"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        {pageDetails(page)[1]}
        {pending.length > 0 && " · " + pending.length + " unsaved"}{" "}
        <span aria-hidden>▾</span>
      </button>
      {adminPages.map(([id, label, , , Icon], i) =>
        device && id !== "recordings" && id !== "selection" ? null : (
          <button
            key={id}
            type="button"
            aria-label={label}
            data-dirty={pending.includes(id)}
            aria-description={
              pending.includes(id) ? "Unsaved changes" : undefined
            }
            aria-current={page === id ? "page" : undefined}
            aria-pressed={page === id}
            onClick={() => {
              go(id);
              toggle(false);
            }}
          >
            <span>
              <Icon size={18} />
              {!device && <small aria-hidden>0{i + 1}</small>}
            </span>
            {id === "selection" ? "Selection" : label}
          </button>
        ),
      )}
      {!device && (
        <button
          className="adminFlags"
          aria-label={"Game flags " + count}
          aria-pressed={page === "flags"}
          onClick={() => {
            go("flags");
            toggle(false);
          }}
        >
          <Flag size={16} />
          <span className="flagWord">Game</span> Flags <b>{count}</b>
        </button>
      )}
    </div>
  );
}

export function ResultHeading({
  start,
  count,
  size,
  change,
}: {
  start: number;
  count: number;
  size: number;
  change: number;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (change && ref.current) {
      ref.current.focus({ preventScroll: true });
      ref.current.scrollIntoView({ block: "start" });
    }
  }, [change]);
  return (
    <h2 className="resultStart" aria-live="polite" tabIndex={-1} ref={ref}>
      {count
        ? "Showing " +
          (start + 1) +
          "–" +
          Math.min(count, start + size) +
          " of " +
          count
        : "No results"}
    </h2>
  );
}
export function usePages<T>(rows: T[], key: string, size = 18) {
  const [offset, setOffset] = useState(0),
    [change, step] = useState(0);
  function turn(n: number) {
    setOffset(n);
    step((i) => i + 1);
  }
  useEffect(() => setOffset(0), [key]);
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    index = Math.min(offset, pages - 1);
  return {
    heading: (
      <ResultHeading
        start={index * size}
        size={size}
        count={rows.length}
        change={change}
      />
    ),
    visible: rows.slice(index * size, (index + 1) * size),
    pager: pages > 1 && (
      <div className="adminPager">
        <button
          className="soft"
          type="button"
          disabled={!index}
          aria-label="Previous page"
          onClick={() => turn(index - 1)}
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
          onClick={() => turn(index + 1)}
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
  ref: string;
  selected: boolean;
  linked: number;
  total: number;
};
type Mode = "packs" | "playlists" | "both";
type Count = {
  ready: number;
  requireYear: boolean;
  missing?: number;
  unlinked?: number;
  held?: number;
};
export type Sources = Count & {
  options: Source[];
  version: string;
  custom: boolean;
  mode?: Mode;
};
const refs = (data?: Sources) =>
  data?.options.filter((x) => x.selected).map((x) => x.ref) ?? [];
type Choice = { custom: boolean; mode?: Mode; chosen: string[] };
export function GameSelection({
  active = true,
  external = false,
  refresh,
  empty,
  until,
  go,
  device = false,
  target,
  scans = true,
}: {
  active?: boolean;
  scans?: boolean;
  target?: string;
  external?: boolean;
  refresh?: number;
  empty?: ReactNode;
  until?: number;
  go?: (p: AdminPage) => void;
  device?: boolean;
}) {
  const [data, setData] = useState<Sources>(),
    [draft, edit] = useState<Choice>(),
    [preview, estimate] = useState<Count>();
  const [tab, choose] = useState("All"),
    [query, search] = useState(""),
    [busy, setBusy] = useState(false);
  const [error, warn] = useState(""),
    [notice, notify] = useState(""),
    [retry, reload] = useState(0);
  const owner = !external && !device;
  useEffect(() => {
    if (active && target) {
      search(target);
      choose("Playlists");
      notify(
        "Choose individually to include this playlist, or change the library default.",
      );
    }
  }, [target, active]);
  const options = data?.options ?? [],
    saved = refs(data);
  const custom = draft?.custom ?? data?.custom ?? false,
    mode = draft?.mode ?? data?.mode;
  const chosen = new Set(draft?.chosen ?? saved);
  const picked = options.filter((x) => chosen.has(x.ref));
  const dirty =
    !!draft &&
    !!data &&
    (custom !== data.custom ||
      (custom ? !same(saved, draft.chosen) : mode !== data.mode));
  const packs = picked.filter((x) => x.kind === "pack").length;
  const rows = options.filter(
    (x) =>
      (tab === "All" ||
        (tab === "In play" && chosen.has(x.ref)) ||
        tab === (x.kind === "pack" ? "Packs" : "Playlists")) &&
      x.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const { visible, pager, heading } = usePages(rows, tab + query);
  function reset() {
    edit(undefined);
    estimate(undefined);
    notify("");
    warn("");
  }
  function change(next: Choice) {
    reset();
    if (
      next.custom !== data?.custom ||
      (next.custom ? !same(next.chosen, saved) : next.mode !== data?.mode)
    )
      edit(next);
  }
  function defaults(m?: Mode) {
    change({
      custom: false,
      mode: m,
      chosen: options
        .filter((x) => m === "both" || m === x.kind + "s")
        .map((x) => x.ref),
    });
  }
  function select(chosen: string[]) {
    change({ custom: true, chosen, mode: data?.mode });
  }
  function accept(next: Sources) {
    if (dirty && draft && next.version !== data?.version) {
      const keep = new Set(next.options.map((o) => o.ref));
      const lost = picked.filter((o) => !keep.has(o.ref)).map((o) => o.name);
      edit({
        ...draft,
        chosen: custom
          ? draft.chosen.filter((r) => keep.has(r))
          : next.options
              .filter((x) => mode === "both" || mode === x.kind + "s")
              .map((x) => x.ref),
      });
      notify(
        lost.length
          ? "No longer available · " + lost.join(", ")
          : "Sources changed. Review your choices before saving.",
      );
    }
    setData(next);
  }
  useEffect(() => {
    if (!active || busy) return;
    let here = true;
    api<Sources>("game-sources")
      .then((next) => {
        if (here) accept(next);
      })
      .catch((e) => {
        if (here) warn(message(e));
      });
    return () => {
      here = false;
    };
  }, [active, refresh, busy, retry]);
  const payload = {
    version: data?.version,
    tokens: custom ? picked.map((x) => x.token) : null,
    mode: owner && !custom ? mode : undefined,
  };
  const key = JSON.stringify(payload);
  useEffect(() => {
    estimate(undefined);
    if (!active || !dirty || busy) return;
    let here = true;
    const t = setTimeout(
      () =>
        api<Count>("game-sources", { preview: payload })
          .then((count) => {
            if (here) estimate(count);
          })
          .catch((e) => {
            if (here) warn(message(e));
          }),
      180,
    );
    return () => {
      here = false;
      clearTimeout(t);
    };
  }, [key, active, dirty, refresh, busy]);
  async function save() {
    if (!dirty) return true;
    if (busy || (custom && !picked.length)) return false;
    setBusy(true);
    warn("");
    try {
      const next = await api<Sources>("game-sources-save", payload);
      reset();
      setData(next);
      notify("Selection saved.");
      return true;
    } catch (e) {
      warn(message(e));
      reload((n) => n + 1);
      return false;
    } finally {
      setBusy(false);
    }
  }
  useDraft("selection", dirty, save, reset);
  const stats = dirty ? preview : data;
  const individual = custom;
  return (
    <section className="sourcePicker">
      {error && (
        <p role="alert" className="adminError">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!data ? (
        !error && <p>Loading available sources…</p>
      ) : (
        <>
          <div className="poolBox">
            <div className="poolFacts">
              <strong aria-live="polite">
                {data.ready}
                {dirty && " → " + (stats?.ready ?? "…")} ready
              </strong>{" "}
              ·{" "}
              {external
                ? "Invited room" +
                  (until
                    ? " · Expires " + new Date(until).toLocaleString()
                    : " · Until this invitation ends")
                : device
                  ? "This device"
                  : "Home"}{" "}
              · {packs} {packs === 1 ? "pack" : "packs"} ·{" "}
              {picked.length - packs}{" "}
              {picked.length - packs === 1 ? "playlist" : "playlists"}
              {data.requireYear && " · Year required"}
            </div>
            {external && !custom && (
              <div className="modeChoice">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => select([...chosen])}
                >
                  Choose individually
                </button>
              </div>
            )}
            {!external && (
              <div className="modeChoice">
                <div role="group" aria-label="Draw rule">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={!custom}
                    onClick={() => defaults(data.mode)}
                  >
                    Use library defaults
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={custom}
                    onClick={() => select([...chosen])}
                  >
                    Choose individually
                  </button>
                </div>
                {!custom && owner ? (
                  <div role="group" aria-label="Library defaults">
                    {(["packs", "playlists", "both"] as const).map((m) => (
                      <button
                        type="button"
                        key={m}
                        disabled={busy}
                        aria-pressed={mode === m}
                        onClick={() => defaults(m)}
                      >
                        {m[0].toUpperCase() + m.slice(1)}
                      </button>
                    ))}
                  </div>
                ) : (
                  <small>Library defaults · {data.mode}</small>
                )}
              </div>
            )}
            <p>
              {external && !scans ? "Guest QR scans are off. " : ""}
              {custom
                ? packs
                  ? "QR scans only from the chosen packs."
                  : "Playlist draws only. Pack QR scans are off."
                : "Any printed pack can be scanned."}{" "}
              {external
                ? "Choices apply only to this invitation."
                : custom
                  ? "Only checked sources enter this room’s draws."
                  : owner
                    ? "New enabled sources follow this default."
                    : "Edit defaults in Home."}
            </p>
            {owner && go && stats && (
              <div className="reasonLinks">
                {!!stats.unlinked && (
                  <button className="textBtn" onClick={() => go("recordings")}>
                    {stats.unlinked} need recordings
                  </button>
                )}
                {!!stats.missing && (
                  <button className="textBtn" onClick={() => go("years")}>
                    {stats.missing} missing years
                  </button>
                )}
                {!!stats.held && (
                  <button className="textBtn" onClick={() => go("flags")}>
                    {stats.held} set aside
                  </button>
                )}
              </div>
            )}
          </div>
          {(!options.length || (owner && stats?.ready === 0)) && empty}
          {!options.length && !empty && (
            <p>
              No synced sources are available. Ask the owner to prepare a pack
              or playlist.
            </p>
          )}
          {!!options.length && (
            <>
              <Filters
                {...{ query, search, choose }}
                active={tab}
                label="Find a pack or playlist"
                tabs={["All", "Packs", "Playlists", "In play"]}
              />
              {individual && (
                <Bulk
                  total={rows.length}
                  size={18}
                  disabled={busy}
                  change={(on) => {
                    for (const r of rows)
                      on ? chosen.add(r.ref) : chosen.delete(r.ref);
                    select([...chosen]);
                  }}
                />
              )}
              {!visible.length && <p>No sources match these filters.</p>}
              {heading}
              <div className="packGrid">
                {visible.map((x) => {
                  const on = chosen.has(x.ref);
                  return (
                    <label
                      key={x.ref}
                      className={"packOption" + (on ? " enabled" : "")}
                    >
                      {individual && (
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={busy}
                          aria-label={x.name}
                          onChange={() => {
                            on ? chosen.delete(x.ref) : chosen.add(x.ref);
                            select([...chosen]);
                          }}
                        />
                      )}
                      <span>
                        <small>
                          {x.kind === "pack" ? "Hitster pack" : "Roon playlist"}{" "}
                          · {on ? "In play" : "Excluded"}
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
          {(!!options.length || dirty) && (
            <SaveBar
              saved={saved.length}
              total={picked.length}
              label="Save selection"
              {...{ busy, dirty, save }}
              discard={reset}
              disabled={custom && !picked.length}
            >
              {custom && !picked.length
                ? " · Pick a source"
                : dirty
                  ? " · " + (preview?.ready ?? "…") + " ready"
                  : ""}
            </SaveBar>
          )}
        </>
      )}
    </section>
  );
}

const kinds = { year: "Year", song: "Song", held: "Set aside", pile: "Pile" };
export type Issue = {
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
  const [last, remember] = useState<Issue>();
  async function resolve(
    issue: Issue,
    action: "dismiss" | "undo" | "repair" = "dismiss",
  ) {
    const { id, stamp } = issue;
    try {
      const next = await api<Review>(
        "resolve-flag",
        action === "undo" ? { undo: id, stamp } : { id, stamp },
      );
      if (action === "undo") remember(undefined);
      else if (action === "dismiss" && issue.kind !== "held") remember(issue);
      update(next.flags);
      warn("");
      return true;
    } catch (e) {
      warn(message(e));
      return false;
    } finally {
      reload((x) => x + 1);
    }
  }
  return { flags, error, resolve, last, reload: () => reload((x) => x + 1) };
}
type Reference = {
  key: string;
  number: number;
  deck: string;
  lists?: string[];
  date?: { year: number };
  target?: { title: string; artist: string };
  source?: { title: string; artist: string };
};
export function origins(row: Reference, decks: { id: string; name: string }[]) {
  const names = (row.lists ?? [row.deck]).map(
    (id) => decks.find((d) => d.id === id)?.name ?? id,
  );
  return (
    names.slice(0, 3).join(", ") +
    (names.length > 3 ? " +" + (names.length - 3) : "")
  );
}
export function FlagInbox({
  review,
  rows,
  open,
  decks,
  piles,
  round,
}: {
  review: ReturnType<typeof useFlags>;
  rows: Reference[];
  decks: { id: string; name: string }[];
  piles?: string[];
  round?: string;
  open: (issue: Issue) => void;
}) {
  const [tab, choose] = useState("All"),
    [query, search] = useState(""),
    [error, warn] = useState("");
  const cards = new Map(rows.map((r) => [r.key, r]));
  const filtered = review.flags.filter((x) => {
    const r = cards.get(x.key);
    return (
      (tab === "All" || tab === kinds[x.kind]) &&
      [
        x.key,
        x.title,
        x.artist,
        x.note,
        x.year,
        r?.source?.title,
        r?.target?.title,
        r?.source?.artist,
        r?.target?.artist,
        r && cardName(r),
        r && origins(r, decks),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  const { visible, pager, heading } = usePages(filtered, tab + query, 12);
  const undo = review.last;
  return (
    <>
      <Filters
        {...{ query, search, choose }}
        active={tab}
        label="Find a game flag"
        tabs={["All", ...Object.values(kinds)]}
      />
      {(review.error || error) && <p role="alert">{review.error || error}</p>}
      {undo && (
        <div className="taskLine" role="status">
          Dismissed · {undo.title || kinds[undo.kind]}
          <button
            className="textBtn"
            onClick={() => review.resolve(undo, "undo")}
          >
            Undo
          </button>
        </div>
      )}
      {!visible.length && (
        <p>
          {review.flags.length ? "No matching flags." : "No open game flags."}
        </p>
      )}
      {heading}
      {visible.map((x) => {
        const row = cards.get(x.key),
          song = row?.source ?? row?.target;
        return (
          <article className="adminRow" key={x.id} data-issue={x.id}>
            <div>
              <strong>
                {[x.title || song?.title, x.artist || song?.artist]
                  .filter(Boolean)
                  .join(" · ") || "Check card"}
              </strong>
              <small>
                {kinds[x.kind]} ·{" "}
                {row ? cardName(row) + " · " + origins(row, decks) : x.key}
                {x.at && " · " + new Date(x.at).toLocaleDateString()}
              </small>
              <p>
                {x.note}
                {x.year ? " · " + x.year : ""}
                {x.kind === "year" &&
                  row?.date &&
                  " · Library " + row.date.year}
              </p>
              {!row && <p>Enable the original source to review this card.</p>}
              {x.kind === "held" && (
                <p>Return to play makes this recording eligible again.</p>
              )}
              {x.kind === "pile" && (!piles || !row) && (
                <p>Enable Timeline piles to check this label.</p>
              )}
            </div>
            <div>
              {row && x.kind !== "pile" && (
                <button className="soft" onClick={() => open(x)}>
                  {x.kind === "year" ? "Review year" : "Review song"}
                </button>
              )}
              {row && x.kind === "pile" && piles && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const pile = new FormData(e.currentTarget).get("pile");
                    try {
                      await api("table-tool", {
                        op: "label",
                        key: x.key,
                        pile,
                        round,
                        stamp: x.stamp,
                      });
                      warn("");
                      review.reload();
                    } catch (e) {
                      warn(message(e));
                    }
                  }}
                >
                  <select
                    required
                    aria-label={"Printed pile for " + cardName(row)}
                    name="pile"
                  >
                    <option value="">Printed pile</option>
                    {[...new Set([...piles, "Vinyl"])].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  <button className="soft">Save &amp; resolve</button>
                </form>
              )}
              <button className="textBtn" onClick={() => review.resolve(x)}>
                {x.kind === "held"
                  ? "Return to play"
                  : "Dismiss without changes"}
              </button>
            </div>
          </article>
        );
      })}
      {pager}
    </>
  );
}
