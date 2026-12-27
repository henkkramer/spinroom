import { clockCredits, clockQuestion, modes } from "./modes";
import { PartyInfo, Results, phaseName } from "./party";
import type { CSSProperties } from "react";
import {
  ArrowRight,
  AudioLines,
  BellRing,
  Check,
  Clock3,
  Coins,
  Disc3,
  Mic2,
  Music2,
  Radio,
  Trophy,
  Waves,
  Zap,
} from "lucide-react";
import { Mark } from "./art";
import { useClock, DJLine } from "./game";
import { clock, initialRules, type Board, type Room, type Rules } from "./api";
import { gapLabel } from "./round";

const colors = [
  "#e85629",
  "#3c6bff",
  "#12836a",
  "#9252ca",
  "#b23564",
  "#026c88",
];
const icons = [Zap, Waves, AudioLines, Music2, Radio, Disc3];
const pad = (seconds: number) => String(seconds).padStart(2, "0");

// The TV only receives public state. It has no host session, preview controls
// or copy of the recording during a private check.
function Vinyl({ room }: { room?: Room }) {
  const b = room?.board,
    timer = b?.result === "redraw" ? undefined : room?.timer;
  const answer = clockQuestion(b?.session);
  const c = b?.contest ?? answer;
  const trial = b?.challenge && !b.released ? b.challenge : undefined;
  const question =
    c && ["answer", "confirm", "private", "check"].includes(c.phase)
      ? c
      : undefined;
  const source = trial ?? question ?? timer;
  const running = trial
    ? trial.phase === "open"
    : question
      ? question.phase === "answer"
      : !!timer?.running;
  const seconds = answer
    ? answer.seconds
    : b?.session?.bank != null
      ? Math.max(b.session.bank / 1000, b.session.totalMs! / 1000)
      : (source?.seconds ?? room?.game?.duration);
  const remaining = useClock(
    answer ? b?.session : source,
    answer?.remainingMs ??
      b?.session?.bank ??
      source?.remainingMs ??
      (seconds ?? 0) * 1000,
    running,
  );
  const fraction = seconds
    ? Math.max(0, Math.min(1, remaining / (seconds * 1000)))
    : 1;
  const ready = !room?.round || b?.result === "redraw";
  const playing = room?.playing && !trial && !b?.buzz && !b?.result;
  const label = ready
    ? "Ready"
    : trial
      ? remaining > 0
        ? "Challenge"
        : "Closed"
      : question
        ? question.phase === "private" || question.phase === "check"
          ? "Checking"
          : remaining
            ? "Answer"
            : "Time’s up"
        : c?.phase === "vote"
          ? "Voting"
          : b?.winner
            ? "Winner"
            : b?.released || b?.result
              ? "Time left"
              : timer?.starting
                ? "Starting"
                : seconds && !remaining
                  ? "Time’s up"
                  : playing
                    ? "Listen"
                    : "On hold";
  const reverse = !!(trial || question);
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
        <strong role="timer" aria-label={label}>
          {seconds === undefined
            ? "—"
            : seconds === 0
              ? "∞"
              : pad(Math.ceil(remaining / 1000))}
        </strong>
        <span>{label}</span>
      </div>
      <div className="tvNeedle">
        <div />
      </div>
    </div>
  );
}

