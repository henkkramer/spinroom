import { useRef, useState } from "react";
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
  X,
} from "lucide-react";
import {
  api,
  initialRules,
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
          ? "Tap to check privately"
          : c.own === false
            ? "Waiting for " + b.buzz
            : "Answer time"
        : c.phase === "confirm"
          ? c.own
            ? "Confirm below"
            : "Waiting for confirmation"
          : "Private check";
    if (c.phase === "answer" && c.own) {
      action = caption;
      flip = () => void send("judge");
    }
  } else if (b.canFlipForAll) {
    caption = action = "Flip for everyone";
    flip = () => void send("reveal");
  } else if (release) {
    caption = action = timeline
      ? "Flip to reveal & score"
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
    caption = b.gap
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
  const playing =
    timer.starting || room.state === "playing" || room.state === "loading";
  const disabled = pending || timer.pending || !!b.buzz;
  const help = b.watching
    ? "Watching only"
    : b.buzz || b.attempt
      ? "Time and redraw locked after the first buzz"
      : !room.host
        ? "Host controls playback"
        : timer.canBuy
          ? "Spend a token to keep listening"
          : "";
  return (
    <>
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
            (!room.active && !timer.starting)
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
          title="1 token"
          disabled={!buying || disabled}
          onClick={() => send("buy-time", { purchases: timer.purchases })}
        >
          <Coins />
          {timer.extra
            ? "Buy +" + (timer.extra === 60 ? "1m" : timer.extra + "s")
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
            Hints <i>·</i> 1 token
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
  const [lo, setLo] = useState(""),
    [hi, setHi] = useState("");
  const years = (b.scores.find((s) => s.team === room.team)?.cards ?? [])
    .map((t) => t.year)
    .filter((y): y is number => !!y);
  function choose(data: object) {
    void send("place", { ...data, change: !!b.gap, gapVersion: version });
    setExtra("");
  }
  function show(next: "paper" | "all") {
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
  return (
    <section className="placement">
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
            <h3>Pick the gap</h3>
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
      {extra && (
        <Modal
          heading={extra === "all" ? "Pick the gap" : "Paper timeline"}
          close={() => setExtra("")}
        >
          <div className="stack">
            <p>Equal years count on either side.</p>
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

export function Buzzer({ room, pending, send }: Props) {
  const b = room.board!,
    c = b.contest;
  const out = b.out.includes(b.mine || "");
  const shared = room.game?.rules?.shared;
  const trust = shared || room.game?.rules?.voting === false;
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
                    ? "First to tap answers. Track misses at the table."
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
              ? "Then tap the disc to check privately."
              : "The song clock is paused."}
          </p>
        </div>
      </div>
    );
  const vote = c.phase === "vote",
    tie = c.phase === "tie",
    confirm = c.phase === "confirm";
  const canAct = vote ? c.canVote : tie ? room.host : c.own;
  const question = confirm
    ? "Answer provided on time?"
    : vote
      ? "Was " + b.buzz + " correct?"
      : tie
        ? "Host breaks the tie"
        : "Did you get it right?";
  return (
    <div className="votes" aria-live="polite">
      <h3>
        {canAct
          ? question
          : tie
            ? "Host decides"
            : vote
              ? "Teams are voting"
              : confirm
                ? "Waiting for " + b.buzz
                : b.buzz + " is checking"}
      </h3>
      <p>
        {vote
          ? c.voted +
            " of " +
            c.total +
            " other teams voted" +
            (c.waiting?.length ? " · Waiting for " + c.waiting.join(", ") : "")
          : tie
            ? c.yes + " correct · " + c.yes + " incorrect"
            : confirm
              ? canAct
                ? "Yes opens your private check. No ends your attempt."
                : "Reopen the same browser on the buzzing phone to confirm."
              : canAct
                ? shared
                  ? "Correct lets you choose who scores."
                  : trust
                    ? "Correct awards your team one point."
                    : "Tap Correct to share the song for a vote."
                : "The answer stays hidden until a claim."}
      </p>
      {canAct && (
        <div className="playRow">
          {[false, true].map((ok) => (
            <button
              key={String(ok)}
              disabled={pending}
              className={ok ? "go" : "light"}
              onClick={() =>
                confirm
                  ? send("timely", { onTime: ok })
                  : send(tie ? "tie" : vote ? "vote" : "verdict", {
                      correct: ok,
                    })
              }
            >
              {ok ? <Check /> : <X />}
              {confirm ? (ok ? "Yes" : "No") : ok ? "Correct" : "Incorrect"}
            </button>
          ))}
        </div>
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
        {room.board!.gap ? "Score placement" : "Won"}
      </button>
      {!room.board!.gap && (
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
