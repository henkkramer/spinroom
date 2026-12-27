import { useEffect, useRef, useState } from "react";
import { Headphones, Plus, Repeat2, Timer, Trash2, Users } from "lucide-react";
import {
  api,
  message,
  type Game,
  initialRules,
  oneBuzzPerSong,
  type Rules,
  type Room,
} from "./api";

const intervals = [5, 10, 15, 20, 30, 45, 60, 0];
export const lengthLabel = (s: number) =>
  !s ? "Full song" : s === 60 ? "1 min" : s + " sec";

export function GameForm({
  room,
  game,
  saved,
  focusStarters = false,
}: {
  room: Room;
  game: Game;
  saved: () => void;
  focusStarters?: boolean;
}) {
  const [teams, setTeams] = useState(game.teams);
  const [rules, setRules] = useState<Rules>({
    ...initialRules,
    voting: true,
    ...game.rules,
  });
  const [djs, setDjs] = useState(game.djs ?? []);
  const [nextDj, setNextDj] = useState(room.overrideDj || "");
  const djNames = djs.map((d) => d.trim()).filter(Boolean);
  const djList = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState(String(rules.target));
  const [restart, setRestart] = useState(false);
  const [starters, setStarters] = useState(() =>
    game.teams.map((team) => {
      const first = room.board?.scores
        .find((s) => s.team === team)
        ?.cards?.find((c) => c.starter);
      return {
        title: first?.title === "Starting card" ? "" : first?.title || "",
        year: first?.year ? String(first.year) : "",
      };
    }),
  );
  const buzz = rules.style === "buzz";
  const oneBuzz = oneBuzzPerSong(rules);
  const timeline = rules.style === "timeline";
  const guardedClassic =
    rules.style === "classic" &&
    (rules.guard || rules.pass || rules.reveal !== "private");
  const requiredGuard =
    rules.style !== "classic" || rules.pass || rules.reveal !== "private";
  const toggle = (
    key:
      | "pass"
      | "guard"
      | "letters"
      | "redraw"
      | "shared"
      | "oneBuzz"
      | "voting"
      | "paper"
      | "tokens"
      | "completeOnly"
      | "challenges",
    label: string,
    forced = false,
  ) => {
    const checked = forced || (key === "oneBuzz" ? oneBuzz : !!rules[key]);
    return (
      <button
        type="button"
        className="zoneRow"
        role="switch"
        aria-checked={checked}
        aria-describedby={
          key === "completeOnly"
            ? "completeHint"
            : key === "oneBuzz"
              ? "oneBuzzHint"
              : key === "tokens"
                ? "tokensHint"
                : undefined
        }
        disabled={forced}
        onClick={() =>
          setRules({
            ...rules,
            [key]: !checked,
            ...((key === "pass" || key === "challenges") &&
            rules.reveal === "opponents"
              ? { reveal: "together" as const }
              : {}),
          })
        }
      >
        {label}
        <span className={"toggle " + (checked ? "on" : "")} />
      </button>
    );
  };
  const [rotate, setRotate] = useState(game.rotate);
  const [duration, setDuration] = useState(game.duration);
  const [extra, setExtra] = useState(game.extra);
  const [next, setNext] = useState(room.overrideTeam || "");
  const [round] = useState(room.round);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const draft = { rules, target, rotate, duration, extra };
  const drafts = useRef<Partial<Record<Rules["style"], typeof draft>>>({});
  function chooseStyle(style: Rules["style"]) {
    if (style === rules.style) return;
    drafts.current[rules.style] = draft;
    const editing = drafts.current[style];
    const savedGame = room.gameDefaults?.[style];
    const setup = editing ?? savedGame;
    const preferences: Rules = setup
      ? { ...initialRules, voting: true, ...setup.rules, style }
      : {
          ...initialRules,
          style,
          voting: true,
          guard: style !== "classic",
          reveal: style === "classic" ? "private" : "together",
        };
    setRules(preferences);
    setTarget(editing?.target ?? (setup ? String(preferences.target) : target));
    setRotate(setup?.rotate ?? rotate);
    setDuration(setup?.duration ?? duration);
    setExtra(setup ? setup.extra : extra);
    setError("");
  }
  useEffect(() => {
    if (!focusStarters) return;
    const frame = requestAnimationFrame(() => {
      const input = list.current?.querySelector<HTMLInputElement>(
        ".starterFields input:placeholder-shown[inputmode=numeric]",
      );
      input?.focus();
      input?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusStarters]);
  const names = teams.map((t) => t.trim()).filter(Boolean);
  const current = names.indexOf(room.team || "");
  const currentDj = restart ? -1 : djNames.indexOf(room.lastDj ?? "");
  const suggestedDj = djNames[(currentDj + 1) % djNames.length];
  const suggested =
    current < 0 ? names[0] : names[(current + Number(rotate)) % names.length];
  const options = intervals.map((s) => (
    <option key={s} value={s}>
      {lengthLabel(s)}
    </option>
  ));
  function add() {
    setTeams([...teams, ""]);
    setStarters([...starters, { title: "", year: "" }]);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLInputElement>(
          ":scope > :last-child .teamEntry input",
        )
        ?.focus(),
    );
  }
  function addDj() {
    setDjs([...djs, ""]);
    requestAnimationFrame(() =>
      djList.current
        ?.querySelector<HTMLInputElement>(":scope > :last-child input")
        ?.focus(),
    );
  }
  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("game", {
        teams: names,
        djs: djNames,
        nextDj: djNames.includes(nextDj) ? nextDj : undefined,
        rules: { ...rules, target: Number(target) },
        restart,
        starters: timeline
          ? starters
              .filter((_, i) => teams[i].trim())
              .map((s) => ({
                title: s.title,
                year: s.year ? Number(s.year) : null,
              }))
          : undefined,
        rotate,
        duration,
        extra,
        round,
        nextTeam: names.includes(next) ? next : undefined,
      });
      saved();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="stack gameForm"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <section className="playOptions">
        <h3>How to play</h3>
        <div className="styleChoices">
          {(["classic", "timeline", "buzz"] as const).map((style) => (
            <button
              type="button"
              key={style}
              aria-pressed={rules.style === style}
              onClick={() => chooseStyle(style)}
            >
              {style === "buzz"
                ? "Buzzer"
                : style === "timeline"
                  ? "Timeline"
                  : "Classic"}
            </button>
          ))}
        </div>
        <small>
          {buzz
            ? "Buzz first, say your answer aloud, then tap the record to check it."
            : timeline
              ? "Lock a gap. The active team or host flips the record to score. Equal years fit on either side."
              : "Scan or draw songs and guess at your own pace."}
        </small>
        {toggle("completeOnly", "Complete cards only")}
        <small id="completeHint">
          Scans and draws require a title, artist, recording and year. Suggested
          years and the top Roon match for songs under review count.
          {room.board?.completeCards != null && (
            <>
              <br />
              <strong>
                {room.board.completeCards.toLocaleString()} complete{" "}
                {room.board.completeCards === 1 ? "card" : "cards"} in your draw
                selection.
              </strong>
            </>
          )}
        </small>
        {timeline && (
          <>
            {toggle("tokens", "Use team tokens")}
            <small id="tokensHint">
              Start with 2 tokens per team and hold up to 5. Name the artist and
              title for 1 token, even if the year misses. A challenge or redraw
              costs 1. Spend 3 on a Joker to place the card automatically.
            </small>
            {toggle("challenges", "Challenges & steals")}
            <small>
              {rules.challenges
                ? "Placing locks the gap and pauses the song. Rivals get 10 seconds to claim a free gap with one " +
                  (rules.tokens ? "team" : "physical") +
                  " token. The host awards a successful steal."
                : "Give other teams 10 seconds to challenge a placement for one token."}
            </small>
            {toggle("paper", "Paper timeline")}
            <small>
              {rules.paper
                ? rules.challenges
                  ? "Use the printed borders for each placement, including the rival gaps."
                  : "Use physical timelines. Enter the bordering years, or ask the host to judge a paper turn."
                : "Enter starter years below or deal them before the first song. Choose a gap to score. Song guesses are optional."}
            </small>
          </>
        )}
        {buzz && (
          <>
            {toggle("shared", "One phone on the table")}
            {rules.shared ? (
              <small>
                Use the scanning phone as the buzzer. After Correct, choose the
                team that earns the point.
              </small>
            ) : (
              <>
                {toggle("voting", "Other teams vote")}
                <small>
                  {rules.voting
                    ? "Each other team votes once. The host breaks ties."
                    : "Any player or the host can mark the answer. The first verdict counts."}{" "}
                  Join at least two teams on separate phones.
                </small>
              </>
            )}
            {toggle("oneBuzz", "One buzz per song")}
            <small id="oneBuzzHint">
              {oneBuzz
                ? "Flip to reveal on the TV and all phones. A wrong or late answer ends the song without a point."
                : "Only the buzzer sees the answer. Incorrect resumes the song for the others."}
              {!oneBuzz && rules.shared && " Track who is out at the table."}
            </small>
            <label className="profileChoice turnChoice">
              Answer time
              <select
                aria-label="Answer time"
                value={rules.answerSeconds ?? 10}
                onChange={(e) =>
                  setRules({ ...rules, answerSeconds: Number(e.target.value) })
                }
              >
                <option value="5">5 seconds</option>
                <option value="10">10 seconds</option>
              </select>
              <small>
                {rules.shared
                  ? "At zero, confirm on the shared phone."
                  : "At zero, any player or the host can confirm whether the answer was on time. The first tap counts."}
              </small>
            </label>
          </>
        )}
        {!buzz && (
          <label className="profileChoice turnChoice">
            Reveal answers
            <select
              value={rules.reveal}
              onChange={(e) =>
                setRules({
                  ...rules,
                  reveal: e.target.value as Rules["reveal"],
                })
              }
            >
              {!timeline && (
                <option value="private">
                  {rules.style === "classic" && (rules.guard || rules.pass)
                    ? "Everyone taps to reveal"
                    : "Tap to flip on each phone"}
                </option>
              )}
              <option value="together">
                {rules.style === "classic"
                  ? "Host and all players tap to reveal"
                  : "Active team or host flips"}
              </option>
              {!rules.pass && !(timeline && rules.challenges) && (
                <option value="opponents">Opponents can peek first</option>
              )}
            </select>
          </label>
        )}
        {rules.reveal === "opponents" && (
          <small>
            Join teams before scanning. Opponents can peek and hide the answer
            without pausing playback.
          </small>
        )}
        {rules.style !== "classic" && (
          <label className="targetField">
            First to
            <input
              type="number"
              aria-label="Winning score"
              min="2"
              max="50"
              required
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
            {timeline ? "cards" : "points"}
            {[5, 10, 15].map((n) => (
              <button
                type="button"
                className="soft"
                key={n}
                onClick={() => setTarget(String(n))}
              >
                {n}
              </button>
            ))}
          </label>
        )}
        {!buzz && toggle("pass", "Pass one phone around")}
        {!buzz &&
          toggle(
            "letters",
            timeline ? "Free one-letter hints" : "One-letter hints for tokens",
          )}
        {toggle("redraw", "One-token redraw")}
        {buzz && (
          <small>
            The first buzz locks extra time and redraws for the rest of the
            song.
          </small>
        )}
        {!buzz && rules.redraw && (
          <small>
            The team on turn can pay one {rules.tokens ? "team" : "physical"}{" "}
            token for a replacement. The same DJ scans again with a fresh clock.
          </small>
        )}
        {toggle("guard", "Guard the live card", requiredGuard)}
        <small>
          {guardedClassic && rules.reveal === "opponents"
            ? "One flip by the active team pauses the song, locks guesses and shows everyone the title and artist. The host ends the turn."
            : guardedClassic
              ? "Each playing phone taps once to lock its answer. The active team’s tap pauses the song. The card stays hidden until everyone is ready."
              : requiredGuard
                ? "The next scan unlocks when this turn ends."
                : "Guarding blocks a second scan until the host ends the turn."}
        </small>
      </section>
      <section>
        <h3>
          <Timer size={18} /> Listening time
        </h3>
        <div className="timeChoices profileChoice">
          <label>
            First listen
            <select
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            >
              {options}
            </select>
          </label>
          <label>
            Extra time
            <select
              value={extra ?? ""}
              onChange={(e) =>
                setExtra(e.target.value === "" ? null : Number(e.target.value))
              }
            >
              <option value="">Same as first</option>
              {options}
            </select>
          </label>
        </div>
        <small>
          {duration === 0
            ? "Full songs play without a time limit."
            : timeline
              ? "At zero, decide together whether to add time. Extra listening costs no tokens."
              : "At zero, the song pauses. Anyone can spend a physical token to continue from there."}{" "}
          {room.round && "The first listen applies to the next card."}
        </small>
      </section>
      <section>
        <h3>
          <Users size={18} /> Teams
        </h3>
        <small>
          {buzz
            ? rules.shared
              ? "Add the teams that can earn a point on the shared phone."
              : "Add a name for each player or team with a buzzer. Have everyone join before drawing."
            : teams.length
              ? "Teams play in the order shown."
              : "Add team names to show whose turn it is."}
        </small>
        <div ref={list} className="teamEntries">
          {teams.map((team, i) => (
            <div key={i}>
              <div className="teamEntry">
                <b>{i + 1}</b>
                <input
                  aria-label={"Team " + (i + 1)}
                  placeholder={"Team " + (i + 1)}
                  maxLength={24}
                  value={team}
                  autoComplete="off"
                  enterKeyHint="next"
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.nativeEvent.isComposing &&
                      i === teams.length - 1 &&
                      team.trim() &&
                      teams.length < 16
                    ) {
                      e.preventDefault();
                      add();
                    }
                  }}
                  onChange={(e) =>
                    setTeams(
                      teams.map((t, j) => (i === j ? e.target.value : t)),
                    )
                  }
                />
                <button
                  type="button"
                  className="iconBtn"
                  aria-label={"Remove team " + (i + 1)}
                  onClick={() => {
                    setTeams(teams.filter((_, j) => i !== j));
                    setStarters(starters.filter((_, j) => i !== j));
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </div>
              {timeline && !rules.paper && (
                <div className="starterFields">
                  <input
                    aria-label={"Starter year " + (i + 1)}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    placeholder="Year"
                    value={starters[i]?.year ?? ""}
                    onChange={(e) =>
                      setStarters(
                        starters.map((r, j) =>
                          i === j ? { ...r, year: e.target.value } : r,
                        ),
                      )
                    }
                  />
                  <input
                    aria-label={"Starter song " + (i + 1)}
                    placeholder="Starter song (optional)"
                    maxLength={72}
                    value={starters[i]?.title ?? ""}
                    onChange={(e) =>
                      setStarters(
                        starters.map((r, j) =>
                          i === j ? { ...r, title: e.target.value } : r,
                        ),
                      )
                    }
                  />
                </div>
              )}
            </div>
          ))}
        </div>
        {teams.length < 16 && (
          <button className="soft addTeam" type="button" onClick={add}>
            <Plus size={18} /> Add team
          </button>
        )}
        {timeline && !rules.paper && (
          <small>
            Use the printed starter years or deal random starters in the room
            before the first turn.
          </small>
        )}
        {!buzz && names.length > 1 && (
          <>
            <button
              className="zoneRow"
              type="button"
              role="switch"
              aria-checked={rotate}
              onClick={() => setRotate(!rotate)}
            >
              <Repeat2 size={18} /> Rotate turns{" "}
              <span className={"toggle " + (rotate ? "on" : "")} />
            </button>
            <label className="profileChoice turnChoice">
              {room.round ? "Next turn" : "Starting team"}
              <select
                value={names.includes(next) ? next : ""}
                onChange={(e) => setNext(e.target.value)}
              >
                <option value="">Default · {suggested}</option>
                {names.map((name, i) => (
                  <option key={i}>{name}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </section>
      <section>
        <h3>
          <Headphones size={18} /> Rotate the DJ
        </h3>
        <small>
          List who scans in order, independently of team turns. Pass the phone
          to the named DJ. Scan permissions stay the same.
        </small>
        <div ref={djList}>
          {djs.map((name, i) => (
            <div className="teamEntry" key={i}>
              <b>{i + 1}</b>
              <input
                aria-label={"DJ " + (i + 1)}
                placeholder="Scanner name"
                maxLength={24}
                value={name}
                autoComplete="off"
                enterKeyHint="next"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (name.trim() && i === djs.length - 1 && djs.length < 16)
                      addDj();
                  }
                }}
                onChange={(e) =>
                  setDjs(djs.map((dj, j) => (i === j ? e.target.value : dj)))
                }
              />
              <button
                className="iconBtn"
                type="button"
                aria-label={"Remove DJ " + (i + 1)}
                onClick={() => setDjs(djs.filter((_, j) => i !== j))}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
        </div>
        {djs.length < 16 && (
          <button type="button" className="soft addTeam" onClick={addDj}>
            <Plus size={18} /> Add DJ
          </button>
        )}
        {djNames.length > 1 && (
          <label className="profileChoice turnChoice">
            {room.round && !restart ? "Next DJ" : "Starting DJ"}
            <select
              value={djNames.includes(nextDj) ? nextDj : ""}
              onChange={(e) => setNextDj(e.target.value)}
            >
              <option value="">Default · {suggestedDj}</option>
              {djNames.map((name, i) => (
                <option key={i}>{name}</option>
              ))}
            </select>
          </label>
        )}
      </section>
      {(room.round || room.board?.winner) && (
        <label className="restartGame">
          <input
            type="checkbox"
            checked={restart}
            onChange={(e) => setRestart(e.target.checked)}
          />
          Start a new game and clear the current turn, scores and team seats
        </label>
      )}
      <small>
        Save to remember these rules and timers for{" "}
        {buzz ? "Buzzer" : timeline ? "Timeline" : "Classic"}
        {room.onDevice ? " in Play on this device" : ""}. All three games share
        teams and DJs.
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={saving || room.busy}>
        {saving ? "Saving…" : restart ? "Start new game" : "Save game settings"}
      </button>
    </form>
  );
}

export function DJLine({ dj, next }: { dj?: string; next?: string }) {
  if (!dj && !next) return null;
  return (
    <div className="djLine" aria-live="polite">
      <Headphones size={18} />
      {dj && (
        <span>
          DJ <strong>{dj}</strong>
        </span>
      )}
      {next && next !== dj && (
        <span>
          Next DJ <strong>{next}</strong>
        </span>
      )}
    </div>
  );
}

export function Turn({ name, next }: { name: string; next?: string }) {
  return (
    <div className="teamTurn">
      <Users size={18} />
      <div>
        <small>Current turn</small>
        <strong>{name}</strong>
      </div>
      {next && next !== name && (
        <div className="comingUp">
          <small>Up next</small>
          <span>{next}</span>
        </div>
      )}
    </div>
  );
}

// Only the visual clock advances locally. Roon and the server own the deadlines.
export function useClock(
  source: object | undefined,
  ms: number,
  running: boolean,
  step = 125,
) {
  const [sample, read] = useState({ source, ms });
  useEffect(() => {
    if (!running || ms <= 0) return;
    const until = performance.now() + ms;
    let id: number;
    function frame() {
      const left = Math.max(0, until - performance.now());
      read({ source, ms: left });
      if (left > 0)
        id = window.setTimeout(frame, Math.min(step, left % 1000 || 1000));
    }
    frame();
    return () => window.clearTimeout(id);
  }, [source, ms, running, step]);
  return running && source === sample.source ? sample.ms : ms;
}
