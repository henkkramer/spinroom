import { CalendarDays, Disc3, Trophy } from "lucide-react";
import {
  clock,
  type Board,
  type Room,
  type Rules,
  type Session,
  type TVScore,
} from "./api";
import { useClock } from "./game";
import { creditsName, modes } from "./modes";
import { phaseName } from "./party";
import {
  colors,
  Credits,
  Emblem,
  Fit,
  Progress,
  Prompt,
  type Stage,
} from "./tv-shared";

const plural = (n: number, word: string) =>
  n + " " + word + (n === 1 ? "" : "s");
function poolLabel(s: Session) {
  const c = s.charts;
  if (!c) return "";
  return (
    [
      c.decks ? plural(c.decks, "deck") : "",
      c.lists ? plural(c.lists, "playlist") : "",
    ]
      .filter(Boolean)
      .join(" + ") || "Scanned cards"
  );
}
export function episode(b: Board, r: Rules) {
  const s = b.session;
  const song = b.songNumber ? "Song " + b.songNumber : "";
  if (!s) {
    if (r.style === "classic")
      return [
        r.guard && r.reveal !== "opponents"
          ? "Guarded"
          : r.reveal === "opponents"
            ? "Private peeks"
            : r.reveal === "together"
              ? "Together"
              : "Private flips",
        song,
      ];
    if (r.style === "buzz")
      return [
        r.shared ? "One phone" : "Team phones",
        !r.shared && r.voting !== false ? "Voting on" : "",
        (r.oneBuzz ?? r.shared) ? "One buzz" : "",
        song,
      ];
    if (r.style === "timeline")
      return [r.coop ? "Together" : r.challenges ? "Challenges on" : "", song];
    return [];
  }
  if (r.style === "clock")
    return [
      r.clockMode === "earn"
        ? "Earn +" + r.bonus + "s"
        : "Fixed " + r.minutes + " min",
      creditsName(r).replace(" and ", " & "),
      poolLabel(s),
    ];
  if (r.style === "stack")
    return [
      s.sudden
        ? "Tiebreak"
        : "Round " + s.roundNumber + " of " + (r.rounds ?? 3),
      "Most points wins",
    ];
  if (
    r.style === "close" &&
    s.tie &&
    (s.phase !== "result" || s.done > (s.goal ?? 8))
  )
    return ["Tiebreak", "Closest year"];
  if (r.style === "selectors") {
    if (s.phase === "nominate") return ["Private picks"];
    if (
      s.phase === "finale" ||
      (!!s.finale && (s.phase === "sealed" || s.finale > 1)) ||
      ((s.goal ?? 0) - s.done <= 4 && s.phase === "listen")
    )
      return ["Final four", "+1 per correct guess"];
  }
  const done = ["result", "split", "sealed", "finale"].includes(s.phase);
  return [
    "Song " + Math.min(s.goal ?? 1, s.done + (done ? 0 : 1)) + " of " + s.goal,
    r.style === "sale" ? "3s teaser" : "",
  ];
}

