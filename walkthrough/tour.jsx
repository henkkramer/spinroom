import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  ArrowRight,
  AudioLines,
  Check,
  ChevronRight,
  Disc3,
  RotateCcw,
  ScanLine,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Mark } from "../src/art";
import { CardFace } from "../src/card-face";
import { Buzzer, Transport } from "../src/round";
import { listen, silence, unlock } from "./sound";
import "@fontsource-variable/dm-sans";
import "@fontsource/bricolage-grotesque/latin-800.css";
import "../src/style.css";
import "../src/table.css";
import "../src/phone.css";
import "./tour.css";

const repo = "https://github.com/henkkramer/spinroom";
const modes = { timeline: "Timeline", classic: "Classic", buzz: "Buzzer" };
const songs = [
  {
    title: "Electric Lines",
    artist: "Paper Arcade",
    year: 1993,
    clue: "Early nineties",
    verified: true,
  },
  {
    title: "Apricot Sky",
    artist: "Sunset Steps",
    year: 1977,
    clue: "Late seventies",
    verified: true,
  },
  {
    title: "Night Bus Home",
    artist: "Little Satellites",
    year: 2018,
    clue: "Late 2010s",
    verified: true,
  },
];
const gaps = ["Before 1982", "1982 – 1998", "1998 – 2013", "After 2013"];
const interval = 15000;
const initial = (index = 0) => ({
  index,
  phase: "ready",
  end: 0,
  left: interval,
  offset: 0,
  team: "Blue",
  gap: null,
  guess: "",
  firstOut: false,
  won: false,
});
const timeLeft = (r) =>
  r.end ? Math.max(0, r.end - performance.now()) : r.left;
const play = (r) => ({
  ...r,
  phase: "listen",
  end: performance.now() + r.left,
});
const stop = (r) => ({ ...r, end: 0, left: timeLeft(r) });
const finish = (r, won) => ({ ...r, phase: "done", end: 0, won });
const next = (r) => (r.index + 1) % songs.length;
function miss(r, shared) {
  if (shared && r.left) return play({ ...r, firstOut: true });
  if (r.firstOut || !r.left) return finish(r, false);
  return play({ ...r, team: "Gold", firstOut: true });
}
function explain(r, mode, setup) {
  const shared = setup === "shared";
  const song = songs[r.index];
  switch (r.phase) {
    case "ready":
      return [
        "01",
        "Play a sample card",
        "Try a pretend scan. In a real game you scan a physical card or draw from your matched Roon library.",
      ];
    case "answer":
      return [
        "03",
        "Say your answer",
        "You have five seconds. Tap the record to check your answer in private.",
      ];
    case "confirm":
      return [
        "03",
        "Beat the clock?",
        !shared && r.firstOut
          ? "You’re the last team. Choose Yes to check your answer or No to end the song."
          : "Choose Yes if you answered in time. Choose No to let the next team try.",
      ];
    case "private":
      return [
        "04",
        "Check your answer",
        shared
          ? "After Correct, choose which team gets the point. Keep the screen private until then."
          : setup === "trust"
            ? "Correct scores immediately. Incorrect lets the other team try."
            : "Only your team sees this screen. A correct claim goes to the other team for a vote.",
      ];
    case "assign":
      return ["05", "Award the point", "Tap the team that answered correctly."];
    case "vote":
      return [
        "05",
        "Take the other side",
        "Now you’re on the other phone. Vote on the answer you heard. Each opposing team gets one vote.",
      ];
    case "done":
      return [
        "✓",
        mode === "classic"
          ? "Song revealed"
          : r.won
            ? r.team +
              (mode === "timeline" ? " wins the card" : " scores a point")
            : "No point this time",
        mode === "timeline"
          ? song.year +
            " fits " +
            gaps[[1, 0, 3][r.index]].toLowerCase() +
            ". Years on either end of a gap count too."
          : mode === "classic"
            ? "Compare the title and artist with your guess. With opponent peeks enabled, one flip by the active team reveals the song to everyone."
            : setup === "vote"
              ? "With voting on, a majority awards the point and the host settles a tie."
              : "With trust enabled, the buzzing player judges the answer.",
      ];
    default:
      if (mode === "buzz")
        return [
          "02",
          r.firstOut && !shared ? "Gold’s turn to buzz" : "Be first to buzz",
          shared
            ? "Put the phone in the middle. Tap first and say your answer. Keep track of misses at the table."
            : r.firstOut
              ? "Blue is out for this song. You’re playing as Gold now."
              : "Tap Buzz! to stop the music. You’ll get five seconds to answer out loud.",
        ];
      if (mode === "timeline")
        return r.gap === null
          ? [
              "02",
              "Where does it fit?",
              "Pick a gap in Blue’s timeline. Your clue is “" +
                song.clue.toLowerCase() +
                "”.",
            ]
          : [
              "03",
              "Flip the record",
              "Change your gap if needed, then tap the record to reveal the year and score the card.",
            ];
      return [
        "02",
        "Name that tune",
        "Make up a title for this little loop. Lock it in or just tap the record to reveal the answer.",
      ];
  }
}

