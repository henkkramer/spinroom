import { createContext, useContext, useState, type ReactNode } from "react";
import {
  Headphones,
  LoaderCircle,
  Pause,
  Play,
  Speaker,
  X,
} from "lucide-react";
import { api, message, type Room, type Track, type Mapping } from "./api";

type Choice =
  | {
      key: string;
      version: number;
      keep?: boolean;
      token?: string;
      index?: number;
    }
  | { mapping: string; previous: Mapping; token?: string };
type Controls = {
  room: Room;
  device: string;
  last?: Choice;
  error: string;
  busy: boolean;
  dismiss: () => void;
  listen: (choice: Choice) => void;
  control: () => void;
};
const Context = createContext<Controls | null>(null);
export function Auditions({
  room,
  children,
}: {
  room: Room;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [played, setPlayed] = useState<{ id: string; choice: Choice }>();
  const [error, setError] = useState("");
  const device = room.onDevice ? "This device" : room.zone || "No device";
  const busy = pending || !!room.audition?.starting;
  async function send(command: string, data: object, choice?: Choice) {
    if (busy || room.auditionBlock) return;
    setError("");
    setPending(true);
    try {
      const { id } = await api<{ id?: string }>(command, data);
      if (id && choice) setPlayed({ id, choice });
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  function listen(choice: Choice) {
    const replace =
      !room.audition &&
      ["playing", "buffering", "loading"].includes(room.state);
    if (
      replace &&
      !window.confirm(
        "Replace the music playing on " + device + " with this recording?",
      )
    )
      return;
    void send("match-play", { ...choice, zone: room.id, replace }, choice);
  }
  function control() {
    if (room.audition)
      void send("match-control", {
        id: room.audition.id,
        action: room.state === "paused" ? "play" : "pause",
      });
  }
  return (
    <Context.Provider
      value={{
        room,
        last: played?.id === room.audition?.id ? played?.choice : undefined,
        device,
        busy,
        error,
        dismiss: () => setError(""),
        listen,
        control,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function AuditionBar() {
  const { room, device, busy, error, dismiss, control } = useContext(Context)!;
  const active = room.audition;
  const issue = error || room.auditionBlock || room.auditionIssue;
  const paused = room.state === "paused";
  return (
    <div className={"auditionBar" + (active ? " active" : "")}>
      <div className="auditionInfo">
        {busy ? (
          <LoaderCircle className="loading" />
        ) : room.onDevice ? (
          <Headphones />
        ) : (
          <Speaker />
        )}
        <div aria-live="polite">
          <strong>
            {active ? active.title + " · " + active.artist : device}
          </strong>
          <span>
            {active
              ? (active.starting ? "Starting" : paused ? "Paused" : "Playing") +
                " on " +
                (room.onDevice ? "this device" : device)
              : "Play to check a recording. Save separately."}
          </span>
        </div>
        {active && (
          <button
            type="button"
            className="sampleButton"
            aria-label={paused ? "Resume recording" : "Pause recording"}
            onClick={control}
            disabled={busy || !!room.auditionBlock}
          >
            {paused ? <Play /> : <Pause />}
          </button>
        )}
      </div>
      {issue && (
        <div className="auditionError" role="alert">
          {issue}
          {error && (
            <button
              type="button"
              aria-label="Dismiss playback error"
              onClick={dismiss}
            >
              <X size={17} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
export function Listen({
  choice,
  track,
  label,
  disabled = false,
}: {
  choice: Choice;
  track: Track;
  label: string;
  disabled?: boolean;
}) {
  const { room, device, busy, listen, control, last } = useContext(Context)!;
  const active = room.audition;
  const same =
    active &&
    active.key === ("mapping" in choice ? choice.mapping : choice.key) &&
    (choice.token
      ? choice.token === last?.token
      : "index" in choice && choice.index !== undefined
        ? last &&
          "index" in last &&
          last.index === choice.index &&
          last.version === choice.version
        : active.title === track.title && active.artist === track.artist);
  const pausing = same && room.state === "playing";
  const verb = pausing
    ? "Pause"
    : same && room.state === "paused"
      ? "Resume"
      : "Play";
  return (
    <button
      type="button"
      className={"sampleButton" + (same ? " active" : "")}
      onClick={() => (same ? control() : listen(choice))}
      disabled={disabled || busy || !!room.auditionBlock}
      aria-label={verb + " " + label}
      title={room.auditionBlock || verb + " " + track.title + " on " + device}
    >
      {same && active.starting ? (
        <LoaderCircle className="loading" />
      ) : pausing ? (
        <Pause />
      ) : (
        <Play />
      )}
    </button>
  );
}
