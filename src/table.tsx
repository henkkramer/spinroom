import { useTurn } from "./round";
import { Coins, Dices, Trophy } from "lucide-react";
import { initialRules, type Room } from "./api";

type Props = { room: Room; notify: (msg: string) => void };
export function Scores({ room, notify }: Props) {
  const { send, pending } = useTurn(room, notify);
  const board = room.board;
  const rules = room.game?.rules ?? initialRules;
  if (!board?.scores.length || rules.style === "classic") return null;
  if (board.session)
    return (
      <section className="scores">
        <h2>{board.winner ? "Final scores" : "Scores"}</h2>
        {board.scores.map((s) => (
          <div className="scoreLine" key={s.team}>
            <strong>{s.team}</strong>
            <b>{s.count}</b>
          </div>
        ))}
      </section>
    );
  const current = board.result ? room.nextTeam : room.team || room.nextTeam;
  const timeline = rules.style === "timeline";
  return (
    <section className="scores">
      <div className="scoreHeader">
        <h2>
          <Trophy size={21} />
          {rules.coop
            ? "Together · " + board.tools?.lives + " lives"
            : board.winner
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
      <div className="scoreGrid">
        {board.scores.slice(0, rules.coop ? 1 : undefined).map((s, i) => (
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
                {!rules.coop && s.team.length > 8 ? "#" + (i + 1) + " " : ""}
                {rules.coop ? "Together" : s.team}
              </strong>
              <b>
                {s.count} <small>/ {rules.target}</small>
              </b>
            </div>
            <div className="scoreTrack">
              <span
                style={{
                  width: Math.min(100, (100 * s.count) / rules.target) + "%",
                }}
              />
            </div>
            <small>
              {s.tokens != null && (
                <span className="scoreTokens">
                  <Coins size={15} />
                  {s.tokens}/5 tokens ·{" "}
                </span>
              )}
              {board.winner === s.team
                ? "Winner"
                : board.buzz === s.team
                  ? "First to buzz"
                  : board.out.includes(s.team)
                    ? "Out this song"
                    : Math.max(0, rules.target - s.count) + " to go"}
            </small>
            {timeline && (
              <ol>
                {s.cards?.map((c, i) => (
                  <li
                    key={i}
                    className={
                      s.team === board.awarded && board.inserted?.index === i
                        ? "lastCard"
                        : ""
                    }
                  >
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
