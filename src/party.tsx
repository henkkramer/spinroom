import { useState, type ReactNode } from "react";
import { type Room, type Session, type Result, clock } from "./api";
import { CardFace } from "./card-face";
import { useClock } from "./game";
import { DecisionButtons, type useTurn } from "./round";
import { BellRing } from "lucide-react";
import { creditsName, modes } from "./modes";
import "./party.css";
type Move = (op: string, data?: object) => void;
type Props = {
  room: Room;
  send: ReturnType<typeof useTurn>["send"];
  pending: boolean;
};

export function PartyInfo({ room }: { room: Room }) {
  const s = room.board!.session!,
    p = s.phase,
    r = room.game!.rules!,
    m = r.style;
  const remaining = useClock(s, s.remainingMs || 0, !!s.remainingMs);
  const left = useClock(room.timer, s.bank ?? 0, !!room.timer?.running);
  const score = room.board!.scores[0]?.count ?? 0;
  const newRecord = score > (s.best ?? 0);
  const pace = s.pace?.filter((n) => n <= (s.totalMs ?? 0) - left).length;
  return (
    <div className="partyInfo">
      {m === "clock" && (
        <>
          <b>
            {creditsName(r)} · {clock(Math.ceil(left / 1000))}
          </b>
          {r.rotateWord && <span>Final word · {s.current}</span>}
          {s.best !== undefined && (
            <span
              key={Number(newRecord)}
              className={newRecord ? "recordBeat" : ""}
            >
              {newRecord ? "New record! " : ""}
              {s.best != null ? "Best " + s.best : "First run"}
              {pace != null ? " · At this time " + pace : ""}
            </span>
          )}
        </>
      )}
      {m === "stack" && (
        <>
          <span>
            {s.sudden
              ? "Tiebreak"
              : "Round " + s.roundNumber + " of " + (r.rounds ?? 3)}
          </span>
          {!room.board?.winner && (
            <span>
              {s.current} · {s.atRisk} at risk
            </span>
          )}
          {!!s.stackSize && (
            <span className="stackTrail">
              {s.stackSize > 3 && "… · "}
              {s.stack?.map((t) => t.year + " " + t.title).join(" · ")}
            </span>
          )}
          {!room.board?.winner && (s.creditStep || p === "bank") && (
            <b>
              Card {(s.stackSize ?? 0) + 1} ·{" "}
              {s.creditStep ? "Artist and title" : "Decade"} · +
              {(s.stackSize ?? 0) + 1}
            </b>
          )}
          {s.collapse && (
            <span>
              Largest loss · {s.collapse.team} −{s.collapse.points}
            </span>
          )}
          {s.success && (
            <span>
              Best bank · {s.success.team} +{s.success.points}
            </span>
          )}
        </>
      )}
      {p === "stackVote" && (
        <b>
          Other teams voting · {s.locked} / {s.total}
        </b>
      )}
      {p === "stackTie" && <b>Tied vote · Host decides</b>}
      {m === "selectors" && (
        <span>
          {p === "nominate"
            ? s.submitted + " / " + s.goal + " nominations"
            : s.finale
              ? "Sealed finale · " + s.finale + " / 4"
              : s.done + " songs played"}
        </span>
      )}
      {m === "close" && s.tie && !room.board?.winner && (
        <b>Tiebreak · Closest year</b>
      )}
      {["close", "bluff", "sale"].includes(m) && (
        <span>
          {Math.min(s.done, s.goal ?? s.done)} / {s.goal} settled
        </span>
      )}
      {m === "sale" && (
        <b>
          {s.price != null
            ? "+" + s.price + "s · " + s.group?.join(" / ")
            : s.era
              ? eraName(s.era)
              : "3s teaser"}
        </b>
      )}
      {s.locked != null &&
        !(
          "clock stack".includes(m) ||
          (m === "bluff" && p === "listen") ||
          (m === "sale" && p !== "bid" && p !== "answer")
        ) && (
          <span>
            {s.locked} / {s.total} locked
          </span>
        )}
      {m !== "clock" && s.remainingMs != null && (
        <strong role="timer">{Math.ceil(remaining / 1000)}s</strong>
      )}
      {s.summary && <strong>{s.summary}</strong>}
    </div>
  );
}
export const phaseName = (s: Session) =>
  (
    ({
      ready: "Ready to spin",
      nominate: "Choose two songs",
      listen: "Listen closely",
      holding: "Pausing…",
      speaking: "Say your answer",
      confirm: "Answer provided on time?",
      suspense: "Guesses sealed",
      checking: "Check your answer",
      invent: "Invent a title",
      read: "Listen to the DJ",
      vote: "Spot the real title",
      bid: "Bid for more time",
      extra: "Listen again",
      answer: "Send a private answer",
      judge: "DJ is checking",
      bank: "Bank or risk it?",
      credits: "Artist and title",
      stackVote: "Check artist and title",
      stackTie: "Host breaks the tie",
      sealed: "Ballot sealed",
      split: "Vote split",
      finale: "The selectors",
      void: "Draw a replacement",
      result: "Round complete",
      date: "Check the year",
    }) as Record<string, string>
  )[s.phase] ?? "Play";
