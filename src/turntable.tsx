import { useLayoutEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Coins,
  Disc3,
  EyeOff,
  Headphones,
  Heart,
  LockKeyhole,
  Mic2,
  Pause,
  Trophy,
  Vote,
  X,
} from "lucide-react";
import { Mark } from "./art";
import { useClock, DJLine } from "./game";
import {
  clock,
  initialRules,
  type Board,
  type Room,
  type Rules,
  type Session,
} from "./api";
import { gapLabel } from "./round";
import { clockQuestion, isNew, modes } from "./modes";
import { Credits, Emblem, Fit, Progress, Prompt } from "./tv-shared";
import { episode, PartyStage, TwinCharts, wideStage } from "./tv-games";

function discState(b: Board | undefined, style?: Rules["style"]) {
  const c = b?.contest,
    s = b?.session;
  if (s?.phase === "bank")
    return { label: "At risk", amount: String(s.atRisk) };
  if (s?.phase === "bid") return { label: "Bidding", icon: LockKeyhole };
  if (s?.phase === "judge") return { label: "DJ check", icon: Headphones };
  if (s?.phase === "answer") return { label: "Answer", icon: Mic2 };
  if (s?.phase === "nominate") return { label: "Picks", icon: LockKeyhole };
  if (s?.phase === "sealed") return { label: "Sealed", icon: LockKeyhole };
  if (s?.bank != null) return;
  if (b?.winner) return { label: "Winner", icon: Trophy };
  if (c?.phase === "vote")
    return {
      label: "Voting",
      icon: Vote,
      part: c.total ? c.voted / c.total : 0,
    };
  if (c?.phase === "private") return { label: "Private", icon: EyeOff };
  if (c?.phase === "confirm") return { label: "Time’s up", icon: Pause };
  if (
    c?.phase === "check" ||
    s?.phase === "credits" ||
    s?.phase === "stackTie" ||
    s?.phase === "stackVote" ||
    b?.songCheck === "pending"
  )
    return { label: "Checking", icon: Check };
  if (b?.result === "won")
    return { label: style === "buzz" ? "Correct" : "Kept", icon: Check };
  if (b?.result === "missed") return { label: "Missed", icon: X };
  if (b?.result === "stolen") return { label: "Stolen", icon: Check };
  if (b?.answer) return { label: "Revealed", icon: Disc3 };
  if (b?.phones?.ready)
    return {
      label: "Waiting",
      icon: LockKeyhole,
      part: b.phones.ready / b.phones.total,
    };
  if (b?.challenge?.phase === "closed")
    return { label: "Closed", icon: LockKeyhole };
}

