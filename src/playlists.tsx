import { usePages, Filters } from "./admin-pages";
import { useEffect, useRef, useState } from "react";
import { Check, ListMusic, Pause, RefreshCw, Search, Save } from "lucide-react";
import { api, message, type Track } from "./api";
import { ErrorNote } from "./dialogs";

type Mode = "packs" | "playlists" | "both";
type Option = {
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

type Props = {
  active?: boolean;
  rows: { lists?: string[]; date?: { year: number } }[];
  job?: LibraryJob | null;
  reload: () => void;
  review: (list: string) => void;
};
export function PlaylistPanel({
  job,
  rows,
  reload,
  review,
  active = true,
}: Props) {
  const [data, setData] = useState<Selection>();
  const [enabled, setEnabled] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("packs");
  const [online, setOnline] = useState(true);
  const [apple, setApple] = useState(false);
  const [messageText, notify] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, filter] = useState("");
  const [only, showOnly] = useState(false);

  const [sample, preview] = useState<{ id: string; tracks: Track[] }>();
  const run = job?.scope === "playlists" ? job : null;
  const dirty =
    data &&
    (mode !== data.mode ||
      enabled.length !== data.enabled.length ||
      enabled.some((id) => !data.enabled.includes(id)));
  const locked = busy || job?.running;
  const panel = useRef<HTMLElement>(null);
  const sourceLocked = busy || (!!job?.running && run?.phase !== "years");
  function accept(next: Selection) {
    setData(next);
    setEnabled(next.enabled);
    setMode(next.mode);
  }
  async function load(refresh: boolean) {
    setBusy(true);
    setError("");
    notify("");
    preview(undefined);
    try {
      const current = data ?? (await api<Selection>("playlists"));
      if (!data) accept(current);
      if (refresh && (data || !current.syncing))
        accept(await api<Selection>("playlists", { refresh: true }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load(!job?.running);
  }, []);
  useEffect(() => {
    if (run?.online !== undefined) setOnline(run.online);
    if (run?.apple !== undefined) setApple(run.apple);
  }, [run?.online, run?.apple]);
  useEffect(() => {
    if (!run || !data) return;
    let live = true;
    api<Selection>("playlists")
      .then((fresh) => {
        if (live)
          setData((prev) => (prev?.version === fresh.version ? fresh : prev));
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [
    run?.running,
    run?.phase,
    run?.phase === "tracks" ? run.done : 0,
    data?.version,
  ]);
  async function submit(
    action: "save" | "sync" | "pause" | "years",
    albumList?: string,
  ) {
    if (busy || !data) return;
    setBusy(true);
    notify("");
    setError("");
    try {
      if (action === "pause") {
        await api("match-pause");
        return;
      }
      let next = data;
      if (dirty) {
        next = await api<Selection>("playlist-save", {
          version: data.version,
          enabled,
          mode,
        });
        accept(next);
        notify("Playlist choices saved.");
      }
      if (action === "sync" || action === "years") {
        await api("playlist-sync", {
          yearsOnly: action === "years",
          albumList,
          version: next.version,
          online: online && next.online,
          apple: online && next.online && apple,
        });
        if (albumList) panel.current?.scrollIntoView({ block: "start" });
        notify("");
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      reload();
    }
  }
  async function sampleList(id: string) {
    if (sample?.id === id) {
      preview(undefined);
      return;
    }
    setBusy(true);
    setError("");
    try {
      preview({
        id,
        ...(await api<{ tracks: Track[] }>("playlist-preview", { id })),
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const sources = new Set<string>();
  const stats = new Map<string, number>();
  const songs = rows.filter((r) => r.lists);
  for (const row of songs)
    for (const id of row.lists!) {
      sources.add(id);
      if (row.date) stats.set(id, (stats.get(id) || 0) + 1);
    }
  const selected = new Set(enabled);
  const visible = (data?.options || [])
    .filter(
      (l) =>
        (!only || selected.has(l.id)) &&
        l.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const { visible: pageRows, pager } = usePages(
    visible,
    JSON.stringify([only, query]),
    24,
  );
  const canSave = mode !== "playlists" || enabled.length > 0;
  const dated = songs.filter((t) => t.date).length;
  const resume =
    run?.paused &&
    !dirty &&
    run.online === (online && data?.online) &&
    !!run.apple === (online && apple);
  return (
    <section ref={panel} className="packPanel listPanel">
      {active && run && <PlaylistProgress run={run} dated={dated} />}
      <div className="drawSource">
        <div>
          <h2>Library defaults</h2>
          <p>
            Used for random cards and Timeline starters when Game selection
            follows library defaults. A custom selection takes priority.
          </p>
        </div>
        <div
          role="group"
          aria-label="Random card source"
          className="styleChoices"
        >
          {(["packs", "playlists", "both"] as const).map((key) => (
            <button
              key={key}
              aria-label={"Draw from " + key}
              disabled={sourceLocked}
              aria-pressed={mode === key}
              onClick={() => {
                setMode(key);
                notify("");
              }}
            >
              {key === "packs"
                ? "Packs"
                : key === "playlists"
                  ? "Playlists"
                  : "Both"}
            </button>
          ))}
        </div>
      </div>
      {mode === "packs" && enabled.length > 0 && (
        <p className="sourceNotice">
          Default draws use <strong>packs only</strong>. Choose Playlists or
          Both and save to include these songs.
        </p>
      )}
      <div className="packFilter">
        <label className="packSearch">
          <Search size={18} />
          <input
            type="search"
            aria-label="Search Roon playlists"
            placeholder="Find a playlist"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        <button
          className="soft"
          aria-pressed={only}
          onClick={() => showOnly(!only)}
        >
          {only && <Check size={16} />} Enabled only
        </button>
        <button
          className="textBtn"
          disabled={!!locked || !!dirty}
          onClick={() => load(true)}
        >
          Refresh list
        </button>
      </div>
      <div className="packSummary">
        <span>
          {enabled.length} enabled
          {dirty
            ? " · Unsaved changes"
            : run
              ? ""
              : " · " + songs.length + " songs · " + dated + " with years"}
        </span>
        {dirty && (
          <button
            disabled={busy}
            className="soft"
            onClick={() => {
              if (data) accept(data);
              notify("");
              setError("");
            }}
          >
            Reset
          </button>
        )}
        <button
          className="soft"
          disabled={sourceLocked || !dirty || !canSave}
          onClick={() => submit("save")}
        >
          <Save size={16} /> Save
        </button>
        {run?.running ? (
          <button
            className="primary"
            disabled={busy}
            onClick={() => submit("pause")}
          >
            <Pause size={16} /> Pause sync
          </button>
        ) : (
          <button
            className="primary"
            disabled={!!locked || !enabled.length}
            onClick={() =>
              resume && run?.albumList
                ? submit("years", run.albumList)
                : submit("sync")
            }
          >
            <RefreshCw size={16} />
            {dirty
              ? "Save & sync"
              : resume
                ? run?.albumList
                  ? "Resume album lookup"
                  : "Resume sync"
                : "Sync playlists"}
          </button>
        )}
      </div>
      <div className="listNotes">
        {songs.length > dated && !dirty && !job?.running && !run?.paused && (
          <div className="moreYears">
            <span>{count(songs.length - dated)} without a year</span>
            <button
              className="textBtn"
              type="button"
              disabled={busy}
              onClick={() => submit("years")}
            >
              Find missing years
            </button>
          </div>
        )}
        {!canSave ? (
          <p>Choose at least one playlist or switch to Packs.</p>
        ) : null}
        {data?.online ? (
          <>
            <label>
              <input
                type="checkbox"
                checked={online}
                disabled={!!locked}
                onChange={(e) => setOnline(e.target.checked)}
              />{" "}
              Look up missing years on MusicBrainz by song or album and artist.
            </label>
            {online && (
              <label>
                <input
                  type="checkbox"
                  checked={apple}
                  disabled={!!locked}
                  onChange={(e) => setApple(e.target.checked)}
                />{" "}
                Also search Apple’s iTunes catalogue when MusicBrainz is busy or
                has no match.
              </label>
            )}
          </>
        ) : data ? (
          <p>Online lookup is off. Sync uses saved years and Roon metadata.</p>
        ) : null}
        {!run?.running && (
          <p>
            Sync waits for all Roon zones to stop playing. Disabled lists keep
            their songs and years.
          </p>
        )}
        {songs.length > dated && !dirty && (
          <p>
            Use <strong>Find by album</strong> on a playlist to fill missing
            years. Check suggestions for singles released before the album.
            {online &&
              data?.online &&
              " This sends album titles and artists to the selected services."}
          </p>
        )}
        {!run && !dirty && !!enabled.length && !songs.length && data && (
          <p role="status">
            No playlist cards saved yet. Tap Sync playlists to start.
          </p>
        )}
        {job?.running && !run && (
          <p>Wait for matching to finish or pause it in Recordings.</p>
        )}
        {messageText && <p role="status">{messageText}</p>}
        {data?.ambiguous ? (
          <p>
            {data.ambiguous} identical playlist names hidden. Rename them in
            Roon, then refresh.
          </p>
        ) : null}
        <ErrorNote text={error} />
      </div>
      {busy && !data?.loaded && <p>Reading playlists…</p>}
      {data && !busy && !visible.length && !error && (
        <p className="packEmpty">
          {data.options.length
            ? "No playlists match these filters."
            : "No playlists found. Check your Roon profile and refresh the list."}
        </p>
      )}
      <div className="packGrid">
        {pageRows.map((l) => {
          const on = selected.has(l.id),
            deck = "Roon/" + l.id;
          return (
            <article className={"listTile" + (on ? " enabled" : "")} key={l.id}>
              <label className={"packOption" + (on ? " enabled" : "")}>
                <input
                  type="checkbox"
                  aria-label={l.name}
                  checked={on}
                  disabled={!!locked}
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
                  {l.detail && <small>{l.detail}</small>}
                  <small>
                    {l.synced
                      ? l.count +
                        " synced" +
                        (data?.enabled.includes(l.id)
                          ? " · " + (stats.get(deck) || 0) + " with years"
                          : "")
                      : run?.running && run.listName === l.name
                        ? run.waiting
                          ? "Waiting to sync"
                          : count(run.read ?? 0) + " tracks read"
                        : "Not synced yet"}
                  </small>
                  {l.skipped ? (
                    <small>{l.skipped} unavailable entries skipped</small>
                  ) : null}
                  {l.unavailable && (
                    <small>Unavailable in this Roon profile</small>
                  )}
                </span>
              </label>
              <div className="listActions">
                {data?.loaded && !l.unavailable && (
                  <button
                    disabled={!!locked}
                    className="textBtn"
                    aria-expanded={sample?.id === l.id}
                    onClick={() => sampleList(l.id)}
                  >
                    <ListMusic size={17} />
                    {sample?.id === l.id ? "Hide tracks" : "Show tracks"}
                  </button>
                )}
                {on && sources.has(deck) && (
                  <button className="textBtn" onClick={() => review(deck)}>
                    Review years
                  </button>
                )}
                {on && !dirty && (l.count ?? 0) > (stats.get(deck) || 0) && (
                  <button
                    className="textBtn"
                    disabled={!!locked}
                    aria-label={"Find by album for " + l.name}
                    onClick={() => submit("years", l.id)}
                  >
                    Find by album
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
    </section>
  );
}

export function AlbumsPanel({ job, rows, reload, review }: Props) {
  const [lists, update] = useState<Selection>(),
    [tab, choose] = useState("All"),
    [query, search] = useState("");
  const [online, setOnline] = useState(!!job?.albumList && !!job.online),
    [apple, setApple] = useState(!!job?.albumList && !!job.apple);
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
  const stats = new Map<string, { count: number; missing: number }>();
  for (const r of rows)
    for (const id of r.lists ?? []) {
      const value = stats.get(id) ?? { count: 0, missing: 0 };
      value.count++;
      if (!r.date) value.missing++;
      stats.set(id, value);
    }
  const enabled =
    lists?.options.filter(
      (l) => lists.enabled.includes(l.id) && stats.has("Roon/" + l.id),
    ) ?? [];
  const filtered = enabled.filter(
    (l) =>
      (tab === "All" ||
        (tab === "Missing years") === !!stats.get("Roon/" + l.id)?.missing) &&
      l.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const { visible, pager } = usePages(filtered, tab + query, 12);
  async function submit(albumList?: string) {
    working(true);
    warn("");
    try {
      if (!albumList) await api("match-pause");
      else
        await api("playlist-sync", {
          version: lists?.version,
          albumList,
          yearsOnly: true,
          online: online && lists?.online,
          apple: online && apple && lists?.online,
        });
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
      {job?.running && (
        <div className="adminRow">
          <span>
            {run ? "Album lookup in progress" : "Another sync is running"}
          </span>
          <button className="soft" disabled={busy} onClick={() => submit()}>
            Pause sync
          </button>
        </div>
      )}
      {lists?.online && (
        <div className="albumChoices">
          <label>
            <input
              type="checkbox"
              checked={online}
              disabled={busy || job?.running}
              onChange={(e) => setOnline(e.target.checked)}
            />
            Search MusicBrainz
          </label>
          <label>
            <input
              type="checkbox"
              checked={online && apple}
              disabled={!online || busy || job?.running}
              onChange={(e) => setApple(e.target.checked)}
            />
            Also search Apple
          </label>
          <p>
            Roon and saved album dates are checked first. Online lookup sends
            the album title and artist to the selected services.
          </p>
        </div>
      )}
      <Filters
        {...{ query, search, choose }}
        label="Find a synced playlist"
        active={tab}
        tabs={["All", "Missing years", "Complete"]}
      />
      {error && (
        <p role="alert" className="adminError">
          {error}
        </p>
      )}
      {!lists && !error && <p>Loading saved playlists…</p>}
      {lists && !visible.length && (
        <p>
          {enabled.length
            ? "No playlists match these filters."
            : "Sync a playlist on the Playlists page first."}
        </p>
      )}
      {visible.map((l) => {
        const deck = "Roon/" + l.id,
          { count, missing } = stats.get(deck)!;
        return (
          <article className="adminRow" key={l.id}>
            <div>
              <small>Roon playlist</small>
              <strong>{l.name}</strong>
              <p>
                {count - missing} of {count} songs dated · {missing} missing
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