function Emblem({ b, i }: { b: Board; i: number }) {
  const Symbol = icons[i % icons.length];
  return (
    <span
      className="tvBadge"
      style={{ "--team": colors[i % colors.length] } as CSSProperties}
    >
      {b.scores.length > 6 || b.scores[i].team.length > 13 ? i + 1 : <Symbol />}
    </span>
  );
}
function Years({ b }: { b: Board }) {
  const dates = b.timelineYears ?? [];
  const items = [];
  let focus = 0;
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

function Standing({ room, b, rules }: { room: Room; b: Board; rules: Rules }) {
  const buzz = rules.style === "buzz";
  const classic = rules.style === "classic";
  const current = b.session
    ? b.winner || (rules.style === "stack" ? b.session.current : undefined)
    : b.winner ||
      b.awarded ||
      b.buzz ||
      (!buzz && (b.result ? room.nextTeam : room.team || room.nextTeam));
  const count = rules.coop ? 1 : b.scores.length;
  if (!count) return null;
  const cols = count <= 4 ? count : Math.ceil(count / Math.ceil(count / 4));
  return (
    <section className="tvStandings" aria-label="Teams">
      <div className="tvUnit">
        <Trophy />
        {rules.style === "stack"
          ? "Banked points"
          : b.session
            ? "Points"
            : rules.coop
              ? b.tools?.lives + " lives"
              : classic
                ? "Turn order"
                : "First to " + rules.target + (buzz ? " points" : " cards")}
      </div>
      <div
        className="tvTeams"
        style={{ gridTemplateColumns: "repeat(" + cols + ",minmax(0,1fr))" }}
      >
        {b.scores.slice(0, count).map(({ team, count: points, tokens }, i) => {
          const claim = b.challenge?.claims.find((x) => x.team === team);
          const note = b.session
            ? b.winner === team
              ? "Winner"
              : rules.style === "stack" && team === b.session.current
                ? "On turn"
                : ""
            : b.winner === team
              ? "Winner"
              : b.awarded === team
                ? b.result === "stolen"
                  ? "Stolen · +1"
                  : buzz
                    ? "+1 point"
                    : "+1 card"
                : claim && !b.result
                  ? claim.valid
                    ? "Can steal"
                    : claim.valid === false
                      ? "Missed"
                      : gapLabel(claim.gap)
                  : b.out.includes(team)
                    ? "Out this song"
                    : b.buzz === team
                      ? b.contest?.phase === "vote"
                        ? "Claimed"
                        : "First to buzz"
                      : b.contest?.phase === "vote"
                        ? b.contest.waiting?.includes(team)
                          ? "To vote"
                          : "Voted"
                        : buzz
                          ? b.result
                            ? ""
                            : "Ready"
                          : !b.result && room.team === team
                            ? "On turn"
                            : room.nextTeam === team
                              ? "Next up"
                              : classic
                                ? ""
                                : Math.max(0, rules.target - points) + " to go";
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
              <strong title={team}>{rules.coop ? "Together" : team}</strong>
              <span className="tvNote">
                {tokens != null ? (
                  <span className="tvBalance" aria-label={tokens + " tokens"}>
                    <Coins />
                    {tokens}
                  </span>
                ) : (
                  claim && !b.result && <Coins />
                )}
                <span>{rules.coop ? points + " of 10 cards" : note}</span>
              </span>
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
            ? b.awarded + "  +1"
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
      ? "Same year · rival token spent"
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

export function Scoreboard({
  room,
  offline,
}: {
  room?: Room;
  offline: boolean;
}) {
  const active =
    !offline && room?.mode === "cards" && room.board ? room : undefined;
  const b = active?.board,
    rules = active?.game?.rules ?? initialRules;
  const mode = modes[rules.style][0];
  const rows = rules.coop ? 1 : Math.ceil((b?.scores.length ?? 0) / 4);
  const credits = b?.answer && clockCredits(rules, b.answer);
  const { title, cue, help, detail } =
    active && b
      ? b.session
        ? {
            title:
              credits?.primary ??
              (b.winner ? "Game over" : phaseName(b.session)),
            cue: b.winner
              ? rules.style === "clock"
                ? "Time’s up"
                : b.winner + " wins"
              : phaseName(b.session),
            help: credits
              ? [credits.secondary, credits.year].filter(Boolean).join(" · ")
              : b.session.phase === "ready"
                ? modes[rules.style][3]
                : "",
            detail: "",
          }
        : content(active, b, rules)
      : {
          cue: "Spinroom TV",
          title: offline ? "Reconnecting…" : "Ready to spin?",
          help: offline ? "Waiting for connection…" : "Waiting for a game",
          detail: "",
        };
  const Cue = b?.winner
    ? Trophy
    : b?.answer
      ? Disc3
      : b?.challenge
        ? Coins
        : rules.style === "buzz"
          ? BellRing
          : rules.style === "timeline"
            ? Clock3
            : Mic2;
  const showYears =
    b &&
    rules.style === "timeline" &&
    (!b.released || (b.inserted && b.result === "stolen")) &&
    !rules.paper;
  return (
    <main className="tvBoard">
      <div
        className="tvPanel"
        data-rows={rows}
        data-teams={rules.coop ? 1 : (b?.scores.length ?? 0)}
      >
        <div className="tvHeader">
          <div className="tvLogo">
            <Mark />
            Spinroom
          </div>
          {active && <b className="tvMode">{mode}</b>}
          <div className="tvMeta">
            {!!b?.songNumber && (
              <span>
                <Disc3 />
                Song {b.songNumber}
              </span>
            )}
            {b && !b.winner && <DJLine dj={b.dj} next={b.nextDj} />}
          </div>
        </div>
        <div className="tvStage">
          <Vinyl room={active} />
          <div
            className={
              "tvMessage" +
              (b?.answer ? " tvAnswer" : "") +
              (b?.session ? " tvSession" : "")
            }
            aria-live="polite"
          >
            <div className="tvCue">
              <Cue />
              <span>{cue}</span>
            </div>
            <h1
              className={
                title.length > 32 ? "long" : title.length > 15 ? "medium" : ""
              }
            >
              {title}
            </h1>
            <p className={credits?.single ? "creditSubtitle" : undefined}>
              {help}
            </p>
            {active && b?.session && (
              <>
                <PartyInfo room={active} />
                <Results s={b.session} year={b.answer?.year} />
              </>
            )}
            {b?.tools?.pile && <strong>Pile · {b.tools.pile}</strong>}
            {showYears && <Years b={b} />}
            {detail && (
              <div className="tvDetail">
                {b?.answer ? <Check /> : <ArrowRight />}
                <span>{detail}</span>
              </div>
            )}
          </div>
        </div>
        {active && b && <Standing room={active} b={b} rules={rules} />}
      </div>
    </main>
  );
}
