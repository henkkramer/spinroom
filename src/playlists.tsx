import { usePages, Filters } from "./admin-pages";
import { useEffect, useRef, useState } from "react";
import { Bulk, SaveBar, reconcile, same, useDraft } from "./admin-drafts";
import { Check, ListMusic, RefreshCw, Search } from "lucide-react";
import { api, message, type Track } from "./api";
import { ErrorNote } from "./dialogs";

type Mode = "packs" | "playlists" | "both";
type Option = {
  inPlay: boolean;
  id: string;
  name: string;
  detail?: string;
  count?: number;
  synced?: number;
  skipped?: number;
  unavailable?: boolean;
};
type Selection = {
  enabled: string[];
  mode: Mode;
  version: number;
  options: Option[];
  online: boolean;
  loaded: boolean;
  syncing: boolean;
  ambiguous: number;
};
export type LibraryJob = {
  id: string;
  scope: string;
  deck: string;
  phase?: string;
  albumList?: string;
  albumMissing?: number;
  albumRows?: number;
  albumTotal?: number;
  running: boolean;
  paused: boolean;
  online?: boolean;
  apple?: boolean;
  appleFound?: number;
  provider?: string;
  done: number;
  total: number;
  waiting: string;
  problem?: string;
  failed?: number;
  read?: number;
  position?: number;
  entries?: number;
  listName?: string;
  saved?: number;
  found?: number;
  skipped?: number;
  idleSeconds?: number;
  retrySeconds?: number;
  unresolved?: number;
};
const count = (n: number) => n.toLocaleString("en-US");
function elapsed(s: number) {
  return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s";
}
export function PlaylistProgress({
  run,
  dated,
}: {
  run: LibraryJob;
  dated: number;
}) {
  const years = run.phase === "years";
  const readingAlbums = run.phase === "albums";
  const complete = !run.paused && !run.running;
  const waiting = run.running && !!run.waiting;
  const retry = waiting && run.retrySeconds !== undefined;
  const idle = run.idleSeconds ?? 0;
  const stalled = run.running && !waiting && idle >= 30;
  const saved = run.saved ?? 0;
  const partial = !!run.failed || !!run.unresolved || !!run.problem;
  const title = run.paused
    ? "Sync paused"
    : complete
      ? run.albumList
        ? "Album lookup finished"
        : partial
          ? "Sync finished with gaps"
          : "Sync finished"
      : retry
        ? "Waiting for " + (run.provider || "MusicBrainz")
        : waiting
          ? run.waiting
          : stalled
            ? "No recent progress"
            : readingAlbums
              ? "Reading albums in Roon"
              : run.albumList
                ? "Finding album years"
                : years
                  ? "Looking up missing years"
                  : run.done === run.total
                    ? "Checking saved years"
                    : "Reading playlists";
  const perList = !years && !complete && !!run.entries;
  const value = readingAlbums
    ? (run.albumRows ?? 0)
    : perList
      ? (run.position ?? 0)
      : run.done;
  const max = readingAlbums
    ? (run.albumTotal ?? 0)
    : perList
      ? run.entries!
      : run.total;
  const pct = max ? Math.min(100, Math.floor((value * 100) / max)) : 0;
  const label = run.albumList
    ? "Albums"
    : years
      ? "Year lookups"
      : perList
        ? "Playlist entries"
        : "Playlists";
  const status = run.albumList
    ? run.listName +
      " · " +
      (readingAlbums
        ? count(value) + " album entries read"
        : complete
          ? count(run.found ?? 0) +
            " songs dated · " +
            count(run.albumMissing ?? 0) +
            " still missing"
          : count(run.done) +
            " of " +
            count(run.total) +
            " albums checked · " +
            count(run.found ?? 0) +
            " songs dated")
    : years
      ? count(run.done) +
        " of " +
        count(run.total) +
        " checked · " +
        count(run.found ?? 0) +
        " found"
      : run.listName
        ? "Playlist " +
          (run.done + 1) +
          " of " +
          run.total +
          " · " +
          run.listName
        : run.done -
          (run.failed || 0) +
          " of " +
          run.total +
          " " +
          (run.total === 1 ? "playlist" : "playlists") +
          " saved";
  return (
    <section
      className={
        "syncPanel" +
        (waiting || run.paused || stalled || partial
          ? " caution"
          : complete
            ? " complete"
            : "")
      }
      aria-label="Playlist sync progress"
    >
      <div className="syncHeader">
        <strong role="status">{title}</strong>
        {max > 0 && <b>{pct}%</b>}
      </div>
      <p>{status}</p>
      {max > 0 && (
        <div
          className="libRail"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={value}
        >
          <span style={{ width: pct + "%" }} />
        </div>
      )}
      {perList && (
        <p>
          {count(value)} of {count(max)} entries · {count(run.read || 0)} tracks
          {run.skipped ? " · " + count(run.skipped) + " skipped" : ""}
        </p>
      )}
      {!years && !perList && run.read ? (
        <p>{count(run.read)} tracks read</p>
      ) : null}
      {!run.albumList && (
        <div className="syncCounts">
          <span>
            <strong>{count(saved)}</strong> {saved === 1 ? "card" : "cards"}{" "}
            saved
          </span>
          <span>
            <strong>{count(dated)}</strong> with years
          </span>
        </div>
      )}
      {run.albumList && complete && !!run.albumMissing && (
        <p>
          Check the remaining songs in Review years. Spinroom skips uncertain
          albums.
        </p>
      )}
      {years && run.apple && (
        <p>
          {run.running && !waiting && run.provider
            ? "Checking " + run.provider + " · "
            : ""}
          {count(run.appleFound ?? 0)} found on iTunes
        </p>
      )}
      {run.paused ? (
        <p>
          {run.waiting || "Resume to continue. Completed playlists are saved."}
        </p>
      ) : retry ? (
        <p>
          Songs are saved.{" "}
          {run.retrySeconds
            ? "Retrying in " + elapsed(run.retrySeconds) + "."
            : "Retrying now."}
        </p>
      ) : waiting ? (
        <p>Waiting {elapsed(idle)} · Sync resumes automatically.</p>
      ) : stalled ? (
        <p>
          No update for {elapsed(idle)}. Pause and resume if this continues.
        </p>
      ) : !complete && readingAlbums ? (
        <p>Matching playlist artwork and performers to your Roon albums.</p>
      ) : !complete && !years && run.listName ? (
        <p>Cards appear when the whole playlist has been read.</p>
      ) : years && !complete ? (
        <p>Saved cards are ready. Timeline uses only cards with years.</p>
      ) : null}
      {complete && run.waiting && <p>{run.waiting}</p>}
      {run.problem && <p>{run.problem}</p>}
      {!!run.unresolved && (
        <p>
          {count(run.unresolved)} online lookups failed. Sync again to retry.
        </p>
      )}
    </section>
  );
}