function Chart({ today = false, rows }: { today?: boolean; rows: TVScore[] }) {
  const Icon = today ? CalendarDays : Trophy;
  return (
    <section className={"tvChart" + (today ? "" : " allTime")}>
      <h2>
        <Icon />
        {today ? "Today" : "All time"}
        <small>Top 3</small>
      </h2>
      {!rows.length && (
        <div className="tvEmpty">
          <Disc3 />
          <div>
            {today ? "First run today" : "New selection"}
            <small>
              {today ? "Finish to set the pace." : "Set the first record."}
            </small>
          </div>
        </div>
      )}
      {rows.map((row, i) => (
        <div className={"tvPlace" + (row.current ? " isRun" : "")} key={i}>
          <span>{row.rank}</span>
          <Fit>{row.team}</Fit>
          <small>{row.label}</small>
          <strong>{row.score}</strong>
        </div>
      ))}
    </section>
  );
}
export function TwinCharts({ s }: { s: Session }) {
  return (
    <div className="tvCharts">
      <Chart today rows={s.charts?.today ?? []} />
      <Chart rows={s.charts?.allTime ?? []} />
    </div>
  );
}
function target(charts: Session["charts"], points: number, finished: boolean) {
  if (!charts) return "";
  const periods = [
    ["today", charts.today],
    ["all time", charts.allTime],
  ] as const;
  if (finished)
    return (
      periods
        .map(([name, rows]) => {
          const rank = rows.find((t) => t.current)?.rank;
          return rank ? ["", "1st", "2nd", "3rd"][rank] + " " + name : "";
        })
        .filter(Boolean)
        .join(" · ") || "Run complete"
    );
  for (const [name, rows] of periods) {
    const row = rows
      .slice()
      .reverse()
      .find((t) => t.score > points);
    if (row)
      return (
        plural(row.score - points, "point") +
        " to tie " +
        ["", "first", "second", "third"][row.rank] +
        " " +
        name
      );
  }
  if (!charts.allTime.length) return "Set the first record";
  return points > charts.allTime[0].score
    ? "Ahead of the record"
    : "One more point for the lead";
}

function ClockStage({
  b,
  rules: r,
  s,
  timer,
}: Stage & { timer: Room["timer"] }) {
  const left = useClock(
    timer,
    s.bank ?? 0,
    s.phase === "listen" && !!timer?.running,
    500,
  );
  const score = b.scores[0];
  const points = score?.count ?? 0;
  const chase = target(s.charts, points, !!b.winner);
  const pace = s.pace?.filter((n) => n <= (s.totalMs ?? 0) - left).length;
  const delta = points - (pace ?? 0);
  const talk = ["speaking", "confirm"].includes(s.phase);
  const word = r.rotateWord && s.current ? "Final word · " + s.current : "";
  const progress =
    s.best != null
      ? [
          "Best " + s.best,
          pace == null
            ? ""
            : delta === 0
              ? "On pace"
              : Math.abs(delta) +
                (delta > 0 ? " ahead" : " behind") +
                " at this time",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const detail = talk
    ? "Run paused at " + clock(Math.ceil(left / 1000))
    : progress;
  const scoreLine = (
    <div className="tvRun">
      <Fit>{score?.team ?? "Together"}</Fit>
      <b>{plural(points, "point")}</b>
    </div>
  );
  if (b.answer)
    return (
      <>
        <Credits b={b} rules={r} />
        {scoreLine}
        <div className="tvSmall">
          <Fit>
            {b.winner
              ? "Time’s up · " + chase
              : s.summary || "Check " + creditsName(r).toLowerCase()}
          </Fit>
        </div>
      </>
    );
  return (
    <>
      <div className="tvCue">
        <Fit>{score?.team ?? "Together"}</Fit>
      </div>
      <h1 className="tvScore">
        {points} <span>{points === 1 ? "point" : "points"}</span>
      </h1>
      <strong className="tvGoal">
        <Fit>
          {talk
            ? phaseName(s)
            : s.phase === "void"
              ? "Draw a replacement"
              : chase || "Name the " + creditsName(r).toLowerCase()}
        </Fit>
      </strong>
      <div className="tvSmall">
        <Fit lines={2}>
          {[word, detail].filter(Boolean).join(" · ") ||
            "Name the " + creditsName(r).toLowerCase()}
        </Fit>
      </div>
    </>
  );
}

function Locks({ s, noun }: { s: Session; noun: string }) {
  const count = s.locked ?? 0;
  return (
    <Progress count={count} total={s.total}>
      {count + " of " + s.total + " " + noun}
    </Progress>
  );
}

function CloseCall({ s, b, rules }: Stage) {
  const ms = useClock(s, s.remainingMs ?? 0, s.phase === "suspense");
  const rows = s.lines ?? [];
  if (!rows.length)
    return (
      <>
        <Prompt
          cue={s.tie ? "Tiebreak" : "Seal your year"}
          title={s.tie ? "Closest year wins" : "How close can you get?"}
          help={
            s.tie
              ? "Exact guesses only"
              : "±5 years for 1 · ±2 for 2 · Exact for 4"
          }
        />
        <Locks s={s} noun="guesses sealed" />
      </>
    );
  const year = b.answer?.year;
  const years = rows.flatMap((x) => [
    x.year! - (x.margin ?? 0),
    x.year! + (x.margin ?? 0),
  ]);
  if (year) years.push(year);
  const low = Math.min(...years),
    high = Math.max(...years);
  const step = Math.max(2, Math.ceil((high - low + 2) / 4));
  const start = Math.floor((high + low) / 2) - step * 2;
  const x = (value: number) => ((value - start) * 25) / step + "%";
  return (
    <>
      {b.answer ? (
        <Credits b={b} rules={rules} sideYear />
      ) : (
        <div className="tvSeal">
          {s.phase === "date" ? "Waiting for a year" : "Guesses sealed"}
          {s.phase === "suspense" && <b role="timer">{Math.ceil(ms / 1000)}</b>}
        </div>
      )}
      <div className="tvRanges" data-compact={rows.length > 4}>
        <div className="tvScale">
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i}>{start + i * step}</span>
          ))}
        </div>
        {rows.map(
          ({ team, year: guess, margin = 0, double, points, distance }) => {
            const i = b.scores.findIndex((v) => v.team === team);
            return (
              <div className="tvBet" key={team}>
                <div>
                  <Emblem b={b} i={i} />
                  <Fit>{team}</Fit>
                </div>
                <div>
                  {guess} {margin ? "±" + margin : "exact"}
                  {double && <b>×{s.multiplier ?? 2}</b>}
                </div>
                <div className="tvRuler">
                  <span
                    style={{
                      left: x(guess! - margin),
                      right:
                        ((start + step * 4 - guess! - margin) * 25) / step +
                        "%",
                      color: colors[i],
                    }}
                  />
                  {year && <i style={{ left: x(year) }} />}
                </div>
                <strong>
                  {points == null
                    ? ""
                    : s.tie && s.done > (s.goal ?? 8)
                      ? distance + "y"
                      : "+" + points}
                </strong>
              </div>
            );
          },
        )}
      </div>
    </>
  );
}