// The public screen has one active countdown. A buzz or a challenge takes
// over from listening, then hands back to the paused bank or a status icon.
function Vinyl({ room }: { room?: Room }) {
  const b = room?.board,
    s = b?.session;
  const timer = b?.result === "redraw" ? undefined : room?.timer;
  const question =
    clockQuestion(s) ??
    (b?.contest?.phase === "answer" ? b.contest : undefined);
  const challenge = b?.challenge?.phase === "open" ? b.challenge : undefined;
  const writing = s?.phase === "invent";
  const source = challenge ?? question ?? timer;
  const reverse = !!(question || (b?.challenge && !b.released) || writing);
  const status = discState(b, room?.game?.rules?.style);
  const Icon = status?.icon;
  const bank = s?.bank != null && !question;
  const seconds = writing
    ? 25
    : bank
      ? Math.max(s!.bank!, s!.totalMs ?? 0) / 1000
      : (source?.seconds ?? room?.game?.duration);
  const running =
    writing ||
    !!challenge ||
    question?.phase === "answer" ||
    (!status && !question && !!timer?.running);
  const remaining = useClock(
    writing || bank || clockQuestion(s) ? s : source,
    writing
      ? (s.remainingMs ?? 0)
      : bank
        ? s!.bank!
        : (source?.remainingMs ?? (seconds ?? 0) * 1000),
    running,
  );
  const playing = room?.playing && !reverse && !status && !b?.result;
  const fraction = status
    ? (status.part ?? 1)
    : seconds
      ? Math.max(0, Math.min(1, remaining / (seconds * 1000)))
      : 1;
  const label =
    status?.label ??
    (writing
      ? "Write"
      : challenge
        ? "Challenge"
        : question
          ? remaining
            ? "Answer"
            : "Time’s up"
          : !room?.round || b?.result === "redraw"
            ? "Ready"
            : timer?.starting
              ? "Starting"
              : b?.winner
                ? "Finish"
                : seconds && !remaining
                  ? "Time’s up"
                  : playing
                    ? s?.phase === "extra"
                      ? "Extra"
                      : "Listen"
                    : "Paused");
  const value =
    status?.amount ??
    (bank
      ? clock(Math.ceil(remaining / 1000))
      : seconds === undefined
        ? "—"
        : seconds === 0
          ? "∞"
          : String(Math.ceil(remaining / 1000)).padStart(2, "0"));
  return (
    <div className={"tvDisc" + (playing ? " turning" : "")}>
      <div className="tvGroove" />
      <svg
        viewBox="0 0 100 100"
        className="tvArc"
        aria-hidden="true"
        data-direction={reverse ? "counterclockwise" : "clockwise"}
      >
        <circle cx="50" cy="50" r="46" />
        <circle
          cx="50"
          cy="50"
          r="46"
          pathLength="100"
          strokeDasharray="100 100"
          strokeDashoffset={100 * (fraction - 1)}
          strokeLinecap={fraction ? "round" : "butt"}
          transform={
            (reverse ? "translate(100 0) scale(-1 1) " : "") +
            "rotate(-90 50 50)"
          }
        />
      </svg>
      <div className="tvLabel">
        {Icon ? (
          <Icon />
        ) : (
          <strong
            className={value.length > 2 ? "compactTime" : ""}
            role="timer"
            aria-label={label}
          >
            {value}
          </strong>
        )}
        <span>{label}</span>
      </div>
      <div className="tvNeedle">
        <div />
      </div>
    </div>
  );
}

function Years({ b }: { b: Board }) {
  const dates = b.timelineYears ?? [];
  const items = [];
  let focus = Math.max(0, dates.length - 1);
  for (let i = 0; i <= dates.length; i++) {
    const claim = !b.released && b.challenge?.claims.find((c) => c.index === i);
    if (claim) {
      const owner = b.scores.findIndex((s) => s.team === claim.team);
      if (owner !== -1)
        items.push(
          <span
            key={"token" + i}
            aria-label={claim.team + " · " + gapLabel(claim.gap)}
            className="tvToken"
          >
            <Emblem b={b} i={owner} />
          </span>,
        );
    }
    if (!b.released && b.gapIndex === i) {
      focus = items.length;
      items.push(
        <span key="marker" className="marked">
          ?
        </span>,
      );
    }
    if (i === dates.length) break;
    const added = b.inserted?.index === i;
    if (added) focus = items.length;
    items.push(
      <span key={i} className={added ? "marked added" : ""}>
        {dates[i]}
      </span>,
    );
  }
  if (!items.length) return null;
  const start = Math.max(0, Math.min(items.length - 8, focus - 3));
  return (
    <div className="tvYears" aria-label="Timeline">
      {start > 0 && <em>…</em>}
      {items.slice(start, start + 8)}
      {start + 8 < items.length && <em>…</em>}
    </div>
  );
}

