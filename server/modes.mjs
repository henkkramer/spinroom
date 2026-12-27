import { check, plain } from "./util.mjs";

export const limits = {
  close: [2, 8],
  bluff: [3, 8],
  clock: [0, 16],
  sale: [2, 6],
  stack: [2, 6],
  selectors: [4, 8],
};
export const special = (style) => Object.hasOwn(limits, style);
export const dated = (style) => ["timeline", "stack", "close"].includes(style);

function choice(value, list) {
  check(
    value === undefined || list.includes(value),
    "Check the selected game rules.",
  );
  return value ?? list[0];
}
function flag(v) {
  return choice(v, [false, true]);
}

export function extendedRules(game, rules) {
  const { style } = rules,
    count = game.teams.length;
  if (special(style)) {
    const [min, max] = limits[style];
    check(
      count >= min && count <= max,
      "Choose " + min + "–" + max + " teams or players.",
    );
    const shared = flag(rules.shared);
    const base = {
      style,
      guard: true,
      reveal: "together",
      pass: false,
      target: 10,
      redraw: false,
      letters: false,
      completeOnly: flag(rules.completeOnly),
      shared,
    };
    if (style === "clock") {
      const rotateWord = flag(rules.rotateWord);
      check(!rotateWord || count > 1, "Add the people taking turns to speak.");
      return {
        ...base,
        clockMode: choice(rules.clockMode, ["fixed", "earn"]),
        minutes: choice(rules.minutes, [1, 3, 5]),
        bonus: choice(rules.bonus, [3, 1, 5]),
        credits: choice(rules.credits, ["both", "title", "artist"]),
        clockTeam: plain(rules.clockTeam, 48),
        rotateWord,
      };
    }
    if (style === "stack") {
      const rounds = rules.rounds ?? 3;
      check(
        Number.isInteger(rounds) &&
          rounds > 0 &&
          Number.isSafeInteger(rounds * count),
        "Choose a whole number of rounds, at least one.",
      );
      return { ...base, rounds, finalCredits: flag(rules.finalCredits) };
    }
    if (style === "sale") return { ...base, seller: flag(rules.seller) };
    if (style === "bluff") return { ...base, readAloud: flag(rules.readAloud) };
    return base;
  }
  const opts = {};
  if (style === "timeline") {
    for (const k of ["trade", "physical", "wager", "coop", "piles"])
      if (flag(rules[k])) opts[k] = true;
    check(
      !(opts.trade || opts.wager || opts.physical) || rules.tokens,
      "Enable team tokens first.",
    );
    check(
      !opts.coop ||
        (!rules.paper &&
          !rules.challenges &&
          !opts.piles &&
          !rules.tokens &&
          rules.reveal !== "opponents"),
      "Co-op uses one digital row, without challenges, piles or tokens.",
    );
    if (opts.coop) {
      game.rotate = true;
      rules.target = 10;
    }
    if (opts.piles) {
      check(
        !rules.paper &&
          Array.isArray(rules.pileNames) &&
          rules.pileNames.length === count,
        "Assign a pile to every team.",
      );
      opts.pileNames = rules.pileNames.map((x) => plain(x, 32));
      check(opts.pileNames.every(Boolean), "Name every pile.");
    }
  }
  if (flag(rules.replay)) opts.replay = true;
  return opts;
}
