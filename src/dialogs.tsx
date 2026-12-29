import { useState, useRef, useEffect, type ReactNode } from "react";
import {
  ArrowRight,
  Library,
  ListMusic,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Headphones,
  KeyRound,
  LoaderCircle,
  Lock,
  Music2,
  Plus,
  QrCode,
  Link2,
  Pencil,
  Trash2,
  Timer,
  Search,
  Speaker,
  ScanLine,
  Unlock,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  api,
  message,
  type Room,
  type Result,
  type Choices,
  type Mapping,
  cardName,
} from "./api";
import { Auditions, AuditionBar, Listen } from "./audition";
import { Sleeve } from "./art";
import type { ListeningDevice } from "./device";
import { GameForm, lengthLabel } from "./game";

export function Modal({
  close,
  heading,
  children,
  focusInput = true,
}: {
  close: () => void;
  heading: string;
  children: ReactNode;
  focusInput?: boolean;
}) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    if (focusInput) dialog.querySelector<HTMLInputElement>("input")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={element}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={heading}
      onClick={(e) => {
        if (e.target === element.current) close();
      }}
    >
      <div className="dialogBody">
        <div className="line">
          <h2>{heading}</h2>
          <button
            className="iconBtn"
            type="button"
            aria-label="Close"
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ErrorNote({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="error">
      <CircleAlert size={18} />
      {text}
    </p>
  ) : null;
}

