import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Disc3,
  KeyRound,
  ListFilter,
  LoaderCircle,
  Pause,
  Search,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { api, message, type Room, type Track, type Result } from "./api";
import { Modal, ErrorNote, ChangePin } from "./dialogs";
import { Mark } from "./art";
import { AnalyticsPage } from "./analytics";
import { Auditions, AuditionBar, Listen } from "./audition";
import {
  AdminNav,
  GameSelection,
  initialPage,
  pageDetails,
  useFlags,
  FlagInbox,
  type AdminPage,
} from "./admin-pages";
import {
  AlbumsPanel,
  PlaylistPanel,
  PlaylistProgress,
  type LibraryJob,
} from "./playlists";
import { PackPanel } from "./packs";
import "./library.css";

const labels = {
  all: "All cards",
  matched: "Matched",
  review: "Needs review",
  missing: "No result",
  error: "Lookup failed",
  unchecked: "Unchecked",
  manual: "Manual",
};
type Filter = keyof typeof labels;
type Recording = Track & { credits?: string };
type DateMatch = {
  year: number;
  source: string;
  verified?: boolean;
  review?: boolean;
  alternatives?: number[];
};
type Card = {
  lists?: string[];
  date?: DateMatch;
  proposed?: DateMatch;
  key: string;
  deck: string;
  number: number;
  version: number;
  status: Exclude<Filter, "all">;
  source?: Track;
  target?: Recording;
  query: string;
  reason?: string;
  suggestions: (Recording & { reason: string })[];
};
type Snapshot = {
  decks: { id: string; name: string; count: number; playlist?: boolean }[];
  version: number;
  full: boolean;
  job: LibraryJob | null;
  rows: Card[];
};
type Choice = Recording & { index?: number; token?: string };
type Notice = { text: string; undo?: Card; error?: boolean };
const cardName = (c: Card) => c.deck + " " + String(c.number).padStart(3, "0");
const tidy = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const pageSize = 20;