function partyNote(s: Session, style: Rules["style"], team: string) {
  if (style === "stack")
    return s.current === team
      ? s.atRisk
        ? s.atRisk + " at risk"
        : "On turn"
      : "";
  if (style === "close") {
    const bet = s.lines?.find((x) => x.team === team);
    if (!bet) return "";
    if (bet.points === undefined)
      return bet.double ? "×" + (s.multiplier ?? 2) : "Sealed";
    if (!bet.points)
      return (bet.distance ?? 0) > (bet.margin ?? 0)
        ? bet.distance! - bet.margin! + " outside"
        : "Exact";
    return (
      (bet.double
        ? "×" + (s.multiplier ?? 2)
        : bet.margin
          ? "Within ±" + bet.margin
          : "Exact") +
      " · +" +
      bet.points
    );
  }
  if (style === "bluff" && s.lines) {
    const found = s.lines.some((x) => x.real && x.voters?.includes(team));
    const fooled =
      s.lines.find((x) => !x.real && x.team === team)?.voters?.length ?? 0;
    return (
      [found ? "Found it" : "", fooled ? "Fooled " + fooled : ""]
        .filter(Boolean)
        .join(" + ") +
      (found || fooled ? " · +" + (Number(found) * 2 + fooled) : "")
    );
  }
  if (style === "sale")
    return s.saleWinners?.includes(team)
      ? "+2 points"
      : s.group?.includes(team) && s.phase !== "result"
        ? "Bidding +" + s.price + "s"
        : "";
  if (style === "selectors" && s.lines && s.phase !== "split") {
    const gain =
      s.lines.filter((x) => x.guessers?.includes(team)).length +
      s.lines.filter((x) => x.team === team && x.bonus).length;
    return gain ? "+" + gain : "";
  }
  return "";
}

function noteFor(room: Room, b: Board, r: Rules, team: string, points: number) {
  if (b.winner === team) return "Winner";
  if (b.session) return partyNote(b.session, r.style, team);
  const c = b.challenge,
    claim = c?.claims.find((x) => x.team === team);
  if (team === b.awarded)
    return b.result === "stolen"
      ? "Stolen · +1"
      : r.style === "buzz"
        ? "+1 point"
        : "+1 card";
  if (claim)
    return b.result
      ? "Token spent"
      : claim.valid
        ? "Can steal"
        : claim.valid === false
          ? "Missed"
          : gapLabel(claim.gap);
  if (c?.passes?.includes(team)) return "Passed";
  if (b.out.includes(team)) return "Out this song";
  if (r.style === "buzz") {
    if (b.buzz === team && !b.result)
      return b.contest?.phase === "vote" ? "Claimed" : "First to buzz";
    if (b.contest?.phase === "vote")
      return b.contest.waiting?.includes(team) ? "To vote" : "Voted";
    return b.result ? "" : "Ready";
  }
  if (!b.result && room.team === team) return "On turn";
  if (room.nextTeam === team) return "Up next";
  if (r.style === "classic") {
    const i = b.scores.findIndex((x) => x.team === team);
    return b.scores.length > 1
      ? "After " + b.scores[(i + b.scores.length - 1) % b.scores.length].team
      : "";
  }
  return Math.max(0, r.target - points) + " to go";
}

