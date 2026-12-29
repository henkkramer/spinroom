import { modes } from "./modes";
import { PartyPlayer } from "./party";
import { TableTools, LongRow } from "./tools";
import { useEffect, useState, useRef } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Dices,
  ImagePlus,
  Link2,
  ListMusic,
  LoaderCircle,
  LockKeyhole,
  LockKeyholeOpen,
  Play,
  QrCode,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Trophy,
  Users,
} from "lucide-react";
import { Mark } from "./art";
import {
  api,
  message,
  initialRules,
  oneBuzzPerSong,
  type Room,
  type Track,
  type Choices,
} from "./api";
import { Scores } from "./table";
import { ClockScores } from "./clock-scores";
import { Modal, ErrorNote, Request } from "./dialogs";
import { GameForm, DJLine, Turn } from "./game";
import {
  useTurn,
  TurnFace,
  Placement,
  PlacementResult,
  ChallengePanel,
  SongCheck,
  Guess,
  Buzzer,
  Transport,
  PaperScore,
  gapLabel,
} from "./round";

function Scanner({
  read,
  close,
  checking = false,
  team,
  dj,
}: {
  read: (code: string) => void;
  close: () => void;
  checking?: boolean;
  team?: string;
  dj?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const seen = useRef(false);
  function done(code: string) {
    if (seen.current) return;
    seen.current = true;
    read(code);
  }
  useEffect(() => {
    let stopped = false,
      release: () => void;
    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(
          "Live scanning needs HTTPS on a phone. Choose a photo or paste the link below.",
        );
        return;
      }
      try {
        const { default: Scanner } = await import("qr-scanner");
        if (stopped) return;
        const camera = new Scanner(
          video.current!,
          (result) => {
            if (!stopped) done(result.data);
          },
          {
            preferredCamera: "environment",
            maxScansPerSecond: 8,
            returnDetailedScanResult: true,
          },
        );
        release = () => camera.destroy();
        camera.setInversionMode("both");
        await camera.start();
        if (stopped) camera.destroy();
      } catch {
        if (!stopped)
          setError(
            "Camera unavailable. Allow camera access, choose a photo or paste the link.",
          );
      }
    }
    start();
    return () => {
      stopped = true;
      release?.();
    };
  }, []);
  async function photo(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      const { default: Scanner } = await import("qr-scanner");
      const result = await Scanner.scanImage(file, {
        returnDetailedScanResult: true,
      });
      done(result.data);
    } catch {
      setError("No readable QR code. Try a closer photo without glare.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal heading={checking ? "Check a card" : "Scan a card"} close={close}>
      {team && <Turn name={team} />}
      <DJLine dj={dj} />
      <div className="camera" hidden={!!error}>
        <video ref={video} playsInline muted />
        <span />
      </div>
      <p>
        {checking
          ? "See the song and check Roon without playing it."
          : "Center the QR code to start playback."}{" "}
        Camera images stay on this device.
      </p>
      <ErrorNote text={error} />
      <div className="stack">
        <label className="soft upload">
          {busy ? (
            <LoaderCircle className="loading" />
          ) : (
            <ImagePlus size={19} />
          )}
          Choose a photo
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            onChange={(e) => {
              photo(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <form
          className="searchbox"
          onSubmit={(e) => {
            e.preventDefault();
            done(pasted);
          }}
        >
          <Link2 size={20} />
          <input
            aria-label="Card link"
            placeholder="Paste a card link"
            maxLength={600}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <button
            className="square"
            disabled={!pasted.trim()}
            aria-label={checking ? "Check link" : "Play link"}
          >
            {checking ? <ScanLine size={18} /> : <Play size={18} />}
          </button>
        </form>
      </div>
    </Modal>
  );
}

const sample = "spotify:track:0000000000000000000000";

function useVisibleHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    function fit() {
      const root = document.documentElement;
      // Let the browser pan normally. Only shrink the player for the answer keyboard.
      const keyboard =
        !!document.activeElement?.matches(".answerField input") &&
        (vv?.height ?? innerHeight) < 550;
      if (keyboard)
        root.style.setProperty(
          "--visible-height",
          (vv?.height ?? innerHeight) + "px",
        );
      else root.style.removeProperty("--visible-height");
      document.body.classList.toggle("typing", keyboard);
    }
    fit();
    const events = ["resize", "focusin", "focusout", "orientationchange"];
    events.forEach((e) => window.addEventListener(e, fit));
    vv?.addEventListener("resize", fit);
    return () => {
      events.forEach((e) => window.removeEventListener(e, fit));
      vv?.removeEventListener("resize", fit);
      document.documentElement.style.removeProperty("--visible-height");
      document.body.classList.remove("typing");
    };
  }, []);
}
type Props = {
  room: Room;
  notify: (s: string) => void;
  settings: () => void;
  invite: () => void;
  party: () => void;
  offline: boolean;
  dialogOpen: boolean;
  endDevice?: () => void;
};
export function Cards({
  room,
  notify,
  settings,
  invite,
  party,
  offline,
  dialogOpen,
  endDevice,
}: Props) {
  useVisibleHeight();
  const [modal, setModal] = useState("");
  const [year, setYear] = useState("");
  const [last, setLast] = useState("");
  const [choices, setChoices] = useState<Choices>();
  const [error, setError] = useState("");
  const [ownRound, setOwnRound] = useState<string>();

  const [waiting, setWaiting] = useState(false);
  const [checked, setChecked] = useState<Track & { play: boolean }>();
  const [checkError, setCheckError] = useState("");

  const board = room.board!,
    rules = room.game?.rules ?? initialRules;
  const { pending, send } = useTurn(room, notify);
  const props = { room, send, pending };
  const buzz = rules.style === "buzz",
    timeline = rules.style === "timeline";
  const session = board.session;
  const modeName = modes[rules.style][0];
  const done = !!board.result;
  const replacing = board.result === "redraw";
  const handoff =
    done && !replacing && rules.pass && !board.winner && !board.handoff;
  const scanDj = room.round && !done ? board.nextDj : board.dj;
  const linksAllowed =
    rules.style === "classic" &&
    rules.reveal === "private" &&
    !rules.guard &&
    !rules.completeOnly;
  const busy = room.busy || waiting;
  const shared = (buzz || !!session) && !!rules.shared;
  const missing = board.missingStarters?.length || 0;
  const enough =
    (board.readyCards ?? 0) > (rules.coop ? 1 : board.scores.length);
  const waitingForTeams = buzz && !shared && (board.joined?.length ?? 0) < 2;
  const canScan = (room.host || !!room.guestScans) && board.canDeal;
  const turn = done ? room.nextTeam : (room.team ?? room.nextTeam);
  const turnTokens = board.scores.find((s) => s.team === turn)?.tokens;
  const checkingSong = board.songCheck === "pending";
  const team = session
    ? rules.style === "stack" || rules.rotateWord
      ? session.current
      : shared
        ? "Table"
        : board.mine || "Join"
    : shared
      ? "Table"
      : buzz
        ? board.buzz || board.mine || (board.watching ? "Watching" : "Join")
        : turn;
  const number = room.game?.teams.indexOf(team || "") ?? -1;
  const shortName =
    team && team.length > 8 && number >= 0
      ? "#" + (number + 1) + " " + team
      : team;
  const teamTitle = session
    ? rules.rotateWord
      ? "Final word"
      : rules.style === "stack"
        ? "On turn"
        : shared
          ? "One phone"
          : "Your team"
    : shared
      ? "One phone"
      : buzz
        ? board.buzz
          ? "Buzzed first"
          : "Your team"
        : done
          ? "Up next"
          : turn === board.mine
            ? "Your turn"
            : "Current turn";
  const active = !!room.round && !busy && !replacing && !handoff;
  const autoTeam = board.needsTeam && !modal && !dialogOpen && !busy;
  const layout = room.layout === "sleeve" ? "style-b" : "style-a";
  const withGaps =
    active &&
    timeline &&
    !rules.paper &&
    board.canAnswer &&
    !board.gap &&
    !board.joker;
  const unlocked = canScan && room.zone && !busy;
  const mine = board.mine;
  const menu = (action: () => void) => () => {
    setModal("");
    action();
  };
  const turnAction = (action: string, data: object = {}) =>
    menu(() => void send(action, data));
  const playName = room.onDevice ? "This device" : room.zone || "Set up";
  const online = room.paired && !offline;
  const ready = board.readiness;
  useEffect(() => {
    setModal((m) =>
      [
        "redraw",
        "team",
        "tools",
        "long-row",
        "table-tools",
        "scores",
        "clock-scores",
        "exit",
        "rematch",
        "year",
        "void",
      ].includes(m)
        ? ""
        : m,
    );
  }, [room.round, board.result, board.buzz, board.contest?.phase]);
  useEffect(() => {
    if (room.busy || !canScan) setModal((m) => (m === "scan" ? "" : m));
  }, [room.busy, canScan]);
  useEffect(() => {
    setError("");
    setChoices(undefined);
    setModal((m) => (m === "scan" || m === "link" ? "" : m));
  }, [room.round, canScan, room.zone, linksAllowed]);
  async function scan(code: string) {
    setLast(code);
    setModal("");
    setChoices(undefined);
    setOwnRound(undefined);
    setError("");
    setWaiting(true);
    try {
      const result = await api<{
        duplicate?: boolean;
        round?: string;
        choices?: Choices;
      }>(code ? "scan" : "draw", {
        code: code || undefined,
        round: room.round,
      });
      if (result.choices) {
        setChoices(result.choices);
        setModal("link");
        return;
      }
      setOwnRound(result.round);
      if (result.duplicate) notify("That card just played");
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting(false);
    }
  }
  async function checkCard(code: string) {
    setChecked(undefined);
    setCheckError("");
    setModal("result");
    try {
      setChecked(await api<Track & { play: boolean }>("check", { code }));
    } catch (e) {
      setCheckError(message(e));
    }
  }

  const tools = (
    <>
      {board.tools &&
        !board.watching &&
        (room.host ||
          board.tools.replay ||
          board.tools.canWager ||
          rules.trade) && (
          <button className="soft" onClick={() => setModal("table-tools")}>
            Table tools{board.tools.uncertain ? " · Check pile" : ""}
          </button>
        )}
      {timeline && (
        <button className="soft" onClick={() => setModal("long-row")}>
          Full timeline
        </button>
      )}
      {room.host && (
        <>
          <button className="soft menuExtra" onClick={() => setModal("game")}>
            <SlidersHorizontal />
            Game settings
          </button>
          {session?.canSeeScores && (
            <button className="soft" onClick={() => setModal("clock-scores")}>
              <Trophy />
              All-time high scores
            </button>
          )}
          <button className="soft menuExtra" onClick={menu(invite)}>
            <QrCode />
            Invite guests
          </button>
          {room.zone && (
            <button
              className="soft"
              disabled={!!busy}
              onClick={() => setModal("check")}
            >
              <ScanLine />
              Check without playing
            </button>
          )}
          {room.demo && !!room.zone && !room.played && canScan && (
            <button className="soft" onClick={() => scan(sample)}>
              Try a sample
            </button>
          )}
          {last &&
            linksAllowed &&
            canScan &&
            room.round &&
            room.round === ownRound &&
            !error && (
              <button className="soft" onClick={() => setModal("link")}>
                Change card link
              </button>
            )}
          {active &&
            !done &&
            rules.guard &&
            !session &&
            !rules.tokens &&
            !board.buzz &&
            !board.challenge &&
            !board.attempt &&
            !board.released && (
              <button
                className="soft"
                disabled={pending}
                onClick={turnAction("end-turn", { redraw: true })}
              >
                Allow redraw · no token
              </button>
            )}
          {active &&
            !done &&
            timeline &&
            rules.paper &&
            !rules.challenges &&
            !board.joker &&
            !board.gap &&
            !board.released && (
              <button
                className="soft"
                disabled={pending}
                onClick={turnAction("release")}
              >
                Reveal paper turn
              </button>
            )}
          {active &&
            !done &&
            buzz &&
            !board.buzz &&
            (!room.timer?.seconds || room.timer.remainingMs !== 0) && (
              <button
                className="soft"
                disabled={pending}
                onClick={turnAction("release")}
              >
                End &amp; reveal
              </button>
            )}
          {active &&
            !done &&
            !timeline &&
            !session &&
            !buzz &&
            !(rules.guard && board.released) && (
              <button className="soft" onClick={turnAction("end-turn")}>
                End turn
              </button>
            )}
          {board.contest && (
            <button className="soft" onClick={() => setModal("void")}>
              Void song
            </button>
          )}
          {!room.onDevice && (
            <button
              className="soft"
              onClick={room.round ? () => setModal("exit") : menu(party)}
            >
              <ListMusic />
              Guest playlist
            </button>
          )}
          {endDevice && (
            <button className="soft" onClick={menu(endDevice)}>
              End session
            </button>
          )}
        </>
      )}
      {room.game?.teams.length && !rules.pass && !shared ? (
        <button className="soft" onClick={() => setModal("team")}>
          <Users />
          {mine ? "Playing as " + mine : "Choose team"}
        </button>
      ) : null}
      <p className="note">
        {room.demo
          ? "Demo · No audio"
          : room.onDevice
            ? "Audio on the host’s device"
            : online
              ? ""
              : "Waiting for Roon. "}
        {session ? (
          modes[rules.style][4]
        ) : buzz ? (
          <>
            {oneBuzzPerSong(rules)
              ? " Flip to reveal for everyone. Incorrect ends the song."
              : " Check privately. Incorrect lets the other players keep listening."}{" "}
            No answer in time? The others can buzz again.
            {shared
              ? " After Correct, pick the scoring team."
              : rules.voting === false
                ? " Any player or the host can mark the answer. First tap counts."
                : " Other teams vote on correct claims. The host breaks ties."}
          </>
        ) : timeline ? (
          <>
            {rules.challenges
              ? " Placing gives rivals ten seconds to reserve a gap. Flip when time is up. Ties go to the original team."
              : " Choose a gap, then the active team or host flips. Equal years fit either side."}
            {rules.tokens
              ? " A correct placement earns a card. Name the artist and title for one token, up to five. Challenges and redraws cost one. " +
                (rules.trade
                  ? "Trade three for a fresh card."
                  : "A Joker places the song correctly for three.")
              : " Challenges and redraws cost one physical token."}{" "}
            Extra time is free if the table agrees.
          </>
        ) : (
          " Finish your guess before tapping the disc."
        )}{" "}
        {!timeline &&
          !session &&
          "Extra time and redraws cost one physical token each."}
      </p>
    </>
  );
  const deal =
    unlocked && rules.style === "selectors" ? (
      <button className="go" onClick={() => scan("")}>
        Draw secret song
      </button>
    ) : unlocked ? (
      <div className="playRow deal">
        <button
          className="go"
          aria-label={
            handoff
              ? (board.dj || room.nextTeam) + " · Scan a card"
              : replacing
                ? "Scan replacement"
                : room.played
                  ? "Scan next card"
                  : "Scan a card"
          }
          onClick={() => setModal("scan")}
        >
          <Camera />
          {handoff
            ? "Scan a card"
            : replacing
              ? "Scan again"
              : room.played
                ? "Scan next"
                : "Scan a card"}
        </button>
        {board.readyCards === 0 && room.host && !room.onDevice ? (
          <a
            className="light packLink"
            href="/?admin=1&panel=matches&selection=1"
          >
            Songs for this game
          </a>
        ) : (
          <button
            className="light"
            disabled={!board.readyCards}
            onClick={() => scan("")}
          >
            <Dices />
            Random card
          </button>
        )}
      </div>
    ) : null;
  const outcome =
    board.result === "stolen"
      ? board.awarded + " stole the card"
      : board.awarded
        ? board.awarded + (buzz ? " earns 1 point" : " won the card")
        : board.result === "void"
          ? "Song voided · No point"
          : board.result === "missed"
            ? "No point this turn"
            : "Turn complete";
  const scored = board.answer?.year;
  return (
    <>
      <div className="gameViewport">
        <article
          className={
            "phone " +
            layout +
            (withGaps || (board.challenge && !done && !board.released)
              ? " hasGaps"
              : "") +
            (board.challenge ? " challenged" : "") +
            (buzz ? " buzz" : "") +
            (done ? " settled" : "")
          }
        >
          <div className="game">
            <div className="mast">
              <h1 className="gameName">
                <button
                  className="wordmark"
                  onClick={() => setModal("tools")}
                  aria-label="Game menu"
                  aria-describedby="active-mode"
                  aria-haspopup="dialog"
                >
                  <Mark />
                  <span>
                    Spinroom
                    <span className="modeLabel" id="active-mode">
                      {modeName}
                      <ChevronDown />
                    </span>
                  </span>
                </button>
              </h1>
              {team && (
                <button
                  className="turn"
                  aria-label={"Team menu, " + teamTitle + " " + team}
                  onClick={() =>
                    setModal(rules.pass || shared ? "scores" : "team")
                  }
                >
                  <small>{teamTitle}</small>
                  <strong>
                    <span>{shortName}</span>
                    <ChevronDown />
                  </strong>
                </button>
              )}
              <div className="speakerGroup">
                <button
                  className="output"
                  onClick={settings}
                  title={online ? "Connected to Roon" : "Waiting for Roon"}
                >
                  <b>{playName}</b>
                  <span
                    role="img"
                    aria-label={online ? "Connected to Roon" : "Offline"}
                    className={"dot" + (online ? "" : " offline")}
                  />
                </button>
                <button
                  className="hostLock"
                  aria-label={room.host ? "Host settings" : "Host access"}
                  onClick={settings}
                >
                  {room.host ? (
                    <LockKeyholeOpen
                      size={18}
                      color="#12724b"
                      strokeWidth={2.5}
                    />
                  ) : (
                    <LockKeyhole />
                  )}
                </button>
              </div>
            </div>
            <div className="meta">
              {!board.winner && <DJLine dj={board.dj} next={board.nextDj} />}
              {ready ? (
                <button className="miniScore" onClick={() => setModal("team")}>
                  <Users />
                  <span>
                    {ready.ready} of {ready.total} ready
                  </span>
                  {!!board.waitingTeams?.length && (
                    <span className="waitFor">
                      {" "}
                      · Waiting for {board.waitingTeams.join(", ")}
                    </span>
                  )}
                </button>
              ) : timeline || buzz || session ? (
                <button
                  aria-label="Show scores"
                  className="miniScore"
                  onClick={() => setModal("scores")}
                >
                  <Trophy />
                  <span>
                    {rules.coop
                      ? "Together · " + (board.scores[0]?.count ?? 1) + "/10"
                      : board.scores.length > 4
                        ? board.scores.length + " teams"
                        : board.scores.map((s) => s.count).join(" – ")}
                  </span>
                  {turnTokens != null && (
                    <span
                      className="tokenBalance"
                      aria-label={turn + " has " + turnTokens + " tokens"}
                    >
                      <Coins /> {turnTokens}/5
                    </span>
                  )}
                  <ChevronRight />
                </button>
              ) : room.onDevice && endDevice ? (
                <button className="miniScore mobileOnly" onClick={endDevice}>
                  End session
                </button>
              ) : null}
            </div>
            {board.tools &&
              (board.tools.pile ||
                board.tools.lives != null ||
                board.tools.wager ||
                board.tools.pendingTrade ||
                board.tools.uncertain ||
                board.tools.opening ||
                board.tools.traded) && (
                <button
                  className="tableBanner"
                  onClick={() => setModal("table-tools")}
                >
                  {[
                    board.tools.pile && "Pile · " + board.tools.pile,
                    board.tools.lives != null && board.tools.lives + " lives",
                    board.tools.wager && "5s bet",
                    board.tools.pendingTrade &&
                      "Trade · " + board.tools.pendingTrade,
                    board.tools.uncertain && "Confirm pile",
                    board.tools.opening &&
                      (board.tools.opening.first
                        ? "Starts · " + board.tools.opening.first
                        : "Draw for " + board.tools.opening.waiting[0]),
                    board.tools.traded &&
                      board.tools.traded.team +
                        " traded for " +
                        board.tools.traded.title,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </button>
              )}
            {session ? (
              <>
                <PartyPlayer
                  key={room.round || "ready"}
                  {...props}
                  deal={deal}
                  scores={() => setModal("clock-scores")}
                  rematch={() => setModal("rematch")}
                />
                {error && <p className="warning">{error}</p>}
              </>
            ) : (
              <>
                {active ? (
                  <TurnFace {...props} key={room.round} />
                ) : (
                  <div className="cover">
                    <div className="coverDisc">
                      <div className="vinylDisc">
                        <div className="groove" />
                        <div className="band" />
                        <div className="vinylLabel">
                          <Mark />
                        </div>
                      </div>
                    </div>
                    <h2>
                      {busy
                        ? "Finding the song…"
                        : handoff
                          ? board.dj || room.nextTeam
                          : !room.zone
                            ? room.host
                              ? "Choose a zone"
                              : "Almost ready"
                            : missing
                              ? "Set starting years"
                              : waitingForTeams
                                ? "Waiting for teams"
                                : replacing
                                  ? "Fresh card"
                                  : canScan
                                    ? "Ready to spin?"
                                    : "Listen and guess"}
                    </h2>
                    <p>
                      {busy
                        ? "Looking for a match in Roon."
                        : handoff
                          ? "Pass the phone to " + (board.dj || room.nextTeam)
                          : !room.zone
                            ? "Waiting for a speaker."
                            : missing
                              ? missing +
                                " " +
                                (missing === 1 ? "team needs" : "teams need") +
                                " a starter. " +
                                (room.host
                                  ? "Deal cards or enter printed years."
                                  : "Waiting for the host.")
                              : waitingForTeams
                                ? (board.joined?.length
                                    ? board.joined.join(", ") + " ready. "
                                    : "") + "Join two teams on separate phones."
                                : replacing
                                  ? "Same turn. Fresh listening time."
                                  : !room.guestScans && !room.host
                                    ? "Guest scans are paused. The host can scan cards."
                                    : !canScan
                                      ? "Waiting for the next scan."
                                      : shared
                                        ? "Use this phone to scan and buzz."
                                        : buzz
                                          ? (board.joined || []).join(", ") +
                                            " ready."
                                          : "Scan a card or draw from the library."}
                    </p>
                  </div>
                )}
                {active && !done && (
                  <>
                    {!board.challenge && !board.songCheck && (
                      <Transport {...props} redraw={() => setModal("redraw")} />
                    )}
                    {(board.challenge || board.songCheck) &&
                      room.timer?.issue &&
                      room.host &&
                      room.state === "playing" && (
                        <button
                          className="soft"
                          onClick={() => send("control", { action: "pause" })}
                        >
                          Retry pause
                        </button>
                      )}
                    {room.timer?.issue && <ErrorNote text={room.timer.issue} />}
                    {board.redraws ? (
                      <small className="redraws">
                        {board.redraws}{" "}
                        {board.redraws === 1 ? "redraw" : "redraws"} this turn
                      </small>
                    ) : null}
                    {timeline && !board.challenge && (
                      <Placement {...props} key={room.round} />
                    )}
                    {board.challenge &&
                      (!board.released ||
                        board.challenge.phase === "award") && (
                        <ChallengePanel {...props} key={room.round} />
                      )}
                    {board.gap &&
                      !board.canAnswer &&
                      !board.challenge &&
                      !checkingSong && (
                        <div className="pickSummary">
                          <LockKeyhole />
                          Placed <strong>{gapLabel(board.gap)}</strong>
                        </div>
                      )}
                    {ready?.playing &&
                      !board.tapped &&
                      !board.guess &&
                      !board.peek && (
                        <div className="quiet">
                          Your first tap locks your answer.
                        </div>
                      )}
                  </>
                )}
                {active && done && (
                  <div className="resultBox" role="status">
                    <h3>
                      {rules.coop && !board.tools?.lives
                        ? "Out of lives"
                        : board.winner
                          ? board.winner + " wins!"
                          : outcome}
                    </h3>
                    <PlacementResult room={room} />
                    {board.songCheck && (
                      <p className="tokenOutcome">
                        <Coins /> {room.team} ·{" "}
                        {board.songCheck === "earned"
                          ? "+1 token"
                          : board.songCheck === "full"
                            ? "Correct · Already at 5 tokens"
                            : "No token earned"}
                      </p>
                    )}
                  </div>
                )}
                {(error || choices) && canScan && modal !== "link" && (
                  <div className="warning">
                    {error ? (
                      <ErrorNote text={error} />
                    ) : (
                      <p>This card needs a song.</p>
                    )}
                    <button
                      className="soft"
                      disabled={!!busy}
                      onClick={() => scan(last)}
                    >
                      <RotateCcw />
                      Retry
                    </button>
                    {last && linksAllowed && (room.host || choices) && (
                      <button className="soft" onClick={() => setModal("link")}>
                        Link manually
                      </button>
                    )}
                  </div>
                )}
                <div className="lower">
                  {active &&
                    !done &&
                    (!board.challenge ||
                      (board.released && board.challenge.phase !== "award")) &&
                    (buzz ? (
                      <Buzzer {...props} />
                    ) : checkingSong ? (
                      <SongCheck {...props} />
                    ) : board.released && timeline ? (
                      room.host ? (
                        <PaperScore {...props} key={room.round} />
                      ) : (
                        <div className="quiet">
                          Waiting for the host to score.
                        </div>
                      )
                    ) : (
                      <Guess {...props} key={room.round} />
                    ))}
                  {active &&
                    !done &&
                    rules.guard &&
                    !buzz &&
                    !timeline &&
                    board.released &&
                    room.host && (
                      <button
                        className="go wide"
                        disabled={pending}
                        onClick={turnAction("end-turn")}
                      >
                        End turn
                      </button>
                    )}
                  {active &&
                    !done &&
                    buzz &&
                    !board.buzz &&
                    room.host &&
                    room.timer?.remainingMs === 0 &&
                    !!room.timer?.seconds && (
                      <button
                        className="light wide"
                        onClick={turnAction("release")}
                      >
                        End &amp; reveal
                      </button>
                    )}
                  {board.handoff === "ready" && (
                    <button
                      className="go wide"
                      disabled={pending}
                      onClick={turnAction("handoff")}
                    >
                      Pass to {board.dj || room.nextTeam}
                    </button>
                  )}
                  {room.host && board.contest && !board.contest.own && (
                    <button
                      className="textBtn recoverSong"
                      onClick={() => setModal("void")}
                    >
                      Missing a phone? Void song
                    </button>
                  )}
                  {room.host && board.canCorrect && !handoff && (
                    <button
                      className="textBtn correctYear"
                      onClick={() => {
                        setYear(String(scored ?? ""));
                        setModal("year");
                      }}
                    >
                      Correct printed year
                    </button>
                  )}
                  {board.winner && room.host && (
                    <div className="playRow">
                      <button
                        className="go"
                        onClick={() => setModal("rematch")}
                      >
                        Play again
                      </button>
                      <button
                        className="light"
                        onClick={() => setModal("game")}
                      >
                        Change rules
                      </button>
                    </div>
                  )}
                  {!room.zone && room.host && (
                    <button className="go wide" onClick={settings}>
                      Choose a zone
                    </button>
                  )}
                  {done && waitingForTeams && !board.winner && (
                    <p className="readyNote" role="status">
                      Join two teams to start the next song.
                    </p>
                  )}
                  {(!active || done) &&
                    !board.winner &&
                    room.host &&
                    !!room.zone &&
                    !busy &&
                    (missing > 0 ? (
                      <div className="starterSetup">
                        <button
                          className="go wide"
                          disabled={!enough || pending}
                          onClick={turnAction("deal-starters")}
                        >
                          Deal random starters
                        </button>
                        {!enough && (
                          <small>
                            Need {rules.coop ? 2 : board.scores.length + 1}{" "}
                            dated matches to deal and play.{" "}
                            {room.host && !room.onDevice && (
                              <a href="/?admin=1&panel=matches&selection=1">
                                Songs for this game
                              </a>
                            )}
                          </small>
                        )}
                        <div className="playRow">
                          <button
                            className="light"
                            onClick={() => setModal("years")}
                          >
                            Enter years
                          </button>
                          {!rules.coop && !rules.piles && (
                            <button
                              className="light"
                              onClick={() => setModal("paper")}
                            >
                              Play on paper
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      waitingForTeams && (
                        <button className="go wide" onClick={invite}>
                          Invite guests
                        </button>
                      )
                    ))}
                  {unlocked && board.readyCards === 0 && (
                    <p className="readyNote" role="status">
                      {rules.completeOnly
                        ? "No complete cards to draw."
                        : timeline
                          ? "No matches with years yet."
                          : "No matched songs yet."}{" "}
                      {room.host && !room.onDevice
                        ? rules.completeOnly
                          ? "Check recordings and years in Card library."
                          : "Scan or choose packs and playlists."
                        : "Scan or ask the host."}
                    </p>
                  )}
                  {unlocked && !!board.readyCards && !active && (
                    <small className="readyNote">
                      {board.readyCards} {rules.completeOnly && "complete "}
                      {board.readyCards === 1 ? "card" : "cards"} ready to draw
                    </small>
                  )}
                  {deal}
                </div>
              </>
            )}
            {((board.answer && board.released) ||
              (board.tapped && !rules.guard && rules.style === "classic")) &&
              !board.watching && (
                <button
                  className="tableBanner"
                  disabled={board.tools?.liked || pending}
                  onClick={() => send("table-tool", { op: "heart" })}
                >
                  {board.tools?.liked
                    ? "♥ Saved for the afterparty"
                    : "♡ Save for afterparty"}
                </button>
              )}
            {board.tools?.receipt && (
              <details className="receipt">
                <summary>Token receipt</summary>
                {board.tools.receipt.map((v) => (
                  <p key={v.team}>
                    <strong>
                      {v.team} {v.open}
                    </strong>{" "}
                    {v.lines
                      .map(
                        (x) =>
                          x.reason + " " + (x.amount > 0 ? "+" : "") + x.amount,
                      )
                      .join(" · ")}{" "}
                    {v.close != null && " → " + v.close}
                  </p>
                ))}
              </details>
            )}
          </div>
        </article>
        <aside className="deskControls">
          <h2>Game menu</h2>
          {tools}
          {!handoff && <Scores room={room} notify={notify} />}
        </aside>
      </div>
      {modal === "table-tools" && (
        <Modal
          heading="Table tools"
          close={() => setModal("")}
          focusInput={false}
        >
          <TableTools {...props} Scanner={Scanner} />
        </Modal>
      )}
      {modal === "long-row" && (
        <Modal
          heading="Full timeline"
          close={() => setModal("")}
          focusInput={false}
        >
          <LongRow {...props} close={() => setModal("")} />
        </Modal>
      )}
      {modal === "tools" && (
        <Modal
          heading="Game menu"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">{tools}</div>
        </Modal>
      )}
      {modal === "clock-scores" && room.host && session?.canSeeScores && (
        <Modal
          heading="All-time high scores"
          close={() => setModal("")}
          focusInput={false}
        >
          <ClockScores />
        </Modal>
      )}
      {modal === "scores" && (
        <Modal heading="Scores" close={() => setModal("")} focusInput={false}>
          <Scores room={room} notify={notify} />
          {session?.canSeeScores && (
            <button className="soft" onClick={() => setModal("clock-scores")}>
              <Trophy />
              All-time high scores
            </button>
          )}
          {!timeline && !buzz && !session && (
            <p>Classic · {room.game?.teams.join(", ")}</p>
          )}
        </Modal>
      )}
      {(modal === "team" || autoTeam) && (
        <Modal
          heading={board.needsTeam ? "Choose your team" : "Your team"}
          close={() => {
            if (board.needsTeam)
              void send("join-team", { team: "", watch: !room.host });
            setModal("");
          }}
          focusInput={false}
        >
          <div className="stack">
            <p>
              {board.canJoin
                ? "Tap the name at the top to change teams between turns."
                : "You can change teams between turns."}
            </p>
            {!!board.waitingTeams?.length && (
              <p>
                Waiting for {board.waitingTeams.join(", ")} to tap.{" "}
                {room.host &&
                  "If a player has left, use Game menu to end the turn or allow a redraw."}
              </p>
            )}
            {room.nextTeam && room.team && !buzz && (
              <p className="comingUp">Next turn · {room.nextTeam}</p>
            )}
            {room.game?.teams.map((name, index) => (
              <button
                key={name}
                disabled={!board.canJoin || pending}
                className="soft"
                aria-label={"Join " + name}
                aria-pressed={name === mine}
                onClick={turnAction("join-team", { team: name })}
              >
                {name === mine && <Check />}
                {name.length > 8 ? "#" + (index + 1) + " " : ""}
                {name}
              </button>
            ))}
            {board.canJoin && (
              <button
                className="textBtn"
                onClick={turnAction("join-team", {
                  team: "",
                  watch: !room.host,
                })}
              >
                {room.host ? "Host only" : "Watch only"}
              </button>
            )}
            {board.canJoin &&
              !room.host &&
              room.guestScans &&
              rules.reveal !== "opponents" && (
                <button
                  className="soft"
                  onClick={turnAction("join-team", { team: "" })}
                >
                  Help scan
                </button>
              )}
          </div>
        </Modal>
      )}
      {modal === "redraw" && board.canRedraw && (
        <Modal
          heading="Spend a token?"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              {rules.tokens
                ? "Spend 1 token from " + room.team + "’s balance"
                : "Pay one physical token"}{" "}
              to stop this song and draw a replacement for the same turn.
              {rules.tokens &&
                " Tokens remaining after redraw · " + ((turnTokens ?? 1) - 1)}
            </p>
            <button
              className="primary"
              disabled={pending}
              onClick={turnAction("redraw")}
            >
              Spend 1 token
            </button>
            <button className="soft" onClick={() => setModal("")}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {room.host && modal === "exit" && (
        <Modal
          heading="End this game?"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              Opening Guest playlist clears scores, team seats and the current
              card. Spinroom will pause its own song. Requests stay closed until
              you reopen them. Opening requests shows the current track.
            </p>
            <button className="primary" onClick={() => setModal("")}>
              Keep playing
            </button>
            <button className="soft" onClick={menu(party)}>
              End game and open playlist
            </button>
          </div>
        </Modal>
      )}
      {room.host && modal === "paper" && (
        <Modal
          heading="Play on paper?"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              Keep a physical timeline for each team. Players enter the
              bordering years themselves.
            </p>
            <button
              className="primary"
              onClick={turnAction("game", {
                ...room.game,
                rules: { ...rules, paper: true },
                nextTeam: room.overrideTeam,
                nextDj: room.overrideDj,
              })}
            >
              Use paper timelines
            </button>
            <button className="soft" onClick={() => setModal("")}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {room.host && board.contest && modal === "void" && (
        <Modal
          heading="Void this song?"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              Try reopening the same browser on the missing phone first. Voiding
              ends this song without a point. Teams and scores stay in place.
            </p>
            <button className="primary" onClick={() => setModal("")}>
              Keep waiting
            </button>
            <button
              className="soft"
              disabled={pending}
              onClick={turnAction("void-song", { phase: board.contest.phase })}
            >
              Void song and keep scores
            </button>
          </div>
        </Modal>
      )}
      {room.host && board.canCorrect && modal === "year" && (
        <Modal heading="Correct printed year" close={() => setModal("")}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              turnAction("correct-year", { year: Number(year) })();
            }}
          >
            <p>
              Recheck {room.team}’s original placement. This can change the
              winner. The correction affects only this turn and can be made
              once.
            </p>
            <label>
              Printed year
              <input
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                required
                value={year}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <button
              className="primary"
              disabled={pending || year.length !== 4 || Number(year) === scored}
            >
              Recalculate score
            </button>
          </form>
        </Modal>
      )}
      {room.host && board.winner && modal === "rematch" && (
        <Modal
          heading="Play again?"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">
            <p>
              Keep everyone on the same teams with the same rules. Clear scores,
              cards and draw history.
            </p>
            {timeline && !rules.paper && enough && (
              <button
                className="primary"
                onClick={turnAction("rematch", { deal: true })}
              >
                Deal fresh starters
              </button>
            )}
            <button
              className={
                timeline && !rules.paper && enough ? "soft" : "primary"
              }
              onClick={turnAction("rematch")}
            >
              {timeline && !rules.paper
                ? "Use printed starters"
                : "Start rematch"}
            </button>
            <button className="soft" onClick={() => setModal("")}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {room.host && room.game && (modal === "years" || modal === "game") && (
        <Modal
          heading="Game settings"
          close={() => setModal("")}
          focusInput={false}
        >
          <GameForm
            room={room}
            game={room.game}
            focusStarters={modal === "years"}
            saved={() => {
              setModal("");
              notify("Game settings saved");
            }}
          />
        </Modal>
      )}
      {canScan && modal === "scan" && (
        <Scanner
          team={buzz ? undefined : room.nextTeam}
          dj={scanDj}
          read={scan}
          close={() => setModal("")}
        />
      )}
      {room.host && modal === "check" && (
        <Scanner checking read={checkCard} close={() => setModal("")} />
      )}
      {room.host && modal === "result" && (
        <Modal heading="Card check" close={() => setModal("")}>
          <div className="stack" aria-live="polite">
            {checked ? (
              <>
                <h3>{checked.title}</h3>
                <p>{checked.artist}</p>
                <p>
                  {checked.play
                    ? "Ready to play."
                    : "Matched, but Roon’s Play Now action is unavailable."}{" "}
                  Playback is unchanged.
                </p>
              </>
            ) : checkError ? (
              <ErrorNote text={checkError} />
            ) : (
              <p>Checking this card in Roon…</p>
            )}
            <button className="soft" onClick={() => setModal("")}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {linksAllowed && canScan && modal === "link" && (
        <Request
          demo={room.demo}
          close={() => setModal("")}
          code={last}
          round={room.round}
          choices={choices}
          onSearch={setChoices}
          linked={setOwnRound}
          notify={(s) => {
            setError("");
            setChoices(undefined);
            notify(s);
          }}
        />
      )}
    </>
  );
}