function Song({ track, empty }: { track?: Recording; empty?: string }) {
  return track ? (
    <span className="libSong">
      <strong>{track.title}</strong>
      <span>
        {track.artist === track.credits ? "Artist unconfirmed" : track.artist}
      </span>
    </span>
  ) : (
    <span className="libEmpty">{empty}</span>
  );
}
function Credits({ track }: { track: Recording }) {
  if (!track.credits) return null;
  return (
    <details className="libCredits">
      <summary>Roon credits</summary>
      <p>{track.credits}</p>
      <small>
        Roon lists these names together. Check the performers before saving.
      </small>
    </details>
  );
}
function playChoice(card: Card, option?: Choice) {
  return {
    key: card.key,
    version: card.version,
    index: option?.index,
    token: option?.token,
    keep: !option,
  };
}
function MatchRow({
  card,
  showAll,
  open,
  save,
  pending,
}: {
  card: Card;
  showAll: boolean;
  open: () => void;
  save: (index: number) => void;
  pending: boolean;
}) {
  const [index, select] = useState(0);
  const [expanded, expand] = useState(false);
  const [comparing, compare] = useState(false);
  const name = cardName(card);
  const suggestions = card.status === "review" ? card.suggestions : [];
  const selected = suggestions[index];
  const list = suggestions.length > 1 && (expanded || showAll);
  const action = index ? "Override" : "Approve";
  return (
    <article
      aria-label={name}
      className={"libRow" + (selected ? " libReviewRow" : "")}
    >
      <div className="libNumber">
        <small>{card.deck}</small>
        <strong>{String(card.number).padStart(3, "0")}</strong>
      </div>
      <div className="libExpected">
        <small>Expected song</small>
        <Song
          track={card.source}
          empty={
            card.status === "error"
              ? "Details unavailable"
              : "Waiting for lookup"
          }
        />
      </div>
      <div className="libRecording">
        <small>{selected ? "Suggestions" : "Roon recording"}</small>
        {list ? (
          <div
            className="libChoices"
            role="radiogroup"
            aria-label={"Suggestions for " + name}
          >
            {suggestions.map((song, i) => (
              <div
                key={i}
                className={"libOption" + (index === i ? " selected" : "")}
              >
                <div className="withSample">
                  <label>
                    <input
                      type="radio"
                      name={card.key}
                      value={i}
                      aria-label={`Suggestion ${i + 1}, ${song.title}, ${song.artist === song.credits ? "Artist unconfirmed" : song.artist}`}
                      checked={index === i}
                      disabled={pending}
                      onChange={() => select(i)}
                    />
                    <Song track={song} />
                  </label>
                  <Listen
                    label={name + " suggestion " + (i + 1)}
                    choice={playChoice(card, { ...song, index: i })}
                    track={song}
                    disabled={pending}
                  />
                </div>
                {comparing && song.credits && (
                  <small className="libCreditLine">{song.credits}</small>
                )}
              </div>
            ))}
          </div>
        ) : (
          <>
            <div className="withSample">
              <Song
                track={selected || card.target}
                empty={
                  card.status === "unchecked"
                    ? "Not checked"
                    : card.status === "missing"
                      ? "No close result"
                      : "Search manually"
                }
              />
              {(selected || card.target) && (
                <Listen
                  label={
                    name + (selected ? " suggestion " + (index + 1) : " match")
                  }
                  choice={playChoice(
                    card,
                    selected ? { ...selected, index } : undefined,
                  )}
                  track={selected || card.target!}
                  disabled={pending}
                />
              )}
            </div>
            {selected && <Credits track={selected} />}
          </>
        )}
        {suggestions.length > 1 && !showAll && (
          <button
            type="button"
            className="libExpand"
            aria-expanded={list}
            onClick={() => expand(!expanded)}
          >
            {list
              ? "Hide alternatives"
              : suggestions.length === 2
                ? "1 alternative"
                : suggestions.length - 1 + " alternatives"}
            <ChevronDown size={15} />
          </button>
        )}
        {!selected && card.reason && (
          <small className="libReason">{card.reason}</small>
        )}
      </div>
      <div className="libStatus">
        <span className={"libTag " + card.status}>{labels[card.status]}</span>
        {selected && <small className="libReason">{selected.reason}</small>}
        {list && suggestions.some((t) => t.credits) && (
          <button
            type="button"
            className="libCompare"
            aria-expanded={comparing}
            onClick={() => compare(!comparing)}
          >
            {comparing ? "Hide credits" : "Compare credits"}
          </button>
        )}
      </div>
      {selected ? (
        <div className="libRowActions">
          <button
            type="button"
            className={"libSave" + (index ? " override" : "")}
            aria-label={action + " " + name}
            disabled={pending}
            onClick={() => save(index)}
          >
            {pending ? (
              <LoaderCircle className="loading" size={16} />
            ) : (
              <Check size={16} />
            )}
            {action}
          </button>
          <button
            type="button"
            className="libSearch"
            aria-label={"Search Roon for " + name}
            onClick={open}
            disabled={pending}
          >
            <Search size={15} /> Search
          </button>
        </div>
      ) : (
        <button
          className="libEdit"
          aria-label={"Review " + name}
          onClick={open}
          disabled={pending}
        >
          {card.target ? "Override" : "Search"}
          <ChevronRight size={15} />
        </button>
      )}
    </article>
  );
}
function Review({
  card,
  close,
  saved,
}: {
  card: Card;
  close: () => void;
  saved: (s: string) => void;
}) {
  const [query, setQuery] = useState(
    card.query ||
      (card.source
        ? (card.source.artist + " " + card.source.title).slice(0, 120)
        : ""),
  );
  const [results, setResults] = useState<Result[]>();
  const [choice, choose] = useState<Choice>();
  const [artist, setArtist] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const select = (c: Choice) => {
    choose(c);
    setArtist(c.artist === c.credits ? "" : c.artist);
    setRemoving(false);
    setError("");
  };
  function candidate(c: Choice, reason?: string, number = 0) {
    const active =
      c.index !== undefined
        ? choice?.index === c.index
        : choice?.token === c.token;
    return (
      <div key={c.token ?? c.index}>
        <div className="withSample">
          <button
            type="button"
            className="libCandidate"
            disabled={!!busy}
            aria-pressed={active}
            onClick={() => select(c)}
          >
            <span>
              <Song track={c} />
              {reason && <small>{reason}</small>}
            </span>
            {active ? <CircleCheck size={18} /> : <ChevronRight size={18} />}
          </button>
          <Listen
            label={
              c.token
                ? "search result " + (number + 1)
                : "suggestion " + (c.index! + 1)
            }
            choice={playChoice(card, c)}
            track={c}
            disabled={!!busy}
          />
        </div>
        <Credits track={c} />
      </div>
    );
  }
  async function search() {
    if (busy) return;
    setBusy("search");
    setError("");
    setResults(undefined);
    choose(undefined);
    setRemoving(false);
    try {
      const reply = await api<{ results: Result[] }>("search", {
        query,
        libraryKey: card.key,
      });
      setResults(reply.results);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  async function save(remove = false) {
    if (busy) return;
    setBusy("save");
    setError("");
    try {
      await api("match-save", {
        key: card.key,
        version: card.version,
        remove,
        index: choice?.index,
        token: choice?.token,
        keep: choice === card.target && !!choice,
        performer: artist.trim(),
      });
      saved(
        cardName(card) +
          (remove ? " · Manual link removed" : " · Saved for future scans"),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <Modal
      heading={cardName(card)}
      close={close}
      focusInput={card.status === "review"}
    >
      <div className="libReview">
        <AuditionBar />
        <div className="libSource">
          <small>Printed card</small>
          <Song track={card.source} empty="No track details yet" />
        </div>
        {card.target && card.status !== "review" && (
          <div className="libCurrent">
            <small>Current Roon match</small>
            <div className="withSample">
              <Song track={card.target} />
              <Listen
                label="current match"
                choice={playChoice(card)}
                track={card.target}
                disabled={!!busy}
              />
            </div>
            {card.target.credits && card.reason && (
              <small className="libReason">{card.reason}</small>
            )}
            <Credits track={card.target} />
            <button
              type="button"
              className="textBtn"
              disabled={!!busy}
              onClick={() => select(card.target!)}
            >
              Edit performers
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <h3>
            <label htmlFor="findRecording">Search Roon manually</label>
          </h3>
          <div className="searchbox">
            <Search size={18} />
            <input
              id="findRecording"
              type="search"
              autoComplete="off"
              maxLength={120}
              minLength={2}
              placeholder="Title or performer"
              value={query}
              disabled={!!busy}
              onChange={(e) => {
                setQuery(e.target.value);
                setResults(undefined);
                choose(undefined);
                setRemoving(false);
              }}
            />
            <button
              className="square"
              aria-label="Search Roon"
              disabled={!!busy || query.trim().length < 2}
            >
              {busy === "search" ? (
                <LoaderCircle className="loading" />
              ) : (
                <ArrowRight />
              )}
            </button>
          </div>
        </form>
        {results?.length === 0 && (
          <p>No recordings found. Try fewer words or just the title.</p>
        )}
        {results?.map((t, i) => candidate(t, undefined, i))}
        {card.suggestions.length > 0 && !results && busy !== "search" && (
          <div>
            <h3>Closest results</h3>
            {card.suggestions.map((s, index) =>
              candidate({ ...s, index }, s.reason),
            )}
          </div>
        )}
        <ErrorNote text={error} />
        {choice ? (
          <div className="libConfirm">
            <strong>{choice.title}</strong>
            <label>
              Performers shown on the card
              <input
                maxLength={260}
                placeholder="Artist or group"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
              />
            </label>
            {choice.credits && card.source && artist !== card.source.artist && (
              <button
                type="button"
                className="textBtn"
                onClick={() => setArtist(card.source!.artist)}
              >
                Use printed artist
              </button>
            )}
            <button
              className="primary"
              disabled={!!busy || !artist.trim()}
              onClick={() => save()}
            >
              <Check size={18} />
              Save match
            </button>
            <small>Changes the next scan. Music keeps playing.</small>
          </div>
        ) : (
          <small>
            Play any recording to listen. Select its title to edit and save.
          </small>
        )}
        {card.status === "manual" &&
          (removing ? (
            <div className="note">
              <p>Remove the manual link and use automatic matching again?</p>
              <div className="actions">
                <button
                  className="soft"
                  disabled={!!busy}
                  onClick={() => save(true)}
                >
                  Remove link
                </button>
                <button className="textBtn" onClick={() => setRemoving(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              className="textBtn"
              disabled={!!busy}
              onClick={() => {
                choose(undefined);
                setRemoving(true);
              }}
            >
              <Undo2 size={15} />
              Remove manual match
            </button>
          ))}
      </div>
    </Modal>
  );
}

function YearRow({
  row,
  saved,
}: {
  row: Card;
  saved: (msg: string, error?: boolean) => void;
}) {
  const [value, setValue] = useState(String(row.date?.year ?? ""));
  const [busy, setBusy] = useState(false);
  const name = cardName(row),
    verified = row.date?.verified;
  const suggestion = row.proposed || row.date;
  async function submit(remove = false) {
    setBusy(true);
    try {
      await api("year-save", {
        key: row.key,
        version: row.version,
        year: Number(value),
        remove,
      });
      saved(name + (remove ? " · Restored suggestion" : " · Saved " + value));
    } catch (e) {
      saved(message(e), true);
      setBusy(false);
    }
  }
  return (
    <article className="yearRow" aria-label={name}>
      <strong>{name}</strong>
      <Song track={row.source || row.target} empty="No song details yet" />
      <div className="yearMatch">
        <strong>
          {verified
            ? "Approved"
            : row.date?.review
              ? "Needs review"
              : row.date
                ? "Suggested"
                : "Missing"}
        </strong>
        {suggestion && (
          <small>
            {suggestion.source} · {suggestion.year}
          </small>
        )}
        {!!suggestion?.alternatives?.length && (
          <div>
            {suggestion.alternatives.map((n) => (
              <button
                key={n}
                className="textBtn"
                onClick={() => setValue(String(n))}
              >
                Use {n}
              </button>
            ))}
          </div>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          aria-label={"Year for " + name}
          required
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          placeholder="YYYY"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          className="primary"
          disabled={
            busy ||
            value.length !== 4 ||
            !!(verified && Number(value) === row.date?.year)
          }
        >
          {Number(value) === row.date?.year
            ? verified
              ? "Saved"
              : "Approve"
            : "Override"}
        </button>
        {verified && (
          <button
            type="button"
            className="iconBtn"
            aria-label={"Restore suggestion for " + name}
            title="Restore suggestion"
            disabled={busy}
            onClick={() => submit(true)}
          >
            <Undo2 size={16} />
          </button>
        )}
      </form>
    </article>
  );
}

function YearPanel({
  initialQuery = "",
  rows,
  deck,
  reload,
}: {
  initialQuery?: string;
  rows: Card[];
  deck: string;
  reload: () => void;
}) {
  const [query, search] = useState(initialQuery),
    [page, setPage] = useState(0);
  const [filter, setFilter] = useState("All");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const status = (r: Card) =>
    r.date?.verified
      ? "Approved"
      : !r.date
        ? "Missing"
        : r.date.review
          ? "Needs review"
          : "Suggested";
  const labels = ["All", "Needs review", "Missing", "Suggested", "Approved"];
  const chosen = rows.filter(
    (r) =>
      (filter === "All" || status(r) === filter) &&
      (query && query === initialQuery
        ? cardName(r) === initialQuery
        : tidy(query)
            .split(" ")
            .every(
              (q) =>
                tidy(
                  [
                    cardName(r),
                    r.source?.title,
                    r.source?.artist,
                    r.target?.title,
                    r.target?.artist,
                    r.date?.year,
                    r.date?.source,
                  ].join(" "),
                ).includes(q) || String(r.number) === q,
            )),
  );
  const current = Math.min(
      page,
      Math.max(0, Math.ceil(chosen.length / pageSize) - 1),
    ),
    start = current * pageSize;
  async function run() {
    setBusy(true);
    try {
      const { matched, missing } = await api<{
        matched: number;
        missing: number;
      }>("year-match", { deck });
      setNotice(
        matched +
          " suggestions matched · " +
          missing +
          " missing. Approved years kept.",
      );
      reload();
    } catch (e) {
      setNotice(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="libProgress yearProgress">
        <div>
          <h2>
            {rows.filter((r) => r.date).length} of {rows.length} years available
          </h2>
          <p>
            Match by track ID, then by title and performer. Check estimates and
            conflicting dates against the printed card. An approved year always
            wins.
          </p>
          {rows.some((row) => row.date?.source === "Top 2000 (2026)") ? (
            <small>
              Year suggestions include the{" "}
              <a
                href="https://top2000database.wordpress.com/"
                target="_blank"
                rel="noreferrer"
              >
                Top 2000 database
              </a>
              . A single and its album may have different dates.
            </small>
          ) : rows.some((row) =>
              /SongSeeker|Primera|Top 2000/.test(row.date?.source ?? ""),
            ) ? (
            <small>
              Sources include{" "}
              <a
                href="https://github.com/andygruber/songseeker-hitster-playlists/blob/main/hitster-nl.csv"
                target="_blank"
                rel="noreferrer"
              >
                SongSeeker
              </a>
              ,{" "}
              <a
                href="https://github.com/HugooB/top-2000-analysis"
                target="_blank"
                rel="noreferrer"
              >
                Top 2000
              </a>{" "}
              and Primera’s{" "}
              <a
                href="https://www.primera.nl/inspiratie/alle-liedjes-van-hitster-original"
                target="_blank"
                rel="noreferrer"
              >
                Original
              </a>{" "}
              and{" "}
              <a
                href="https://www.primera.nl/inspiratie/alle-liedjes-van-hitster-battle-of-the-generations"
                target="_blank"
                rel="noreferrer"
              >
                Generations
              </a>{" "}
              lists when installed.
            </small>
          ) : (
            <small>
              Changing the last scored card’s year before the next deal also
              rechecks its placement once. Use Packs → Sync to Roon or Playlists
              → Sync playlists to look up missing release dates. A reissue may
              have a later year than the printed card.
            </small>
          )}
        </div>
        <button className="primary" disabled={busy} onClick={run}>
          <Sparkles size={16} />
          {busy ? "Matching…" : "Match years"}
        </button>
      </section>
      {notice && (
        <div className="libNotice" role="status">
          {notice}
        </div>
      )}
      <section className="libTable">
        <div className="libToolbar">
          <div className="libFilters">
            {labels.map((l) => (
              <button
                key={l}
                aria-pressed={l === filter}
                onClick={() => {
                  setFilter(l);
                  setPage(0);
                }}
              >
                {l}{" "}
                <span>
                  {l === "All"
                    ? rows.length
                    : rows.filter((r) => status(r) === l).length}
                </span>
              </button>
            ))}
          </div>
          <div className="libFind">
            <Search size={16} />
            <input
              aria-label="Filter years"
              placeholder="Card, song, year or source"
              type="search"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setPage(0);
              }}
            />
          </div>
        </div>
        {!chosen.length && (
          <p className="libMessage">No years match these filters.</p>
        )}
        {chosen.slice(start, start + pageSize).map((row) => (
          <YearRow
            key={row.key + ":" + row.version}
            row={row}
            saved={(msg) => {
              setNotice(msg);
              reload();
            }}
          />
        ))}
        <div className="libPages">
          <span>
            {chosen.length
              ? start +
                1 +
                "–" +
                Math.min(start + pageSize, chosen.length) +
                " of " +
                chosen.length +
                " cards"
              : "0 cards"}
          </span>
          <button
            className="iconBtn"
            aria-label="Previous page"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="iconBtn"
            aria-label="Next page"
            disabled={start + pageSize >= chosen.length}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </section>
    </>
  );
}

type LibraryProps = { room: Room; back?: () => void };
export function CardLibraryPage(props: LibraryProps) {
  return (
    <Auditions room={props.room}>
      <LibraryContent {...props} />
    </Auditions>
  );
}
function LibraryContent({ room, back }: LibraryProps) {
  function returnToRoom(e: React.MouseEvent<HTMLAnchorElement>) {
    if (back) {
      e.preventDefault();
      back();
    }
  }
  const canView = !!room.canViewAnalytics && room.host && !room.onDevice;
  const [requested, showSection] = useState<AdminPage>(() =>
    room.onDevice ? "recordings" : initialPage(canView),
  );
  const section =
    requested === "analytics" && !canView ? "recordings" : requested;
  const analytics = section === "analytics";
  const years = section === "years",
    playlists = section === "playlists",
    packs = section === "packs",
    albums = section === "albums",
    selection = section === "selection";
  const sources = !years && section !== "recordings";
  const [visitedLists, visitLists] = useState(playlists),
    [visitedPacks, visitPacks] = useState(packs),
    [visitedSelection, visitSelection] = useState(selection);
  const [initialQuery, focusYear] = useState("");
  const review = useFlags(!room.onDevice, room.mappingVersion);
  const [, , , description] = pageDetails(section);
  function go(next: AdminPage) {
    showSection(next);
    if (next === "packs") visitPacks(true);
    if (next === "playlists") visitLists(true);
    if (next === "selection") visitSelection(true);
    if (next === "flags") review.reload();
    focusYear("");
    if (!room.onDevice)
      window.history.replaceState(
        null,
        "",
        "/?admin=1&panel=matches" +
          (next === "recordings" ? "" : "&" + next + "=1"),
      );
    window.scrollTo(0, 0);
  }
  function reviewYears(id: string) {
    setDeck(id);
    go("years");
    setPage(0);
  }
  const [changingPin, setChangingPin] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [deck, setDeck] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [refresh, reload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice>();
  const [pending, setPending] = useState(new Set<string>());
  const [showAll, setShowAll] = useState(true);
  const since = useRef<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<Card>();
  const [scope, setScope] = useState("remaining");
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (analytics || (selection && !since.current && !snapshot)) return;
    let active = true,
      timer: number;
    async function load() {
      let delay = 10000;
      try {
        const data = await api<Snapshot>("library", { since: since.current });
        if (!active) return;
        since.current = data.version;
        if (data.full)
          setDeck((current) =>
            data.decks.some((d) => d.id === current) ? current : "",
          );
        delay = data.job?.running
          ? data.job.scope === "playlists" && !data.job.waiting
            ? 1200
            : 2200
          : 12000;
        const changes = new Map(data.rows.map((row) => [row.key, row]));
        setSnapshot((prev) =>
          !prev || data.full
            ? data
            : { ...data, rows: prev.rows.map((r) => changes.get(r.key) || r) },
        );
        setError("");
      } catch (e) {
        if (active) setError(message(e));
      }
      if (active) timer = window.setTimeout(load, delay);
    }
    load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [refresh, selection, analytics]);
  // Saves update the row immediately. Coalesce room events while the host
  // works down the list and request only changes since the last snapshot.
  useEffect(() => {
    if (since.current === undefined) return;
    const timer = window.setTimeout(() => reload((n) => n + 1), 1500);
    return () => window.clearTimeout(timer);
  }, [room.mappingVersion]);
  async function applyChoice(row: Card, index?: number) {
    if (pending.has(row.key)) return;
    if (index !== undefined && !row.suggestions[index]) return;
    setPending((prev) => new Set(prev).add(row.key));
    try {
      const { row: saved } = await api<{ row: Card }>("match-save", {
        key: row.key,
        version: row.version,
        index,
        remove: index === undefined,
      });
      setSnapshot(
        (prev) =>
          prev && {
            ...prev,
            rows: prev.rows.map((r) =>
              r.key === saved.key && r.version < saved.version ? saved : r,
            ),
          },
      );
      setNotice({
        text:
          cardName(row) +
          (index === undefined
            ? " · Restored"
            : index
              ? " · Overridden"
              : " · Approved"),
        undo: index === undefined ? undefined : saved,
      });
    } catch (e) {
      setNotice({ text: cardName(row) + " · " + message(e), error: true });
      reload((n) => n + 1);
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(row.key);
        return next;
      });
    }
  }
  const job = snapshot?.job;
  async function run() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice(undefined);
    try {
      if (job?.running) await api("match-pause");
      else await api("match-start", { deck, scope });
      reload((n) => n + 1);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const rows = (snapshot?.rows || []).filter(
    (r) => !deck || r.deck === deck || r.lists?.includes(deck),
  );
  const counts = {
    all: rows.length,
    matched: 0,
    manual: 0,
    review: 0,
    error: 0,
    missing: 0,
    unchecked: 0,
  };
  for (const r of rows) counts[r.status]++;
  const ready = counts.matched + counts.manual;
  const eligible =
    scope === "all"
      ? rows.filter((r) => !r.lists && r.status !== "manual").length
      : counts.unchecked +
        counts.error +
        (scope === "retry" ? counts.review + counts.missing : 0);
  const keywords = tidy(query).split(" ").filter(Boolean);
  const selected = rows.filter((r) => {
    if (filter !== "all" && r.status !== filter) return false;
    if (!keywords.length) return true;
    const value = tidy(
      [
        cardName(r),
        r.source?.title,
        r.source?.artist,
        r.target?.title,
        r.target?.artist,
        ...r.suggestions.map((t) => t.title + " " + t.artist),
      ].join(" "),
    );
    return keywords.every((w) =>
      /^\d+$/.test(w)
        ? r.number === Number(w) || value.split(" ").includes(w)
        : value.includes(w),
    );
  });
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(selected.length / pageSize) - 1),
  );
  const start = current * pageSize;
  return (
    <div className="libraryPage">
      <div className="libBar">
        <a className="brand" href="/" onClick={returnToRoom}>
          <Mark /> Spinroom
        </a>
        <span className="libDivider" />
        <span>Host settings</span>
        <button
          className="textBtn libPin"
          aria-label="Change PIN"
          title="Change PIN"
          onClick={() => setChangingPin(true)}
        >
          <KeyRound size={18} /> <span>Change PIN</span>
        </button>
        <a className="soft" href="/" onClick={returnToRoom}>
          <ArrowLeft size={17} />
          Back to room
        </a>
      </div>
      <main>
        <AdminNav
          page={section}
          go={go}
          count={review.flags.length}
          analytics={canView}
          device={room.onDevice}
        />
        <div className="libHeading">
          <div>
            <div className="libKicker">
              <Disc3 size={17} />
              {analytics ? "Owner" : "Card library"}
            </div>
            <h1>{pageDetails(section)[2]}</h1>
            <p>{description}</p>
          </div>
          {!sources && (
            <label>
              Source
              <select
                value={deck}
                onChange={(e) => {
                  setDeck(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All editions</option>
                {snapshot?.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.playlist ? "Roon" : d.id} · {d.name} ({d.count})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {analytics && <AnalyticsPage />}
        {visitedSelection && (
          <div hidden={!selection}>
            <GameSelection
              active={selection}
              refresh={room.mappingVersion}
              empty={
                <div className="packEmpty">
                  <p>Enable a pack or sync a playlist to get started.</p>
                  {!room.onDevice && (
                    <button className="soft" onClick={() => go("packs")}>
                      Choose packs
                    </button>
                  )}
                </div>
              }
            />
          </div>
        )}
        {section === "flags" && (
          <>
            <ErrorNote text={error} />
            <FlagInbox
              review={review}
              rows={snapshot?.rows ?? []}
              open={(key, year) => {
                const row = snapshot?.rows.find((x) => x.key === key);
                if (!row) return;
                if (year) {
                  reviewYears(row.lists?.[0] ?? row.deck);
                  focusYear(cardName(row));
                } else {
                  go("recordings");
                  setDeck("");
                  setFilter("all");
                  setQuery("");
                  setCard(row);
                }
              }}
            />
          </>
        )}
        {albums && (
          <>
            <ErrorNote text={error} />
            <AlbumsPanel
              job={job}
              rows={snapshot?.rows ?? []}
              reload={() => reload((n) => n + 1)}
              review={reviewYears}
            />
          </>
        )}
        {((!years && !sources) || room.audition) && <AuditionBar />}
        {(packs || visitedPacks) && (
          <div hidden={!packs}>
            <ErrorNote text={error} />
            <PackPanel
              rows={snapshot?.rows || []}
              job={job}
              reload={() => {
                since.current = undefined;
                reload((n) => n + 1);
              }}
            />
          </div>
        )}
        {visitedLists && (
          <div hidden={!playlists}>
            <ErrorNote text={error} />
            <PlaylistPanel
              active={playlists}
              rows={snapshot?.rows || []}
              job={job}
              reload={() => {
                since.current = undefined;
                reload((n) => n + 1);
              }}
              review={reviewYears}
            />
          </div>
        )}
        {!analytics &&
          !playlists &&
          !albums &&
          job?.scope === "playlists" &&
          (job.running || job.paused) && (
            <PlaylistProgress
              run={job}
              dated={
                snapshot?.rows.filter((r) => r.lists && r.date).length ?? 0
              }
            />
          )}
        {sources ? null : snapshot && !snapshot.decks.length ? (
          <section className="packEmpty">
            <h2>Which packs do you own?</h2>
            <p>Enable packs or sync Roon playlists to add songs and years.</p>
            {room.onDevice ? (
              <p>Choose packs in the home room.</p>
            ) : (
              <button className="primary" onClick={() => go("packs")}>
                Choose packs
              </button>
            )}
          </section>
        ) : years ? (
          <>
            <ErrorNote text={error} />
            {snapshot ? (
              <YearPanel
                initialQuery={initialQuery}
                rows={rows}
                key={deck}
                deck={deck}
                reload={() => reload((n) => n + 1)}
              />
            ) : (
              <p>Loading card years…</p>
            )}
          </>
        ) : (
          <>
            {snapshot && (
              <>
                <section className="libProgress">
                  <div className="libMeter">
                    <strong>
                      {ready} <span>of {counts.all} cards linked</span>
                    </strong>
                    <div
                      className="libRail"
                      role="progressbar"
                      aria-valuenow={ready}
                      aria-valuemax={counts.all}
                      aria-label="Linked cards"
                    >
                      <span
                        style={{
                          width: (100 * ready) / Math.max(1, counts.all) + "%",
                        }}
                      />
                    </div>
                    <small>
                      {job?.scope === "playlists"
                        ? "Use Playlists to manage Roon sync."
                        : job?.running || job?.paused
                          ? (job.paused ? "Paused" : "Checking") +
                            " · " +
                            (job.deck || "All editions") +
                            " · " +
                            job.done +
                            " / " +
                            job.total +
                            (job.waiting ? " · " + job.waiting : "")
                          : job
                            ? "Check complete · " +
                              job.done +
                              " cards processed"
                            : "Checks run while Roon is idle. Saved choices stay in place."}
                    </small>
                  </div>
                  {!room.onDevice && !deck.startsWith("Roon/") && (
                    <div className="libRun">
                      {!job?.running && (
                        <select
                          aria-label="Which cards to match"
                          value={scope}
                          onChange={(e) => setScope(e.target.value)}
                        >
                          <option value="remaining">
                            Unchecked &amp; failed
                          </option>
                          <option value="retry">All unresolved</option>
                          <option value="all">
                            Recheck automatic matches too
                          </option>
                        </select>
                      )}
                      <button
                        className="primary"
                        disabled={busy || (!job?.running && !eligible)}
                        onClick={run}
                      >
                        {job?.running ? (
                          <Pause size={17} />
                        ) : (
                          <Sparkles size={17} />
                        )}
                        {job?.running
                          ? "Pause matching"
                          : job?.paused &&
                              job.deck === deck &&
                              job.scope === scope
                            ? "Resume matching"
                            : deck
                              ? "Match edition"
                              : "Match all cards"}
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
            <ErrorNote text={error} />
            {notice && (
              <div
                role={notice.error ? "alert" : "status"}
                className="libNotice"
              >
                {!notice.error && <CircleCheck size={17} />}
                <span>{notice.text}</span>
                {notice.undo && (
                  <button
                    className="textBtn"
                    disabled={pending.has(notice.undo.key)}
                    onClick={() => applyChoice(notice.undo!)}
                  >
                    <Undo2 size={15} /> Undo
                  </button>
                )}
                <button
                  aria-label="Dismiss"
                  className="textBtn"
                  onClick={() => setNotice(undefined)}
                >
                  <X size={17} />
                </button>
              </div>
            )}
            <section className="libTable">
              <div className="libToolbar">
                <div className="libFilters">
                  {(Object.keys(labels) as Filter[]).map((status) => (
                    <button
                      key={status}
                      aria-pressed={filter === status}
                      onClick={() => {
                        setFilter(status);
                        setPage(0);
                      }}
                    >
                      {labels[status]} <span>{counts[status]}</span>
                    </button>
                  ))}
                </div>
                <div className="libFind">
                  <Search size={17} />
                  <input
                    aria-label="Filter cards"
                    type="search"
                    placeholder="Number, song or artist"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
              </div>
              {filter === "review" && counts.review > 0 && (
                <label className="libShowAll">
                  <input
                    type="checkbox"
                    checked={showAll}
                    onChange={(e) => setShowAll(e.target.checked)}
                  />
                  Show all suggestions
                </label>
              )}
              <div className="libRow libTitles">
                <span>Card</span>
                <span>Expected song</span>
                <span>
                  {filter === "review" ? "Roon suggestions" : "Roon recording"}
                </span>
                <span>Status</span>
                <span>Action</span>
              </div>
              {!snapshot && !error && (
                <p className="libMessage">Loading card library…</p>
              )}
              {snapshot && !selected.length && (
                <div className="libMessage">
                  <ListFilter />
                  <p>No cards match these filters.</p>
                  <button
                    className="textBtn"
                    onClick={() => {
                      setQuery("");
                      setFilter("all");
                      setPage(0);
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              )}
              {selected.slice(start, start + pageSize).map((r) => (
                <MatchRow
                  key={r.key + ":" + r.version}
                  card={r}
                  showAll={filter === "review" && showAll}
                  pending={pending.has(r.key)}
                  open={() => setCard(r)}
                  save={(index) => applyChoice(r, index)}
                />
              ))}
              <div className="libPages">
                <span>
                  {selected.length
                    ? start +
                      1 +
                      "–" +
                      Math.min(start + pageSize, selected.length) +
                      " of " +
                      selected.length +
                      " cards"
                    : "0 cards"}
                </span>
                <button
                  disabled={!current}
                  aria-label="Previous page"
                  onClick={() => setPage(current - 1)}
                  className="iconBtn"
                >
                  <ChevronLeft size={17} />
                </button>
                <button
                  disabled={start + pageSize >= selected.length}
                  aria-label="Next page"
                  onClick={() => setPage(current + 1)}
                  className="iconBtn"
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            </section>
          </>
        )}
      </main>
      {changingPin && (
        <ChangePin close={() => setChangingPin(false)} demo={room.demo} />
      )}
      {card && (
        <Review
          card={card}
          close={() => setCard(undefined)}
          saved={(s) => {
            setNotice({ text: s });
            setCard(undefined);
            reload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
