import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronDown,
  Clock3,
  Headphones,
  ListMusic,
  LoaderCircle,
  LockKeyhole,
  LockKeyholeOpen,
  Pause,
  Play,
  Plus,
  QrCode,
  ScanLine,
  SkipForward,
  Speaker,
} from "lucide-react";
import {
  api,
  clock,
  message,
  eventsPath,
  tv,
  SessionEnded,
  type Room,
  type Track,
} from "./api";
import { useDevice } from "./device";
import { Mark, Record, Sleeve } from "./art";
import { Invite, Request, Settings, Modal } from "./dialogs";
import { Cards } from "./cards";
import { Scoreboard } from "./turntable";

import "@fontsource-variable/dm-sans";
import "@fontsource/bricolage-grotesque/latin-800.css";
import "./style.css";
import "./table.css";
import "./turntable.css";
import "./phone.css";

// Guests and TV screens do not need the library editors.
const LibraryEditor = lazy(async () => ({
  default: (await import("./library")).CardLibraryPage,
}));
function CardLibraryPage(props: { room: Room; back?: () => void }) {
  return (
    <Suspense
      fallback={
        <div className="launch" role="status">
          Opening the card library…
        </div>
      }
    >
      <LibraryEditor {...props} />
    </Suspense>
  );
}

