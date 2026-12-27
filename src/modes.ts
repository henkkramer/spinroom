import type { Rules } from "./api";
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
    "Eight songs. Earn 1 within five years, 2 within two or 4 for exact. Double one guess. Ties go to the closest exact-year guess on a new song.",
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
    "Say the answer and tap the record to freeze time. Each correct card scores one. Pass once. Loading and checking are free.",
  ],
  stack: [
    "Risk the Stack",
    2,
    6,
    "Bank the points or risk another decade.",
    "Name the decade. Bank 1, 3 or 6 for a run of one, two or three. A miss loses the stack. Three turns each, then one extra turn for tied teams.",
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
export const creditsName = (r: Rules) =>
  r.credits === "title"
    ? "Title"
    : r.credits === "artist"
      ? "Artist"
      : "Artist and title";