function Standing({
  room,
  b,
  rules: r,
}: {
  room: Room;
  b: Board;
  rules: Rules;
}) {
  if (!b.scores.length) return null;
  if (r.coop && r.style === "timeline") {
    const lives = b.tools?.lives ?? 5;
    return (
      <section className="tvStandings">
        <div className="tvUnit">
          <Heart />
          One shared timeline
        </div>
        <div className="tvCoop">
          <Progress count={b.scores[0].count} total={10}>
            {b.scores[0].count} of 10 cards
          </Progress>
          <span>
            {Array.from({ length: 5 }, (_, i) => (
              <Heart key={i} fill={i < lives ? "currentColor" : "none"} />
            ))}{" "}
            {lives} {lives === 1 ? "life" : "lives"} left
          </span>
        </div>
      </section>
    );
  }
  const classic = r.style === "classic",
    buzz = r.style === "buzz";
  const current =
    b.winner ||
    (b.session
      ? r.style === "stack"
        ? b.session.current
        : undefined
      : b.awarded ||
        b.buzz ||
        (!buzz && (b.result ? room.nextTeam : room.team || room.nextTeam)));
  const count = b.scores.length,
    cols = Math.ceil(count / Math.ceil(count / 4));
  const unit = classic
    ? "Turn order"
    : r.style === "stack"
      ? "Banked points"
      : isNew(r.style)
        ? "Total points"
        : "First to " + r.target + (buzz ? " points" : " cards");
  return (
    <section className="tvStandings" aria-label="Teams">
      <div className="tvUnit">
        {classic ? <ArrowRight /> : <Trophy />}
        {unit}
        {b.winner && b.session && (
          <div className="tvWinner">
            <Fit>{b.winner + " wins!"}</Fit>
          </div>
        )}
      </div>
      <div
        className="tvTeams"
        style={{ gridTemplateColumns: "repeat(" + cols + ",minmax(0,1fr))" }}
      >
        {b.scores.map(({ team, count: points, tokens }, i) => {
          const note = noteFor(room, b, r, team, points);
          return (
            <div
              key={team}
              className={
                "tvTeam" +
                (team === current ? " current" : "") +
                (b.out.includes(team) ? " out" : "")
              }
            >
              <Emblem b={b} i={i} />
              <div className="tvName">
                <strong>
                  <Fit>{team}</Fit>
                </strong>
                {(tokens != null || note) && (
                  <div className="tvNote">
                    {tokens != null && (
                      <span
                        className="tvBalance"
                        aria-label={tokens + " tokens"}
                      >
                        <Coins />
                        {tokens}
                      </span>
                    )}
                    <Fit>{note}</Fit>
                  </div>
                )}
              </div>
              {!classic && <b>{points}</b>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function content(room: Room, b: Board, rules: Rules) {
  const buzz = rules.style === "buzz",
    timeline = rules.style === "timeline";
  const team = room.team || room.nextTeam || "Your turn";
  const c = b.contest,
    challenge = b.challenge;
  const next = room.nextTeam ? "Next · " + room.nextTeam : "";
  const time = room.timer?.seconds
    ? "Listen clock · " + clock(Math.ceil(room.timer.remainingMs / 1000))
    : "Full song";
  const tie = b.result === "won" && challenge?.claims.some((c) => c.valid);
  if (b.answer) {
    if (b.songCheck === "pending")
      return {
        cue: team + " · Check the song",
        title: b.answer.title,
        help: b.answer.artist + (b.answer.year ? " · " + b.answer.year : ""),
        detail: "Did they name the artist and title?",
      };
    if (c?.phase === "check")
      return {
        cue: rules.shared ? "Check the answer" : b.buzz + " buzzed first",
        title: b.answer.title,
        help: b.answer.artist + (b.answer.year ? " · " + b.answer.year : ""),
        detail: "Mark Correct or Incorrect",
      };
    const cue = b.winner
      ? b.winner + " wins!"
      : b.result === "stolen"
        ? b.awarded + " stole the card"
        : tie
          ? room.team + " keeps the card"
          : b.awarded
            ? b.awarded + " +1"
            : challenge?.phase === "award"
              ? "Successful challenge"
              : c?.phase === "vote"
                ? "Team vote"
                : c?.phase === "tie"
                  ? "Tied vote"
                  : c?.phase === "assign"
                    ? "Correct answer"
                    : b.result === "missed"
                      ? "No point"
                      : "Song revealed";
    const detail = tie
      ? "Both gaps fit · " +
        challenge!.claims
          .filter((c) => c.valid)
          .map((c) => c.team)
          .join(" & ") +
        " spent a token"
      : challenge?.phase === "award"
        ? "Host awards the steal"
        : c?.phase === "vote"
          ? c.voted + " of " + c.total + " votes"
          : c?.phase === "tie"
            ? "Host breaks the tie"
            : c?.phase === "assign"
              ? "Choose the winning team"
              : b.winner
                ? "Game over"
                : b.result === "stolen"
                  ? b.awarded + "’s timeline"
                  : timeline && !b.result
                    ? "Host checks the year"
                    : buzz
                      ? "Round complete"
                      : next;
    return {
      cue,
      title: b.answer.title,
      help: b.answer.artist + (b.answer.year ? " · " + b.answer.year : ""),
      detail:
        b.songCheck === "earned"
          ? team + " earns 1 token · " + detail
          : b.songCheck === "full"
            ? team + " at 5 tokens · " + detail
            : detail,
    };
  }
  if (!room.round || b.result) {
    const redraw = b.result === "redraw";
    return {
      cue: redraw
        ? "Redraw"
        : b.result === "void"
          ? "Song voided"
          : buzz
            ? "Buzzer"
            : "Next turn",
      title: buzz ? "Everyone" : room.nextTeam || "Ready to spin?",
      help: redraw ? "Waiting for a replacement" : "Scan a card or draw a song",
      detail: timeline
        ? "Place the song in time"
        : buzz
          ? "First to buzz answers"
          : "Name the song and artist",
    };
  }
  if (buzz) {
    const phase = c?.phase;
    return {
      cue:
        phase === "confirm"
          ? "Answer provided on time?"
          : phase === "private"
            ? "Checking privately"
            : b.buzz
              ? "First to buzz"
              : b.out.length
                ? "Back in play"
                : rules.shared
                  ? "Table buzzer"
                  : "Open to all teams",
      title: b.buzz || "Buzz in!",
      help:
        phase === "confirm"
          ? rules.shared
            ? "Confirm on the shared phone"
            : "Any player can confirm"
          : phase === "private"
            ? !rules.shared && rules.voting === false
              ? "Any player can mark the answer"
              : "Keep the answer to yourself"
            : b.buzz
              ? "Say your answer out loud"
              : "Tap first to answer",
      detail: b.buzz
        ? time
        : rules.shared
          ? "One phone on the table"
          : b.out.length
            ? b.out.length + (b.out.length === 1 ? " team out" : " teams out")
            : b.scores.length + " teams in",
    };
  }
  if (timeline) {
    const open = challenge?.phase === "open";
    if (b.joker)
      return {
        cue: "Joker · 3 tokens spent",
        title: team,
        help: "Flip to place the song automatically",
        detail: "No challenges this turn",
      };
    return {
      cue: open
        ? "Last call for challenges"
        : challenge
          ? "Challenges closed"
          : b.gap
            ? "Placement locked"
            : "On the clock",
      title: team,
      help: open
        ? challenge.full
          ? "All claims are in"
          : "Spend a token to claim a free gap"
        : b.gap
          ? "Flip the record to check"
          : "Where does the song fit?",
      detail: rules.paper && b.gap ? gapLabel(b.gap) : "",
    };
  }
  return {
    cue: b.phones?.ready ? "Waiting to flip" : "Now guessing",
    title: team,
    help: "Name the song and artist",
    detail: b.phones
      ? b.phones.ready + " of " + b.phones.total + " phones ready"
      : next,
  };
}

function OriginalStage({
  room,
  b,
  rules: r,
}: {
  room: Room;
  b: Board;
  rules: Rules;
}) {
  const timeline = r.style === "timeline";
  const { title, cue, help, detail } = content(room, b, r);
  const c = b.contest,
    phones = b.phones;
  const waiting = phones ? Math.max(0, phones.total - phones.ready) : 0;
  const name = c?.waiting?.join(" & ");
  const years =
    timeline && !r.paper && (!b.released || !!b.inserted || !!b.awarded);
  if (b.answer) {
    const vote = c?.phase === "vote";
    const classic = r.style === "classic";
    const heading = classic
      ? "Artist & title"
      : timeline
        ? undefined
        : vote
          ? b.buzz + " claims the point"
          : cue;
    return (
      <>
        <Credits b={b} rules={r} heading={heading} />
        {timeline && (
          <strong className="tvOutcome">
            <Fit>{cue}</Fit>
          </strong>
        )}
        {years && <Years b={b} />}
        {vote && (
          <Progress count={c.voted} total={c.total}>
            <span>Team vote</span> · {detail}
          </Progress>
        )}
        {vote
          ? name && (
              <div className="tvSmall">
                <Fit>{"Waiting for " + name + " to vote."}</Fit>
              </div>
            )
          : detail && (
              <div className={classic ? "tvNext" : "tvSmall"}>
                {classic && <ArrowRight />}
                <Fit lines={2}>
                  {classic && room.nextTeam
                    ? room.nextTeam + " up next"
                    : detail}
                </Fit>
              </div>
            )}
      </>
    );
  }
  if (phones?.ready)
    return (
      <>
        <Prompt
          cue="Waiting to reveal"
          title={
            waiting === 0
              ? "Ready for the host"
              : waiting === 1
                ? "One more tap"
                : waiting + " more taps"
          }
          help={
            waiting
              ? "Tap the record on your phone."
              : "The host can reveal the answer."
          }
        />
        <Progress count={phones.ready} total={phones.total}>
          {detail}
        </Progress>
      </>
    );
  return (
    <>
      <Prompt cue={cue} title={title} help={help} />
      {years && <Years b={b} />}
      {phones ? (
        <Progress count={phones.ready} total={phones.total}>
          {detail}
        </Progress>
      ) : (
        detail && (
          <div className="tvSmall">
            <Fit>{detail}</Fit>
          </div>
        )
      )}
      {b.tools?.pile && (
        <div className="tvSmall">
          <Fit>{"Pile · " + b.tools.pile}</Fit>
        </div>
      )}
    </>
  );
}

function frameScale() {
  return typeof window === "undefined"
    ? 1
    : Math.min(innerWidth / 1280, innerHeight / 720);
}

export function Scoreboard({
  room,
  offline,
}: {
  room?: Room;
  offline: boolean;
}) {
  const [scale, resize] = useState(frameScale);
  useLayoutEffect(() => {
    const update = () => resize(frameScale());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const active =
    !offline && room?.mode === "cards" && room.board ? room : undefined;
  const rules = active?.game?.rules ?? initialRules,
    style = rules.style;
  const missing = isNew(style) && !active?.board?.session;
  const b = missing ? undefined : active?.board;
  const session = b?.session;
  const timed = style === "clock";
  const rows = rules.coop ? 1 : Math.ceil((b?.scores.length ?? 0) / 4);
  const wide = wideStage(style, session);
  const meta = b ? episode(b, rules).filter(Boolean) : [];
  return (
    <main className="tvBoard">
      <div
        className="tvPanel"
        style={{ transform: "translate(-50%, -50%) scale(" + scale + ")" }}
        data-game={style}
        data-rows={rows}
        data-wide={wide}
        data-dense={(session?.lines?.length ?? 0) > 4}
      >
        <div className="tvHeader">
          <div className="tvLogo">
            <Mark />
            Spinroom
          </div>
          {active && <b className="tvMode">{modes[style][0]}</b>}
          <div className="tvMeta">
            <div>
              {meta.map((name, i) => (
                <span key={i}>{name}</span>
              ))}
            </div>
            {b && !b.winner && <DJLine dj={b.dj} next={b.nextDj} />}
          </div>
        </div>
        <div className="tvStage">
          {!wide && <Vinyl room={missing ? undefined : active} />}
          <div
            className={"tvMessage" + (b?.answer ? " tvAnswer" : "")}
            aria-live="polite"
          >
            {active && b ? (
              session ? (
                <PartyStage b={b} room={active} s={session} rules={rules} />
              ) : (
                <OriginalStage b={b} room={active} rules={rules} />
              )
            ) : (
              <Prompt
                cue="Spinroom TV"
                title={
                  offline
                    ? "Reconnecting…"
                    : missing
                      ? timed
                        ? "Waiting for the clock"
                        : "Waiting for the game"
                      : "Ready to spin?"
                }
                help={
                  offline
                    ? "Waiting for connection…"
                    : missing
                      ? ""
                      : "Waiting for a game"
                }
              />
            )}
          </div>
        </div>
        {active &&
          b &&
          (timed && session ? (
            <TwinCharts s={session} />
          ) : (
            <Standing room={active} b={b} rules={rules} />
          ))}
      </div>
    </main>
  );
}