function Progress({ track, running }: { track: Track; running: boolean }) {
  const [offset, setOffset] = useState(0);
  const length = track.duration || 0;
  useEffect(() => {
    setOffset(0);
    if (!running || !length) return;
    const start = Date.now();
    const timer = setInterval(
      () => setOffset(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [track, running, length]);
  if (!length) return null;
  const time = Math.max(0, Math.min(length, (track.position || 0) + offset));
  return (
    <div className="progress">
      <span>{clock(time)}</span>
      <div className="rail">
        <div style={{ width: (time / length) * 100 + "%" }} />
      </div>
      <span>{clock(length)}</span>
    </div>
  );
}

type Show = (modal: string) => void;
type View = { room: Room; show: Show; notify: (s: string) => void };

function Player({ room, show, notify }: View) {
  const playing = room.state === "playing" || room.state === "loading";
  const [busy, setBusy] = useState(false);
  const ready = room.zone && (room.open || room.host);
  async function control(action: string) {
    setBusy(true);
    try {
      await api("control", { action });
    } catch (e) {
      notify(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="hero">
      <Record playing={!!room.now && playing} side="A" />
      <div className="content">
        {ready && room.now ? (
          <>
            <div className="eyebrow">
              <span className={"eq " + (playing ? "active" : "")}>
                <i />
                <i />
                <i />
                <i />
              </span>
              {playing ? "Now playing" : "Paused"}
            </div>
            <h1 title={room.now.title}>{room.now.title}</h1>
            <p title={room.now.artist}>{room.now.artist}</p>
            <div className="playerRow">
              {room.host && (
                <div className="controls">
                  <button
                    className="round"
                    disabled={busy}
                    onClick={() => control(playing ? "pause" : "play")}
                    aria-label={playing ? "Pause" : "Play"}
                  >
                    {playing ? (
                      <Pause size={21} strokeWidth={3} fill="currentColor" />
                    ) : (
                      <Play size={22} fill="currentColor" />
                    )}
                  </button>
                  <button
                    aria-label="Next song"
                    className="skip"
                    disabled={!room.canNext || busy}
                    onClick={() => control("next")}
                  >
                    <SkipForward size={21} fill="currentColor" />
                  </button>
                </div>
              )}
              <Progress track={room.now} running={playing} />
            </div>
          </>
        ) : (
          <>
            <div className="eyebrow">
              <Headphones size={18} />
              Guest playlist
            </div>
            <h1>
              {ready
                ? "Pick a song"
                : room.host
                  ? "Set up your room"
                  : "Welcome in"}
            </h1>
            <p>
              {ready
                ? "Start the queue with a song you love."
                : room.host
                  ? "Connect to Roon and choose where music plays."
                  : "The host hasn’t opened requests yet."}
            </p>
            <div className="actions">
              {ready && room.host && room.upNext?.length ? (
                <button className="primary" onClick={() => control("play")}>
                  <Play size={18} />
                  Play queue
                </button>
              ) : !ready ? (
                <button className="primary" onClick={() => show("settings")}>
                  {room.host ? "Choose a zone" : "Host access"}
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Playlist({ room, show, notify }: View) {
  const [history, setHistory] = useState(false);
  const list = (history ? room.requests : room.upNext) || [];
  return (
    <>
      <Player room={room} show={show} notify={notify} />
      {room.zone && (room.open || room.host) && (
        <section className={"below " + (!room.host ? "guestView" : "")}>
          <div className="queue">
            <div className="listTop">
              <div className="tabs">
                <button
                  aria-pressed={!history}
                  onClick={() => setHistory(false)}
                >
                  Up next{" "}
                  {room.upNext?.length ? (
                    <span className="count">{room.upNext.length}</span>
                  ) : null}
                </button>
                <button aria-pressed={history} onClick={() => setHistory(true)}>
                  <Clock3 size={16} />
                  Requests
                </button>
              </div>
              <button
                className="primary request"
                onClick={() => show("request")}
              >
                <Plus size={19} strokeWidth={2.5} />
                Request a song
              </button>
            </div>
            {list.length ? (
              <ol>
                {list.map((track, i) => (
                  <li className="song" key={i}>
                    <span className="num">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <Sleeve seed={track.title} />
                    <div className="track">
                      <strong title={track.title}>{track.title}</strong>
                      <span title={track.artist}>
                        {track.artist || "Unknown artist"}
                      </span>
                    </div>
                    {history ? (
                      <span className="person">{track.name}</span>
                    ) : (
                      !!track.duration && (
                        <span className="duration">
                          {clock(track.duration)}
                        </span>
                      )
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="empty">
                <ListMusic />
                <p>
                  {history
                    ? "No requests yet."
                    : "The queue is empty. Request a song to get started."}
                </p>
              </div>
            )}
          </div>
          {room.host && (
            <aside>
              {room.open ? (
                <Invite demo={room.demo} />
              ) : (
                <div className="closed">
                  <LockKeyhole size={26} />
                  <h2>Requests closed</h2>
                  <p>Let guests on your Wi-Fi add songs to the queue.</p>
                  <button
                    className="soft"
                    onClick={() =>
                      api("open", { open: true }).catch((e) =>
                        notify(message(e)),
                      )
                    }
                  >
                    Open requests
                  </button>
                </div>
              )}
            </aside>
          )}
        </section>
      )}
    </>
  );
}

function App() {
  const device = useDevice();
  const [room, setRoom] = useState<Room>();
  const [modal, show] = useState("");
  const [notice, setNotice] = useState("");
  const [offline, setOffline] = useState(false);
  const timer = useRef<number>(undefined);
  function notify(s: string) {
    setNotice(s);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(""), 4000);
  }
  useEffect(() => {
    if (device.stage === "connecting" || device.stage === "ended") return;
    let active = true;
    let source: EventSource, retry: number;
    async function join() {
      try {
        const data = await api<Room>("join", {
          guest: tv || new URLSearchParams(location.search).has("guest"),
          tv,
          invite: device.guest ? device.invite : undefined,
        });
        if (!active) return;
        setRoom(data);
        setOffline(false);
        source = new EventSource(eventsPath());
        source.addEventListener("ended", () => {
          source.close();
          if (active) device.ended();
        });
        source.onmessage = (e) => {
          setRoom(JSON.parse(e.data));
          setOffline(false);
        };
        source.onerror = () => {
          setOffline(true);
          if (source.readyState === EventSource.CLOSED)
            retry = window.setTimeout(join, 5000);
        };
        source.addEventListener("expired", () => {
          source.close();
          join();
        });
      } catch (e) {
        if (!active) return;
        if (e instanceof SessionEnded) return device.ended(e.message);
        setOffline(true);
        retry = window.setTimeout(join, 5000);
      }
    }
    join();
    return () => {
      active = false;
      source?.close();
      clearTimeout(retry);
    };
  }, [device.stage, device.id]);
  useEffect(() => {
    show("");
  }, [room?.mode, room?.host]);
  async function mode(value: string) {
    if (room?.mode === value) return;
    if (!room?.host) return show("settings");
    try {
      await api("mode", {
        mode: value,
        round: room.round,
        confirm: value === "party" && !!room.round,
      });
    } catch (e) {
      notify(message(e));
    }
  }
  if (tv)
    return (
      <Scoreboard
        room={device.stage === "ended" ? undefined : room}
        offline={offline || device.stage === "ended"}
      />
    );
  if (device.stage === "connecting" || device.stage === "ended") {
    const connecting = device.stage === "connecting";
    return (
      <main className="launch deviceScreen">
        <div className="deviceBox">
          <div className="brand">
            <Mark />
            Spinroom
          </div>
          <div className="deviceIcon">
            {connecting ? <LoaderCircle className="loading" /> : <Headphones />}
          </div>
          <h1>
            {connecting
              ? "Connecting audio"
              : device.guest
                ? "The game has ended"
                : "Device playback stopped"}
          </h1>
          <p role="status">{device.label}</p>
          {connecting ? (
            <button
              className="soft"
              onClick={() => device.ended("Connection cancelled.")}
            >
              Cancel
            </button>
          ) : (
            <>
              {!device.guest && (
                <>
                  <button className="primary" onClick={() => device.start()}>
                    Resume audio
                  </button>
                  <button
                    className="textBtn"
                    onClick={() => device.start(true)}
                  >
                    Use uncompressed audio · 690 MB/h
                  </button>
                </>
              )}
              <button className="soft" onClick={device.backHome}>
                Return to home room
              </button>
            </>
          )}
        </div>
      </main>
    );
  }
  if (!room || Boolean(device.id) !== Boolean(room.onDevice))
    return (
      <div className="launch">
        <LoaderCircle className="loading" />
        {offline ? "Reconnecting to Spinroom…" : "Joining the room…"}
      </div>
    );
  const close = () => show("");
  if (modal === "recordings" && room.onDevice && room.host)
    return <CardLibraryPage room={room} back={close} />;
  if (new URLSearchParams(location.search).get("panel") === "matches") {
    return room.host ? (
      <CardLibraryPage room={room} />
    ) : (
      <Settings
        room={room}
        close={() => location.assign("/")}
        notify={notify}
      />
    );
  }
  const canInvite = room.host && (room.open || room.mode === "cards");
  return (
    <div className={room.mode === "cards" ? "cardPage" : "wrap"}>
      {room.mode === "party" && (
        <header>
          <div className="brand">
            <Mark />
            Spinroom
          </div>
          {room.host && (
            <nav aria-label="Playback mode">
              <button aria-pressed={true} onClick={() => mode("party")}>
                <ListMusic size={19} />
                Guest playlist
              </button>
              <button aria-pressed={false} onClick={() => mode("cards")}>
                <ScanLine size={18} />
                Card player
              </button>
            </nav>
          )}
          <div className="topRight">
            <button className="zone" onClick={() => show("settings")}>
              <Speaker size={17} />
              <span>
                {room.zone || (room.paired ? "Choose speaker" : "Set up Roon")}
              </span>
              {room.host && <ChevronDown size={14} />}
            </button>
            {canInvite && (
              <button
                className={"iconBtn inviteBtn"}
                aria-label="Invite guests"
                onClick={() => show("invite")}
              >
                <QrCode size={19} />
              </button>
            )}
            <button
              className="iconBtn"
              aria-label={room.host ? "Host settings" : "Host access"}
              onClick={() => show("settings")}
            >
              {room.host ? (
                <LockKeyholeOpen size={18} color="#12724b" strokeWidth={2.5} />
              ) : (
                <LockKeyhole size={18} />
              )}
            </button>
          </div>
        </header>
      )}
      {room.onDevice && room.mode === "party" && (
        <div className="deviceStrip">
          <Headphones size={18} />
          <span>
            {device.guest
              ? "Audio on the host’s device"
              : room.state === "playing"
                ? "Playing on this device"
                : "This device is ready"}
          </span>
          {!device.guest && (
            <button onClick={() => device.ended()}>End session</button>
          )}
        </div>
      )}
      <main>
        {room.mode === "cards" ? (
          <Cards
            key={JSON.stringify([room.id, room.host])}
            room={room}
            notify={notify}
            settings={() => show("settings")}
            invite={() => show("invite")}
            party={() => mode("party")}
            offline={offline}
            dialogOpen={!!modal}
            endDevice={
              room.onDevice && !device.guest ? () => device.ended() : undefined
            }
          />
        ) : (
          <Playlist room={room} show={show} notify={notify} />
        )}
      </main>
      {room.mode === "party" && (
        <footer>
          <span className="status">
            <i className={room.paired && !offline ? "online" : ""} />
            {offline
              ? "Reconnecting"
              : room.demo
                ? "Demo · No audio"
                : room.paired
                  ? "Connected to Roon"
                  : "Waiting for Roon"}
          </span>
          <button className="textBtn" onClick={() => show("settings")}>
            {room.host ? "Host settings" : "Host access"}
          </button>
        </footer>
      )}
      {modal === "request" &&
        room.mode === "party" &&
        (room.open || room.host) && (
          <Request close={close} demo={room.demo} notify={notify} />
        )}
      {modal === "settings" && (
        <Settings
          close={close}
          room={room}
          notify={notify}
          device={device}
          recordings={
            room.onDevice && !device.guest
              ? () => show("recordings")
              : undefined
          }
          invite={
            canInvite && room.mode === "cards"
              ? () => show("invite")
              : undefined
          }
        />
      )}
      {modal === "invite" && canInvite && (
        <Modal
          heading={room.mode === "cards" ? "Join the game" : "Invite guests"}
          close={close}
        >
          <Invite
            demo={room.demo}
            cards={room.mode === "cards"}
            device={device}
          />
        </Modal>
      )}
      {(notice || offline) && (
        <div className="toast" role="status">
          {offline ? "Connection lost. Reconnecting…" : notice}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
