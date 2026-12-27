import { check } from "./util.mjs";

export function year(value) {
  check(
    Number.isInteger(value) &&
      value >= 1000 &&
      value <= new Date().getFullYear() + 1,
    "Enter a four-digit year.",
  );
  return value;
}

export function years(rows) {
  return rows
    .map((row) => row.year)
    .filter(Boolean)
    .sort((a, b) => a - b);
}

// Both the player and all challengers place against the same, unchanged row.
// Keep the index as well as the borders. Repeated years can form distinct gaps.
export function placement(rows, body, paper) {
  if (body.index !== undefined) {
    const dates = years(rows);
    const i = body.index;
    check(
      dates.length && Number.isInteger(i) && i >= 0 && i <= dates.length,
      "Choose a gap on the timeline.",
    );
    return {
      gap: { before: dates[i - 1] ?? null, after: dates[i] ?? null },
      index: i,
    };
  }
  check(paper, "Choose one of the displayed gaps.", 409);
  const before = body.before == null ? null : year(body.before);
  const after = body.after == null ? null : year(body.after);
  check(
    (before || after) && (!before || !after || before <= after),
    "Enter one or two bordering years in order.",
  );
  return { gap: { before, after } };
}

export function fits({ before, after }, date) {
  return (
    (before === null || date >= before) && (after === null || date <= after)
  );
}

// A Joker never discloses a gap before the flip. Use the same order as the
// scoreboard, where a newly won card follows any existing equal years.
export function jokerPlacement(rows, date) {
  const dates = years(rows);
  const index = dates.filter((y) => y <= date).length;
  return {
    gap: { before: dates[index - 1] ?? null, after: dates[index] ?? null },
    gapIndex: index,
  };
}

const seconds = 10;
export function openChallenges(room) {
  const { card, clock } = room;
  const challenge = (card.turn.challenge = {
    until: Date.now() + seconds * 1000,
    claims: [],
    passes: [],
  });
  // The timer only wakes connected displays. Every action checks the deadline
  // itself, including when a phone reconnects or a timeout callback runs late.
  function notify() {
    if (room.card !== card || card.turn.result || card.turn.released) return;
    const left = challenge.until - Date.now();
    if (left > 0) challenge.timer = setTimeout(notify, left).unref();
    else room.changed();
  }
  challenge.timer = setTimeout(notify, seconds * 1000).unref();
  void clock.pauseForFlip();
  closeIfDone(room.table);
}

export function isOpen(turn) {
  return (
    !!turn?.challenge &&
    !turn.released &&
    !turn.result &&
    Date.now() < turn.challenge.until
  );
}

function availableTeams(table, user) {
  const { card, game } = table.room;
  const mine = table.team(user);
  // A seated host plays for their own side. A neutral host and a shared
  // scanner can register physical tokens for teams without individual phones.
  const proxy =
    (user.host && (!mine || table.rules.pass)) ||
    (table.rules.pass && user === card.turn.scanner);
  if (table.isWatching(user)) return [];
  return game.teams.filter(
    (team) =>
      team !== card.team &&
      table.canSpend(team) &&
      (proxy || (!table.rules.pass && mine === team)) &&
      !card.turn.challenge.passes.includes(team) &&
      !card.turn.challenge.claims.some((c) => c.team === team),
  );
}

export function reserve(table, user, body) {
  const { turn, team } = table.room.card;
  check(isOpen(turn), "The ten-second challenge window is closed.", 409);
  check(
    availableTeams(table, user).includes(body.team),
    "Only a rival with no token on this card can challenge.",
    403,
  );
  const choice = placement(table.records.get(team), body, table.rules.paper);
  const occupied = [
    { gap: turn.gap, index: turn.gapIndex },
    ...turn.challenge.claims,
  ];
  for (const other of occupied) {
    if (!table.rules.paper) {
      check(
        other.index !== choice.index,
        "That gap is taken. Choose a free gap.",
        409,
      );
    } else {
      // Printed timelines may have unrecorded cards. Allow touching borders,
      // but never two claims on the same space or overlapping intervals.
      const a = choice.gap,
        b = other.gap;
      const same = a.before === b.before && a.after === b.after;
      const separate =
        (a.after !== null && b.before !== null && a.after <= b.before) ||
        (b.after !== null && a.before !== null && b.after <= a.before);
      check(
        !same && separate,
        "Choose a different gap on the printed timeline.",
        409,
      );
    }
  }
  table.tools.cost(body.team, 1, "Challenge");
  turn.challenge.claims.push({ team: body.team, ...choice });
  closeIfDone(table);
}
export function decline(table, user, body) {
  const { turn } = table.room.card ?? {};
  check(
    isOpen(turn) && availableTeams(table, user).includes(body.team),
    "Choose an eligible rival.",
    403,
  );
  turn.challenge.passes.push(body.team);
  closeIfDone(table);
}
function closeIfDone(table) {
  const { turn, team } = table.room.card,
    c = turn.challenge;
  if (
    table.room.game.teams.every(
      (n) =>
        n === team ||
        !table.canSpend(n) ||
        c.passes.includes(n) ||
        c.claims.some((x) => x.team === n),
    ) ||
    (!table.rules.paper && c.claims.length >= table.records.get(team).length)
  ) {
    c.until = Date.now();
    clearTimeout(c.timer);
  }
}

export function winners(turn, date) {
  return turn.challenge?.claims.filter((c) => fits(c.gap, date)) ?? [];
}

export function challengeView(table, user, screen) {
  const { card } = table.room;
  const turn = card?.turn,
    challenge = turn?.challenge;
  if (!challenge || turn.result === "redraw") return;
  const remainingMs = turn.released
    ? 0
    : Math.max(0, challenge.until - Date.now());
  const full =
    table.room.game.teams.every(
      (team) =>
        team === card.team ||
        !table.canSpend(team) ||
        challenge.passes.includes(team) ||
        challenge.claims.some((claim) => claim.team === team),
    ) ||
    (!table.rules.paper &&
      challenge.claims.length >= table.records.get(card.team)?.length);
  const date = turn.released && turn.scoredDate?.year;
  const phase = turn.result
    ? "settled"
    : date
      ? "award"
      : remainingMs
        ? "open"
        : "closed";
  return {
    phase,
    seconds,
    remainingMs,
    full,
    ...(challenge.passes.length ? { passes: challenge.passes } : {}),
    claims: challenge.claims.map((c) => ({
      ...c,
      ...(date ? { valid: fits(c.gap, date) } : {}),
    })),
    ...(!screen && phase === "open" && !full
      ? { teams: availableTeams(table, user) }
      : {}),
  };
}
