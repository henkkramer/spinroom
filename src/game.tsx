import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { modes, isNew } from "./modes";
import "./guided.css";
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
  const [step, stepTo] = useState(focusStarters ? 2 : 0);
  const [pool, showPool] = useState("");
  useEffect(() => {
    if (step !== 2 || !room.host || room.onDevice) return;
    let active = true;
    async function read() {
      try {
        const r = await api<import("./admin-pages").Sources>("game-sources", {
          rules: { style: rules.style, completeOnly: !!rules.completeOnly },
        });
        if (!active) return;
        const chosen = r.options.filter((o) => o.selected);
        const packs = chosen.filter((o) => o.kind === "pack").length,
          lists = chosen.length - packs;
        showPool(
          (r.custom ? "Individual" : "Default") +
            " · " +
            packs +
            " " +
            (packs === 1 ? "pack" : "packs") +
            " · " +
            lists +
            " " +
            (lists === 1 ? "playlist" : "playlists") +
            " · " +
            r.ready +
            " ready",
        );
      } catch {
        if (active) showPool("Open Selection to check sources.");
      }
    }
    void read();
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.removeEventListener("focus", read);
    };
  }, [
    step,
    rules.style,
    rules.completeOnly,
    room.host,
    room.onDevice,
    room.mappingVersion,
  ]);
  const [phones, choosePhones] = useState<boolean | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const custom = isNew(rules.style);
  const single = custom || rules.style === "buzz" ? !!rules.shared : rules.pass;
  const [title, min, max, , description] = modes[rules.style];
  function devices(r: Rules, one: boolean) {
    if (isNew(r.style) || r.style === "buzz")
      return { ...r, shared: one, pass: false };
    return {
      ...r,
      pass: one,
      reveal:
        one && r.reveal === "opponents" ? ("together" as const) : r.reveal,
    };
  }
  function changePhone(one: boolean) {
    choosePhones(one);
    setRules(devices(rules, one));
  }
  function go(to: number) {
    setError("");
    stepTo(to);
    requestAnimationFrame(() => {
      if (pane.current) {
        pane.current.scrollTop = 0;
        pane.current.focus({ preventScroll: true });
      }
    });
  }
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
          key === "shared" || key === "pass"
            ? changePhone(!checked)
            : setRules({
                ...rules,
                [key]: !checked,
                ...(key === "tokens" && checked
                  ? { wager: false, physical: false, trade: false }
                  : {}),
                ...(key === "challenges" && rules.reveal === "opponents"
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
  const [next, setNext] = useState(
    room.board?.session ? "" : room.overrideTeam || "",
  );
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
    setRules(phones === null ? preferences : devices(preferences, phones));
    setTarget(editing?.target ?? (setup ? String(preferences.target) : target));
    setRotate(setup?.rotate ?? rotate);
    setDuration(setup?.duration ?? duration);
    setExtra(setup ? setup.extra : extra);
    setError("");
  }
  useEffect(() => {
    if (!focusStarters) return;
    const frame = requestAnimationFrame(() => {
      const input = pane.current?.querySelector<HTMLInputElement>(
        ".starterFields input:placeholder-shown[inputmode=numeric]",
      );
      input?.focus();
      input?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusStarters]);
  const names = teams.map((t) => t.trim()).filter(Boolean);
  const current = restart ? -1 : names.indexOf(room.team || "");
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
    if (step < 2) {
      go(step + 1);
      return;
    }
    if (needs || (requiresRestart && !restart)) return;
    setSaving(true);
    setError("");
    try {
      await api("game", {
        teams: names,
        djs: djNames,
        nextDj: djNames.includes(nextDj) ? nextDj : undefined,
        rules: {
          ...rules,
          pass: rules.pass && names.length > 0,
          target: rules.coop ? 10 : Number(target),
          pileNames: rules.piles
            ? names.map((_, i) => rules.pileNames?.[i] || "Vinyl")
            : undefined,
        },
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

  const needs =
    names.length < min ||
    names.length > max ||
    ((rules.challenges || rules.reveal === "opponents" || rules.rotateWord) &&
      names.length < 2);
  function option(k: keyof Rules, label: string, detail: string) {
    const checked = rules[k] === undefined ? k === "suddenDeath" : !!rules[k];
    return (
      <>
        <button
          type="button"
          className="zoneRow"
          role="switch"
          aria-checked={checked}
          aria-describedby={"rule-detail-" + k}
          onClick={() =>
            setRules({
              ...rules,
              [k]: !checked,
              ...(k === "coop" && !checked
                ? {
                    tokens: false,
                    wager: false,
                    physical: false,
                    trade: false,
                    challenges: false,
                    piles: false,
                    paper: false,
                    reveal: "together" as const,
                  }
                : {}),
              ...(k === "piles" && !checked ? { paper: false } : {}),
            })
          }
        >
          {label}
          <span className={"toggle " + (checked ? "on" : "")} />
        </button>
        <small id={"rule-detail-" + k}>{detail}</small>
      </>
    );
  }
  const opts = (
    k: keyof Rules,
    label: string,
    values: (string | number)[],
    labels: string[],
  ) => (
    <fieldset className="ruleSwitch">
      <legend>{label}</legend>
      {values.map((v, i) => (
        <button
          type="button"
          key={v}
          aria-pressed={(rules[k] ?? (k === "bonus" ? 5 : values[0])) === v}
          onClick={() => setRules({ ...rules, [k]: v })}
        >
          {labels[i]}
        </button>
      ))}
    </fieldset>
  );
  const labels = ["People", "Game", "Rules"];
  const heading = ["Who’s playing?", "Pick a game", title][step];
  const count = names.length
    ? names.length + " " + (names.length === 1 ? "team" : "teams")
    : "Open table";
  const playing =
    room.round || room.board?.winner || room.board?.session?.submitted;
  const requiresRestart =
    !!playing &&
    ((game.rules?.style ?? "classic") !== rules.style ||
      game.teams.some((team) => !names.includes(team)));
  const phonesText = single ? "One phone" : "Team phones";
  return (
    <form
      className="stack gameForm"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <aside className="hostPoster">
        <div className="recordJacket" aria-hidden="true">
          <div className="setupDisc">
            <span>{String(step + 1).padStart(2, "0")}</span>
          </div>
        </div>
        <p>YOUR TABLE</p>
        <h2>{title}</h2>
        <strong>
          {count} · {phonesText}
        </strong>
        <span>{names.join(" · ") || "Just listening"}</span>
        <div>
          {djNames.length > 0 && <p>DJ · {djNames.join(" / ")}</p>}
          <Headphones size={16} /> {room.zone || "Choose a speaker"}
        </div>
      </aside>
      <div className="wizard">
        <nav aria-label="Game setup">
          {labels.map((label, i) => (
            <button
              type="button"
              key={label}
              aria-label={label}
              aria-current={i === step ? "step" : undefined}
              onClick={() => go(i)}
            >
              <b>{i + 1}</b>
              {label}
            </button>
          ))}
        </nav>
        <div className="setupPane stack" ref={pane} tabIndex={-1}>
          <h2>{heading}</h2>
          {step === 0 && (
            <>
              <div className="ruleSwitch">
                <button
                  type="button"
                  aria-pressed={single}
                  onClick={() => changePhone(true)}
                >
                  One phone
                </button>
                <button
                  type="button"
                  aria-pressed={!single}
                  onClick={() => changePhone(false)}
                >
                  Team phones
                </button>
              </div>
              <small>
                {phones === null
                  ? "Each game remembers its phone setting. Pick one above to use it for this setup."
                  : single
                    ? "Private games use paper slips and a neutral reader."
                    : "One person per team joins on a phone."}
              </small>
              <section>
                <h3>
                  <Users size={18} /> Teams
                </h3>

                <small>
                  Add a team or a player per line. Leave empty for solo Classic
                  or a shared clock.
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
                              teams.map((t, j) =>
                                i === j ? e.target.value : t,
                              ),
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
                    </div>
                  ))}
                </div>
                {teams.length < 16 && (
                  <button className="soft addTeam" type="button" onClick={add}>
                    <Plus size={18} /> Add team
                  </button>
                )}
              </section>
              <section>
                <h3>
                  <Headphones size={18} /> Rotate the DJ
                </h3>
                <small>
                  List who scans in order, independently of team turns. Pass the
                  phone to the named DJ. Scan permissions stay the same.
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
                            if (
                              name.trim() &&
                              i === djs.length - 1 &&
                              djs.length < 16
                            )
                              addDj();
                          }
                        }}
                        onChange={(e) =>
                          setDjs(
                            djs.map((dj, j) => (i === j ? e.target.value : dj)),
                          )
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
                  <button
                    type="button"
                    className="soft addTeam"
                    onClick={addDj}
                  >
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
            </>
          )}
          {step === 1 && (
            <>
              <small>{count} · Choose a game to see its rules.</small>
              <div className="modeGrid">
                {(Object.keys(modes) as Rules["style"][]).map((style, i) => {
                  const [name, low, high, about] = modes[style];
                  return (
                    <button
                      key={style}
                      type="button"
                      aria-label={name}
                      aria-pressed={style === rules.style}
                      onClick={() => {
                        chooseStyle(style);
                        go(2);
                      }}
                    >
                      <i aria-hidden="true">{i + 1}</i>
                      <span>
                        <b>{name}</b>
                        <small>{about}</small>
                        <em>
                          {low
                            ? low +
                              "–" +
                              high +
                              (style === "selectors" ? " players" : " teams")
                            : "Any group"}
                          {names.length < low
                            ? " · Add " + (low - names.length)
                            : names.length > high
                              ? " · Too many teams"
                              : ""}
                        </em>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <p>{description}</p>
              {requiresRestart && (
                <small role="status">
                  A new game is required. Review the reset at the end of these
                  rules. Closing setup keeps the current game.
                </small>
              )}
              {!room.zone && (
                <small>
                  Choose a speaker in Host settings before the first song.
                </small>
              )}
              <button className="setupLink" type="button" onClick={() => go(0)}>
                {count} · {phonesText} · Edit
              </button>
              {needs && (
                <button type="button" className="soft" onClick={() => go(0)}>
                  Set up{" "}
                  {Math.max(
                    min,
                    rules.challenges ||
                      rules.rotateWord ||
                      rules.reveal === "opponents"
                      ? 2
                      : 0,
                  )}
                  –{max} teams in People
                </button>
              )}
              {custom && (
                <>
                  {single &&
                    ["close", "bluff", "sale", "selectors"].includes(
                      rules.style,
                    ) && (
                      <small>
                        Use folded slips. The host enters the table’s choices
                        privately and sits out as reader.
                      </small>
                    )}
                  {rules.style === "clock" && (
                    <>
                      <label className="clockTeamName">
                        Team name
                        <input
                          type="text"
                          maxLength={48}
                          aria-label="Team name"
                          placeholder={names.join(" + ") || "Together"}
                          value={rules.clockTeam ?? ""}
                          onChange={(e) =>
                            setRules({ ...rules, clockTeam: e.target.value })
                          }
                        />
                        <small>
                          Shown on the scoreboard. Leave blank to use the names
                          in People, or Together for an open table.
                        </small>
                      </label>
                      {opts(
                        "clockMode",
                        "Clock",
                        ["fixed", "earn"],
                        ["Fixed time", "Earn time"],
                      )}
                      {rules.clockMode !== "earn"
                        ? opts("minutes", "Minutes", [1, 3, 5], ["1", "3", "5"])
                        : opts(
                            "bonus",
                            "Start with 60 seconds",
                            [3, 5, 8],
                            ["Hard +3", "Medium +5", "Easy +8"],
                          )}
                      {opts(
                        "credits",
                        "Answer",
                        ["both", "artist", "title"],
                        ["Both", "Artist", "Title"],
                      )}
                      {option(
                        "rotateWord",
                        "Pass the final word",
                        "Everyone can help. After each card, the next name in People gets the final say. Only that caller buzzes, answers and flips. Pass the phone to them if you share one.",
                      )}
                    </>
                  )}
                  {rules.style === "close" && (
                    <>
                      {(["rounds", "multiplier", "uses"] as const).map(
                        (key, i) => {
                          const label = [
                            "Rounds",
                            "Multiplier ×",
                            "Uses per team",
                          ][i];
                          return (
                            <label className="targetField closeField" key={key}>
                              {label}
                              <input
                                type="number"
                                aria-label={label}
                                min={[1, 2, 0][i]}
                                max={i === 2 ? (rules.rounds ?? 8) : undefined}
                                step="1"
                                required
                                inputMode="numeric"
                                value={
                                  Number.isNaN(rules[key])
                                    ? ""
                                    : (rules[key] ?? [8, 2, 1][i])
                                }
                                onChange={(e) =>
                                  setRules({
                                    ...rules,
                                    [key]: e.target.valueAsNumber,
                                  })
                                }
                              />
                            </label>
                          );
                        },
                      )}
                      <small>
                        Boost a sealed guess before the reveal. A miss spends a
                        use too. Choose 0 uses to play without multipliers.
                      </small>
                      {option(
                        "suddenDeath",
                        "Sudden death",
                        "Tied leaders guess exact years on fresh songs. Closest stays in until one team wins. Switch off to share first place.",
                      )}
                    </>
                  )}
                  {rules.style === "stack" && (
                    <>
                      <label className="targetField">
                        Rounds
                        <input
                          type="number"
                          aria-label="Rounds"
                          min="1"
                          step="1"
                          required
                          inputMode="numeric"
                          value={rules.rounds === 0 ? "" : (rules.rounds ?? 3)}
                          onChange={(e) =>
                            setRules({
                              ...rules,
                              rounds: Number(e.target.value),
                            })
                          }
                        />
                        {[1, 3, 5].map((n) => (
                          <button
                            type="button"
                            className="soft"
                            key={n}
                            onClick={() => setRules({ ...rules, rounds: n })}
                          >
                            {n}
                          </button>
                        ))}
                      </label>
                      <small>
                        One turn per team each round. Most banked points wins.
                        Tied leaders get one extra turn each.
                      </small>
                      {option(
                        "finalCredits",
                        "Change every third card",
                        "Name the artist and title on cards 3, 6, 9 and so on in each stack. All other cards ask for the decade.",
                      )}
                      {rules.finalCredits &&
                        option(
                          "stackVote",
                          "Other teams vote",
                          "One vote per rival team on artist and title. The host breaks ties." +
                            (single
                              ? " On one phone the host enters each vote."
                              : ""),
                        )}
                    </>
                  )}
                  {rules.style === "bluff" &&
                    option(
                      "readAloud",
                      "Read titles like a DJ",
                      "Show one shuffled title at a time before voting.",
                    )}
                  {rules.style === "sale" && (
                    <>
                      {option(
                        "seller",
                        "Seller’s choice",
                        "Give each team one choice of era before a fresh auction.",
                      )}
                      <button
                        className="soft"
                        type="button"
                        disabled={needs}
                        onClick={() => window.print()}
                      >
                        Print bid cards
                      </button>
                      {createPortal(
                        <div className="bidPrint">
                          {names.map((n) => (
                            <div key={n}>
                              {[0, 3, 7, 12].map((v) => (
                                <div key={v}>
                                  {n}
                                  <b>{v}s</b>
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>,
                        document.body,
                      )}
                    </>
                  )}
                </>
              )}
              <section className="playOptions">
                {timeline &&
                  option(
                    "coop",
                    "Beat the box together",
                    "One starter, ten cards to win and five lives. Rotate the deciding player.",
                  )}
                {timeline && !rules.coop && (
                  <>
                    {option(
                      "piles",
                      "Give each team a pile",
                      "Use printed labels. Confirm membership in Table tools before drawing. Vinyl decides who starts.",
                    )}
                    {rules.piles &&
                      names.map((n, i) => (
                        <label className="profileChoice" key={i}>
                          {n}
                          <input
                            maxLength={32}
                            placeholder="Vinyl"
                            value={rules.pileNames?.[i] ?? ""}
                            onChange={(e) => {
                              const values = [...(rules.pileNames || [])];
                              values[i] = e.target.value;
                              setRules({ ...rules, pileNames: values });
                            }}
                          />
                        </label>
                      ))}
                    {toggle("tokens", "Use team tokens")}
                    <small id="tokensHint">
                      Start with 2 tokens per team and hold up to 5. Name the
                      artist and title for 1 token, even if the year misses. A
                      challenge or redraw costs 1.{" "}
                      {!rules.trade &&
                        "Spend 3 on a Joker to place the card automatically."}
                    </small>

                    {rules.tokens && (
                      <>
                        {option(
                          "trade",
                          "Trade three for a fresh card",
                          "Replaces the Joker. Take a new face-up song after the placement settles.",
                        )}
                        {option(
                          "wager",
                          "Five-second bet",
                          "Risk 1 token before playback. A correct answer returns 2, up to 5.",
                        )}
                        {option(
                          "physical",
                          "Physical tokens only",
                          "Keep the tokens at the table. Spinroom records movements without enforcing balances.",
                        )}
                      </>
                    )}
                    {toggle("challenges", "Challenges & steals")}
                    <small>
                      {rules.challenges
                        ? "Placing locks the gap and pauses the song. Rivals get 10 seconds to claim a free gap with one " +
                          (rules.tokens ? "team" : "physical") +
                          " token. The host awards a successful steal."
                        : "Give other teams 10 seconds to challenge a placement for one token."}
                    </small>

                    {!rules.piles && (
                      <>
                        {" "}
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
                  </>
                )}
                {rules.style !== "selectors" && rules.style !== "clock" && (
                  <>
                    {" "}
                    {toggle("completeOnly", "Complete cards only")}
                    <small id="completeHint">
                      Scans and draws require a title, artist, recording and
                      year. Suggested years and the top Roon match for songs
                      under review count.
                      {room.board?.completeCards != null && (
                        <>
                          <br />
                          <strong>
                            {room.board.completeCards.toLocaleString()} complete{" "}
                            {room.board.completeCards === 1 ? "card" : "cards"}{" "}
                            in your draw selection.
                          </strong>
                        </>
                      )}
                    </small>
                  </>
                )}
                {!custom && (
                  <>
                    {buzz && (
                      <>
                        {toggle("shared", "One phone on the table")}
                        {rules.shared ? (
                          <small>
                            Use the scanning phone as the buzzer. After Correct,
                            choose the team that earns the point.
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
                            ? "Flip to reveal on the TV and all phones. Incorrect ends the song without a point."
                            : "Only the buzzer sees the answer. Incorrect resumes the song for the others."}
                          {rules.shared && " Track who is out at the table."}
                        </small>
                        <label className="profileChoice turnChoice">
                          Answer time
                          <select
                            aria-label="Answer time"
                            value={rules.answerSeconds ?? 10}
                            onChange={(e) =>
                              setRules({
                                ...rules,
                                answerSeconds: Number(e.target.value),
                              })
                            }
                          >
                            <option value="5">5 seconds</option>
                            <option value="10">10 seconds</option>
                          </select>
                          <small>
                            {rules.shared
                              ? "At zero, confirm on the shared phone."
                              : "At zero, any player or the host can confirm whether the answer was on time. The first tap counts."}{" "}
                            If nobody answered in time, the remaining players
                            keep listening.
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
                              {rules.style === "classic" &&
                              (rules.guard || rules.pass)
                                ? "Everyone taps to reveal"
                                : "Tap to flip on each phone"}
                            </option>
                          )}
                          <option value="together">
                            {rules.style === "classic"
                              ? "Host and all players tap to reveal"
                              : "Active team or host flips"}
                          </option>
                          {!rules.pass &&
                            !rules.coop &&
                            !(timeline && rules.challenges) && (
                              <option value="opponents">
                                Opponents can peek first
                              </option>
                            )}
                        </select>
                      </label>
                    )}
                    {rules.reveal === "opponents" && (
                      <small>
                        Join teams before scanning. Opponents can peek and hide
                        the answer without pausing playback.
                      </small>
                    )}
                    {rules.style !== "classic" && !rules.coop && (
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
                        timeline
                          ? "Free one-letter hints"
                          : "One-letter hints for tokens",
                      )}
                    {toggle("redraw", "One-token redraw")}
                    {buzz && (
                      <small>
                        The first buzz locks extra time and redraws for the rest
                        of the song.
                      </small>
                    )}
                    {!buzz && rules.redraw && (
                      <small>
                        The team on turn can pay one{" "}
                        {rules.tokens ? "team" : "physical"} token for a
                        replacement. The same DJ scans again with a fresh clock.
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

                    {option(
                      "replay",
                      "Replay the intro once",
                      "Available after the original clip ends on a player that supports seeking.",
                    )}
                  </>
                )}
              </section>
              {timeline && !rules.paper && (
                <section>
                  <h3>Starter cards</h3>{" "}
                  <small>
                    Use the printed starter years or deal random starters in the
                    room before the first turn.
                  </small>
                  {teams.map((team, i) =>
                    team.trim() &&
                    (!rules.coop || i === teams.findIndex((n) => n.trim())) ? (
                      <div key={i}>
                        <strong>{rules.coop ? "Together" : team}</strong>{" "}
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
                      </div>
                    ) : null,
                  )}
                </section>
              )}
              {!custom && !rules.coop && (
                <section>
                  {" "}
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
              )}
              {!["clock", "sale"].includes(rules.style) && (
                <>
                  {" "}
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

                      {!custom && (
                        <>
                          {" "}
                          <label>
                            Extra time
                            <select
                              value={extra ?? ""}
                              onChange={(e) =>
                                setExtra(
                                  e.target.value === ""
                                    ? null
                                    : Number(e.target.value),
                                )
                              }
                            >
                              <option value="">Same as first</option>
                              {options}
                            </select>
                          </label>
                        </>
                      )}
                    </div>
                    {custom ? (
                      <small>
                        Only the host can pause. The clip ends at the selected
                        time.
                      </small>
                    ) : (
                      <>
                        {" "}
                        <small>
                          {duration === 0
                            ? "Full songs play without a time limit."
                            : timeline
                              ? "At zero, decide together whether to add time. Extra listening costs no tokens."
                              : "At zero, the song pauses. Anyone can spend a physical token to continue from there."}{" "}
                          {room.round &&
                            "The first listen applies to the next card."}
                        </small>
                      </>
                    )}
                  </section>
                </>
              )}
              {Boolean(playing) && (
                <>
                  {" "}
                  <label className="restartGame">
                    <input
                      type="checkbox"
                      checked={restart}
                      onChange={(e) => setRestart(e.target.checked)}
                    />
                    Start a new game and clear the current turn, scores and team
                    seats
                  </label>
                </>
              )}
              <small>
                Save rules and timers for {title}. All games share teams and
                DJs.
              </small>
              {room.host && !room.onDevice && (
                <>
                  <small role="status">{pool}</small>
                  <a
                    target="_blank"
                    rel="noopener"
                    className="setupLink"
                    href="/?admin=1&panel=matches&selection=1"
                  >
                    Songs for this game ↗
                  </a>
                </>
              )}
            </>
          )}
        </div>
        <div className="setupFooter">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {step > 0 && (
            <button type="button" className="soft" onClick={() => go(step - 1)}>
              Back
            </button>
          )}
          {step < 2 ? (
            <button
              key="next"
              type="button"
              className="primary"
              onClick={() => go(step + 1)}
            >
              {step === 0 ? "Choose game" : "Edit " + title + " rules"} →
            </button>
          ) : (
            <>
              <button
                className="primary"
                disabled={
                  saving || room.busy || needs || (requiresRestart && !restart)
                }
              >
                {saving
                  ? "Saving…"
                  : restart
                    ? "Start new game"
                    : "Save game settings"}
              </button>
            </>
          )}
        </div>
      </div>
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
