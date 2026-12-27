import { useRef } from "react";
import { useClock } from "./game";
import {
  BellRing,
  Eye,
  EyeOff,
  Hourglass,
  Disc3,
  LockKeyhole,
  Rotate3D,
} from "lucide-react";
import { Mark } from "./art";
import { clock, type Answer, type Room } from "./api";
import { clockCredits, clockQuestion } from "./modes";
const eq = [
  3, 5, 8, 13, 16, 10, 7, 9, 13, 22, 17, 14, 9, 5, 8, 13, 18, 14, 21, 23, 11, 8,
  5, 9, 13, 10, 6, 5, 8, 12, 17, 19, 15, 12, 7, 4, 9, 12, 9, 4, 6, 8, 4, 3,
];
type FaceProps = {
  room: Room;
  song?: Answer;
  caption: string;
  idleTitle?: string;
  action: string;
  flip?: () => void;
  pending: boolean;
};
export function CardFace({
  room,
  song,
  caption,
  idleTitle,
  action,
  flip,
  pending,
}: FaceProps) {
  const touch = useRef<{ x: number; y: number; action: string } | null>(null);
  const board = room.board!;
  const timer = room.timer;
  const c = board.contest ?? clockQuestion(board.session);
  const credits = song && clockCredits(room.game?.rules, song);
  const phase = c?.phase;
  const challenge =
    board.challenge && !board.released ? board.challenge : undefined;
  const asking = phase === "answer" || phase === "confirm" || !!challenge;
  const buzz = room.game?.rules?.style === "buzz";
  const remaining = useClock(
    challenge ?? (asking ? (board.contest ?? board.session) : timer),
    challenge?.remainingMs ??
      (asking ? c?.remainingMs : timer?.remainingMs) ??
      0,
    challenge
      ? challenge.phase === "open"
      : asking
        ? phase === "answer"
        : !!timer?.running,
  );
  const length = challenge?.seconds ?? (asking ? c?.seconds : timer?.seconds);
  const progress = length ? Math.min(1, remaining / (length * 1000)) : 1;
  const display =
    board.session && !room.round
      ? "Ready"
      : board.session?.bank != null && board.result
        ? clock(Math.ceil(board.session.bank / 1000))
        : length
          ? clock(Math.ceil(remaining / 1000))
          : "Full song";
  const normal =
    !board.result && !board.buzz && room.active && room.state === "playing";
  const title = challenge
    ? remaining > 0
      ? "Last call"
      : "Challenges closed"
    : board.result
      ? "Turn complete"
      : phase === "confirm"
        ? "Time’s up"
        : phase === "answer"
          ? c?.own
            ? "Say your answer"
            : board.buzz + " buzzed"
          : board.buzz
            ? "Checking answer"
            : timer?.starting
              ? "Starting…"
              : timer?.pending
                ? "Pausing…"
                : timer?.canBuy || (length && remaining <= 0)
                  ? "Time’s up"
                  : normal
                    ? "Listening"
                    : (idleTitle ?? "Paused");
  const icon = board.peek ? (
    <Eye />
  ) : flip ? (
    <Rotate3D />
  ) : buzz ? (
    <BellRing />
  ) : (
    <LockKeyhole />
  );
  const alt = room.layout === "sleeve";
  return (
    <button
      className={"cardFace" + (song ? " flipped" : "")}
      aria-pressed={!!song}
      aria-description={
        credits
          ? [credits.primary, credits.secondary, credits.year]
              .filter(Boolean)
              .join(" · ")
          : undefined
      }
      disabled={!flip || pending}
      aria-busy={pending}
      aria-label={song ? (flip ? "Hide song" : "Song revealed") : action}
      onClick={flip}
      onTouchStart={(event) => {
        const finger = event.touches[0];
        touch.current =
          flip && !pending && event.touches.length === 1
            ? { x: finger.clientX, y: finger.clientY, action }
            : null;
      }}
      onTouchMove={(event) => {
        const start = touch.current;
        const finger = event.touches[0];
        if (
          start &&
          (event.touches.length !== 1 ||
            Math.hypot(finger.clientX - start.x, finger.clientY - start.y) > 10)
        )
          touch.current = null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        touch.current = null;
        if (!start || !event.cancelable || event.touches.length) return;
        // Handle a tap before Safari blurs the answer field and moves the disc.
        // Cancel only its follow-up click, leaving scroll and keyboard input native.
        event.preventDefault();
        if (start.action === action && !pending) flip?.();
      }}
    >
      {!song || !credits ? (
        <div className="front" key="front">
          <div className="discArea">
            <div className="vinylDisc">
              <div className="groove" />
              <div className="band" />
              <div className="vinylLabel">
                {!alt ? (
                  <>
                    <span className="discMark">
                      <Mark />
                    </span>
                    <strong role="timer" className={!length ? "whole" : ""}>
                      {display}
                    </strong>
                    <span className="labelPrint">SPINROOM</span>
                  </>
                ) : (
                  <>
                    <em>?</em>
                    <i>33 ⅓</i>
                  </>
                )}
              </div>
              {!alt && (
                <svg
                  className="meter"
                  data-direction={asking ? "counterclockwise" : "clockwise"}
                  viewBox="0 0 200 200"
                  aria-hidden="true"
                >
                  <circle
                    className="rail"
                    cx="100"
                    cy="100"
                    r="97"
                    fill="none"
                    strokeWidth="3"
                  />
                  <circle
                    cx="100"
                    cy="100"
                    r="97"
                    fill="none"
                    pathLength="100"
                    strokeLinecap={progress > 0 ? "round" : "butt"}
                    strokeWidth="3"
                    strokeDasharray={progress * 100 + " 100"}
                    strokeDashoffset={asking ? 0 : (progress - 1) * 100}
                  />
                </svg>
              )}
            </div>
          </div>
          <span className="readout">
            <span className="playTitle">
              {asking ? (
                <Hourglass />
              ) : normal ? (
                <span className="level">
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <Disc3 />
              )}
              {title}
            </span>
            {alt && (
              <>
                <b
                  role="timer"
                  className={"bigTime" + (!length ? " whole" : "")}
                >
                  {display}
                </b>
                <span className="soundwave" aria-hidden="true">
                  {eq.map((h, i) => (
                    <i
                      key={i}
                      style={{
                        height: h,
                        opacity: i / eq.length < progress ? 1 : 0.27,
                      }}
                    />
                  ))}
                </span>
              </>
            )}
            <span className="discTap">
              {icon}
              {caption}
            </span>
          </span>
        </div>
      ) : (
        <div className="back" key="back">
          <span className="backtop">
            <Mark />
            {phase === "private" ? (
              <>
                <LockKeyhole />
                Only you
              </>
            ) : (
              <span>Side B</span>
            )}
          </span>
          <strong className={credits.primary.length > 20 ? "longTitle" : ""}>
            {credits.primary}
          </strong>
          <span className={credits.single ? "creditSubtitle" : "artist"}>
            {credits.secondary}
          </span>
          {credits.year && (
            <b className="date">
              {credits.year}
              {!song.verified && <small> suggested</small>}
            </b>
          )}
          {flip && (
            <span className="hide">
              <EyeOff />
              Tap to hide
            </span>
          )}
        </div>
      )}
    </button>
  );
}