export function ChangePin({
  close,
  demo,
}: {
  close: () => void;
  demo: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(form: HTMLFormElement) {
    if (saving) return;
    const data = new FormData(form);
    const currentPin = data.get("currentPin");
    const newPin = data.get("newPin");
    const confirmPin = data.get("confirmPin");
    if (typeof newPin !== "string" || !/^[0-9]{4,8}$/.test(newPin))
      return setError("Use 4 to 8 digits for the new PIN.");
    if (newPin !== confirmPin) return setError("The new PINs don’t match.");
    if (newPin === currentPin) return setError("Choose a different PIN.");
    setError("");
    setSaving(true);
    try {
      await api("change-pin", { currentPin, newPin, confirmPin });
      form.reset();
      setSaved(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      heading={saved ? "PIN changed" : "Change PIN"}
      close={() => {
        if (!saving) close();
      }}
    >
      {saved ? (
        <div className="stack">
          <p role="status">
            Use your new PIN next time you unlock host controls. You’re still
            signed in here.
          </p>
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <label>
            Current PIN
            <input
              required
              name="currentPin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              disabled={saving}
            />
          </label>
          <label>
            New PIN
            <input
              required
              name="newPin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              placeholder="4–8 digits"
              disabled={saving}
            />
          </label>
          <label>
            Confirm new PIN
            <input
              required
              name="confirmPin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              disabled={saving}
            />
          </label>
          <small>
            Changing the host PIN signs out other hosts and ends their private
            audio sessions.{" "}
            {demo && "Demo changes last until the server restarts."}
          </small>
          <ErrorNote text={error} />
          <button className="primary" disabled={saving}>
            <KeyRound size={18} />
            {saving ? "Saving…" : "Save PIN"}
          </button>
        </form>
      )}
    </Modal>
  );
}

type SettingsProps = {
  device?: ListeningDevice;
  invite?: () => void;
  recordings?: () => void;
  room: Room;
  close: () => void;
  notify: (s: string) => void;
};
export function Settings({
  room,
  close,
  notify,
  device,
  recordings,
  invite,
}: SettingsProps) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [profiles, setProfiles] = useState<{
    names: string[];
    current: string;
  }>();
  const [profileError, setProfileError] = useState("");
  const [retry, setRetry] = useState(0);
  const [managing, setManaging] = useState(false);
  const [changingPin, setChangingPin] = useState(false);
  const [gameOpen, setGameOpen] = useState(false);
  const [speaker, setSpeaker] = useState<{
    name: string;
    id: string;
    round?: string;
  }>();
  const saved = room.defaultProfile || "";
  const current = room.profile || "";
  const isDefault = current === saved;
  useEffect(() => {
    if (!room.host || !room.zone || !room.paired) return;
    let active = true;
    setProfiles(undefined);
    setProfileError("");
    api<{ names: string[]; current: string }>("profiles").then(
      (data) => {
        if (active) setProfiles(data);
      },
      (e) => {
        if (active) setProfileError(message(e));
      },
    );
    return () => {
      active = false;
    };
  }, [room.host, room.id, room.zone, room.paired, retry]);
  async function send(command: string, data = {}, done = false) {
    setWaiting(true);
    setError("");
    try {
      await api(command, data);
      if (done) close();
      if (command === "clear") {
        notify("Request history cleared");
        setConfirm(false);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting(false);
    }
  }
  if (room.host && changingPin)
    return <ChangePin close={() => setChangingPin(false)} demo={room.demo} />;
  if (room.host && gameOpen && room.game)
    return (
      <Modal
        key="game"
        heading="Game settings"
        close={() => setGameOpen(false)}
        focusInput={false}
      >
        <GameForm
          room={room}
          game={room.game}
          saved={() => {
            notify("Game settings saved");
            close();
          }}
        />
      </Modal>
    );
  if (room.host && speaker && room.id !== speaker.id)
    return (
      <Modal
        heading={"Switch to " + speaker.name + "?"}
        close={() => setSpeaker(undefined)}
        focusInput={false}
      >
        <div className="stack">
          <p>
            Teams and scores stay in place. If a song is in progress, Spinroom
            pauses its own track and the same turn gets a replacement. Guest
            requests will close.
          </p>
          <ErrorNote text={error} />
          <button className="primary" onClick={() => setSpeaker(undefined)}>
            Cancel
          </button>
          <button
            className="soft"
            disabled={waiting}
            onClick={() =>
              send(
                "zone",
                { id: speaker.id, round: speaker.round, confirm: true },
                true,
              )
            }
          >
            Switch speaker
          </button>
        </div>
      </Modal>
    );
  if (room.host && managing)
    return (
      <Auditions room={room}>
        <Mappings room={room} back={() => setManaging(false)} close={close} />
      </Auditions>
    );
  return (
    <Modal heading={room.host ? "Host settings" : "Host access"} close={close}>
      {!room.host ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            send("unlock", { code });
          }}
        >
          <p>
            Enter the host PIN to choose a Roon zone, manage requests and play
            cards.
          </p>
          <label>
            Host PIN
            <input
              value={code}
              type="password"
              autoComplete="current-password"
              inputMode="numeric"
              placeholder="4–8 digits"
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </label>
          <button className="primary" disabled={waiting}>
            <Unlock size={18} />
            Unlock host controls
          </button>
          <small>
            {room.demo
              ? "The demo starts with PIN 12345678."
              : "Ask the host for access."}
          </small>
        </form>
      ) : (
        <div className="stack">
          <h3 className="settingsGroup">Game</h3>
          {room.game && (
            <button
              type="button"
              className="zoneRow gameRow"
              disabled={waiting}
              onClick={() => setGameOpen(true)}
            >
              <Timer size={18} /> Game settings{" "}
              <small>
                {lengthLabel(room.game.duration)} ·{" "}
                {room.game.teams.length
                  ? room.game.teams.length + " teams"
                  : "Add teams"}
              </small>
              <ChevronRight size={18} />
            </button>
          )}
          <section className="profileChoice">
            <h3>
              <label htmlFor="card-layout">Card player layout</label>
            </h3>
            <select
              id="card-layout"
              value={room.layout ?? "vinyl"}
              disabled={waiting}
              onChange={(e) => send("layout", { layout: e.target.value })}
            >
              <option value="vinyl">Vinyl</option>
              <option value="sleeve">Sleeve</option>
            </select>
            <small>
              {room.layout === "sleeve"
                ? "Clock beside the record"
                : "Clock in the record"}{" "}
              · All phones in this room
            </small>
          </section>
          <h3 className="settingsGroup">Sound</h3>
          {!room.onDevice && (
            <div>
              <h3>Roon zone</h3>
              {!room.paired ? (
                <p>
                  Enable Spinroom under Settings → Extensions in Roon. Check the
                  server address if it doesn’t appear.
                </p>
              ) : room.zones?.length ? (
                room.zones.map((z) => (
                  <button
                    key={z.id}
                    className="zoneRow"
                    disabled={waiting}
                    onClick={() =>
                      room.round && room.id !== z.id
                        ? setSpeaker({ ...z, round: room.round })
                        : send("zone", { id: z.id })
                    }
                  >
                    <Speaker size={18} />
                    {z.name}
                    {room.id === z.id ? (
                      <Check size={18} />
                    ) : (
                      <ChevronRight size={18} />
                    )}
                  </button>
                ))
              ) : (
                <p>No zones available. Check your outputs in Roon.</p>
              )}
              <small>
                Changing zones keeps teams and scores, closes guest requests and
                clears the request list.
              </small>
            </div>
          )}
          {device && (room.canListen || room.onDevice) && (
            <section className="deviceChoice">
              {room.onDevice ? (
                <>
                  <h3>
                    <Headphones size={19} /> This device
                  </h3>
                  <p>
                    {device.pcm ? "Uncompressed audio" : "Opus stereo"} · Choose
                    your Bluetooth speaker in Control Center. Keep Safari open.
                  </p>
                  <div className="actions">
                    <button className="soft" onClick={device.tone}>
                      Test sound
                    </button>
                    <button className="textBtn" onClick={() => device.ended()}>
                      End session
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    className="primary"
                    disabled={!room.paired || waiting}
                    onClick={() => {
                      close();
                      device.start();
                    }}
                  >
                    <Headphones size={19} /> Play on this device
                  </button>
                  <p>
                    Start a private session for this browser or a paired
                    speaker. Home zones stay separate.
                  </p>
                </>
              )}
            </section>
          )}
          {room.demo && (
            <p className="note">
              Demo mode simulates a Roon zone. Audio stays off.
            </p>
          )}
          {room.paired && room.zone && (
            <section className="profileChoice">
              <h3>
                <label htmlFor="profileChoice">Roon profile</label>
              </h3>
              <select
                id="profileChoice"
                value={current}
                onChange={(e) => send("profile", { name: e.target.value })}
                disabled={!profiles || waiting}
              >
                <option value="">
                  {profiles
                    ? profiles.current
                      ? "Roon default · " + profiles.current
                      : "Roon default"
                    : profileError
                      ? "Profiles unavailable"
                      : "Loading profiles…"}
                </option>
                {current && !profiles?.names.includes(current) && (
                  <option disabled value={current}>
                    {current}
                    {profiles ? " (unavailable)" : ""}
                  </option>
                )}
                {profiles?.names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                    {name === saved ? " · Default" : ""}
                  </option>
                ))}
              </select>
              {profileError ? (
                <>
                  <ErrorNote text={profileError} />
                  <button
                    className="textBtn"
                    onClick={() => setRetry((r) => r + 1)}
                  >
                    Retry profiles
                  </button>
                </>
              ) : (
                <>
                  <div className="defaultProfile" aria-live="polite">
                    <small>
                      {isDefault && <Check size={15} />} Room default ·{" "}
                      <strong>{saved || "Roon default"}</strong>
                    </small>
                    {!isDefault && !room.onDevice && (
                      <button
                        className="soft"
                        disabled={
                          waiting ||
                          !profiles ||
                          (!!current && !profiles.names.includes(current))
                        }
                        onClick={() => send("save-profile", { name: current })}
                      >
                        Save as default
                      </button>
                    )}
                  </div>
                  <small>
                    {room.onDevice
                      ? "Profile changes apply to this listening session."
                      : "Applies to cards and requests from all phones. Spinroom starts with the saved default."}
                  </small>
                </>
              )}
            </section>
          )}
          <h3 className="settingsGroup">Guests</h3>
          {invite && (
            <button type="button" className="zoneRow" onClick={invite}>
              <QrCode size={18} /> Invite guests
              <ChevronRight size={18} />
            </button>
          )}
          {room.mode === "cards" && (
            <button
              type="button"
              className="zoneRow"
              role="switch"
              aria-checked={!!room.guestScans}
              disabled={waiting}
              onClick={() => send("guest-scans", { enabled: !room.guestScans })}
            >
              <ScanLine size={18} /> Guest scans
              <span className={"toggle " + (room.guestScans ? "on" : "")} />
            </button>
          )}
          {room.mode === "party" && (
            <>
              <button
                className="zoneRow"
                role="switch"
                aria-checked={room.open}
                disabled={!room.zone || waiting}
                onClick={() => send("open", { open: !room.open })}
              >
                <Headphones size={18} />
                Guest requests
                <span className={"toggle " + (room.open ? "on" : "")} />
              </button>
              {!!room.requests?.length && (
                <div>
                  {confirm ? (
                    <>
                      <p>
                        Clear the request history? The Roon queue stays intact.
                      </p>
                      <div className="actions">
                        <button className="soft" onClick={() => send("clear")}>
                          Clear history
                        </button>
                        <button
                          className="textBtn"
                          onClick={() => setConfirm(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      className="textBtn"
                      onClick={() => setConfirm(true)}
                    >
                      Clear request history
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <h3 className="settingsGroup">Library</h3>
          {recordings && (
            <button className="zoneRow" type="button" onClick={recordings}>
              <Library size={18} />
              Card library
              <ChevronRight size={18} />
            </button>
          )}
          {!room.onDevice && (
            <>
              <a
                className="zoneRow libraryLink"
                href="/?admin=1&panel=matches&selection=1"
              >
                <Library size={18} />
                Songs for this game
                <ChevronRight size={18} />
              </a>
              <a
                className="zoneRow libraryLink"
                href="/?admin=1&panel=matches&playlists=1"
              >
                <ListMusic size={18} />
                Roon playlists
                <ChevronRight size={18} />
              </a>
            </>
          )}
          <button
            type="button"
            className="zoneRow"
            disabled={waiting}
            onClick={() => setManaging(true)}
          >
            <Link2 size={18} /> Saved mappings
            <span className="count">{room.mappingCount || 0}</span>
            <ChevronRight size={18} />
          </button>
          {room.mode === "cards" && (
            <p>
              {room.online
                ? "Online card lookup is on. Saved cards use local metadata."
                : "Offline lookup uses your saved card links."}
            </p>
          )}
          <h3 className="settingsGroup">Host access</h3>
          <button
            type="button"
            className="zoneRow"
            disabled={waiting}
            onClick={() => setChangingPin(true)}
          >
            <KeyRound size={18} /> Change PIN <ChevronRight size={18} />
          </button>
          <button
            className="soft"
            disabled={waiting}
            onClick={() => send("lock", {}, true)}
          >
            <Lock size={16} />
            Switch to guest view
          </button>
        </div>
      )}
      <ErrorNote text={error} />
    </Modal>
  );
}

function cardLabel({ key, reference }: Mapping) {
  if (reference) return cardName(reference);
  const parts = key.split("/");
  if (parts.length === 1) return key;
  const number = parts.pop();
  return "Card " + number + " · " + parts.join(" / ").toUpperCase();
}

function Mappings({
  room,
  back,
  close,
}: {
  room: Room;
  back: () => void;
  close: () => void;
}) {
  const [mappings, setMappings] = useState<Mapping[]>();
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Mapping>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api<{ mappings: Mapping[] }>("mappings").then(
      (data) => {
        if (active) setMappings(data.mappings);
      },
      (e) => {
        if (active) setError(message(e));
      },
    );
    return () => {
      active = false;
    };
  }, [room.mappingVersion, refresh]);
  if (editing)
    return (
      <Request
        demo={room.demo}
        mapping={editing}
        close={() => setEditing(undefined)}
        notify={(s) => {
          setFilter("");
          setNotice(s);
          setRefresh((r) => r + 1);
        }}
      />
    );
  const visible = mappings?.filter((m) =>
    [m.key, cardLabel(m), m.title, m.artist].some((text) =>
      text.toLowerCase().includes(filter.trim().toLowerCase()),
    ),
  );
  return (
    <Modal heading="Saved mappings" close={close} focusInput={false}>
      <AuditionBar />
      <p>Tap the title to edit a saved link.</p>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {error ? (
        <>
          <ErrorNote text={error} />
          <button className="textBtn" onClick={() => setRefresh((r) => r + 1)}>
            Try again
          </button>
        </>
      ) : !mappings ? (
        <p>Loading mappings…</p>
      ) : !mappings.length ? (
        <p className="note">
          No saved links yet. When a player matches a card by hand, it will
          appear here.
        </p>
      ) : (
        <>
          <div className="searchbox">
            <Search size={20} />
            <input
              type="search"
              aria-label="Filter card mappings"
              placeholder="Card number, title or artist"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {!visible?.length && <p>No saved songs match your search.</p>}
          {visible?.map((m) => (
            <div key={m.key} className="withSample">
              <button
                className="song result mapping"
                onClick={() => {
                  setNotice("");
                  setEditing(m);
                }}
              >
                <span className="track">
                  <strong>{m.title}</strong>
                  <span>{m.artist}</span>
                  <small>{cardLabel(m)}</small>
                </span>
                <Pencil size={18} />
              </button>
              <Listen
                label={cardLabel(m) + " link"}
                track={m}
                choice={{ mapping: m.key, previous: m }}
              />
            </div>
          ))}
        </>
      )}
      <button className="textBtn" onClick={back}>
        Back to Host settings
      </button>
    </Modal>
  );
}

export function Invite({
  demo,
  cards,
  device,
}: {
  demo: boolean;
  cards?: boolean;
  device?: ListeningDevice;
}) {
  const url =
    location.origin +
    "/?guest" +
    (device?.id ? "#join=" + device.id + "." + device.invite : "");
  const screen = url.replace("/?guest", "/?tv=1");
  const [tvLink, setTvLink] = useState(false);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setManual(true);
    }
  }
  return (
    <div className="inviteBody">
      <div className="qr">
        <QRCodeSVG
          value={url}
          size={146}
          level="M"
          fgColor="#191918"
          title="Guest invitation"
        />
      </div>
      <div>
        <h2>Join the party</h2>
        <p>
          {device?.id
            ? "Open this private link on Wi-Fi or your private network. Only the host’s device plays audio."
            : demo
              ? "Preview the guest view in a private window."
              : cards
                ? "Join on the same Wi-Fi to scan cards and guess the music."
                : "Scan on the same Wi-Fi to request a song."}
        </p>
        <button className="copy" onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? "Link copied" : "Copy invite link"}
        </button>
        {manual && (
          <input
            aria-label="Invite link"
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
          />
        )}
        {cards && (
          <div className="screenInvite">
            <a target="_blank" rel="noopener noreferrer" href={screen}>
              Open TV scoreboard ↗
            </a>
            <button className="textBtn" onClick={() => setTvLink(!tvLink)}>
              {tvLink ? "Hide TV link" : "Show TV link"}
            </button>
            {tvLink && (
              <input
                readOnly
                aria-label="TV link"
                value={screen}
                onFocus={(e) => e.target.select()}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function Request({
  code,
  round,
  choices,
  onSearch,
  linked,
  mapping,
  close,
  notify,
  demo,
}: {
  code?: string;
  round?: string;
  choices?: Choices;
  onSearch?: (choices: Choices) => void;
  linked?: (round: string) => void;
  mapping?: Mapping;
  close: () => void;
  notify: (s: string) => void;
  demo: boolean;
}) {
  const [query, setQuery] = useState(choices?.query ?? mapping?.query ?? "");
  const [name, setName] = useState(
    () => localStorage.getItem("spinroom-name") || "",
  );
  const [results, setResults] = useState<Result[] | undefined>(
    choices?.query ? choices.results : undefined,
  );
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function remove() {
    if (waiting || !mapping) return;
    setWaiting("remove");
    setError("");
    try {
      await api("unlink", { mapping: mapping.key, previous: mapping });
      notify("Mapping removed. The next scan will try automatic lookup.");
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting("");
    }
  }
  async function search() {
    if (waiting) return;
    setWaiting("search");
    setError("");
    setResults(undefined);
    try {
      const data = await api<{ results: Result[] }>("search", {
        query,
        code,
        round,
        mapping: mapping?.key,
      });
      setResults(data.results);
      onSearch?.({ query, results: data.results });
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting("");
    }
  }
  async function pick(track: Result) {
    if (waiting) return;
    setWaiting(track.token);
    setError("");
    try {
      if (mapping) {
        await api("remap", {
          mapping: mapping.key,
          token: track.token,
          previous: mapping,
        });
        notify("Saved " + track.title + " for " + cardLabel(mapping) + ".");
      } else if (code) {
        const result = await api<{ round: string; saved?: boolean }>("link", {
          code,
          round,
          token: track.token,
        });
        linked?.(result.round);
        notify(
          result.saved === false
            ? "Song sent to Roon. Couldn’t save the card link."
            : "Card linked and sent to Roon",
        );
      } else {
        localStorage.setItem("spinroom-name", name);
        await api("queue", { token: track.token, name });
        notify("Added to the Roon queue");
      }
      close();
    } catch (e) {
      setError(message(e));
      setResults(undefined);
    } finally {
      setWaiting("");
    }
  }
  return (
    <Modal
      close={close}
      heading={
        mapping ? "Remap card" : code ? "Link this card" : "Request a song"
      }
      focusInput={!results?.length && !mapping}
    >
      {mapping && (
        <>
          <AuditionBar />
          <div className="withSample">
            <div className="note mappingDetails">
              <small>{cardLabel(mapping)}</small>
              <strong>{mapping.title}</strong>
              <span>{mapping.artist}</span>
            </div>
            <Listen
              label="saved mapping"
              track={mapping}
              choice={{ mapping: mapping.key, previous: mapping }}
              disabled={!!waiting}
            />
          </div>
          <p>
            Play to check a recording. Tap a result to save the replacement.
          </p>
        </>
      )}
      {code && (
        <p>
          {choices?.results.length
            ? "Choose the song below or refine the search."
            : choices && !choices.query
              ? "No song details found. Search for the title or artist on the card."
              : "Search for the song on the card."}{" "}
          Choosing a song plays it now and saves the link.
        </p>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <div className="searchbox">
          <Search size={20} />
          <input
            required
            minLength={2}
            maxLength={120}
            placeholder="Song title or artist"
            aria-label="Song title or artist"
            value={query}
            disabled={!!waiting}
            onChange={(e) => {
              setQuery(e.target.value);
              setResults(undefined);
            }}
          />
          <button
            aria-label="Search Roon"
            className="square"
            disabled={!!waiting || query.trim().length < 2}
          >
            {waiting === "search" ? (
              <LoaderCircle className="loading" />
            ) : (
              <ArrowRight />
            )}
          </button>
        </div>
        {!code && !mapping && (
          <label>
            Your name <small>(optional)</small>
            <input
              maxLength={24}
              placeholder="Guest"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
      </form>
      <ErrorNote text={error} />
      {!results && !error && !waiting && !mapping && !code && (
        <p>
          {demo
            ? "Try Daft Punk, M83 or ABBA in the demo."
            : "Press the arrow to search Roon."}
        </p>
      )}
      {results?.length === 0 ? (
        <p>No matches. Try a shorter title or artist name.</p>
      ) : (
        results?.map((t, i) => (
          <div key={t.token} className={mapping ? "withSample" : "plainResult"}>
            <button
              className="song result"
              disabled={!!waiting}
              onClick={() => pick(t)}
            >
              <Sleeve seed={t.title} />
              <span className="track">
                <strong>{t.title}</strong>
                <span>{t.artist}</span>
              </span>
              {waiting === t.token ? (
                <LoaderCircle className="loading" />
              ) : mapping ? (
                <span>Save</span>
              ) : code ? (
                <Music2 />
              ) : (
                <Plus />
              )}
            </button>
            {mapping && (
              <Listen
                label={"replacement " + (i + 1)}
                track={t}
                choice={{
                  mapping: mapping.key,
                  previous: mapping,
                  token: t.token,
                }}
                disabled={!!waiting}
              />
            )}
          </div>
        ))
      )}
      {mapping &&
        (confirm ? (
          <div className="stack note">
            <p>
              Remove this link? The next scan will try automatic lookup again.
            </p>
            <div className="actions">
              <button disabled={!!waiting} className="soft" onClick={remove}>
                Remove link
              </button>
              <button
                className="textBtn"
                disabled={!!waiting}
                onClick={() => setConfirm(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            className="textBtn"
            disabled={!!waiting}
            onClick={() => setConfirm(true)}
          >
            <Trash2 size={16} />
            Remove mapping
          </button>
        ))}
    </Modal>
  );
}