function Tour() {
  const [mode, setMode] = useState("timeline");
  const [layout, setLayout] = useState("vinyl");
  const [sound, setSound] = useState(true);
  const [r, setRound] = useState(initial);
  const [setup, setSetup] = useState("vote");
  const shared = mode === "buzz" && setup === "shared";
  const [step, title, copy] = explain(r, mode, setup);
  const ready = r.phase === "ready",
    done = r.phase === "done";
  const buzz = mode === "buzz",
    timeline = mode === "timeline";
  const listening = r.phase === "listen",
    playing = listening && !!r.end;
  const left = listening ? timeLeft(r) : r.left;
  const canFlip = listening && !buzz && (!timeline || r.gap !== null);
  const privateCheck = r.phase === "answer";
  const revealed = done || ["private", "vote", "assign"].includes(r.phase);
  const answering = buzz && !listening && !ready && !done;
  const expired = listening && left === 0;
  const song = songs[r.index];
  const waiting = ready
    ? "Tap to play"
    : privateCheck
      ? "Tap to check"
      : canFlip
        ? "Tap to reveal"
        : r.phase === "confirm"
          ? "Confirm below"
          : buzz
            ? "Buzz below"
            : "Pick a gap";
  const room = {
    host: true,
    active: !ready && !done,
    state: playing ? "playing" : "paused",
    layout,
    game: {
      rules: {
        style: mode,
        answerSeconds: 5,
        shared,
        oneBuzz: false,
        voting: setup === "vote",
      },
    },
    board: {
      mine: r.team,
      scores: [{ team: "Blue" }, { team: "Gold" }],
      attempt: Number(r.firstOut),
      canRedraw: listening && !r.firstOut,
      out: !shared && r.firstOut ? ["Blue"] : [],
      canBuzz: playing,
      buzz: answering ? r.team : null,
      contest: answering
        ? {
            phase: r.phase,
            own: true,
            remainingMs: privateCheck ? timeLeft(r) : 0,
            seconds: 5,
            canDecide: r.phase === "confirm" || r.phase === "private",
            canVote: true,
            voted: 0,
            total: 1,
          }
        : null,
      result: done ? "ended" : null,
    },
    timer: {
      seconds: 15,
      remainingMs: left,
      running: playing,
      canBuy: expired && !r.firstOut,
      extra: 15,
    },
  };
  useEffect(() => {
    if (!r.end) return;
    const timeout = setTimeout(
      () =>
        setRound((current) => {
          if (current.end !== r.end) return current;
          if (current.phase === "answer")
            return { ...current, phase: "confirm", end: 0 };
          if (current.firstOut) return finish(current, false);
          return { ...current, left: 0, end: 0 };
        }),
      Math.ceil(timeLeft(r)),
    );
    return () => clearTimeout(timeout);
  }, [r.end]);
  useEffect(() => {
    if (sound && playing) {
      const ms = timeLeft(r);
      listen(r.index, (r.offset + interval - ms) / 1000, ms / 1000);
    }
    return silence;
  }, [sound, playing, r.end, r.index, r.offset]);
  function start(index) {
    if (sound && !unlock()) setSound(false);
    setRound(play(initial(index)));
  }
  function send(action, body) {
    if (action === "control") setRound(playing ? stop(r) : play(r));
    if (action === "buy-time")
      setRound(play({ ...r, left: interval, offset: r.offset + interval }));
    if (action === "buzz" && playing && timeLeft(r) > 0)
      setRound({ ...stop(r), phase: "answer", end: performance.now() + 5000 });
    if (action === "timely")
      setRound(body.onTime ? { ...r, phase: "private" } : miss(r, shared));
    if (action === "verdict")
      setRound(
        !body.correct
          ? miss(r, shared)
          : shared
            ? { ...r, phase: "assign" }
            : setup === "trust"
              ? finish(r, true)
              : { ...r, phase: "vote" },
      );
    if (action === "assign-buzz")
      setRound(finish({ ...r, team: body.team }, true));
    if (action === "vote") setRound(finish(r, body.correct));
  }
  function flip() {
    if (ready) start(r.index);
    else if (privateCheck)
      setRound({
        ...r,
        phase: timeLeft(r) > 0 ? "private" : "confirm",
        end: 0,
      });
    else if (canFlip)
      setRound(
        finish(
          r,
          timeline &&
            song.year >= [0, 1982, 1998, 2013][r.gap] &&
            song.year <= [1982, 1998, 2013, Infinity][r.gap],
        ),
      );
  }
  return (
    <div className="tourShell">
      <div className="tourNav">
        <div className="tourBrand">
          <Mark />
          Spinroom
        </div>
        <div className="navLinks">
          <button
            className="sound"
            aria-label="Sample sound"
            aria-pressed={sound}
            onClick={() => setSound(!sound && unlock())}
          >
            {sound ? <Volume2 /> : <VolumeX />} Sound {sound ? "on" : "off"}
          </button>
          <a href={repo} target="_blank" rel="noopener noreferrer">
            GitHub <ArrowUpRight />
          </a>
        </div>
      </div>
      <main className="stage">
        <section className="intro">
          <div className="eyebrow">
            <span /> Interactive demo
          </div>
          <h1>
            Game night <br />
            with <em>Roon.</em>
          </h1>
          <p>
            Scan a card, hear a song and take a guess. Spinroom turns your Roon
            library into a music game and a guest playlist.
          </p>
        </section>
        <section className="guide" aria-label="Play a round">
          <div className="gameTabs" role="group" aria-label="Game mode">
            {Object.entries(modes).map(([id, label]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => {
                  if (mode !== id) {
                    setMode(id);
                    setRound(initial());
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {buzz && (
            <label className="tourBuzz">
              Buzzer setup
              <select
                value={setup}
                onChange={(event) => {
                  setSetup(event.target.value);
                  setRound(initial());
                }}
              >
                <option value="vote">Team vote</option>
                <option value="trust">Trust the buzzer</option>
                <option value="shared">One phone</option>
              </select>
            </label>
          )}
          <div className="instruction" aria-live="polite">
            <span>{step}</span>
            <div>
              <h2>{title}</h2>
              <p>{copy}</p>
            </div>
          </div>
          <div className="utilities">
            <span>Layout</span>
            {["vinyl", "sleeve"].map((id) => (
              <button
                key={id}
                aria-pressed={layout === id}
                onClick={() => setLayout(id)}
              >
                {id === "vinyl" ? "Vinyl" : "Sleeve"}
              </button>
            ))}
            <button onClick={() => setRound(initial())}>
              <RotateCcw />
              Restart
            </button>
          </div>
        </section>
        <div className="displayCase cardPage">
          <article
            className={
              "phone " +
              (layout === "vinyl" ? "style-a" : "style-b") +
              (buzz ? " buzz" : "")
            }
            aria-label="Sample phone"
          >
            <div className="game">
              <div className="mast">
                <div className="wordmark">
                  <Mark />
                  <span>
                    Spinroom
                    <span className="modeLabel">{modes[mode]}</span>
                  </span>
                </div>
                <div className="turn">
                  <small>
                    {shared
                      ? "One phone"
                      : r.phase === "vote"
                        ? "Voting as"
                        : "Your team"}
                  </small>
                  <strong>
                    {shared
                      ? "Table"
                      : r.phase === "vote"
                        ? r.team === "Blue"
                          ? "Gold"
                          : "Blue"
                        : r.team}
                  </strong>
                </div>
                <div className="output">
                  Demo <span className="dot" />
                </div>
              </div>
              <div className="meta">
                <span className="miniScore">
                  {timeline
                    ? "Blue · " + (3 + Number(r.won)) + " cards"
                    : mode === "classic"
                      ? "Private flip"
                      : "Blue " +
                        Number(r.won && r.team === "Blue") +
                        " – " +
                        Number(r.won && r.team === "Gold") +
                        " Gold"}
                </span>
              </div>
              <CardFace
                room={room}
                song={revealed ? song : undefined}
                caption={waiting}
                action={waiting}
                idleTitle={ready ? "Ready" : undefined}
                flip={ready || canFlip || privateCheck ? flip : undefined}
                pending={false}
              />
              {!ready && !done && (
                <Transport
                  room={room}
                  send={send}
                  pending={false}
                  redraw={() => start(next(r))}
                />
              )}
              <section className="lower">
                {ready ? (
                  <>
                    <button
                      className="tourAction"
                      onClick={() => start(r.index)}
                    >
                      <ScanLine />
                      Simulate scan
                      <ArrowRight />
                    </button>
                    <p className="smallPrint">
                      Fictional tracks · No camera or login needed
                    </p>
                  </>
                ) : done ? (
                  <>
                    <p className="roundResult">
                      {mode === "classic"
                        ? r.guess
                          ? "You guessed “" + r.guess + "”"
                          : "Song revealed"
                        : title}
                    </p>
                    <button
                      className="tourAction"
                      onClick={() => start(next(r))}
                    >
                      <Disc3 />
                      Play another
                      <ArrowRight />
                    </button>
                  </>
                ) : buzz ? (
                  <Buzzer room={room} send={send} pending={false} />
                ) : timeline ? (
                  r.gap === null ? (
                    <>
                      <div className="rowTitle">
                        <h3>Pick the gap</h3>
                        <span>{song.clue}</span>
                      </div>
                      <div className="gapList gaps">
                        {gaps.map((gap, i) => (
                          <button
                            className="soft"
                            key={gap}
                            onClick={() => setRound({ ...r, gap: i })}
                          >
                            {gap}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="tourLocked">
                      <Check /> {gaps[r.gap]}{" "}
                      <button
                        className="textBtn"
                        onClick={() => setRound({ ...r, gap: null })}
                      >
                        Change gap
                      </button>
                    </div>
                  )
                ) : r.guess ? (
                  <div className="tourLocked">
                    <Check /> {r.guess}
                  </div>
                ) : (
                  <div className="answerField">
                    <input
                      aria-label="Your guess"
                      placeholder="Your guess"
                      maxLength="36"
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          event.currentTarget.value.trim()
                        )
                          setRound({
                            ...r,
                            guess: event.currentTarget.value.trim(),
                          });
                      }}
                    />
                    <button
                      className="go"
                      aria-label="Lock guess"
                      onClick={(event) => {
                        const guess =
                          event.currentTarget.previousElementSibling.value.trim();
                        if (guess) setRound({ ...r, guess });
                        else event.currentTarget.previousElementSibling.focus();
                      }}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
              </section>
            </div>
          </article>
        </div>
      </main>
      <div className="tourFooter">
        <div>
          <AudioLines />
          Original loops play in this tab. The demo never connects to Roon.
        </div>
        <a href="./licenses.txt">Licenses</a>
        <a href={repo + "#connect-a-roon-server"}>
          Host your own <ArrowUpRight />
        </a>
      </div>
    </div>
  );
}

createRoot(document.getElementById("tour")).render(<Tour />);