function Stack({ b, rules, s }: Stage) {
  const risk = s.atRisk ?? 0,
    step = (s.stackSize ?? 0) + 1;
  const decision = s.phase === "bank";
  const next =
    "Card " +
    step +
    " · " +
    (s.creditStep ? "Artist & title" : "Decade") +
    " · Adds " +
    plural(step, "point");
  return (
    <>
      {b.answer ? (
        <Credits b={b} rules={rules} />
      ) : (
        <Prompt
          cue={s.current}
          title={
            s.phase === "void"
              ? "Free replacement"
              : s.creditStep
                ? "Name the artist and title"
                : "Name the decade"
          }
        />
      )}
      {decision && (
        <div className="tvCue">
          <Fit>{s.current + " · Bank or risk it?"}</Fit>
        </div>
      )}
      {s.phase === "stackVote" ? (
        <strong>
          Teams voting · {s.locked} / {s.total}
        </strong>
      ) : s.phase === "stackTie" ? (
        <strong>Tied vote · Host decides</strong>
      ) : s.phase === "credits" ? (
        <strong>Check the artist and title</strong>
      ) : s.summary ? (
        <strong>
          <Fit>{s.summary}</Fit>
        </strong>
      ) : (
        <>
          <div className="tvRisk">
            <div>
              {decision ? "Bank now" : "At risk"}
              <b>
                {decision ? "+" : ""}
                {risk}
              </b>
            </div>
            <div>
              Next hit<b>{risk + step}</b>
            </div>
            <div>
              Miss<b>0</b>
            </div>
          </div>
        </>
      )}
      {b.winner ? (
        <div className="tvSmall">
          <Fit>
            {[
              s.success &&
                "Best bank · " + s.success.team + " +" + s.success.points,
              s.collapse &&
                "Largest loss · " + s.collapse.team + " −" + s.collapse.points,
            ]
              .filter(Boolean)
              .join("  /  ")}
          </Fit>
        </div>
      ) : (
        !["credits", "stackVote", "stackTie"].includes(s.phase) && (
          <div className="tvSmall">
            <Fit>{next}</Fit>
          </div>
        )
      )}
    </>
  );
}

