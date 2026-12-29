import { usePages } from "./admin-pages";
import { useEffect, useState } from "react";
import { Check, Disc3, RefreshCw, Search, Pause, Save } from "lucide-react";
import { api, message } from "./api";
import { ErrorNote } from "./dialogs";

type Pack = {
  id: string;
  name: string;
  market: string;
  sku: string;
  count: number;
};
type Selection = {
  options: Pack[];
  selected: string[];
  version: number;
  online: boolean;
  warning?: string;
};
type Props = {
  rows: { deck: string; status: string; date?: { year: number } }[];
  job?: {
    running: boolean;
    scope: string;
    paused: boolean;
    deck: string;
    done: number;
    total: number;
    waiting: string;
  } | null;
  reload: () => void;
};
export function PackPanel({ rows, job, reload }: Props) {
  const [data, setData] = useState<Selection>();
  const [selected, setSelected] = useState<string[]>([]);
  const [scope, setScope] = useState("");
  const [query, setQuery] = useState("");
  const [market, setMarket] = useState("");
  const [owned, setOwned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  async function load(refresh = false) {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const response = await api<Selection>("packs", { refresh });
      setData(response);
      setSelected(response.selected);
      setScope(
        job?.scope === "sync" &&
          job.paused &&
          response.selected.includes(job.deck)
          ? job.deck
          : "",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const dirty =
    !!data &&
    (selected.length !== data.selected.length ||
      selected.some((id) => !data.selected.includes(id)));
  async function submit(action: "save" | "sync" | "pause") {
    if (!data || busy) return;
    setError("");
    setBusy(true);
    setInfo("");
    try {
      if (action === "pause") await api("match-pause");
      else {
        if (dirty) {
          const saved = await api<Selection>("pack-save", {
            selected,
            version: data.version,
          });
          setData(saved);
          setSelected(saved.selected);
          setInfo("Pack selection saved.");
        }
        if (action === "sync") {
          const next = await api<{ total: number }>("pack-sync", {
            deck: scope,
          });
          setInfo(
            next.total
              ? ""
              : "All selected cards already have recordings and years.",
          );
        }
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      reload();
    }
  }
  const options = data?.options ?? [],
    enabled = options.filter((p) => selected.includes(p.id));
  const markets = [...new Set(options.map((p) => p.market))].sort();
  const search = query.trim().toLowerCase();
  const visible = options
    .filter(
      (p) =>
        (!market || p.market === market) &&
        (!owned || selected.includes(p.id)) &&
        [p.name, p.id, p.market, p.sku]
          .join(" ")
          .toLowerCase()
          .includes(search),
    )
    .sort(
      (a, b) =>
        a.market.localeCompare(b.market) || a.name.localeCompare(b.name),
    );
  const { visible: pageRows, pager } = usePages(
    visible,
    JSON.stringify([market, query, owned]),
    24,
  );
  const stats = new Map<string, { links: number; years: number }>();
  for (const row of rows) {
    const value = stats.get(row.deck) ?? { links: 0, years: 0 };
    if (row.status === "matched" || row.status === "manual") value.links++;
    if (row.date) value.years++;
    stats.set(row.deck, value);
  }
  const progress =
    job &&
    job.scope !== "playlists" &&
    (job.running || job.paused || job.scope === "sync");
  const count = enabled.reduce((n, p) => p.count + n, 0);
  return (
    <section className="packPanel">
      <div className="packFilter">
        <label className="packSearch">
          <Search size={18} />
          <input
            aria-label="Search packs"
            type="search"
            placeholder="Pack name, country or code"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          aria-label="Pack market"
          value={market}
          onChange={(e) => setMarket(e.target.value)}
        >
          <option value="">All markets</option>
          {markets.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button
          className="soft"
          aria-pressed={owned}
          onClick={() => setOwned(!owned)}
        >
          {owned && <Check size={16} />}Enabled only
        </button>
        {data?.online && (
          <button
            className="textBtn"
            disabled={busy || dirty}
            onClick={() => load(true)}
          >
            Refresh list
          </button>
        )}
      </div>
      {job?.scope === "playlists" && job.running ? (
        <p className="packNote">
          Playlist sync is running. Pause it in Playlists to change packs.
        </p>
      ) : (
        (enabled.length > 0 || job?.running) && (
          <details className="syncDetails">
            <summary>
              {enabled.length} selected · {count.toLocaleString("en")} cards ·{" "}
              {job?.running ? "Syncing…" : "Sync to Roon"}
            </summary>
            <div className="libProgress">
              <div>
                <p>
                  Sync looks for unresolved recordings and missing years while
                  Roon is idle. Check suggested dates against your cards.
                </p>
                {progress && (
                  <small role="status">
                    {job.running
                      ? "Checking"
                      : job.paused
                        ? "Paused"
                        : "Finished"}{" "}
                    · {job.deck || "All enabled packs"} · {job.done} /{" "}
                    {job.total} {job.waiting && " · " + job.waiting}
                  </small>
                )}
              </div>
              <div className="packActions">
                {job?.running ? (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => submit("pause")}
                  >
                    <Pause size={17} /> Pause sync
                  </button>
                ) : (
                  <>
                    <select
                      aria-label="Packs to sync"
                      disabled={busy || !enabled.length}
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                    >
                      <option value="">All enabled packs</option>
                      {enabled.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.id}
                        </option>
                      ))}
                    </select>
                    <button
                      className="primary"
                      disabled={busy || !enabled.length}
                      onClick={() => submit("sync")}
                    >
                      <RefreshCw size={17} />
                      {dirty
                        ? "Save & sync to Roon"
                        : job?.paused &&
                            job.scope === "sync" &&
                            job.deck === scope
                          ? "Resume sync"
                          : "Sync to Roon"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </details>
        )
      )}
      {info && (
        <p role="status" className="libNotice">
          {info}
        </p>
      )}
      <ErrorNote text={error || data?.warning || ""} />
      {!data && !error ? (
        <p>Loading available packs…</p>
      ) : (
        <>
          <div className="packSummary">
            <span>
              {visible.length} of {options.length} packs
              {dirty ? " · Unsaved" : ""}{" "}
              {data && !data.online ? "· Offline list" : ""}
            </span>
            <button
              className="soft"
              onClick={() => load()}
              disabled={busy || !dirty}
            >
              Discard changes
            </button>
            <button
              className="primary"
              disabled={!dirty || busy || job?.running}
              onClick={() => submit("save")}
            >
              <Save size={16} />
              Save packs
            </button>
          </div>
          <p className="packNote">
            {job?.running ? "Pause the current run to change packs. " : ""}
            Disabled packs leave random draws and matching. Saved links,
            suggestions and years stay on this server.
          </p>
          {visible.length === 0 && <p>No packs match these filters.</p>}
          <div className="packGrid">
            {pageRows.map((p) => {
              const isOn = selected.includes(p.id),
                saved = stats.get(p.id);
              return (
                <label
                  className={"packOption" + (isOn ? " enabled" : "")}
                  key={p.id}
                >
                  <input
                    type="checkbox"
                    checked={isOn}
                    aria-label={p.name + " · " + p.id}
                    disabled={busy || job?.running}
                    onChange={() => {
                      setSelected((prev) =>
                        isOn
                          ? prev.filter((id) => id !== p.id)
                          : [...prev, p.id],
                      );
                      if (scope === p.id) setScope("");
                      setInfo("");
                    }}
                  />
                  <span>
                    <small>
                      {p.market} · {p.id}
                      {p.sku.toUpperCase() !== p.id
                        ? " · " + p.sku.toUpperCase()
                        : ""}
                    </small>
                    <strong>{p.name}</strong>
                    <small>
                      <Disc3 size={14} />
                      {p.count} cards
                      {saved
                        ? " · " +
                          saved.links +
                          " linked · " +
                          saved.years +
                          " dated"
                        : ""}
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
