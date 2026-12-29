import { extendedRules, special } from "./modes.mjs";
import { check, plain } from "./util.mjs";
import { sameRecording, words } from "./cards.mjs";

// Zero means the whole song. Null extra time follows the initial interval.
const intervals = [5, 10, 15, 20, 30, 45, 60, 0];
const defaults = { teams: [], rotate: true, duration: 30, extra: null };

function roster(values, role) {
  check(Array.isArray(values) && values.length <= 16, `Add up to 16 ${role}s.`);
  const names = values.map((name) => plain(name));
  check(
    names.every((name) => name && name.length <= 24),
    `Use 1–24 characters per ${role}.`,
  );
  check(
    new Set(names.map((s) => s.normalize().toLowerCase())).size ===
      names.length,
    `Give each ${role} a different name.`,
  );
  return names;
}

export function gameSettings({ teams, djs, rotate, duration, extra, rules }) {
  check(
    intervals.includes(duration) &&
      (extra === null || intervals.includes(extra)),
    "Choose a listening interval from the list.",
  );
  check(typeof rotate === "boolean", "Choose how teams take turns.");
  const names = roster(teams, "team");
  const game = { teams: names, rotate, duration, extra };
  if (djs !== undefined) game.djs = roster(djs, "DJ");
  if (rules !== undefined) {
    check(rules && typeof rules === "object", "Choose your game rules.");
    const options = extendedRules(game, rules);
    if (special(rules.style)) return { ...game, rules: options };
    const {
      style,
      reveal,
      target,
      guard,
      pass,
      letters,
      redraw = true,
      answerSeconds = 10,
      shared = false,
      oneBuzz = shared,
      voting = true,
      paper = false,
      challenges = false,
      tokens = false,
      completeOnly = false,
    } = rules;
    check(["classic", "timeline", "buzz"].includes(style), "Choose a game.");
    check(
      ["private", "together", "opponents"].includes(reveal),
      "Choose when to reveal answers.",
    );
    check(
      Number.isInteger(target) && target >= 2 && target <= 50,
      "Choose a target of 2–50.",
    );
    check(
      [
        guard,
        pass,
        letters,
        redraw,
        shared,
        oneBuzz,
        voting,
        paper,
        challenges,
        tokens,
        completeOnly,
      ].every((flag) => typeof flag === "boolean"),
      "Check your game options.",
    );
    if (style === "timeline" || pass)
      check(names.length, "Add at least one team.");
    if (style === "buzz" || reveal === "opponents")
      check(names.length >= 2, "Add at least two teams or players.");
    if (style === "timeline" && challenges) {
      check(names.length >= 2, "Add at least two teams for challenges.");
      check(
        reveal === "together",
        "Keep answers hidden when challenges are enabled.",
      );
    }
    const buzz = style === "buzz";
    if (buzz)
      check(
        [5, 10].includes(answerSeconds),
        "Choose 5 or 10 seconds to answer.",
      );
    check(
      !buzz || (!pass && reveal === "together"),
      "Choose the Buzzer phone setup and a shared reveal.",
    );
    check(
      !pass || reveal !== "opponents",
      "Choose separate phones for opponent answers.",
    );
    game.rules = {
      ...options,
      style,
      reveal,
      target,
      guard: guard || pass || style !== "classic" || reveal !== "private",
      pass,
      letters: letters && !buzz,
      redraw,
      ...(completeOnly ? { completeOnly } : {}),
      ...(buzz
        ? {
            answerSeconds,
            shared,
            voting: !shared && voting,
            // Without an explicit preference, the default follows the phone setup.
            ...(rules.oneBuzz !== undefined ? { oneBuzz } : {}),
          }
        : {}),
      ...(style === "timeline"
        ? {
            paper,
            ...(challenges ? { challenges } : {}),
            ...(tokens ? { tokens } : {}),
          }
        : {}),
    };
  }
  return game;
}

export function nextTeam(settings, current) {
  const { teams, rotate } = settings;
  const i = teams.indexOf(current);
  return i === -1 ? teams[0] : teams[(i + Number(rotate)) % teams.length];
}

