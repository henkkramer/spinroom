import { useState, useEffect } from "react";
import {
  AudioLines,
  Clock3,
  Dices,
  RefreshCw,
  Users,
  CalendarDays,
} from "lucide-react";
import { api, message } from "./api";
import "./analytics.css";

type Totals = {
  gameMs: number;
  musicMs: number;
  sessions: number;
  games: number;
  teams: number;
};
type Row = Totals & {
  name: string;
  kind: "home" | "permanent" | "invitation";
  archived: boolean;
  first: number | null;
  last: number | null;
};
type Report = {
  rooms: Row[];
  multiRoom?: boolean;
  asOf: number;
  unsaved: boolean;
  unavailable?: boolean;
};
const kind = { home: "Home", permanent: "Permanent", invitation: "Invitation" };
const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return minutes >= 60
    ? Math.floor(minutes / 60) + "h " + pad(minutes % 60) + "m"
    : minutes + "m " + pad(seconds % 60) + "s";
}
function summary(rows: Row[]) {
  const result = { gameMs: 0, musicMs: 0, sessions: 0, games: 0, teams: 0 };
  for (const row of rows) {
    for (const key of Object.keys(result) as (keyof Totals)[])
      result[key] += row[key];
  }
  return result;
}
const metrics = [
  ["gameMs", "Game time", Clock3],
  ["musicMs", "Music playback", AudioLines],
  ["sessions", "Sessions", CalendarDays],
  ["games", "Games", Dices],
  ["teams", "Teams", Users],
] as const;
const display = (data: Totals, key: keyof Totals) =>
  key === "gameMs" || key === "musicMs"
    ? duration(data[key])
    : data[key].toLocaleString();

export function AnalyticsPage() {
  const [report, setReport] = useState<Report>();
  const [filter, choose] = useState("all");
  const [refresh, request] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    api<Report>("analytics")
      .then((data) => {
        if (!current) return;
        if (data.unavailable)
          throw Error(
            "Saved analytics could not be read. The original totals are preserved.",
          );
        setReport(data);
      })
      .catch((e) => {
        if (current) {
          setReport(undefined);
          setError(message(e));
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [refresh]);

  const options = (report?.rooms ?? []).map((r, index) => ({
    ...r,
    key: r.kind === "home" ? "home" : r.kind + "-" + index + "-" + r.name,
  }));
  const selected =
    options.some((r) => r.key === filter) ||
    ["permanent", "invitation"].includes(filter)
      ? filter
      : "all";
  const rows = options.filter(
    (r) => selected === "all" || r.kind === selected || r.key === selected,
  );
  const totals = summary(rows);
  const first = rows.reduce(
    (value, r) => Math.min(value, r.first ?? Infinity),
    Infinity,
  );
  return (
    <section
      className="roomStats"
      aria-label="Room activity"
      aria-busy={loading}
    >
      <div className="statsTools">
        <label>
          Room
          <select value={selected} onChange={(e) => choose(e.target.value)}>
            <option value="all">All rooms</option>
            <option value="home">Home</option>
            {(["permanent", "invitation"] as const).map((type) => {
              const choices = options.filter((r) => r.kind === type);
              if (!choices.length && !report?.multiRoom) return null;
              return (
                <optgroup key={type} label={kind[type] + " rooms"}>
                  <option value={type}>
                    {type === "permanent"
                      ? "All permanent rooms"
                      : "All invitation rooms"}
                  </option>
                  {choices.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.name}
                      {r.archived ? " (archived)" : ""}
                      {type === "invitation" && r.first
                        ? " · " + stamp(r.first)
                        : ""}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </label>
        <button
          type="button"
          className="soft"
          disabled={loading}
          onClick={() => request((n) => n + 1)}
        >
          <RefreshCw size={16} /> {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          {report.unsaved && (
            <p role="alert">
              Recent activity could not be saved. Check the server’s storage.
            </p>
          )}
          <dl className="statsTotals" aria-live="polite">
            {metrics.map(([key, label, Icon]) => (
              <div key={key}>
                <dt>
                  <Icon aria-hidden size={18} />
                  {label}
                </dt>
                <dd>{display(totals, key)}</dd>
              </div>
            ))}
          </dl>
          <div className="statsDates">
            <span>
              {Number.isFinite(first)
                ? "Since " + stamp(first)
                : "Totals start with the first card played."}
            </span>
            <span>Updated {stamp(report.asOf)}</span>
          </div>
          {rows.length > 0 ? (
            <table aria-label="Totals by room">
              <thead>
                <tr>
                  <th scope="col">Room</th>
                  {metrics.map(([key, label]) => (
                    <th scope="col" key={key}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">
                      <strong>{r.name}</strong>
                      <small>
                        {r.kind === "home" ? "Private" : kind[r.kind]}
                        {r.archived ? " · Archived" : ""}
                        {r.last
                          ? " · Last played " + stamp(r.last)
                          : " · No games yet"}
                      </small>
                    </th>
                    {metrics.map(([key, label]) => (
                      <td key={key}>
                        <span aria-hidden>{label}</span>
                        {display(r, key)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="statsEmpty">
              {selected === "invitation"
                ? "No invitations have been played yet."
                : "No rooms in this group yet."}
            </p>
          )}
          <details>
            <summary>How totals are counted</summary>
            <p>
              Game time runs from the first card to the last game action or
              playback change. It includes guessing and scoring between actions.
              Music playback counts only the time a matching game track plays.
            </p>
            <p>
              A session starts with the first card. Closing a room or taking a
              30-minute break ends the session. Long breaks and time between
              games are excluded. Simultaneous rooms add their time separately.
            </p>
            <p>
              Each game or rematch counts when its first card is played. A team
              name counts once per session, even across rematches. Teams are
              counted again in a new session.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
