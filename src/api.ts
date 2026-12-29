export type Track = {
  title: string;
  artist: string;
  duration?: number;
  position?: number;
  name?: string;
};
export type Result = Track & { token: string };
export type Choices = { query: string; results: Result[] };
export const cardName = (r: { deck: string; number: number }) =>
  r.deck + " " + String(r.number).padStart(3, "0");
export type Mapping = Track & {
  key: string;
  query: string;
  reference?: { deck: string; number: number };
};
export type Rules = {
  style:
    | "classic"
    | "timeline"
    | "buzz"
    | "clock"
    | "stack"
    | "sale"
    | "close"
    | "bluff"
    | "selectors";
  clockMode?: "fixed" | "earn";
  minutes?: number;
  bonus?: number;
  credits?: "artist" | "title" | "both";
  clockTeam?: string;
  rounds?: number;
  rotateWord?: boolean;
  seller?: boolean;
  readAloud?: boolean;
  finalCredits?: boolean;
  stackVote?: boolean;
  multiplier?: number;
  uses?: number;
  suddenDeath?: boolean;
  piles?: boolean;
  pileNames?: string[];
  trade?: boolean;
  physical?: boolean;
  coop?: boolean;
  wager?: boolean;
  replay?: boolean;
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
  passes?: string[];
  claims: { team: string; gap: Gap; index?: number; valid?: boolean }[];
};
export type TVScore = {
  rank: number;
  team: string;
  score: number;
  label: string;
  current: boolean;
};
export type Session = {
  charts?: {
    decks: number;
    lists: number;
    today: TVScore[];
    allTime: TVScore[];
  };
  phase: string;
  missing?: string[];
  done: number;
  goal?: number;
  active: string[];
  current?: string;
  canDraw: boolean;
  canVoid: boolean;
  control: boolean;
  choices: string[];
  entries?: { team: string; count: number }[];
  locked?: number;
  total: number;
  remainingMs?: number;
  summary?: string;
  lines?: {
    team?: string;
    title?: string;
    text?: string;
    year?: number;
    margin?: number;
    double?: boolean;
    points?: number;
    distance?: number;
    real?: boolean;
    voters?: string[];
    tally?: { team: string; count: number }[];
    guessers?: string[];
    bonus?: boolean;
  }[];
  disputed?: boolean;
  correctable?: boolean;
  tie?: boolean;
  multiplier?: number;
  balances?: { team: string; left: number }[];
  available?: string[];
  titles?: string[];
  slide?: number;
  titleCount?: number;
  own?: (string | null)[];
  bank?: number;
  answerSeconds?: number;
  verdictDelayMs?: number;
  canSeeScores?: boolean;
  passed?: boolean;
  best?: number | null;
  pace?: number[];
  totalMs?: number;
  stack?: Answer[];
  stackSize?: number;
  atRisk?: number;
  canBank?: boolean;
  creditStep?: boolean;
  roundNumber?: number;
  call?: number;
  sudden?: boolean;
  collapse?: { team: string; points: number };
  success?: { team: string; points: number };
  price?: number;
  extraSeconds?: number;
  saleWinners?: string[];
  group?: string[];
  era?: string;
  sellers?: string[];
  judge?: Answer & { entries: { team: string; text: string }[] };
  submitted?: number;
  finale?: number;
  failedPick?: boolean;
};
type Deal = Answer & { team: string };
export type TableTools = {
  pile?: string;
  lives?: number;
  betCall?: string;
  wager?: boolean;
  canWager?: boolean;
  replay?: boolean;
  liked?: boolean;
  pendingTrade?: string;
  traded?: Deal;
  opening?: {
    rows: Deal[];
    previous?: Deal[];
    waiting: string[];
    first?: string;
  };
  holds?: (Answer & { key: string; note: string })[];
  labels?: [string, string][];
  uncertain?: string;
  canSetAside?: boolean;
  canFix?: boolean;
  hearts?: number;
  queued?: number;
  undo?: {
    team?: string;
    dj?: string;
    next?: string;
    nextDj?: string;
    winner?: string;
    scores: { team: string; count: number; tokens: number }[];
    removed?: Deal;
  };
  receipt?: {
    team: string;
    open?: number;
    close?: number;
    lines: { amount: number; reason: string }[];
  }[];
};
export type Board = {
  session?: Session;
  tools?: TableTools;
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
