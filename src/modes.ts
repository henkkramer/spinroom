import type { Answer, Rules, Session } from "./api";
export const modes: Record<
  Rules["style"],
  [string, number, number, string, string]
> = {
  classic: [
    "Classic",
    0,
    16,
    "Guess at your own pace.",
    "Flip the record to check the artist and title. Play solo or take turns.",
  ],
  timeline: [
    "Timeline",
    1,
    16,
    "Place songs in year order.",
    "Choose a gap on your row. Equal years fit either side. Play together or race to the finish.",
  ],
  buzz: [
    "Buzzer",
    2,
    16,
    "Be first to name the song.",
    "Buzz to stop the music, say the answer and check it before awarding the point.",
  ],
  close: [
    "Close Call",
    2,
    8,
    "Risk a year or play it safe.",
    "Earn 1 within five years, 2 within two or 4 for exact. Seal one guess per team. In sudden death only tied leaders guess, and the closest year wins.",
  ],
  bluff: [
    "Title Bluff",
    3,
    8,
    "Write a convincing fake title.",
    "After the clip you have 25 seconds to invent a title. Score 2 for spotting the real one and 1 per rival fooled. Six songs. Real hits break ties.",
  ],
  clock: [
    "Beat the Clock",
    0,
    16,
    "Name songs against one shared clock.",
    "Buzz to pause the music and shared clock. Say your answer within 10 seconds, then flip the record to check. Each hit earns a point. Pass once per run.",
  ],
  stack: [
    "Risk the Stack",
    2,
    6,
    "Bank the points or risk another decade.",
    "Name the decade. Bank after any hit or risk the stack for another song. Each hit adds one more point than the last. A miss costs the entire unbanked stack.",
  ],
  sale: [
    "Seconds for Sale",
    2,
    6,
    "Bid for the shortest listen.",
    "A neutral DJ checks private answers. After a 3s tease bid 0, 3, 7 or 12 more seconds. Each correct lowest bidder scores 2. Eight songs. Lowest successful bid breaks ties.",
  ],
  selectors: [
    "Secret Selectors",
    4,
    8,
    "Guess who chose each song.",
    "Each person secretly picks two tracks. Score 1 for identifying the selector or fooling half the others. The selector casts a decoy. Vote on the last four before any owners appear. Correct guesses break ties.",
  ],
};
export const isNew = (s: Rules["style"]) =>
  !["classic", "timeline", "buzz"].includes(s);
export const creditsName = (r: Pick<Rules, "credits">) =>
  r.credits === "title"
    ? "Title"
    : r.credits === "artist"
      ? "Artist"
      : "Artist and title";

export function clockQuestion(session?: Session) {
  if (
    !session?.answerSeconds ||
    !["speaking", "confirm"].includes(session.phase)
  )
    return;
  return {
    phase: session.phase === "speaking" ? "answer" : "confirm",
    remainingMs: session.remainingMs ?? 0,
    seconds: session.answerSeconds,
    own: true,
  };
}
export function clockCredits(rules: Rules | undefined, song: Answer) {
  const single =
    rules?.style === "clock" &&
    (rules.credits === "artist" || rules.credits === "title");
  return {
    single,
    primary: single && rules.credits === "artist" ? song.artist : song.title,
    secondary: single && rules.credits === "artist" ? song.title : song.artist,
    year:
      rules?.style === "clock" || rules?.style === "classic"
        ? undefined
        : song.year,
  };
}
