import { useDraft, SaveBar, reconcile, Bulk } from "./admin-drafts";
import { usePages } from "./admin-pages";
import { useEffect, useState } from "react";
import { Check, RefreshCw, Search } from "lucide-react";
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
  inPlay: string[];
  selected: string[];
  version: number;
  online: boolean;
  warning?: string;
};
type Props = {
  active: boolean;
  go: (page: "recordings" | "years", deck: string) => void;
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
export function PackPanel({ rows, job, reload, active, go }: Props) {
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
      const ids = response.options.map((p) => p.id);
      if (dirty) {
        const gone = data?.options.filter(
          (p) => selected.includes(p.id) && !ids.includes(p.id),
        );
        if (gone?.length)
          setInfo(
            "No longer available · " + gone.map((p) => p.name).join(", "),
          );
        setSelected(
          reconcile(data?.selected ?? [], selected, response.selected, ids),
        );
      } else setSelected(response.selected);
      if (!scope || !response.selected.includes(scope))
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
    if (active) void load();
  }, [active]);
  const dirty =
    !!data &&
    (selected.length !== data.selected.length ||
      selected.some((id) => !data.selected.includes(id)));
  async function submit(action: "save" | "sync") {
    if (!data || busy) return false;
    setError("");
    setBusy(true);
    setInfo("");
    try {
      {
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
      return true;
    } catch (e) {
      setError(message(e));
      return false;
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
  const {
    visible: pageRows,
    pager,
    heading,
  } = usePages(visible, JSON.stringify([market, query, owned]), 24);
  const stats = new Map<string, { links: number; years: number }>();
  for (const row of rows) {
    const value = stats.get(row.deck) ?? { links: 0, years: 0 };
    if (row.status === "matched" || row.status === "manual") value.links++;
    if (row.date) value.years++;
    stats.set(row.deck, value);
  }
  function discard() {
    setSelected(data?.selected ?? []);
    setInfo("");
    setScope("");
    setError("");
  }
  useDraft("packs", dirty, () => submit("save"), discard);
  const remaining = rows.filter(
    (r) =>
      r.deck !== "Roon" &&
      (!scope || r.deck === scope) &&
      (!r.date || !["matched", "manual"].includes(r.status)),
  ).length;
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
            disabled={busy}
            onClick={() => load(true)}
          >
            Refresh catalogue
          </button>
        )}
      </div>
      {!!data?.selected.length && (
        <div className="packRun">
          <select
            aria-label="Packs to sync"
            disabled={busy || dirty}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="">All enabled packs</option>
            {options
              .filter((p) => data.selected.includes(p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.id}
                </option>
              ))}
          </select>
          <button
            className="primary"
            disabled={busy || dirty || !remaining || job?.running}
            onClick={() => submit("sync")}
          >
            <RefreshCw size={15} /> Match missing songs &amp; years ({remaining}
            )
          </button>
          <small>
            {dirty ? "Save changes first. " : ""}Roon checks{" "}
            {scope || "all enabled packs"} while idle.
          </small>
          <button className="textBtn" onClick={() => go("recordings", scope)}>
            Recordings
          </button>
          <button className="textBtn" onClick={() => go("years", scope)}>
            Card years
          </button>
        </div>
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
          <small>
            {data && !data.online ? "Offline catalogue · " : ""}Disabled packs
            keep saved links and years.
          </small>
          <Bulk
            size={24}
            total={visible.length}
            disabled={busy || job?.running}
            change={(on) => {
              const next = new Set(selected);
              for (const p of visible) on ? next.add(p.id) : next.delete(p.id);
              setSelected([...next]);
              setScope("");
              setInfo("");
            }}
          />
          {heading}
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
                      {isOn ? "Enabled · " : ""}
                      {data?.inPlay.includes(p.id) ? "In play · " : ""}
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
          <SaveBar
            saved={data?.selected.length ?? 0}
            total={enabled.length}
            dirty={dirty}
            busy={busy}
            disabled={job?.running}
            save={() => submit("save")}
            discard={discard}
            label="Save owned packs"
          />
        </>
      )}
    </section>
  );
}