type DateInfo = { year: number; verified?: boolean; review?: boolean };
type Props = {
  active?: boolean;
  rows: { lists?: string[]; date?: DateInfo }[];
  job?: LibraryJob | null;
  reload: () => void;
  review: (list: string) => void;
  lookup: Lookup;
  go: (target: "selection" | "albums" | "playlists", list?: string) => void;
  target?: string;
};
export function useLookup() {
  const [online, setOnline] = useState(false),
    [apple, setApple] = useState(false);
  return { online, apple, setOnline, setApple };
}
type Lookup = ReturnType<typeof useLookup>;
function LookupForm({
  lookup,
  album,
  disabled,
}: {
  lookup: Lookup;
  album?: boolean;
  disabled?: boolean;
}) {
  const { online, setOnline, apple, setApple } = lookup;
  return (
    <div className="lookupOptions">
      <label>
        <input
          type="checkbox"
          checked={online}
          disabled={disabled}
          onChange={(e) => setOnline(e.target.checked)}
        />{" "}
        MusicBrainz
      </label>
      <label>
        <input
          type="checkbox"
          checked={online && apple}
          disabled={disabled || !online}
          onChange={(e) => setApple(e.target.checked)}
        />{" "}
        Apple fallback
      </label>
      <small>
        {online
          ? "Sends " +
            (album ? "album" : "song or album") +
            " title and artist to selected services."
          : "Roon and saved dates only."}
      </small>
    </div>
  );
}
function request(
  lookup: Lookup,
  data: Selection,
  yearsOnly = false,
  albumList?: string,
) {
  const online = lookup.online && data.online;
  return api("playlist-sync", {
    version: data.version,
    yearsOnly,
    albumList,
    online,
    apple: online && lookup.apple,
  });
}
export function JobStrip({
  job,
  reload,
}: {
  job?: LibraryJob | null;
  reload: () => void;
}) {
  const [busy, working] = useState(false),
    [error, warn] = useState("");
  if (!job || (!job.running && !job.paused)) return null;
  const name = job.albumList
    ? "album lookup"
    : job.phase === "years"
      ? "year lookup"
      : job.scope === "playlists"
        ? "playlist sync"
        : job.scope === "sync"
          ? "pack sync"
          : "recording check";
  const source =
    job.listName ||
    job.deck ||
    (job.scope === "playlists" ? "Enabled playlists" : "All enabled packs");
  const progress =
    job.phase === "albums"
      ? [job.albumRows ?? 0, job.albumTotal ?? 0]
      : [job.done, job.total];
  const toggle = async () => {
    working(true);
    warn("");
    try {
      await api(job.paused ? "library-resume" : "library-pause", {
        id: job.id,
      });
    } catch (e) {
      warn(message(e));
    } finally {
      working(false);
      reload();
    }
  };
  return (
    <section className="jobStrip">
      <span role="status">
        {job.paused ? "Paused · " : ""}
        {source} · {progress.join(" / ")}
        {job.entries && job.phase === "tracks"
          ? " · " + job.position + " / " + job.entries + " tracks"
          : ""}
        {job.waiting && " · " + job.waiting}
        {job.online && " · MusicBrainz" + (job.apple ? " + Apple" : "")}
      </span>
      <button type="button" className="soft" disabled={busy} onClick={toggle}>
        {job.paused ? "Resume " : "Pause "}
        {name}
      </button>
      {error && <span role="alert">{error}</span>}
    </section>
  );
}
export function PlaylistPanel({
  job,
  rows,
  reload,
  review,
  active = true,
  lookup,
  go,
  target,
}: Props) {
  const [data, setData] = useState<Selection>(),
    [enabled, setEnabled] = useState<string[]>([]),
    [busy, working] = useState(false);
  const [messageText, notify] = useState(""),
    [error, warn] = useState(""),
    [query, filter] = useState(""),
    [only, showOnly] = useState(false);
  const [sample, preview] = useState<{ id: string; tracks: Track[] }>();
  const run = job?.scope === "playlists" ? job : null;
  const dirty = !!data && !same(data.enabled, enabled);
  const locked = busy || !!job?.running;
  const saved = data?.enabled ?? [];
  const canSave = data?.mode !== "playlists" || enabled.length > 0;
  function accept(next: Selection, preserve = false) {
    const keys = next.options.map((l) => l.id);
    if (preserve && dirty) {
      const removed = data?.options.filter(
        (l) => enabled.includes(l.id) && !keys.includes(l.id),
      );
      if (removed?.length)
        notify(
          "No longer available · " + removed.map((l) => l.name).join(", "),
        );
      setEnabled(reconcile(saved, enabled, next.enabled, keys));
    } else setEnabled(next.enabled);
    setData(next);
  }
  const [rev, refresh] = useState(0);
  const requested = useRef(-1);
  useEffect(() => {
    if (!active) return;
    let live = true;
    async function load() {
      working(true);
      try {
        const current = await api<Selection>("playlists");
        if (!live) return;
        const discover =
          rev !== requested.current && !current.syncing && !job?.running;
        if (discover && !data) accept(current);
        const next = discover
          ? await api<Selection>("playlists", { refresh: true })
          : current;
        if (live) {
          requested.current = rev;
          accept(next, true);
        }
      } catch (e) {
        if (live) warn(message(e));
      } finally {
        if (live) working(false);
      }
    }
    load();
    return () => {
      live = false;
    };
  }, [
    active,
    rev,
    run?.running,
    run?.phase,
    run?.phase === "tracks" ? run.done : 0,
  ]);
  function discard() {
    setEnabled(saved);
    notify("");
    warn("");
  }
  async function submit(action: "save" | "sync" | "years") {
    if (busy || !data || !canSave) return false;
    working(true);
    notify("");
    warn("");
    try {
      let next = data;
      if (dirty) {
        next = await api<Selection>("playlist-save", {
          version: data.version,
          enabled,
        });
        accept(next);
        notify("Playlists saved.");
      }
      if (action !== "save") {
        await request(lookup, next, action === "years");
        notify("");
      }
      return true;
    } catch (e) {
      warn(message(e));
      return false;
    } finally {
      working(false);
      reload();
    }
  }
  useDraft("playlists", dirty, () => submit("save"), discard);
  async function sampleList(id: string) {
    if (sample?.id === id) return preview(undefined);
    working(true);
    warn("");
    try {
      preview({
        id,
        ...(await api<{ tracks: Track[] }>("playlist-preview", { id })),
      });
    } catch (e) {
      warn(message(e));
    } finally {
      working(false);
    }
  }
  const stats = yearStats(rows),
    songs = rows.filter((r) => r.lists),
    dated = songs.filter((r) => r.date).length;
  const visible = (data?.options ?? [])
    .filter(
      (l) =>
        (!only || enabled.includes(l.id)) &&
        l.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const {
    visible: pageRows,
    pager,
    heading,
  } = usePages(visible, JSON.stringify([only, query]), 24);
  return (
    <section className="packPanel listPanel">
      <div className="listSearch">
        <label className="packSearch">
          <Search size={16} />
          <input
            aria-label="Find a playlist"
            placeholder="Find a playlist"
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        <button
          className="soft"
          aria-pressed={only}
          onClick={() => showOnly(!only)}
        >
          {only && <Check size={16} />}Enabled only
        </button>
        <button
          className="textBtn"
          disabled={locked}
          onClick={() => {
            warn("");
            preview(undefined);
            refresh((n) => n + 1);
          }}
        >
          <RefreshCw size={15} />
          Refresh playlist names
        </button>
        <small>
          {saved.length} enabled · {songs.length} unique songs ·{" "}
          {songs.length - dated} missing years
        </small>
      </div>
      {data?.online ? (
        <LookupForm lookup={lookup} disabled={locked} />
      ) : (
        data && (
          <small>Online lookup is off. Sync uses saved years and Roon.</small>
        )
      )}
      <div className="taskLine">
        <button
          className="primary"
          disabled={locked || !enabled.length || enabled.length > 100}
          onClick={() => submit("sync")}
        >
          {dirty ? "Save & sync " : "Sync "}
          {enabled.length} {enabled.length === 1 ? "playlist" : "playlists"}
        </button>
        {(target === "online" || songs.length > dated) && data?.online && (
          <button
            className="soft"
            disabled={locked || dirty || !lookup.online || !songs.length}
            onClick={() => submit("years")}
          >
            Find missing years online
          </button>
        )}
      </div>
      {target === "online" && (
        <p>
          Enable MusicBrainz above to check missing dates across all{" "}
          {saved.length} enabled playlists. This skips track import.
        </p>
      )}
      {active && run && !run.albumList && (
        <details open={run.running} className="runDetails">
          <summary>
            {run.running
              ? "Sync progress"
              : run.paused
                ? "Sync paused"
                : "Last sync"}{" "}
            · {run.done} / {run.total}
            {run.problem ? " · Check issues" : ""}
          </summary>
          <PlaylistProgress run={run} dated={dated} />
        </details>
      )}
      {!canSave && (
        <p role="alert">
          Enable a playlist or change the default in Selection.
        </p>
      )}
      {enabled.length > 100 && <p role="alert">Choose up to 100 playlists.</p>}
      {messageText && <p role="status">{messageText}</p>}
      {!!data?.ambiguous && (
        <p>
          {data.ambiguous} identical playlist names hidden. Rename them in Roon,
          then refresh.
        </p>
      )}
      <ErrorNote text={error} />
      {busy && !data?.loaded && <p>Reading playlists…</p>}
      {data && !visible.length && (
        <p>
          {data.options.length
            ? "No playlists match these filters."
            : "No playlists found. Check your Roon profile and refresh the names."}
        </p>
      )}
      <Bulk
        total={visible.length}
        size={24}
        disabled={locked}
        change={(on) => {
          const ids = new Set(enabled);
          for (const l of visible) on ? ids.add(l.id) : ids.delete(l.id);
          setEnabled([...ids]);
          notify("");
        }}
      />
      {heading}
      <div className="packGrid">
        {pageRows.map((l) => {
          const on = enabled.includes(l.id),
            deck = "Roon/" + l.id,
            s = stats.get(deck);
          const inPlay = l.inPlay && !!l.count;
          return (
            <article className={"listTile" + (on ? " enabled" : "")} key={l.id}>
              <label className={"packOption" + (on ? " enabled" : "")}>
                <input
                  type="checkbox"
                  aria-label={l.name}
                  checked={on}
                  disabled={locked}
                  onChange={() => {
                    notify("");
                    setEnabled(
                      on
                        ? enabled.filter((id) => id !== l.id)
                        : [...enabled, l.id],
                    );
                  }}
                />
                <span>
                  <strong>{l.name}</strong>
                  <small>
                    {on ? "Enabled for sync" : "Sync disabled"}
                    {on !== saved.includes(l.id) ? " (draft)" : ""} ·{" "}
                    {l.synced ? l.count + " synced" : "Not synced yet"}
                    {s ? " · " + s.missing + " missing years" : ""}
                  </small>
                  {l.synced && (
                    <small>
                      {inPlay
                        ? "In this game"
                        : !saved.includes(l.id)
                          ? "Excluded · Enable for sync and save"
                          : !l.count
                            ? "Excluded · No tracks"
                            : "Excluded by Selection"}
                    </small>
                  )}
                  {l.detail && !l.synced && <small>{l.detail}</small>}
                  {!!l.skipped && (
                    <small>{l.skipped} unavailable entries skipped</small>
                  )}
                  {l.unavailable && (
                    <small>Unavailable in this Roon profile</small>
                  )}
                </span>
              </label>
              <div className="listActions">
                {data?.loaded && !l.unavailable && (
                  <button
                    disabled={locked}
                    className="textBtn"
                    aria-expanded={sample?.id === l.id}
                    onClick={() => sampleList(l.id)}
                  >
                    <ListMusic size={15} />
                    {sample?.id === l.id ? "Hide tracks" : "First 5 tracks"}
                  </button>
                )}
                {s && (
                  <button className="textBtn" onClick={() => review(deck)}>
                    Review years
                  </button>
                )}
                {!!s?.missing && (
                  <button
                    className="textBtn"
                    aria-label={"Find by album for " + l.name}
                    onClick={() => go("albums", l.id)}
                  >
                    Find by album
                  </button>
                )}
                {s && !inPlay && (
                  <button
                    className="textBtn"
                    onClick={() => go("selection", l.name)}
                  >
                    Use in this game
                  </button>
                )}
              </div>
              {sample?.id === l.id &&
                (sample.tracks.length ? (
                  <ol>
                    {sample.tracks.map((t, i) => (
                      <li key={i}>
                        {t.title} · {t.artist}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>No tracks on the first page.</p>
                ))}
            </article>
          );
        })}
      </div>
      {pager}
      <details className="syncHelp">
        <summary>How sync works</summary>Refresh reads names from the current
        Roon profile. Sync imports enabled playlists when all zones are idle.
        Disabled playlists retain their songs and dates. Use Selection for game
        draws. Check album dates for reissues.
      </details>
      <SaveBar
        saved={saved.length}
        total={enabled.length}
        dirty={dirty}
        busy={busy}
        disabled={!!job?.running || !canSave || enabled.length > 100}
        save={() => submit("save")}
        discard={discard}
        label="Save playlists"
      />
    </section>
  );
}
function yearStats(rows: Props["rows"]) {
  const stats = new Map<
    string,
    {
      count: number;
      missing: number;
      suggested: number;
      review: number;
      approved: number;
    }
  >();
  for (const r of rows)
    for (const id of r.lists ?? []) {
      const v = stats.get(id) ?? {
        count: 0,
        missing: 0,
        suggested: 0,
        review: 0,
        approved: 0,
      };
      v.count++;
      if (!r.date) v.missing++;
      else if (r.date.verified) v.approved++;
      else if (r.date.review) v.review++;
      else v.suggested++;
      stats.set(id, v);
    }
  return stats;
}
export function AlbumsPanel({
  job,
  rows,
  reload,
  review,
  target,
  lookup,
  go,
}: Props) {
  const [lists, update] = useState<Selection>(),
    [tab, choose] = useState("All"),
    [query, search] = useState("");
  const [focus, setFocus] = useState(target);
  const [busy, working] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    let here = true;
    api<Selection>("playlists")
      .then((result) => {
        if (here) update(result);
      })
      .catch((e) => {
        if (here) warn(message(e));
      });
    return () => {
      here = false;
    };
  }, [job?.running]);
  const run = job?.albumList ? job : undefined;
  const stats = yearStats(rows);
  const enabled =
    lists?.options.filter(
      (l) => lists.enabled.includes(l.id) && stats.has("Roon/" + l.id),
    ) ?? [];
  const filtered = enabled.filter(
    (l) =>
      (!focus || l.id === focus) &&
      (tab === "All" ||
        (tab === "Missing years") === !!stats.get("Roon/" + l.id)?.missing) &&
      l.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const { visible, pager, heading } = usePages(filtered, tab + query, 12);
  async function submit(albumList: string) {
    working(true);
    warn("");
    try {
      if (lists) await request(lookup, lists, true, albumList);
      reload();
    } catch (e) {
      warn(message(e));
    } finally {
      working(false);
    }
  }
  return (
    <section className="albumPanel">
      {run && (
        <PlaylistProgress
          run={run}
          dated={rows.filter((x) => x.lists && x.date).length}
        />
      )}
      {lists?.online ? (
        <LookupForm album lookup={lookup} disabled={busy || job?.running} />
      ) : (
        <p>Uses Roon and saved album dates.</p>
      )}
      {focus ? (
        <button className="textBtn" onClick={() => setFocus(undefined)}>
          Show all playlists
        </button>
      ) : (
        <Filters
          {...{ query, search, choose }}
          label="Find a synced playlist"
          active={tab}
          tabs={["All", "Missing years", "All dated"]}
        />
      )}
      {heading}
      {error && (
        <p role="alert" className="adminError">
          {error}
        </p>
      )}
      {!lists && !error && <p>Loading saved playlists…</p>}
      {lists && !visible.length && (
        <p>
          {enabled.length ? (
            "No playlists match these filters."
          ) : (
            <button className="textBtn" onClick={() => go("playlists")}>
              Import playlists
            </button>
          )}
        </p>
      )}
      {visible.map((l) => {
        const deck = "Roon/" + l.id,
          {
            count,
            missing,
            suggested,
            review: needsReview,
            approved,
          } = stats.get(deck)!;
        return (
          <article className="adminRow" key={l.id}>
            <div>
              <small>Roon playlist</small>
              <strong>{l.name}</strong>
              <p>
                {count - missing} of {count} dated · {missing} Missing ·{" "}
                {suggested} Suggested · {needsReview} Needs review · {approved}{" "}
                Approved
              </p>
            </div>
            <div>
              <button
                className="soft"
                type="button"
                onClick={() => review(deck)}
              >
                Review years
              </button>
              {!!missing && (
                <button
                  className="primary"
                  type="button"
                  disabled={busy || job?.running}
                  aria-label={"Find by album for " + l.name}
                  onClick={() => submit(l.id)}
                >
                  {run?.paused && run.albumList === l.id
                    ? "Resume album lookup"
                    : "Find by album"}
                </button>
              )}
            </div>
          </article>
        );
      })}
      {pager}
    </section>
  );
}