// One clock per accepted recording. Only Roon's playing state spends time.
// A single deadline runs on the server even when every phone is asleep.
export class CardClock {
  constructor(room, card, seconds) {
    this.room = room;
    this.card = card;
    this.purchases = 0;
    this.begin(seconds);
  }
  begin(seconds) {
    this.seconds = seconds;
    this.left = seconds * 1000;
    this.since = null;
    this.expired = false;
    this.issue = "";
    this.sync();
  }
  get current() {
    return this.room.card === this.card && !this.closed;
  }
  remaining() {
    return this.since === null
      ? this.left
      : Math.max(0, this.left - (Date.now() - this.since));
  }
  stop() {
    clearTimeout(this.timer);
    this.left = this.remaining();
    this.since = null;
  }
  close({ transportOnly = false } = {}) {
    if (this.current) this.room.activity?.music(false);
    this.stop();
    clearTimeout(this.startup);
    if (!transportOnly) {
      clearTimeout(this.card.turn?.contest?.timer);
      clearTimeout(this.card.turn?.challenge?.timer);
    }
    this.closed = true;
    this.pauseRequested = false;
  }
  matches(status) {
    return (
      this.current &&
      !!status.zone &&
      this.sameOutput(status) &&
      sameRecording(this.card, status.now, status.imageKey)
    );
  }
  sameOutput(status) {
    return (
      this.card.outputKey === status.outputKey &&
      (this.itemId == null ||
        status.itemId == null ||
        this.itemId === status.itemId)
    );
  }
  // A failed confirmation never grants automatic transport control. On an
  // explicit host tap, recheck the original zone and the item at the timeout.
  recovery(status) {
    const seen = this.failedStart;
    if (
      !seen ||
      !this.room.table.buzzGame ||
      this.room.card !== this.card ||
      this.card.turn.result
    )
      return;
    if (
      status.zone &&
      this.sameOutput(status) &&
      seen.outputKey === status.outputKey &&
      status.state === "playing" &&
      seen.itemId === status.itemId &&
      seen.artist === status.now?.artist &&
      seen.imageKey &&
      seen.imageKey === this.card.imageKey &&
      seen.imageKey === status.imageKey &&
      seen.title &&
      seen.title === status.now?.title &&
      words(seen.title) === words(this.card.title)
    )
      return "pause";
    return "reveal";
  }
  sync() {
    if (!this.current || this.room.selecting) return;
    const status = this.room.player.status();
    const matches = this.matches(status);
    this.room.activity?.music(!!matches && status.state === "playing");
    if (
      !status.zone ||
      !this.sameOutput(status) ||
      (this.confirmed && !matches && status.now?.artist)
    ) {
      // Changing the recording invalidates the transport, but the phone
      // that buzzed still needs its independent answer deadline.
      this.close({ transportOnly: true });
      if (this.room.table?.session?.isSale && !this.card.turn?.result)
        this.room.table.session.void();
      this.room.table?.tools?.refund(this.card);
      return;
    }
    if (!matches || status.state !== "playing") {
      this.stop();
      // Play Now can be acknowledged before the zone has replaced the
      // previous item. Never send a pause to that item, even on a quick tap.
      if (matches && status.state === "paused") {
        this.holding = false;
        if (this.confirmed && !this.resuming) this.pauseRequested = false;
        if (this.seconds && !this.left) this.expired = true;
      }
      if (!this.confirmed && !this.startup) {
        this.startup = setTimeout(() => {
          if (!this.current || this.confirmed) return;
          const live = this.room.player.status();
          this.failedStart = {
            outputKey: live.outputKey,
            itemId: live.itemId,
            imageKey: live.imageKey,
            title: live.now?.title,
            artist: live.now?.artist,
          };
          this.close({ transportOnly: true });
          this.room.table?.tools?.refund(this.card);
          this.issue =
            "Roon couldn’t confirm this recording. Check playback in Roon.";
          this.room.changed();
        }, 15000).unref();
      }
      return;
    }
    if (!this.confirmed) {
      this.confirmed = true;
      this.itemId = status.itemId;
      // Use the confirmed performer line for this answer only. Keep the
      // complete playlist credits for transport checks and future draws.
      if (this.card.fromPlaylist) this.card.artist = status.now.artist;
      clearTimeout(this.startup);
      this.issue = "";
    }
    // A pending flip takes priority over starting a timer, even if a
    // timeline placement has already scored while the song was loading.
    if (this.pauseRequested && !this.pending) {
      this.pauseRequested = false;
      this.stop();
      void this.pause().finally(() => {
        if (this.current && this.card.turn?.result) {
          this.close();
          this.room.changed();
        }
      });
      return;
    }
    // Transport events can arrive while a buzzer pause is still in flight.
    // A held or settled turn must never restart the listening deadline.
    if (
      (this.room.table?.session && !this.room.table.session.listening) ||
      this.holding ||
      this.card.turn?.buzz ||
      this.card.turn?.songCheck ||
      this.card.turn?.challenge ||
      this.card.turn?.result
    ) {
      this.stop();
      return;
    }
    if (this.seconds && !this.expired && this.since === null) {
      this.since = Date.now();
      this.timer = setTimeout(() => this.expire(), this.left).unref();
    }
  }
  pauseForFlip() {
    if (
      !this.current ||
      this.room.selecting ||
      this.holding ||
      this.pauseRequested
    )
      return;
    const status = this.room.player.status();
    if (!status.zone || !this.sameOutput(status)) return;
    // Stop the clock at the tap, without waiting for Roon's transport reply.
    this.stop();
    if (!this.confirmed || this.resuming || status.state === "loading") {
      this.pauseRequested = true;
      return;
    }
    if (!this.pending && this.matches(status) && status.state === "playing")
      return this.pause();
  }
  expire() {
    this.overrun = this.since == null ? 0 : Date.now() - this.since - this.left;
    this.stop();
    if (!this.current || this.room.selecting) return;
    const status = this.room.player.status();
    if (!this.matches(status) || status.state !== "playing" || this.left > 0) {
      this.sync();
      this.room.changed();
      return;
    }
    this.expired = true;
    const session = this.room.table?.session;
    if (!this.pending) {
      // A late pause or a seek beyond the bid invalidates this auction.
      // Compare both the server deadline and Roon's latest play position.
      const late = this.overrun || 0,
        requestedAt = Date.now();
      void this.pause().then(() => {
        if (session && session === this.room.table?.session && this.current) {
          if (
            session.isSale &&
            (late + Date.now() - requestedAt > 350 ||
              this.room.player.status().now?.position >
                3 + (session.price || 0) + 1)
          )
            session.broken = true;
          session.expired(this);
        }
      });
    }
  }
  async pause() {
    this.pending = true;
    this.holding = true;
    this.issue = "";
    this.room.changed();
    try {
      await this.room.player.control("pause");
    } catch {
      this.holding = false;
      this.issue =
        "Roon couldn’t pause this card. Check the zone or tap Pause again.";
    } finally {
      this.pending = false;
      if (this.current) this.room.changed();
    }
  }
  snapshot(status) {
    const active = this.matches(status);
    const starting = this.current && !this.confirmed && !this.issue;
    return {
      active,
      timer: {
        seconds: this.seconds,
        extra:
          this.room.game.extra ??
          (this.card.turn?.wager ? this.room.game.duration : this.card.initial),
        remainingMs: this.remaining(),
        running: this.since !== null,
        starting,
        pending: !!(this.pending || this.pauseRequested),
        purchases: this.purchases,
        canBuy:
          active &&
          !this.room.table?.session &&
          (!this.card.turn?.wager || this.card.turn.betCall) &&
          !this.card.turn?.buzz &&
          !this.card.turn?.attempt &&
          !this.card.turn?.songCheck &&
          !this.card.turn?.challenge &&
          this.expired &&
          status.state === "paused" &&
          !this.pending,
        issue: this.issue,
        recovery: this.recovery(status),
      },
    };
  }
  async control(action) {
    const status = this.room.player.status();
    if (
      action === "pause" &&
      !this.pending &&
      this.recovery(status) === "pause"
    )
      return this.pause();
    check(
      this.current && !this.pending,
      "This card has changed. Try again.",
      409,
    );
    if (action === "pause" && !this.confirmed && !this.issue) {
      this.pauseRequested = true;
      this.room.changed();
      this.sync();
      return;
    }
    check(this.matches(status), "That card is no longer playing.", 409);
    if (action === "pause") return this.pause();
    check(
      !this.card.turn?.challenge,
      "Listening ends when the challenge starts.",
      409,
    );
    check(!this.card.turn?.songCheck, "Listening ends at the reveal.", 409);
    check(!this.expired, "Add extra time to continue this card.", 409);
    await this.resume();
  }
  async resume(extra) {
    this.resuming = true;
    this.pending = true;
    this.room.changed();
    try {
      await this.room.player.control("play");
      if (this.current && extra !== undefined) {
        this.purchases++;
        this.begin(extra);
      }
    } catch (error) {
      this.pauseRequested = false;
      throw error;
    } finally {
      this.resuming = false;
      this.pending = false;
      if (this.current) {
        if (this.pauseRequested) this.sync();
        this.room.changed();
      }
    }
  }
  async buy({ round, purchases }) {
    const status = this.room.player.status();
    check(
      round === this.card.round &&
        purchases === this.purchases &&
        !this.room.scanning &&
        this.snapshot(status).timer.canBuy,
      "This listening interval has changed. Check the timer.",
      409,
    );
    const seconds =
      this.room.game.extra ??
      (this.card.turn?.wager ? this.room.game.duration : this.card.initial);
    // Resume the same recording, never search again or restart the track.
    await this.resume(seconds);
  }
}

export const settingsFor = (room) => room.game || defaults;