const eraName = (x: string) =>
  x === "pre80" ? "Before 1980" : x === "80s90s" ? "1980–99" : "2000 onwards";
const prices = [0, 3, 7, 12];
export function Results({ s, year }: { s: Session; year?: number }) {
  const rows = s.lines ?? [],
    years = rows.flatMap((x) =>
      x.year ? [x.year - (x.margin ?? 0), x.year + (x.margin ?? 0)] : [],
    );
  if (year) years.push(year);
  const min = Math.min(...years) - 2,
    max = Math.max(...years) + 2;
  const pos = (n: number) => ((n - min) * 100) / (max - min) + "%";
  return (
    <>
      {s.titles && (
        <ol className="ballotList">
          {s.titles.map((title, i) => (
            <li key={i}>{title}</li>
          ))}
        </ol>
      )}
      {!!rows.length && (
        <div className="roundLines">
          {rows.map((x, i) => (
            <div key={i} className={x.year ? "rangeLine" : ""}>
              <strong>
                {x.team}
                {x.double ? " ×" + (s.multiplier ?? 2) : ""}
              </strong>
              {x.year != null ? (
                <>
                  <span>
                    {x.year}
                    {x.margin ? " ±" + x.margin : ""}
                  </span>
                  <div className="rangeTrack">
                    <i
                      style={{
                        left: pos(x.year - (x.margin ?? 0)),
                        right: posRight(x.year + (x.margin ?? 0)),
                      }}
                    />
                    {year && <b style={{ left: pos(year) }} />}
                  </div>
                  {x.points != null && (
                    <b>
                      {s.tie && s.done > (s.goal ?? 8)
                        ? x.distance + " off"
                        : "+" + x.points}
                    </b>
                  )}
                </>
              ) : (
                <span>
                  {x.title} · {x.text}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
  function posRight(n: number) {
    return ((max - n) * 100) / (max - min) + "%";
  }
}
function Verdict({
  move,
  op,
  team,
}: {
  move: Move;
  op: string;
  team?: string;
}) {
  return (
    <div className="playRow">
      {[false, true].map((c) => (
        <button
          key={String(c)}
          className={c ? "go" : "light"}
          onClick={() => move(op, { team, correct: c })}
        >
          {c ? "Correct" : "Incorrect"}
        </button>
      ))}
    </div>
  );
}
function YearWheel({
  move,
  team,
  s,
}: {
  move: Move;
  team: string;
  s: Session;
}) {
  const [year, setYear] = useState(1995),
    [margin, setMargin] = useState(s.tie ? 0 : 5),
    [double, mark] = useState(false);
  const left = s.balances?.find((x) => x.team === team)?.left ?? 0;
  const max = new Date().getFullYear() + 1;
  return (
    <>
      <div className="yearWheel">
        <button
          className="soft"
          aria-label="Previous year"
          onClick={() => setYear(Math.max(1000, year - 1))}
        >
          −
        </button>
        <input
          aria-label="Year guess"
          type="number"
          inputMode="numeric"
          min="1000"
          max={max}
          value={year || ""}
          onChange={(e) => setYear(+e.target.value)}
        />
        <button
          className="soft"
          aria-label="Next year"
          onClick={() => setYear(Math.min(max, year + 1))}
        >
          +
        </button>
      </div>
      <input
        aria-label="Move in five-year steps"
        type="range"
        min="1900"
        max={Math.floor(max / 5) * 5}
        step="5"
        value={Math.round(year / 5) * 5}
        onChange={(e) => setYear(+e.target.value)}
      />
      {!s.tie && (
        <>
          <div className="ruleSwitch">
            {[5, 2, 0].map((n, i) => (
              <button
                key={n}
                aria-pressed={margin === n}
                onClick={() => setMargin(n)}
              >
                {n ? "±" + n : "Exact"} · {2 ** i} pt
              </button>
            ))}
          </div>
          {left > 0 && (
            <label className="doubleBet">
              <input
                type="checkbox"
                checked={double}
                onChange={(e) => mark(e.target.checked)}
              />{" "}
              ×{s.multiplier} points · {left} left
            </label>
          )}
        </>
      )}
      <button
        className="go"
        disabled={!Number.isInteger(year) || year < 1000 || year > max}
        onClick={() => move("seal", { team, year, margin, double })}
      >
        Seal {year} for {team}
      </button>
    </>
  );
}
function BidSheet({ s, move }: { s: Session; move: Move }) {
  const [bids, set] = useState(s.active.map(() => -1));
  return (
    <>
      {s.active.map((team, i) => (
        <div key={team}>
          {team}
          <div className="ruleSwitch">
            {prices.map((n) => (
              <button
                key={n}
                aria-pressed={bids[i] === n}
                onClick={() => set(bids.map((v, j) => (i === j ? n : v)))}
              >
                {n}s
              </button>
            ))}
          </div>
        </div>
      ))}
      <button
        className="go"
        disabled={bids.includes(-1)}
        onClick={() => move("bids", { bids })}
      >
        Lock all bids
      </button>
    </>
  );
}
function Entry({
  s,
  team,
  room,
  send,
  pending,
}: { s: Session; team: string } & Props) {
  const [input, edit] = useState(""),
    [options, found] = useState<Result[]>([]),
    [searched, markSearched] = useState(false);
  const p = s.phase,
    m = room.game!.rules!.style;
  const move: Move = (op, data = {}) => {
    void send("move", { op, phase: p, team, ...data }).then((result) => {
      if (!result) return;
      if (op === "find") {
        found((result as unknown as { options: Result[] }).options);
        markSearched(true);
      } else {
        edit("");
        found([]);
        markSearched(false);
      }
    });
  };
  if (p === "stackVote")
    return <Verdict team={team} op="judgeStack" move={move} />;
  if (m === "close") return <YearWheel move={move} team={team} s={s} />;
  if (p === "bid")
    return (
      <div className="ruleSwitch">
        {prices.map((n) => (
          <button key={n} onClick={() => move("bid", { bid: n })}>
            +{n}s
          </button>
        ))}
      </div>
    );
  if (p === "invent" || p === "nominate" || p === "answer") {
    const title =
      p === "invent"
        ? "Invented title"
        : p === "nominate"
          ? "Find a song"
          : "Artist and title";
    return (
      <>
        <form
          className="privateEntry"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pending)
              move(
                p === "invent"
                  ? "invent"
                  : p === "nominate"
                    ? "find"
                    : "answer",
                { title: input, query: input, answer: input },
              );
          }}
        >
          <input
            required
            autoComplete="off"
            maxLength={p === "invent" ? 80 : 100}
            placeholder={title}
            aria-label={title}
            value={input}
            onChange={(e) => edit(e.target.value)}
          />
          <button className="go" disabled={pending}>
            {p === "nominate" ? "Find" : "Seal"}
          </button>
        </form>
        {p === "invent" && (
          <button className="soft" onClick={() => move("skip")}>
            Pass and still vote
          </button>
        )}
        {searched && !options.length && (
          <small>No songs found. Try another artist or title.</small>
        )}
        {options.map((t) => (
          <button
            key={t.token}
            className="light"
            onClick={() => move("pick", { token: t.token })}
          >
            {t.title} · {t.artist}
          </button>
        ))}
      </>
    );
  }
  return (
    <>
      <small>
        {m === "selectors"
          ? "Who picked it? If it was you, cast a decoy."
          : "Which title is real?"}
      </small>
      {(s.titles ?? s.active).map((text, i) => (
        <button
          key={i}
          className="light"
          disabled={s.titles ? s.own?.[i] === team : text === team}
          onClick={() => move("vote", { choice: s.titles ? i : text })}
        >
          {text}
        </button>
      ))}
    </>
  );
}

export function PartyPlayer({
  room,
  send,
  pending,
  deal,
  rematch,
  scores,
}: { deal: ReactNode; rematch: () => void; scores: () => void } & Props) {
  const b = room.board!,
    s = b.session!,
    p = s.phase,
    r = room.game!.rules!,
    m = r.style;
  const [date, setDate] = useState(""),
    [decade, setDecade] = useState(1990),
    [choice, setChoice] = useState(""),
    [seller, setSeller] = useState("");
  const move: Move = (op, data = {}) =>
    void send("move", { op, phase: p, ...data });
  const canCall =
    m === "clock" &&
    (!r.rotateWord || s.control) &&
    !b.watching &&
    (r.shared || b.mine || room.host || !room.game?.teams.length);
  const canBuzz =
    canCall &&
    p === "listen" &&
    room.active &&
    !!room.timer?.remainingMs &&
    room.state === "playing" &&
    room.timer.running &&
    !room.timer.pending;
  const canFlip = canCall && p === "speaking";
  const who =
    p === "nominate"
      ? (s.entries?.filter((x) => x.count < 2).map((x) => x.team) ?? [])
      : s.choices;
  const team = who.includes(choice) ? choice : who[0];
  const input =
    ["bid", "answer", "vote", "invent", "nominate", "stackVote"].includes(p) ||
    (p === "listen" && ["close", "selectors"].includes(m));
  const final = s.creditStep;
  const hint = phaseName(s);
  return (
    <>
      <CardFace
        room={room}
        pending={pending}
        song={b.answer}
        action={canFlip ? "Flip to check the answer" : hint}
        caption={
          canFlip
            ? "Flip to check the answer"
            : p === "confirm"
              ? "Confirm below"
              : hint
        }
        idleTitle={room.round ? "Paused" : "Ready"}
        flip={canFlip ? () => move("answer") : undefined}
      />
      <div className="partyControls">
        <PartyInfo room={room} />
        {b.winner && (
          <h2>
            {m === "clock"
              ? "Time’s up · " + b.scores[0].count + " points"
              : b.winner + " wins!"}
          </h2>
        )}
        {(p === "ready" || p === "nominate") && <p>{modes[m][4]}</p>}
        {p === "date" && <b>Ask the host to enter the printed year.</b>}
        {p === "invent" && <b>Invent a title or pass.</b>}
        {p === "suspense" && <b>Guesses locked · Year in three beats</b>}
        {p === "split" && <b>Vote split · Includes decoys</b>}
        {p !== "vote" && <Results s={s} year={b.answer?.year} />}
        {input &&
          !b.watching &&
          (p === "bid" && r.shared && room.host ? (
            <BidSheet s={s} move={move} />
          ) : team ? (
            <>
              <label className="entryTeam">
                {r.shared
                  ? p === "stackVote"
                    ? "Vote for "
                    : "Enter slip for "
                  : "Playing as "}
                {who.length === 1 ? (
                  <strong>{team}</strong>
                ) : (
                  <select
                    value={team}
                    onChange={(e) => setChoice(e.target.value)}
                  >
                    {who.map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                )}
              </label>
              <Entry
                key={p + ":" + team}
                {...{ s, team, room, send, pending }}
              />
            </>
          ) : (
            <small>Waiting for the other players.</small>
          ))}
        {m === "clock" && (
          <>
            {p === "listen" && canCall && (
              <>
                <button
                  className="buzzNow"
                  disabled={pending || !canBuzz}
                  onClick={() => move("lock")}
                >
                  <BellRing />
                  Buzz!
                </button>
                {!s.passed && (
                  <button
                    className="soft"
                    disabled={pending || !canBuzz}
                    onClick={() => move("pass")}
                  >
                    Pass · once per run
                  </button>
                )}
              </>
            )}
            {p === "speaking" && (
              <p>
                {canCall
                  ? "Say the answer aloud, then flip the record."
                  : r.rotateWord
                    ? s.current + " has the final word."
                    : "Waiting for the team."}{" "}
                The shared clock is paused.
              </p>
            )}
            {(p === "checking" || p === "confirm") && (
              <div className="votes" aria-live="polite">
                <h3>
                  {p === "confirm"
                    ? "Answer provided on time?"
                    : "Did you get it right?"}
                </h3>
                {canCall ? (
                  <>
                    {p === "confirm" && (
                      <p>Yes reveals for checking. No gives zero points.</p>
                    )}
                    <DecisionButtons
                      key={p}
                      confirm={p === "confirm"}
                      delay={s.verdictDelayMs}
                      pending={pending}
                      decide={(ok) =>
                        p === "confirm"
                          ? move("answer", { onTime: ok })
                          : move("mark", { correct: ok })
                      }
                    />
                  </>
                ) : (
                  <p>Waiting for {r.rotateWord ? s.current : "the team"}.</p>
                )}
              </div>
            )}
            {s.canSeeScores && (p === "ready" || b.winner) && (
              <button className="soft" onClick={scores}>
                All-time high scores
              </button>
            )}
          </>
        )}
        {p === "stackTie" && room.host && !b.watching && (
          <Verdict key="decide" op="judgeStack" move={move} />
        )}
        {m === "stack" && s.control && (
          <>
            {p === "listen" && (
              <div className="privateEntry">
                {!final && (
                  <select
                    aria-label="Decade"
                    value={decade}
                    onChange={(e) => setDecade(+e.target.value)}
                  >
                    {Array.from(
                      {
                        length: Math.floor(new Date().getFullYear() / 10) - 189,
                      },
                      (_, i) => (
                        <option value={1900 + 10 * i} key={i}>
                          {1900 + 10 * i}s
                        </option>
                      ),
                    )}
                  </select>
                )}
                <button
                  className="go"
                  onClick={() => move("guess", { decade })}
                >
                  {final ? "Check artist and title" : "Lock decade"}
                </button>
              </div>
            )}
            {p === "credits" && <Verdict op="mark" move={move} />}
            {s.canBank && (
              <div className="playRow">
                <button className="light" onClick={() => move("bank")}>
                  Bank {s.atRisk}
                </button>
                {p === "bank" && (
                  <button className="go" onClick={() => move("risk")}>
                    Risk it · {s.atRisk! + s.stackSize! + 1} if right
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {m === "bluff" && room.host && p === "listen" && (
          <button className="go" onClick={() => move("write")}>
            Start writing · 25s
          </button>
        )}
        {p === "read" && room.host && s.slide != null && (
          <button
            className="go"
            disabled={pending}
            onClick={() => move("slide", { slide: s.slide })}
          >
            Title {s.slide + 1} of {s.titleCount} ·{" "}
            {s.slide + 1 === s.titleCount ? "Open voting" : "Next"}
          </button>
        )}
        {s.judge && (
          <details>
            <summary>DJ only · Check answers privately</summary>
            <strong>
              {s.judge.title} · {s.judge.artist}
            </strong>
            {s.judge.entries.map((a) => (
              <div key={a.team}>
                <p>
                  {a.team} · {a.text}
                </p>
                <Verdict op="judge" team={a.team} move={move} />
              </div>
            ))}
          </details>
        )}
        {p === "split" && room.host && (
          <button className="go" onClick={() => move("identify")}>
            Show selectors
          </button>
        )}
        {p === "finale" && room.host && (
          <button className="go" onClick={() => move("finish")}>
            Finish and clear selectors
          </button>
        )}
        {s.correctable &&
          (s.disputed || p === "date" ? (
            <div className="privateEntry">
              <input
                aria-label="Corrected year"
                inputMode="numeric"
                placeholder="Printed year"
                value={date}
                maxLength={4}
                onChange={(e) => setDate(e.target.value)}
              />
              <button
                className="go"
                onClick={() => move("date", { year: Number(date) })}
              >
                Rescore
              </button>
            </div>
          ) : (
            <button className="textBtn" onClick={() => move("dispute")}>
              Dispute year
            </button>
          ))}
        {s.disputed && !room.host && <b>Host is checking the year</b>}
        {s.canDraw && !s.era && !!s.sellers?.length && (
          <details>
            <summary>Seller’s choice · once per team</summary>
            <select
              aria-label="Choose seller"
              value={seller}
              onChange={(e) => setSeller(e.target.value)}
            >
              <option value="" disabled>
                Team
              </option>
              {s.sellers.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <div className="ruleSwitch">
              {["pre80", "80s90s", "modern"].map((era) => (
                <button
                  key={era}
                  disabled={!seller}
                  onClick={() => move("era", { team: seller, era })}
                >
                  {eraName(era)}
                </button>
              ))}
            </div>
          </details>
        )}
        {room.timer?.issue && <p className="warning">{room.timer.issue}</p>}
        {room.host &&
          ["listen", "extra"].includes(p) &&
          room.active &&
          (!room.timer?.seconds || !!room.timer.remainingMs) && (
            <button
              className="soft"
              disabled={pending || room.timer?.pending}
              onClick={() =>
                send("control", {
                  action: room.state === "playing" ? "pause" : "play",
                })
              }
            >
              {room.state === "playing" ? "Pause" : "Resume"}
            </button>
          )}
        {b.winner && room.host && (
          <button className="go" onClick={rematch}>
            Rematch
          </button>
        )}
        {!!s.missing?.length && !b.winner && (
          <p role="status">
            Waiting for phones · {s.missing.join(", ")}. Choose a seat from the
            team menu.
          </p>
        )}
        {deal}
      </div>
    </>
  );
}
