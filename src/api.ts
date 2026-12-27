export type Track = {
  title: string;
  artist: string;
  duration?: number;
  position?: number;
  name?: string;
};
export type Result = Track & { token: string };
export type Choices = { query: string; results: Result[] };
export type Mapping = Track & { key: string; query: string };
export type Rules = {
  style: "classic" | "timeline" | "buzz";
  reveal: "private" | "together" | "opponents";
  pass: boolean;
  guard: boolean;
  letters: boolean;
  redraw?: boolean;
  answerSeconds?: number;
  shared?: boolean;
  oneBuzz?: boolean;
  voting?: boolean;
  paper?: boolean;
  challenges?: boolean;
  tokens?: boolean;
  completeOnly?: boolean;
  target: number;
};
export const oneBuzzPerSong = (rules: Rules) =>
  rules.style === "buzz" && (rules.oneBuzz ?? !!rules.shared);
export const initialRules: Rules = {
  style: "classic",
  reveal: "private",
  pass: false,
  guard: false,
  letters: false,
  redraw: true,
  target: 10,
};
export type Answer = Track & { year?: number; verified?: boolean };
export type Gap = { before: number | null; after: number | null };
export type Challenge = {
  phase: "open" | "closed" | "award" | "settled";
  full: boolean;
  seconds: number;
  remainingMs: number;
  teams?: string[];
  claims: { team: string; gap: Gap; index?: number; valid?: boolean }[];
};
export type Board = {
  challenge?: Challenge;
  joker?: boolean;
  canJoker?: boolean;
  songCheck?: "pending" | "incorrect" | "earned" | "full";
  canCheckSong?: boolean;
  gapIndex?: number;
  songNumber?: number;
  timelineYears?: number[];
  phones?: { ready: number; total: number };
  inserted?: Gap & { index: number };
  needsTeam?: boolean;
  watching?: boolean;
  missingStarters?: string[];
  waitingTeams?: string[];
  joined?: string[];
  readyCards?: number;
  completeCards?: number;
  canCorrect?: boolean;
  gapVersion?: number;
  canRelease?: boolean;
  canFlipForAll?: boolean;
  canBuzz?: boolean;
  contest?: {
    phase:
      "answer" | "confirm" | "private" | "check" | "vote" | "tie" | "assign";
    waiting?: string[];
    seconds: number;
    remainingMs: number;
    voted: number;
    total: number;
    yes?: number;
    own?: boolean;
    canVote?: boolean;
    canDecide?: boolean;
    verdictDelayMs?: number;
  };
  mine?: string;
  canJoin: boolean;
  canDeal: boolean;
  canAnswer: boolean;
  canRedraw?: boolean;
  redraws?: number;
  dj?: string;
  nextDj?: string;
  winner?: string;
  scores: {
    team: string;
    count: number;
    tokens?: number;
    cards?: {
      title: string;
      artist?: string;
      year: number | null;
      starter?: boolean;
    }[];
  }[];
  released: boolean;
  handoff?: "ready" | "waiting";
  peek?: boolean;
  tapped?: boolean;
  readiness?: { ready: number; total: number; playing: boolean };
  answer?: Answer;
  letters?: { title?: string; artist?: string };
  gap?: Gap;
  guess?: string;
  result?: "won" | "stolen" | "missed" | "redraw" | "ended" | "void";
  awarded?: string;
  buzz?: string;
  out: string[];
  attempt?: number;
};
export type Game = {
  rules?: Rules;
  teams: string[];
  djs?: string[];
  rotate: boolean;
  duration: number;
  extra: number | null;
};
export type CardTimer = {
  seconds: number;
  extra: number;
  remainingMs: number;
  running: boolean;
  starting: boolean;
  pending: boolean;
  purchases: number;
  canBuy: boolean;
  recovery?: "pause" | "reveal";
  issue: string;
};
export type Room = {
  layout?: "vinyl" | "sleeve";
  canListen?: boolean;
  audition?: Track & { id: string; key: string; starting: boolean };
  auditionBlock?: string;
  auditionIssue?: string;
  onDevice?: boolean;
  demo: boolean;
  host: boolean;
  open: boolean;
  online?: boolean;
  paired: boolean;
  zone: string;
  id?: string;
  zones?: { id: string; name: string }[];
  state: string;
  mode: "party" | "cards";
  canNext?: boolean;
  now?: Track;
  upNext?: Track[];
  requests?: Track[];
  played?: boolean;
  playing?: boolean;
  active?: boolean;
  busy?: boolean;
  guestScans?: boolean;
  round?: string;
  game?: Game;
  gameDefaults?: Partial<Record<Rules["style"], Omit<Game, "teams" | "djs">>>;
  board?: Board;
  team?: string;
  nextTeam?: string;
  overrideTeam?: string;
  overrideDj?: string;
  lastDj?: string;
  timer?: CardTimer;
  profile?: string;
  defaultProfile?: string;
  mappingCount?: number;
  mappingVersion?: number;
};
// Remote requests always use their own path, even after the socket dies.
// Only an explicit navigation out of this tab can select the home room.
let prefix = "/api/";
export function enterDevice(id: string) {
  if (!/^[a-f0-9]{48}$/.test(id)) throw Error("Invalid device invitation.");
  prefix = "/api/remote/" + id + "/";
}
export const tv = new URLSearchParams(location.search).has("tv");
export const eventsPath = () =>
  prefix +
  "events" +
  (tv
    ? "?tv=1"
    : new URLSearchParams(location.search).get("panel") === "matches"
      ? "?library=1"
      : "");
export async function api<T = unknown>(
  command: string,
  data: object = {},
): Promise<T> {
  const response = await fetch(
    (command === "listen" ? "/api/" : prefix) + command,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Spinroom": "1" },
      body: JSON.stringify(data),
    },
  );
  const result = await response.json();
  if (response.status === 410) throw new SessionEnded(result.error);
  if (!response.ok)
    throw Error(result.error || "Could not complete the request.");
  return result;
}
export class SessionEnded extends Error {}
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Please try again.";
export function clock(seconds = 0) {
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}
