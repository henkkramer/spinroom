import { useState, useRef, useEffect, type ComponentType } from "react";
import type { Room, Track } from "./api";
import type { useTurn } from "./round";
type Props = {
  room: Room;
  send: ReturnType<typeof useTurn>["send"];
  pending: boolean;
};

export function TableTools({
  room,
  send,
  pending,
  Scanner,
}: Props & {
  Scanner: ComponentType<{
    checking: boolean;
    close: () => void;
    read: (code: string) => void;
  }>;
}) {
  const [scanning, scan] = useState<"opening" | "pile">();
  const b = room.board!,
    x = b.tools!,
    r = room.game!.rules,
    s = b.session;
  const [flagged, showFlag] = useState<string>();
  const [note, setNote] = useState(""),
    [code, setCode] = useState(""),
    [label, pick] = useState("Vinyl"),
    [first, setFirst] = useState("");
  const [preview, setPreview] = useState<{
    zone: string;
    tracks: Track[];
    id: string;
  }>();
  const tool = (op: string, data = {}) => send("table-tool", { op, ...data });
  const move = (op: string, data = {}) =>
    send("move", { op, phase: s?.phase, ...data });
  const trade =
    room.host || r?.pass ? b.scores : b.scores.filter((v) => v.team === b.mine);
  return (
    <fieldset className="gameTools" disabled={pending}>
      {scanning && (
        <Scanner
          checking
          close={() => scan(undefined)}
          read={(value) => {
            if (scanning === "opening") void tool("oldest", { code: value });
            else setCode(value);
            scan(undefined);
          }}
        />
      )}
      {x.replay && (
        <button className="go" onClick={() => tool("replay")}>
          Replay intro · {room.timer?.seconds}s
        </button>
      )}
      {x.canWager && (room.host || b.mine === room.nextTeam) && (
        <button className="soft" onClick={() => tool("wager")}>
          Bet 1 token · Name it in 5s
        </button>
      )}
      {x.wager && (!room.round || b.result) && room.host && (
        <button className="soft" onClick={() => tool("cancel-bet")}>
          Cancel bet
        </button>
      )}
      {r?.trade && !b.winner && (
        <details open={!!x.pendingTrade}>
          <summary>Trade three for a face-up card</summary>
          <p>
            {x.pendingTrade
              ? x.pendingTrade +
                " has a trade waiting. Finish the live turn first."
              : "Keep the turn and DJ. No music starts."}
          </p>
          {trade
            .filter((v) => !x.pendingTrade || v.team === x.pendingTrade)
            .map((v) => (
              <button
                key={v.team}
                className="light"
                disabled={
                  (!!x.pendingTrade && !b.result) || (v.tokens ?? 3) < 3
                }
                onClick={() => tool("trade", { team: v.team })}
              >
                {v.team} · Spend 3
              </button>
            ))}
          {x.pendingTrade && room.host && (
            <button className="soft" onClick={() => tool("cancel-trade")}>
              Cancel trade
            </button>
          )}
        </details>
      )}
      {room.host && (
        <>
          {r?.piles && (
            <details open={!!x.uncertain}>
              <summary>Printed pile labels</summary>
              <p>Match the printed card to its pile. Save and scan again.</p>
              {x.uncertain ? (
                <b>{x.uncertain}</b>
              ) : (
                <input
                  aria-label="Card code"
                  placeholder="Paste the QR text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              )}
              {!x.uncertain && (
                <button className="light" onClick={() => scan("pile")}>
                  Scan label without playing
                </button>
              )}
              <select
                aria-label="Printed pile"
                value={label}
                onChange={(e) => pick(e.target.value)}
              >
                {Array.from(new Set(["Vinyl", ...(r.pileNames ?? [])])).map(
                  (n) => (
                    <option key={n}>{n}</option>
                  ),
                )}
              </select>
              <button
                className="go"
                onClick={() =>
                  tool("label", {
                    code,
                    key:
                      x.uncertain ??
                      x.labels?.find(([key]) => key === code)?.[0],
                    pile: label,
                  }).then((ok) => {
                    if (ok) setCode("");
                  })
                }
              >
                Save label
              </button>
              {x.labels?.map(([key, v]) => (
                <button
                  key={key}
                  className="light"
                  onClick={() => {
                    pick(v);
                    setCode(key);
                  }}
                >
                  {key} · {v}
                </button>
              ))}
            </details>
          )}
          {!room.round && !s && b.scores.length > 1 && (
            <details open={!!x.opening}>
              <summary>Oldest song starts</summary>
              <p>
                {r?.piles ? "Use Vinyl. " : ""}One temporary card per team. Tied
                oldest teams draw again. No music or points.
              </p>
              {(x.opening?.previous ?? []).map((a) => (
                <small key={a.team}>
                  {a.team} · {a.title} ({a.year})
                </small>
              ))}
              {x.opening?.rows.map((a) => (
                <b key={a.team}>
                  {a.team} · {a.title} ({a.year})
                </b>
              ))}
              {x.opening?.first ? (
                <strong>{x.opening.first} goes first</strong>
              ) : (
                <>
                  <input
                    aria-label="Opening card code"
                    value={first}
                    placeholder="QR text or leave empty to draw"
                    onChange={(e) => setFirst(e.target.value)}
                  />
                  <button className="light" onClick={() => scan("opening")}>
                    Scan opening card without playing
                  </button>
                  <button
                    className="go"
                    onClick={() =>
                      tool("oldest", { code: first }).then((ok) => {
                        if (ok) setFirst("");
                      })
                    }
                  >
                    {first ? "Read" : "Draw"} for{" "}
                    {x.opening?.waiting[0] ?? b.scores[0].team}
                  </button>
                </>
              )}
              {!!x.opening?.waiting.length && (
                <button className="soft" onClick={() => tool("cancel-opening")}>
                  Cancel draw
                </button>
              )}
            </details>
          )}
          {x.canFix && (
            <button
              className="soft"
              onClick={() =>
                tool("fix", {
                  correct: b.songCheck === "incorrect",
                  previous: b.songCheck,
                })
              }
            >
              Change last song to{" "}
              {b.songCheck === "incorrect" ? "Correct" : "Incorrect"}
            </button>
          )}
          {s?.canVoid && (
            <details>
              <summary>Void this song</summary>
              <p>Remove this song and any points it just earned.</p>
              <button className="go" onClick={() => move("void")}>
                Confirm void
              </button>
            </details>
          )}
          {s?.failedPick && (
            <button className="soft" onClick={() => move("replace-pick")}>
              Skip unavailable nomination
            </button>
          )}
          {s &&
            r?.style === "selectors" &&
            ["nominate", "ready", "result", "sealed", "listen"].includes(
              s.phase,
            ) &&
            !b.winner &&
            s.active.length > 2 && (
              <details>
                <summary>Remove a departing player</summary>
                <p>Keep existing points and remove unused nominations.</p>
                {s.active.map((team) => (
                  <button
                    className="soft"
                    key={team}
                    onClick={() => move("leave", { team })}
                  >
                    Remove {team}
                  </button>
                ))}
              </details>
            )}
          {x.undo && (
            <details>
              <summary>Undo the last turn</summary>
              <p>
                Team · {x.undo.next || "Open"} → {x.undo.team || "Open"}. DJ ·{" "}
                {x.undo.nextDj || "Open"} → {x.undo.dj || "Open"}. Leave
                playback paused. The exposed card stays out.
              </p>
              {x.undo.removed && (
                <strong>
                  Remove {x.undo.removed.title} from {x.undo.removed.team}
                </strong>
              )}
              {x.undo.scores.map((v, i) => (
                <span key={v.team}>
                  {v.team} · {b.scores[i]?.count} → {v.count}
                  {r?.tokens && !r.physical
                    ? " · Tokens " + b.scores[i]?.tokens + " → " + v.tokens
                    : ""}
                </span>
              ))}
              <span>
                Winner · {b.winner ?? "None"} → {x.undo.winner ?? "None"}
              </span>
              <button
                className="go"
                onClick={() => tool("undo", { confirm: true })}
              >
                Confirm undo
              </button>
            </details>
          )}
          {((b.released && b.answer) ||
            (!r?.guard && (r?.style ?? "classic") === "classic" && b.tapped)) &&
            r?.style !== "selectors" &&
            x.holds && (
              <details>
                <summary>Flag a song or year</summary>
                <p>
                  Save a private note in Game flags. Keep the score and current
                  card.
                </p>
                <input
                  aria-label="Game flag note"
                  maxLength={140}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="What needs checking?"
                />
                <div className="playRow">
                  {["song", "year"].map((kind) => (
                    <button
                      className="soft"
                      key={kind}
                      onClick={async () => {
                        if (await tool("flag", { kind, note })) {
                          showFlag(room.round);
                          setNote("");
                        }
                      }}
                    >
                      Flag {kind}
                    </button>
                  ))}
                </div>
                {flagged && flagged === room.round && (
                  <small role="status">Saved to Game flags.</small>
                )}
              </details>
            )}
          {x.canSetAside && (
            <details>
              <summary>Set aside this recording</summary>
              <p>Undo this turn. Exclude the link until the host reviews it.</p>
              <input
                aria-label="Private repair note"
                maxLength={140}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Wrong take, cover…"
              />
              <button
                className="go"
                onClick={() => tool("hold", { note, confirm: true })}
              >
                Set aside and replace
              </button>
            </details>
          )}
          {!!x.holds?.length && (
            <details>
              <summary>Set aside · {x.holds.length}</summary>
              {x.holds.map((v) => (
                <div key={v.key}>
                  <strong>
                    {v.title} · {v.artist}
                  </strong>
                  <p>
                    {v.key} · {v.note}
                  </p>
                  <button
                    className="soft"
                    onClick={() => tool("restore", { key: v.key })}
                  >
                    Reviewed · Return to play
                  </button>
                </div>
              ))}
            </details>
          )}
          {!!x.hearts && (
            <>
              <button
                className="soft"
                onClick={async () => {
                  const v = await tool("preview");
                  if (v) setPreview(v as unknown as typeof preview);
                }}
              >
                Preview afterparty · {x.hearts} songs
              </button>
              {preview && (
                <div>
                  {preview.tracks.map((t, i) => (
                    <p key={i}>
                      {t.title} · {t.artist}
                    </p>
                  ))}
                  {preview.tracks.length ? (
                    <button
                      className="go"
                      onClick={() =>
                        tool("append", { id: preview.id }).then((ok) => {
                          if (ok) setPreview(undefined);
                        })
                      }
                    >
                      Append once to {preview.zone}
                    </button>
                  ) : (
                    <b>All queued</b>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </fieldset>
  );
}

export function LongRow({
  room,
  send,
  pending,
  close,
}: Props & { close: () => void }) {
  const b = room.board!;
  const [team, pick] = useState(room.team || room.nextTeam);
  const [gap, select] = useState<number | undefined>(b.gapIndex);
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const cards = b.scores.find((s) => s.team === team)?.cards ?? [];
  const can =
    b.canAnswer && team === room.team && !b.joker && !room.game?.rules?.paper;
  useEffect(() => {
    rail.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [gap, team]);
  function at(x: number, y: number) {
    const el = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-gap]");
    if (el && rail.current?.contains(el)) select(Number(el.dataset.gap));
  }
  return (
    <div className="longRow">
      <div className="ruleSwitch">
        {b.scores.map((s) => (
          <button
            key={s.team}
            aria-pressed={team === s.team}
            onClick={() => {
              pick(s.team);
              select(s.team === room.team ? b.gapIndex : undefined);
            }}
          >
            {s.team}
          </button>
        ))}
      </div>
      {can && (
        <button
          className="dragSleeve"
          onPointerDown={(e) => {
            drag.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current === e.pointerId) at(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            at(e.clientX, e.clientY);
            drag.current = null;
          }}
          onPointerCancel={() => (drag.current = null)}
        >
          Drag this sleeve to a gap or tap +
        </button>
      )}
      <div className="recordRow" ref={rail}>
        {[...cards, null].map((c, i) => (
          <div key={i}>
            {can && (
              <button
                data-gap={i}
                aria-label={"Gap " + (i + 1)}
                aria-pressed={gap === i}
                onClick={() => select(i)}
              >
                +
              </button>
            )}
            {c && (
              <article>
                <b>{c.year}</b>
                <strong>{c.title}</strong>
                <small>{c.artist}</small>
              </article>
            )}
          </div>
        ))}
      </div>
      {can && gap != null && (
        <button
          disabled={pending}
          className="go"
          onClick={() =>
            send("place", {
              index: gap,
              change: !!b.gap,
              gapVersion: b.gapVersion ?? 0,
            }).then((ok) => {
              if (ok) close();
            })
          }
        >
          {room.game?.rules?.challenges
            ? "Lock & open challenges"
            : "Place card"}{" "}
          · {cards[gap - 1]?.year ?? "Start"} → {cards[gap]?.year ?? "End"}
        </button>
      )}
    </div>
  );
}
