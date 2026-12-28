import { useEffect, useRef, useState } from "react";
import {
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Lightbulb,
  LockKeyhole,
  Mic2,
  Pause,
  Play,
  RotateCcw,
  Timer,
  WandSparkles,
  X,
} from "lucide-react";
import {
  api,
  initialRules,
  oneBuzzPerSong,
  message,
  type Room,
  type Answer,
  type Gap,
} from "./api";
import { CardFace } from "./card-face";
import { Modal } from "./dialogs";

export function useTurn(room: Room, notify: (s: string) => void) {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  async function send(action: string, data: object = {}) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      return await api<Answer | { tapped: true }>(action, {
        round: room.round,
        attempt: room.board?.attempt,
        ...data,
      });
    } catch (e) {
      notify(message(e));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return { pending, send };
}
type Cmd = ReturnType<typeof useTurn>["send"];
type Props = { room: Room; send: Cmd; pending: boolean };
export const gapLabel = ({ before, after }: Gap) =>
  before && after
    ? before + " – " + after
    : before
      ? "After " + before
      : "Before " + after;

export function TurnFace({ room, send, pending }: Props) {
  const b = room.board!,
    rules = room.game?.rules ?? initialRules;
  const [local, setLocal] = useState<Answer>();
  const [covered, setCovered] = useState(false);
  const c = b.contest;
  const buzz = rules.style === "buzz";
  const timeline = rules.style === "timeline";
  const privateFlip =
    !b.watching &&
    rules.style === "classic" &&
    !rules.guard &&
    rules.reveal === "private";
  const ready = b.readiness;
  const release =
    b.canRelease ||
    (!timeline &&
      !buzz &&
      room.host &&
      rules.reveal === "together" &&
      !!ready &&
      ready.total === ready.ready &&
      !b.released);
  const song = b.peek ? local : covered ? undefined : b.answer || local;
  const canTap =
    !buzz &&
    (b.peek ||
      (privateFlip && (room.host || room.guestScans)) ||
      (ready?.playing && !b.tapped));
  let caption = "Waiting for players",
    action = "",
    flip: (() => void) | undefined;
  if (song) {
    if (!buzz) {
      caption = action = "Hide song";
      flip = () => {
        // Hiding a private peek must not cover the team's later reveal.
        setCovered(!!b.answer);
        setLocal(undefined);
      };
    }
  } else if (c) {
    caption =
      c.phase === "answer"
        ? c.own
          ? oneBuzzPerSong(rules)
            ? "Flip for everyone"
            : "Tap to check privately"
          : c.own === false
            ? "Waiting for " + b.buzz
            : "Answer time"
        : c.phase === "confirm"
          ? c.canDecide
            ? "Confirm below"
            : "Waiting for confirmation"
          : c.canDecide && !c.own
            ? "Mark the answer below"
            : "Private check";
    if (c.phase === "answer" && c.own) {
      action = caption;
      flip = () => void send("judge");
    }
  } else if (buzz && room.timer?.recovery && !b.result) {
    if (room.host) {
      caption = action =
        room.timer.recovery === "pause"
          ? "Flip to pause & reveal"
          : "Flip to end & reveal";
      flip = () => void send("release");
    } else caption = "Waiting for the host to flip";
  } else if (b.challenge?.phase === "open") {
    caption = "Claim a free gap below";
    if (!b.challenge.teams?.length)
      caption = b.challenge.full ? "Claims are in" : "Waiting for rivals";
  } else if (b.canFlipForAll) {
    caption = action = "Flip for everyone";
    flip = () => void send("reveal");
  } else if (release) {
    caption = action = timeline
      ? rules.tokens
        ? "Flip to check the song"
        : "Flip to reveal & score"
      : "Flip for everyone";
    flip = () => void send("release");
  } else if (b.answer || canTap) {
    caption = b.peek
      ? "Tap to peek"
      : ready
        ? "Tap when ready"
        : "Tap to reveal";
    action = b.peek ? "Peek at answer" : "Reveal song";
    flip = async () => {
      if (b.answer) {
        setLocal(b.answer);
        setCovered(false);
        return;
      }
      const response = await send("reveal");
      if (response && "title" in response) {
        setLocal(response);
        setCovered(false);
      }
    };
  } else if (buzz)
    caption = b.out.includes(b.mine || "")
      ? "Out this song"
      : "Buzz when you know it";
  else if (timeline)
    caption =
      b.gap || b.joker
        ? "Waiting for reveal"
        : b.canAnswer
          ? "Pick a gap to reveal"
          : "Waiting for " + (room.team || "the team");
  else if (ready && b.tapped) {
    caption =
      ready.ready === ready.total ? "Waiting for host" : "Waiting for everyone";
    action = caption;
  } else if (b.result) caption = "Turn complete";
  return (
    <CardFace
      room={room}
      song={song}
      idleTitle={room.timer?.recovery ? "Unconfirmed" : undefined}
      caption={caption}
      action={action || caption}
      flip={flip}
      pending={pending}
    />
  );
}
export function Transport({
  room,
  send,
  pending,
  redraw,
}: Props & { redraw: () => void }) {
  const b = room.board!,
    timer = room.timer!,
    rules = room.game?.rules ?? initialRules;
  const buying = !b.watching && timer.canBuy && (room.host || room.guestScans);
  const free = rules.style === "timeline";
  const tokens = b.scores.find((s) => s.team === room.team)?.tokens;
  const extra = timer.extra === 60 ? "1m" : timer.extra + "s";
  const playing =
    timer.starting || room.state === "playing" || room.state === "loading";
  const disabled = pending || timer.pending || !!b.buzz;
  const help = b.watching
    ? "Watching only"
    : b.buzz || b.attempt
      ? "Time and redraw locked after the first buzz"
      : free && timer.canBuy
        ? "Add time if the table agrees. No token needed."
        : tokens === 0 && b.canAnswer && rules.redraw
          ? "No tokens left. Name the artist and title to earn one."
          : !room.host
            ? "Host controls playback"
            : timer.canBuy
              ? "Spend a token to keep listening"
              : "";
  return (
    <>
      {b.tools?.wager &&
        !b.tools.betCall &&
        !b.released &&
        !b.challenge &&
        (b.canAnswer || room.host) &&
        timer.remainingMs === 0 && (
          <div className="playRow">
            <button
              className="light"
              onClick={() =>
                send("table-tool", { op: "bet-call", answered: false })
              }
            >
              No answer
            </button>
            <button
              className="go"
              onClick={() =>
                send("table-tool", { op: "bet-call", answered: true })
              }
            >
              Answered in 5s
            </button>
          </div>
        )}
      <div
        className="transportRow"
        role="group"
        aria-label="Playback"
        aria-describedby={help ? "playback-reason" : undefined}
      >
        <button
          className="pause"
          aria-label={playing ? "Pause" : "Play"}
          title={room.host ? "Playback" : "Host controls playback"}
          disabled={
            disabled ||
            !room.host ||
            (!playing && !!timer.seconds && timer.remainingMs === 0) ||
            (!room.active && !timer.starting && timer.recovery !== "pause")
          }
          onClick={() =>
            send("control", { action: playing ? "pause" : "play" })
          }
        >
          {playing ? (
            <Pause fill="currentColor" />
          ) : (
            <Play fill="currentColor" />
          )}
        </button>
        <button
          className={buying ? "buy buyTimeActive" : "buy"}
          title={free ? "Extra time is free" : "1 token"}
          disabled={!buying || disabled}
          onClick={() => send("buy-time", { purchases: timer.purchases })}
        >
          {free ? <Timer /> : <Coins />}
          {free
            ? timer.extra
              ? "Add " + extra
              : "Play rest"
            : timer.extra
              ? "Buy +" + extra
              : "Buy rest"}
        </button>
        <button
          aria-label="Redraw 1 token"
          disabled={disabled || !b.canRedraw}
          onClick={redraw}
        >
          <RotateCcw />
          Redraw
        </button>
      </div>
      {help && (
        <small className="transportHelp" id="playback-reason">
          {help}
        </small>
      )}
      {rules.letters && (
        <div className="hints">
          <span>
            <Lightbulb />
            Hints <i>·</i> {free ? "Free" : "1 token"}
          </span>
          {(["artist", "title"] as const).map((field) => (
            <button
              key={field}
              aria-label={field === "artist" ? "Artist hint" : "Title hint"}
              disabled={!b.canAnswer || pending || !!b.letters?.[field]}
              onClick={() => send("letter", { field })}
            >
              <span>{field}</span>
              {b.letters?.[field] ? (
                <b>{b.letters[field]}</b>
              ) : (
                <ChevronRight />
              )}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function Placement({ room, send, pending }: Props) {
  const b = room.board!;
  const [extra, setExtra] = useState("");
  const [version, setVersion] = useState(0);
  const paper = room.game?.rules?.paper;
  const challenges = room.game?.rules?.challenges;
  const tokens = b.scores.find((s) => s.team === room.team)?.tokens;
  const [lo, setLo] = useState(""),
    [hi, setHi] = useState("");
  const years = (b.scores.find((s) => s.team === room.team)?.cards ?? [])
    .map((t) => t.year)
    .filter((y): y is number => !!y);
  function choose(data: object) {
    void send("place", { ...data, change: !!b.gap, gapVersion: version });
    setExtra("");
  }
  function show(next: "paper" | "all" | "joker") {
    setVersion(b.gapVersion ?? 0);
    setLo(String(b.gap?.before ?? ""));
    setHi(String(b.gap?.after ?? ""));
    setExtra(next);
  }
  const choices = Array.from({ length: years.length + 1 }, (_, i) => (
    <button
      type="button"
      className="soft"
      key={i}
      disabled={pending}
      onClick={() => choose({ index: i })}
    >
      {gapLabel({ before: years[i - 1] ?? null, after: years[i] ?? null })}
    </button>
  ));
  if (!b.canAnswer) return null;
  if (b.joker)
    return (
      <div className="pickSummary">
        <WandSparkles /> Joker ready · Flip to place automatically
      </div>
    );
  const joker = !room.game?.rules?.trade &&
    (tokens != null || room.game?.rules?.physical) && (
      <button
        type="button"
        className="joker"
        aria-label="Joker for 3 tokens"
        disabled={!b.canJoker || pending}
        onClick={() => show("joker")}
      >
        <WandSparkles /> Joker · 3 <Coins />
      </button>
    );
  return (
    <section className="placement">
      {challenges && (
        <small className="lockHint">
          A placement locks your gap and starts the 10s challenge.
        </small>
      )}
      {(paper || b.gap) && joker && <div className="jokerRow">{joker}</div>}
      {b.gap ? (
        <div className="pickSummary">
          <LockKeyhole /> Placed <strong>{gapLabel(b.gap)}</strong>
          <button
            className="textBtn"
            onClick={() => show(paper ? "paper" : "all")}
          >
            Change gap
          </button>
        </div>
      ) : paper ? (
        <button className="light paperButton" onClick={() => show("paper")}>
          Enter bordering years
        </button>
      ) : (
        <>
          <div className="rowTitle">
            <h3>{joker ? "Pick a gap" : "Pick the gap"}</h3>
            {joker}
            <button className="moreGaps" onClick={() => show("all")}>
              All {years.length + 1} gaps <ChevronDown />
            </button>
          </div>
          <div className="gaps">{choices}</div>
        </>
      )}
      {!paper && !b.gap && room.layout === "sleeve" && !!years.length && (
        <div className="historyShortcut">
          <span className="miniYears">
            {years.slice(0, 4).map((y, i) => (
              <span key={i}>{y}</span>
            ))}
            {years.length > 4 && <span>+{years.length - 4}</span>}
          </span>
        </div>
      )}
      {extra === "joker" && (
        <Modal
          heading="Use a Joker?"
          close={() => setExtra("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              {room.team} will spend 3 of {tokens} tokens. Flip when ready to
              place the song correctly. Rivals cannot challenge a Joker.
            </p>
            <button
              className="primary"
              disabled={!b.canJoker || pending}
              onClick={() => {
                void send("joker", { gapVersion: version });
                setExtra("");
              }}
            >
              Spend 3 tokens
            </button>
            <button className="soft" onClick={() => setExtra("")}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {(extra === "paper" || extra === "all") && (
        <Modal
          heading={extra === "all" ? "Pick the gap" : "Paper timeline"}
          close={() => setExtra("")}
        >
          <div className="stack">
            <p>
              Equal years count on either side.
              {challenges && " Placing starts the 10s challenge."}
            </p>
            {extra === "all" ? (
              <div className="gapList">{choices}</div>
            ) : (
              <form
                className="paper"
                onSubmit={(e) => {
                  e.preventDefault();
                  choose({
                    before: lo ? +lo : null,
                    after: hi ? +hi : null,
                  });
                }}
              >
                <label>
                  Earlier year
                  <input
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    value={lo}
                    onChange={(e) => setLo(e.target.value)}
                    placeholder="Open"
                  />
                </label>
                <label>
                  Later year
                  <input
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    value={hi}
                    onChange={(e) => setHi(e.target.value)}
                    placeholder="Open"
                  />
                </label>
                <button className="primary" disabled={pending || !(lo || hi)}>
                  Lock gap
                </button>
              </form>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
export function ChallengePanel({ room, pending, send }: Props) {
  const b = room.board!,
    c = b.challenge!;
  const [picked, pick] = useState("");
  const [earlier, setEarlier] = useState("");
  const [later, setLater] = useState("");
  const teams = c.teams ?? [];
  const team = teams.includes(picked)
    ? picked
    : !picked && b.mine && teams.includes(b.mine)
      ? b.mine
      : teams.length === 1
        ? teams[0]
        : "";
  const eligible = c.claims.filter((c) => c.valid);
  const years = (b.scores.find((s) => s.team === room.team)?.cards ?? [])
    .map((t) => t.year)
    .filter((y): y is number => !!y);
  const paper = room.game?.rules?.paper;
  const tracked = room.game?.rules?.tokens && !room.game?.rules.physical;
  const balance = (name?: string) =>
    b.scores.find((s) => s.team === name)?.tokens;
  const awarded = c.phase === "award";
  const selecting = teams.length > 0;
  const claim = (data: object) => void send("challenge", { team, ...data });
  if (awarded)
    return (
      <section className="stealPanel" aria-label="Successful challengers">
        <strong>
          {room.team} missed · {b.answer?.year}
        </strong>
        <p>
          {room.host
            ? "Award the card to a successful challenger."
            : "Waiting for the host to award the card."}
        </p>
        {eligible.map(({ team, gap }) =>
          room.host ? (
            <button
              className="go"
              key={team}
              disabled={pending}
              aria-label={"Award card to " + team}
              onClick={() =>
                send("award-steal", { team, year: b.answer?.year })
              }
            >
              <Check /> Award to {team} · {gapLabel(gap)}
            </button>
          ) : (
            <strong key={team}>
              {team} · {gapLabel(gap)}
            </strong>
          ),
        )}
      </section>
    );
  return (
    <section className="stealPanel" aria-label="Timeline challenges">
      <div className="claimTop">
        <strong>
          {room.team} · {gapLabel(b.gap!)}
        </strong>
        <span>
          <Coins /> 1 token
        </span>
      </div>
      {selecting ? (
        <>
          {teams.length > 1 ? (
            <label className="rivalPick">
              Claim for
              <select
                value={team}
                onChange={(event) => pick(event.target.value)}
                aria-label="Challenging team"
              >
                <option value="" disabled>
                  Choose rival
                </option>
                {teams.map((name) => (
                  <option key={name} value={name}>
                    {name}
                    {tracked && " · " + balance(name) + " left"}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>
              Claim a gap for <strong>{team}</strong>.{" "}
              {tracked
                ? "Balance · " + balance(team) + "/5"
                : "Pay at the table."}
            </p>
          )}
          <button
            type="button"
            className="soft rivalPass"
            disabled={!team || pending}
            onClick={() => send("table-tool", { op: "pass", team })}
          >
            Pass{team ? " · " + team : ""}
          </button>
          {paper ? (
            <form
              className="paperClaim"
              onSubmit={(event) => {
                event.preventDefault();
                if (team && (earlier || later))
                  claim({
                    before: earlier ? Number(earlier) : null,
                    after: later ? Number(later) : null,
                  });
              }}
            >
              <input
                aria-label="Challenger earlier year"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                value={earlier}
                placeholder="Earlier"
                onChange={(e) => setEarlier(e.target.value)}
              />
              <input
                aria-label="Challenger later year"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                value={later}
                placeholder="Later"
                onChange={(e) => setLater(e.target.value)}
              />
              <button
                className="go"
                disabled={!team || pending || !(earlier || later)}
              >
                Claim
              </button>
            </form>
          ) : (
            <div className="claimGrid">
              {Array.from({ length: years.length + 1 }, (_, index) => {
                const taken =
                  index === b.gapIndex
                    ? room.team
                    : c.claims.find((choice) => choice.index === index)?.team;
                const label = gapLabel({
                  before: years[index - 1] ?? null,
                  after: years[index] ?? null,
                });
                return (
                  <button
                    key={index}
                    type="button"
                    className={taken ? "taken" : "free"}
                    disabled={!!taken || !team || pending}
                    aria-label={
                      taken ? label + " taken by " + taken : "Claim " + label
                    }
                    onClick={() => claim({ index })}
                  >
                    <strong>{label}</strong>
                    <small>{taken ?? "Claim"}</small>
                  </button>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <p role="status">
          {c.phase === "closed"
            ? b.canRelease
              ? "Flip the record to check the placements."
              : "Waiting for the active team or host to flip."
            : c.claims.some((v) => v.team === b.mine)
              ? tracked
                ? "Gap reserved. 1 token spent."
                : "Gap reserved. Spend one token at the table."
              : b.mine !== room.team && balance(b.mine) === 0
                ? "No tokens left to challenge."
                : c.full
                  ? "All available claims are in. Wait for the countdown."
                  : "Rivals have ten seconds to claim a free gap."}
        </p>
      )}
      {c.phase === "closed" && c.claims.some((v) => v.team === b.mine) && (
        <small>
          {tracked
            ? "Gap reserved. 1 token spent."
            : "Gap reserved. Spend one token at the table."}
        </small>
      )}
      {(!selecting || paper) && c.claims.length > 0 && (
        <div className="claimList">
          {c.claims.map((v) => (
            <span key={v.team}>
              <Coins /> {v.team} · {gapLabel(v.gap)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

export function PlacementResult({ room }: { room: Room }) {
  const b = room.board!,
    c = b.challenge,
    scored = b.answer?.year;
  if (!b.gap || !scored || b.peek) return null;
  if (b.joker)
    return (
      <p>
        Joker placed {scored}
        {b.gap.before || b.gap.after ? " · " + gapLabel(b.gap) : ""}
      </p>
    );
  if (b.result === "stolen" && b.inserted)
    return (
      <p>
        {b.awarded} adds {scored}
        {b.inserted.before || b.inserted.after
          ? " · " + gapLabel(b.inserted)
          : " to their timeline"}
        .{!b.winner && " Next turn · " + room.nextTeam}
      </p>
    );
  const tied = c?.claims.filter((v) => v.valid);
  if (b.result === "won" && tied?.length)
    return (
      <p>
        {scored} fits {tied.length === 1 ? "both" : "multiple"} placements.{" "}
        {room.team} keeps the card. {tied.map((t) => t.team).join(", ")}{" "}
        {tied.length === 1 ? "spends one token" : "spend one token each"}.
      </p>
    );
  return (
    <p>
      {gapLabel(b.gap)} · {scored}
      {scored === b.gap.before || scored === b.gap.after
        ? " counts on either side"
        : b.awarded
          ? " fits"
          : " falls outside the gap"}
      {c?.claims.length
        ? " · " +
          c.claims.length +
          " token" +
          (c.claims.length === 1 ? "" : "s") +
          " spent"
        : ""}
    </p>
  );
}

export function Guess({ room, pending, send }: Props) {
  const b = room.board!;
  const [guess, setGuess] = useState("");
  if (!room.team) return null;
  if (b.guess || !b.canAnswer)
    return (
      <div className="locked">
        <LockKeyhole />
        <span>
          {b.guess ||
            (b.peek
              ? "Peek privately with the disc"
              : b.released
                ? "Answer revealed"
                : b.tapped
                  ? "Your answer is locked"
                  : room.team + " is guessing")}
        </span>
      </div>
    );
  return (
    <form
      className="answerField"
      onSubmit={(e) => {
        e.preventDefault();
        if (guess.trim()) void send("guess", { guess });
      }}
    >
      <input
        aria-label="Song title and artist"
        placeholder={
          room.game?.rules?.style === "timeline"
            ? "Optional team guess"
            : "Title and artist"
        }
        value={guess}
        maxLength={100}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => setGuess(e.target.value)}
      />
      <button
        className="lock"
        aria-label="Lock answer"
        disabled={pending || !guess.trim()}
      >
        <LockKeyhole />
        Lock
      </button>
    </form>
  );
}

export function DecisionButtons({
  confirm,
  delay,
  pending,
  decide,
}: {
  confirm: boolean;
  delay?: number;
  pending: boolean;
  decide: (ok: boolean) => void;
}) {
  // Remount for each question. Hold from the first render, even when a
  // phone received the phase change later than the rest of the table.
  const [wait] = useState(delay ?? 0);
  const [locked, setLocked] = useState(wait > 0);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setLocked(false), wait);
    return () => window.clearTimeout(timer);
  }, [wait]);
  return (
    <div className="playRow" aria-busy={locked}>
      {[false, true].map((ok) => (
        <button
          key={String(ok)}
          disabled={pending || locked}
          className={ok ? "go" : "light"}
          onClick={() => decide(ok)}
        >
          {ok ? <Check /> : <X />}
          {confirm ? (ok ? "Yes" : "No") : ok ? "Correct" : "Incorrect"}
        </button>
      ))}
    </div>
  );
}

export function SongCheck({ room, pending, send }: Props) {
  const b = room.board!;
  const balance = b.scores.find((s) => s.team === room.team)?.tokens;
  return (
    <div className="votes songCheck" aria-live="polite">
      <h3>Artist and title correct?</h3>
      {b.guess && <p className="songGuess">{b.guess}</p>}
      <p>
        {!b.canCheckSong
          ? "Waiting for " + room.team + " or the host."
          : b.tools?.wager
            ? b.tools.betCall === "missed"
              ? "The bet was missed. Continue to score the placement."
              : "Correct returns the stake plus a token, up to 5."
            : balance === 5
              ? "Already at 5 tokens. Placement scores separately."
              : "Correct earns 1 token. Placement scores separately."}
      </p>
      {b.canCheckSong && b.tools?.betCall === "missed" ? (
        <button
          className="go"
          onClick={() => send("check-song", { correct: false })}
        >
          Score placement
        </button>
      ) : (
        b.canCheckSong && (
          <DecisionButtons
            confirm={false}
            pending={pending}
            decide={(correct) => send("check-song", { correct })}
          />
        )
      )}
    </div>
  );
}

export function Buzzer({ room, pending, send }: Props) {
  const b = room.board!,
    c = b.contest;
  const out = b.out.includes(b.mine || "");
  const rules = room.game?.rules ?? initialRules;
  const shared = rules.shared;
  const oneBuzz = oneBuzzPerSong(rules);
  const trust = rules.voting === false;
  if (c?.phase === "assign")
    return (
      <div className="votes" aria-live="polite">
        <h3>
          {c.own ? "Who gets the point?" : "Waiting for the shared phone"}
        </h3>
        {c.own && (
          <div className="teamAward">
            {b.scores.map(({ team }) => (
              <button
                key={team}
                className="light"
                disabled={pending}
                onClick={() => send("assign-buzz", { team })}
              >
                {team}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  if (!c && room.timer?.recovery)
    return (
      <div className="quiet" role="status">
        {room.host
          ? "Flip the card to show the answer and end this song without a point."
          : "The host can end this song without a point."}
      </div>
    );
  if (!c)
    return (
      <div className="buzzBox">
        <div className="buzzInfo">
          {b.buzz
            ? b.buzz + " buzzed first"
            : out
              ? "Your team sits this song out."
              : b.out.length
                ? b.out.join(", ") + " out this song"
                : shared
                  ? b.canBuzz
                    ? b.attempt
                      ? "Next player can buzz. Track misses at the table."
                      : "First to tap answers."
                    : "Buzz on the shared phone."
                  : !b.mine
                    ? "Join a team before the next song."
                    : "First to buzz gets " +
                      (room.game?.rules?.answerSeconds ?? 10) +
                      " seconds to answer."}
        </div>
        <button
          className="buzzNow"
          disabled={
            pending ||
            !b.canBuzz ||
            room.timer?.pending ||
            !room.active ||
            room.state !== "playing"
          }
          onClick={() => send("buzz")}
        >
          <BellRing />
          {out ? "Out this song" : "Buzz!"}
        </button>
      </div>
    );
  if (c.phase === "answer")
    return (
      <div className="speakNote">
        <Mic2 />
        <div>
          <h3>{c.own ? "Answer out loud" : b.buzz + " buzzed first"}</h3>
          <p>
            {c.own
              ? oneBuzz
                ? "Then flip the disc for everyone."
                : "Then tap the disc to check privately."
              : "The song clock is paused."}
          </p>
        </div>
      </div>
    );
  const vote = c.phase === "vote",
    tie = c.phase === "tie",
    confirm = c.phase === "confirm";
  const canAct = vote ? c.canVote : tie ? room.host : c.canDecide;
  const question = confirm
    ? "Answer provided on time?"
    : vote || (!tie && !c.own)
      ? "Was " + b.buzz + " correct?"
      : tie
        ? "Host breaks the tie"
        : "Did you get it right?";
  let guidance: string;
  if (vote) {
    const waiting = c.waiting?.length
      ? " · Waiting for " + c.waiting.join(", ")
      : "";
    guidance = c.voted + " of " + c.total + " other teams voted" + waiting;
  } else if (tie) {
    guidance = c.yes + " correct · " + c.yes + " incorrect";
  } else if (confirm) {
    if (!canAct) guidance = "Waiting for a playing phone to confirm.";
    else {
      const yes = oneBuzz
        ? "Yes reveals the song for everyone."
        : "Yes opens a private check.";
      // The voters include every other team, including earlier misses.
      const no =
        !shared && c.total === b.out.length
          ? "No ends the song for the last team."
          : "No resumes the song for the others.";
      guidance = yes + " " + no;
    }
  } else if (!canAct) {
    guidance = b.released
      ? "Waiting for the verdict."
      : "The answer stays hidden until a claim.";
  } else if (shared) {
    guidance = oneBuzz
      ? "Tap Correct to choose a team. Incorrect ends the song."
      : "Correct lets you choose who scores.";
  } else if (trust) {
    guidance = "First tap counts. Correct gives " + b.buzz + " one point.";
  } else {
    guidance = oneBuzz
      ? "Tap Correct for a team vote."
      : "Tap Correct to share the song for a vote.";
  }
  return (
    <div className="votes" aria-live="polite">
      <h3>
        {canAct
          ? question
          : tie
            ? "Host decides"
            : vote
              ? "Teams are voting"
              : shared
                ? "Waiting for the shared phone"
                : confirm
                  ? "Waiting for " + b.buzz
                  : b.buzz + " is checking"}
      </h3>
      <p>{guidance}</p>
      {canAct && (
        <DecisionButtons
          key={[room.round, b.attempt, c.phase].join("/")}
          confirm={confirm}
          delay={c.verdictDelayMs}
          pending={pending}
          decide={(ok) =>
            confirm
              ? send("timely", { onTime: ok })
              : send(tie ? "tie" : vote ? "vote" : "verdict", { correct: ok })
          }
        />
      )}
    </div>
  );
}

export function PaperScore({ room, send, pending }: Props) {
  const [year, setYear] = useState(String(room.board!.answer?.year || ""));
  return (
    <div className="paperScore">
      <input
        inputMode="numeric"
        aria-label="Card year"
        placeholder="Year"
        value={year}
        maxLength={4}
        onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
      />
      <button
        className="go"
        disabled={pending || year.length !== 4}
        onClick={() => send("end-turn", { year: +year, won: true })}
      >
        {room.board!.gap || room.board!.joker ? "Score placement" : "Won"}
      </button>
      {!room.board!.gap && !room.board!.joker && (
        <button
          className="light"
          disabled={pending}
          onClick={() => send("end-turn", { won: false })}
        >
          Missed
        </button>
      )}
    </div>
  );
}
