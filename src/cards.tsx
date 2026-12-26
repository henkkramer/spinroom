import { useEffect, useState, useRef } from "react";
import {
  AudioLines,
  BellRing,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Disc3,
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
  type Room,
  type Track,
  type Choices,
} from "./api";
import { Scores } from "./table";
import { Modal, ErrorNote, Request } from "./dialogs";
import { GameForm, DJLine, Turn } from "./game";
import {
  useTurn,
  TurnFace,
  Placement,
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
  const done = !!board.result;
  const replacing = board.result === "redraw";
  const handoff =
    done && !replacing && rules.pass && !board.winner && !board.handoff;
  const scanDj = room.round && !done ? board.nextDj : board.dj;
  const protectedPlay =
    rules.reveal !== "private" || rules.guard || buzz || timeline;
  const busy = room.busy || waiting;
  const canScan = (room.host || !!room.guestScans) && board.canDeal;
  const turn = done ? room.nextTeam : (room.team ?? room.nextTeam);
  const team = buzz ? board.buzz || board.mine || "Join" : turn;
  const teamTitle = buzz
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
  const withGaps = active && timeline && board.canAnswer && !board.gap;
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
      ["redraw", "team", "tools", "scores"].includes(m) ? "" : m,
    );
  }, [room.round, board.result, board.buzz]);
  useEffect(() => {
    if (room.busy || !canScan) setModal((m) => (m === "scan" ? "" : m));
  }, [room.busy, canScan]);
  useEffect(() => {
    setError("");
    setChoices(undefined);
    setModal((m) => (m === "scan" || m === "link" ? "" : m));
  }, [room.round, canScan, room.zone]);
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
      {room.host && (
        <>
          <button className="soft menuExtra" onClick={() => setModal("game")}>
            <SlidersHorizontal />
            Game settings
          </button>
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
            !protectedPlay &&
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
            !board.buzz &&
            !board.out.length &&
            !board.released && (
              <button
                className="soft"
                disabled={pending}
                onClick={turnAction("end-turn", { redraw: true })}
              >
                Allow redraw · no token
              </button>
            )}
          {active && !done && timeline && !board.gap && !board.released && (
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
            !buzz &&
            rules.guard &&
            !board.released && (
              <button className="soft" onClick={turnAction("end-turn")}>
                End turn
              </button>
            )}
          {!room.onDevice && (
            <button className="soft" onClick={menu(party)}>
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
      {room.game?.teams.length && !rules.pass ? (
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
        {buzz
          ? " Say the answer aloud, then tap the disc. Other teams vote on correct claims. The host breaks ties."
          : timeline
            ? " Lock a gap, then the active team or host flips the disc to score. Equal years fit either side."
            : " Finish your guess before tapping the disc."}{" "}
        Extra time and redraws cost one physical token each.
      </p>
    </>
  );
  const deal = unlocked ? (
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
      <button className="light" onClick={() => scan("")}>
        <Dices />
        Random card
      </button>
    </div>
  ) : null;
  const outcome = board.awarded
    ? board.awarded + (buzz ? " earns 1 point" : " won the card")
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
            (withGaps ? " hasGaps" : "") +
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
                  aria-label="Spinroom menu"
                >
                  <Mark />
                  Spinroom
                </button>
              </h1>
              {team ? (
                <button
                  className="turn"
                  aria-label={"Team menu, " + teamTitle + " " + team}
                  onClick={() => setModal(rules.pass ? "scores" : "team")}
                >
                  <small>{teamTitle}</small>
                  <strong>
                    <span>{team}</span>
                    <ChevronDown />
                  </strong>
                </button>
              ) : (
                <span />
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
              <button
                className="modeLabel"
                aria-label="Game menu"
                onClick={() => setModal("tools")}
              >
                {buzz ? <BellRing /> : timeline ? <AudioLines /> : <Disc3 />}
                {buzz ? "Buzzer" : timeline ? "Timeline" : "Classic"}
                <ChevronDown />
              </button>
              {room.host && (
                <button
                  className="editGame"
                  aria-label="Game settings"
                  onClick={() => setModal("game")}
                >
                  <SlidersHorizontal />
                </button>
              )}
              {room.host && (
                <button
                  className="editGame"
                  aria-label="Invite guests"
                  onClick={invite}
                >
                  <QrCode />
                </button>
              )}
              {ready ? (
                <button className="miniScore" onClick={() => setModal("team")}>
                  <Users />
                  {ready.ready} of {ready.total} ready
                </button>
              ) : timeline || buzz ? (
                <button
                  aria-label="Show scores"
                  className="miniScore"
                  onClick={() => setModal("scores")}
                >
                  <Trophy />
                  <span>{board.scores.map((s) => s.count).join(" – ")}</span>
                  <ChevronRight />
                </button>
              ) : room.onDevice && endDevice ? (
                <button className="miniScore mobileOnly" onClick={endDevice}>
                  End session
                </button>
              ) : null}
            </div>
            {!board.winner && <DJLine dj={board.dj} next={board.nextDj} />}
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
                        : replacing
                          ? "Same turn. Fresh listening time."
                          : !room.guestScans && !room.host
                            ? "Guest scans are paused. The host can scan cards."
                            : !canScan
                              ? "Waiting for the next scan."
                              : buzz
                                ? "Join at least two teams before scanning."
                                : "Scan a card or draw from the library."}
                </p>
              </div>
            )}
            {active && !done && (
              <>
                <Transport {...props} redraw={() => setModal("redraw")} />
                {room.timer?.issue && <ErrorNote text={room.timer.issue} />}
                {board.redraws ? (
                  <small className="redraws">
                    {board.redraws} {board.redraws === 1 ? "redraw" : "redraws"}{" "}
                    this turn
                  </small>
                ) : null}
                {timeline && <Placement {...props} key={room.round} />}
                {board.gap && (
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
                <h3>{board.winner ? board.winner + " wins!" : outcome}</h3>
                {board.gap && scored && !board.peek && (
                  <p>
                    {gapLabel(board.gap)} · {scored}
                    {scored === board.gap.before || scored === board.gap.after
                      ? " counts on either side"
                      : board.awarded
                        ? " fits"
                        : " falls outside the gap"}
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
                {last && !protectedPlay && (room.host || choices) && (
                  <button className="soft" onClick={() => setModal("link")}>
                    Link manually
                  </button>
                )}
              </div>
            )}
            <div className="lower">
              {active &&
                !done &&
                (buzz ? (
                  <Buzzer {...props} />
                ) : board.released && timeline ? (
                  room.host ? (
                    <PaperScore {...props} key={room.round} />
                  ) : (
                    <div className="quiet">Waiting for the host to score.</div>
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
              {board.winner && room.host && (
                <button className="go wide" onClick={() => setModal("game")}>
                  New game
                </button>
              )}
              {!room.zone && room.host && (
                <button className="go wide" onClick={settings}>
                  Choose a zone
                </button>
              )}
              {deal}
            </div>
          </div>
        </article>
        <aside className="deskControls">
          <h2>Game menu</h2>
          {tools}
          {!handoff && <Scores room={room} notify={notify} />}
        </aside>
      </div>
      {modal === "tools" && (
        <Modal
          heading="Game menu"
          close={() => setModal("")}
          focusInput={false}
        >
          <div className="stack">{tools}</div>
        </Modal>
      )}
      {modal === "scores" && (
        <Modal heading="Scores" close={() => setModal("")} focusInput={false}>
          <Scores room={room} notify={notify} />
          {!timeline && !buzz && <p>Classic · {room.game?.teams.join(", ")}</p>}
        </Modal>
      )}
      {(modal === "team" || autoTeam) && (
        <Modal
          heading={board.needsTeam ? "Choose your team" : "Your team"}
          close={() => {
            if (board.needsTeam) void send("join-team", { team: "" });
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
            {room.nextTeam && room.team && !buzz && (
              <p className="comingUp">Next turn · {room.nextTeam}</p>
            )}
            {room.game?.teams.map((name) => (
              <button
                key={name}
                disabled={!board.canJoin || pending}
                className="soft"
                aria-label={"Join " + name}
                aria-pressed={name === mine}
                onClick={turnAction("join-team", { team: name })}
              >
                {name === mine && <Check />}
                {name}
              </button>
            ))}
            {board.canJoin && (
              <button
                className="textBtn"
                onClick={turnAction("join-team", { team: "" })}
              >
                Watch only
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
              Pay one physical token to stop this song and draw a replacement
              for the same turn.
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
      {room.host && room.game && modal === "game" && (
        <Modal
          heading="Game settings"
          close={() => setModal("")}
          focusInput={false}
        >
          <GameForm
            room={room}
            game={room.game}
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
      {canScan && modal === "link" && (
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
