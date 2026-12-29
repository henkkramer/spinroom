import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { api, message, type Rules } from "./api";
import { creditsName } from "./modes";

type Score = {
  rank: number;
  score: number;
  team: string;
  date: number | null;
  sources: string[];
  mode: "fixed" | "earn";
  level: number;
  credits: Rules["credits"];
};
type Page = { rows: Score[]; total: number };
const formatDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
function levelName(mode: string, level: number) {
  return mode === "fixed"
    ? level + " min"
    : (level === 1
        ? "Legacy"
        : level === 3
          ? "Hard"
          : level === 5
            ? "Medium"
            : "Easy") +
        " +" +
        level +
        "s";
}

export function ClockScores() {
  const [mode, setMode] = useState("");
  const [level, setLevel] = useState(0);
  const [credits, setCredits] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setPage(undefined);
    api<Page>("clock-scores", { mode, level, credits, offset }).then(
      (result) => {
        if (active) setPage(result);
      },
      (e) => {
        if (active) setError(message(e));
      },
    );
    return () => {
      active = false;
    };
  }, [mode, level, credits, offset]);

  return (
    <section className="clockScores">
      <div className="scoreFilters">
        <label>
          Clock
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setLevel(0);
              setOffset(0);
            }}
          >
            <option value="">All clocks</option>
            <option value="fixed">Fixed time</option>
            <option value="earn">Earn time</option>
          </select>
        </label>
        <label>
          Answer
          <select
            value={credits}
            onChange={(e) => {
              setCredits(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All answers</option>
            <option value="both">Both</option>
            <option value="artist">Artist</option>
            <option value="title">Title</option>
          </select>
        </label>
      </div>
      {mode && (
        <div role="group" aria-label="Clock level" className="scoreLevels">
          {(mode === "earn" ? [0, 3, 5, 8, 1] : [0, 1, 3, 5]).map((x) => (
            <button
              type="button"
              className="soft"
              key={x}
              aria-pressed={x === level}
              onClick={() => {
                setLevel(x);
                setOffset(0);
              }}
            >
              {x ? levelName(mode, x) : "All"}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <p role="status">Loading scores…</p>
      ) : !page.total ? (
        <p role="status">
          {mode || credits
            ? "No runs match these filters."
            : "Finish a run to add the first score."}
        </p>
      ) : (
        <>
          <p role="status">
            {page.total} {page.total === 1 ? "run" : "runs"} · Highest scores
            first
          </p>
          <ol start={offset + 1}>
            {page.rows.map((row, i) => (
              <li key={offset + i}>
                <div className="scoreRank">
                  {row.rank === 1 ? (
                    <Trophy aria-label="First place" />
                  ) : (
                    "#" + row.rank
                  )}
                </div>
                <div className="runInfo">
                  <strong>{row.team}</strong>
                  <span>
                    {row.date != null
                      ? formatDate.format(row.date)
                      : "Earlier best · Date unknown"}
                  </span>
                  <span>
                    {row.mode === "fixed" ? "Fixed" : "Earn"} ·{" "}
                    {levelName(row.mode, row.level)} ·{" "}
                    {creditsName({ credits: row.credits })}
                  </span>
                  <small>
                    {row.sources.length
                      ? row.sources.join(" / ")
                      : "Sources not recorded"}
                  </small>
                </div>
                <b>
                  {row.score}
                  <small>{row.score === 1 ? "point" : "points"}</small>
                </b>
              </li>
            ))}
          </ol>
          {page.total > 20 && (
            <div className="playRow">
              <button
                type="button"
                className="soft"
                disabled={!offset}
                onClick={() => setOffset(offset - 20)}
              >
                Previous
              </button>
              <button
                type="button"
                className="soft"
                disabled={offset + page.rows.length >= page.total}
                onClick={() => setOffset(offset + 20)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