function Bluff({ s, b, rules }: Stage) {
  if (s.titles) {
    const read = s.phase === "read";
    return (
      <>
        <div className="tvListTitle">
          <strong>
            {read
              ? "Title " + ((s.slide ?? 0) + 1) + " of " + s.titleCount
              : "Spot the real title"}
          </strong>
          {!read && <Locks s={s} noun="votes locked" />}
        </div>
        {read ? (
          <h1 className="tvSlide">
            <Fit lines={3}>{s.titles[0]}</Fit>
          </h1>
        ) : (
          <ol className="tvBallot" data-large={s.titles.length > 6}>
            {s.titles.map((title, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <Fit lines={2}>{title}</Fit>
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  if (b.answer) {
    const rows = s.lines ?? [],
      real = rows.findIndex((x) => x.real);
    const voters = rows[real]?.voters ?? [];
    const fakes = rows
      .filter((x) => !x.real && x.voters?.length)
      .sort((a, b) => b.voters!.length - a.voters!.length);
    const best = fakes[0];
    return (
      <>
        <Credits
          b={b}
          rules={rules}
          heading={real >= 0 ? "Real title · No. " + (real + 1) : undefined}
        />
        <div className="tvSmall">
          <Fit>
            {voters.length
              ? voters.join(" & ") + " found it · +2 each"
              : "Nobody found the real title"}
          </Fit>
        </div>
        {best && (
          <div className="tvSmall">
            <Fit lines={2}>
              {best.team +
                " fooled " +
                best.voters!.join(" & ") +
                " with “" +
                best.title +
                "” · +" +
                best.voters!.length}
            </Fit>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <Prompt
        cue="Title Bluff"
        title={s.phase === "invent" ? "Invent a title" : "Listen closely"}
        help={
          s.phase === "invent"
            ? "Write a convincing fake or pass."
            : "Think of a title that could fool the room."
        }
      />
      {s.phase === "invent" && <Locks s={s} noun="entries in" />}
    </>
  );
}

function Sale({ s, b, rules }: Stage) {
  const delta = s.extraSeconds ?? 0,
    price = s.price ?? 0;
  if (b.answer)
    return (
      <>
        <Credits
          b={b}
          rules={rules}
          heading={
            s.saleWinners?.length
              ? "Winning bid · +" + plural(price, "second")
              : "No winning bid"
          }
        />
        <strong>
          <Fit>{s.summary}</Fit>
        </strong>
      </>
    );
  if (s.phase === "bid")
    return (
      <>
        <Prompt cue="Sealed bids" title="How much more?" />
        <div className="tvBids">
          {[0, 3, 7, 12].map((n) => (
            <b key={n}>+{n}s</b>
          ))}
        </div>
        <Locks s={s} noun="bids sealed" />
      </>
    );
  if (s.price == null)
    return (
      <Prompt
        cue="3s teaser"
        title="Listen closely"
        help="How much more will you need?"
      />
    );
  const group = s.group?.join(" & ") ?? "";
  return (
    <>
      <Prompt
        cue={
          (s.phase === "extra" ? "Next bid" : "Private answers") +
          " · +" +
          plural(price, "second")
        }
        title={s.phase === "judge" ? "DJ is checking" : group}
        help={
          s.phase === "judge"
            ? "Only the DJ sees the guesses."
            : s.phase === "extra"
              ? "Get ready to answer privately."
              : "Send your artist and title to the DJ."
        }
      />
      {s.phase === "answer" ? (
        <Locks s={s} noun="answers in" />
      ) : (
        <strong>
          <Fit>
            {s.phase === "extra"
              ? "From +" +
                (price - delta) +
                "s to +" +
                price +
                "s · " +
                delta +
                " more seconds"
              : group}
          </Fit>
        </strong>
      )}
    </>
  );
}

function Selectors({ s, b, rules }: Stage) {
  const rows = s.lines ?? [];
  if (s.phase === "nominate")
    return (
      <>
        <Prompt
          cue="Private picks"
          title="Choose two songs"
          help="Keep your choices secret."
        />
        <Progress count={s.submitted ?? 0} total={s.goal ?? 0}>
          {s.submitted} of {s.goal} nominations
        </Progress>
      </>
    );
  if (s.phase === "sealed")
    return (
      <>
        <Prompt
          cue="Final four"
          title="Ballot sealed"
          help="All four ballots lock before any picks are revealed."
        />
        <Progress count={s.finale ?? 0} total={4}>
          {s.finale} of 4 sealed
        </Progress>
      </>
    );
  if (s.phase === "split") {
    const columns = rows[0]?.tally ?? [];
    return (
      <>
        <div className="tvListTitle">
          <strong>Vote split</strong>
          <span>Includes decoy votes · Selectors still hidden</span>
        </div>
        <table className="tvOwners">
          <thead>
            <tr>
              <th>Song</th>
              {columns.map((x) => (
                <th key={x.team}>
                  <Fit lines={2}>{x.team}</Fit>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td>
                  <Fit lines={2}>{row.title}</Fit>
                </td>
                {row.tally?.map((t) => (
                  <td key={t.team}>{t.count}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  }
  if (b.answer)
    return (
      <>
        <Credits b={b} rules={rules} />
        {rows.length > 0 && (
          <table className="tvOwners tvIdentified">
            <thead>
              <tr>
                <th>Song</th>
                <th>Picked by</th>
                <th>Guessed by</th>
                <th>Bonus</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <td>
                    <Fit>{row.title}</Fit>
                  </td>
                  <td>
                    <Fit>{row.team}</Fit>
                  </td>
                  <td>
                    <Fit lines={2}>{row.guessers?.join(", ") || "Nobody"}</Fit>
                  </td>
                  <td>{row.bonus ? "+1" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </>
    );
  return (
    <>
      <Prompt
        cue={
          (s.goal ?? 0) - s.done <= 4
            ? "Final four · Song " + ((s.finale ?? 0) + 1)
            : "Secret ballot"
        }
        title="Who picked this song?"
        help="Everyone votes. The selector picks a decoy."
      />
      <Locks s={s} noun="votes locked" />
    </>
  );
}

export function wideStage(mode: Rules["style"], s?: Session) {
  return (
    !!s &&
    ((mode === "close" && !!s.lines?.length) ||
      (mode === "bluff" && !!s.titles) ||
      (mode === "selectors" && !!s.lines?.length))
  );
}
export function PartyStage({ room, b, rules, s }: Stage & { room: Room }) {
  const props = { b, rules, s };
  if (s.phase === "void" || s.disputed)
    return (
      <Prompt
        cue={s.disputed ? "Scores on hold" : "No points"}
        title={s.disputed ? "Check the year" : "Draw a replacement"}
        help={s.disputed ? "The host can rescore this song." : s.summary}
      />
    );
  if (rules.style === "clock")
    return <ClockStage {...props} timer={room.timer} />;
  if (s.phase === "ready" && rules.style !== "stack")
    return (
      <Prompt
        cue="Ready to spin"
        title={modes[rules.style][3]}
        help={
          rules.style === "selectors"
            ? "Start the first private pick."
            : "Scan a card or draw a song"
        }
      />
    );
  switch (rules.style) {
    case "close":
      return <CloseCall {...props} />;
    case "stack":
      return <Stack {...props} />;
    case "bluff":
      return <Bluff {...props} />;
    case "sale":
      return <Sale {...props} />;
    case "selectors":
      return <Selectors {...props} />;
  }
}
