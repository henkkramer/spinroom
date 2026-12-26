import { useTurn } from "./round";
import { Dices, Trophy } from "lucide-react";
import { initialRules, type Room } from "./api";
import { Mark } from "./art";
import { Countdown, DJLine } from "./game";

type Props = { room: Room; notify: (msg: string) => void };
export function Scores({
  room,
  notify,
  screen = false,
}: Props & { screen?: boolean }) {
  const { send, pending } = useTurn(room, notify);
  const board = room.board;
  const rules = room.game?.rules ?? initialRules;
  if (!board?.scores.length || (!screen && rules.style === "classic"))
    return null;
  const current = board.result ? room.nextTeam : room.team || room.nextTeam;
  const timeline = rules.style === "timeline";
  return (
    <section className="scores">
      {!screen && (
        <div className="scoreHeader">
          <h2>
            <Trophy size={21} />
            {board.winner
              ? board.winner + " wins!"
              : "First to " + rules.target}
          </h2>
          {!room.round &&
            timeline &&
            !rules.paper &&
            !board.missingStarters?.length &&
            room.host && (
              <button
                className="soft"
                disabled={
                  pending ||
                  room.busy ||
                  (board.readyCards ?? 0) <= board.scores.length
                }
                onClick={() => send("deal-starters")}
              >
                <Dices size={16} />
                Deal random starters
              </button>
            )}
        </div>
      )}
      <div className="scoreGrid">
        {board.scores.map((s, i) => (
          <article
            key={s.team}
            className={
              (board.winner === s.team
                ? "champion "
                : !board.winner && s.team === current && rules.style !== "buzz"
                  ? "onTurn "
                  : "") + (board.out.includes(s.team) ? "out" : "")
            }
          >
            <div className="scoreLine">
              <strong>
                {s.team.length > 8 ? "#" + (i + 1) + " " : ""}
                {s.team}
              </strong>
              {rules.style !== "classic" && (
                <b>
                  {s.count} <small>/ {rules.target}</small>
                </b>
              )}
            </div>
            {rules.style !== "classic" && (
              <>
                <div className="scoreTrack">
                  <span
                    style={{
                      width:
                        Math.min(100, (100 * s.count) / rules.target) + "%",
                    }}
                  />
                </div>
                <small>
                  {board.winner === s.team
                    ? "Winner"
                    : board.buzz === s.team
                      ? "First to buzz"
                      : board.out.includes(s.team)
                        ? "Out this song"
                        : Math.max(0, rules.target - s.count) + " to go"}
                </small>
              </>
            )}
            {timeline && !screen && (
              <ol>
                {s.cards?.map((c, i) => (
                  <li key={i}>
                    <b>{c.year || "—"}</b>
                    <span>
                      {c.title}
                      {c.artist && <small>{c.artist}</small>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function Scoreboard({
  room,
  offline,
}: {
  room?: Room;
  offline: boolean;
}) {
  const board = room?.board;
  const rules = room?.game?.rules ?? initialRules;
  const team = board?.result ? room?.nextTeam : room?.team || room?.nextTeam;
  return (
    <main className="tvBoard">
      <div className="brand">
        <Mark />
        Spinroom
      </div>
      {offline || !room || room.mode !== "cards" || !board ? (
        <h1>{offline ? "Waiting for connection…" : "Waiting for a game"}</h1>
      ) : (
        <>
          <div className="tvLive">
            <div>
              <div className="eyebrow">
                {board.winner
                  ? "Winner"
                  : board.buzz
                    ? "First to buzz"
                    : rules.style === "buzz"
                      ? "Buzzer"
                      : board.result
                        ? "Next turn"
                        : "Current turn"}
              </div>
              <h1>
                {board.winner ||
                  board.buzz ||
                  (rules.style === "buzz" ? "Everyone" : team) ||
                  "Card player"}
              </h1>
            </div>
            {room.timer && !board.result && (
              <Countdown
                timer={{
                  ...room.timer,
                  ...(board.contest &&
                  ["answer", "confirm"].includes(board.contest.phase)
                    ? {
                        remainingMs: board.contest.remainingMs,
                        seconds: board.contest.seconds,
                        running: board.contest.phase === "answer",
                      }
                    : {}),
                }}
              />
            )}
          </div>
          {!board.winner && <DJLine dj={board.dj} next={board.nextDj} />}
          <div className="tvAnswer" aria-live="polite">
            {board.answer ? (
              <>
                <h2>{board.answer.title}</h2>
                <p>
                  {board.answer.artist}
                  {board.answer.year ? " · " + board.answer.year : ""}
                </p>
              </>
            ) : (
              <h2>
                {board.result === "redraw"
                  ? "Waiting for a replacement"
                  : board.contest?.phase === "confirm"
                    ? "Waiting for confirmation"
                    : board.buzz
                      ? "Answering…"
                      : room.round && !board.result
                        ? "Listen and guess"
                        : "Ready for a card"}
              </h2>
            )}
          </div>
          <Scores room={room} notify={() => {}} screen />
        </>
      )}
    </main>
  );
}
