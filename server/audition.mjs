import { randomUUID } from "node:crypto";
import {
  displayTrack,
  lineup,
  sameRecording,
  searchTerms,
  words,
} from "./cards.mjs";
import { check } from "./util.mjs";

const busy = ({ state }) => ["playing", "loading", "buffering"].includes(state);

// Match review owns no game state. Only the host sees the recording and
// only a confirmed item in the original output can be paused or resumed.
export class Audition {
  constructor(room) {
    this.room = room;
  }
  blocked(status) {
    const room = this.room;
    if (room.deviceRoom)
      return "Open Card library on the listening device to play a match.";
    if (!status.paired || !status.zone)
      return "Choose a connected Roon zone in Host settings.";
    if (
      room.scanning ||
      room.table.live ||
      room.clock?.pauseRequested ||
      room.clock?.pending
    )
      return "Finish the current turn before playing a match.";
    return "";
  }
  clear() {
    clearTimeout(this.timeout);
    this.current = undefined;
    this.issue = undefined;
  }
  matches(status) {
    const a = this.current;
    return (
      a &&
      status.zone &&
      status.outputKey === a.outputKey &&
      (a.itemId == null || a.itemId === status.itemId) &&
      sameRecording(a, status.now, status.imageKey)
    );
  }
  sync() {
    const a = this.current;
    if (!a) return;
    const status = this.room.player.status();
    if (!status.paired || !status.zone || a.outputKey !== status.outputKey)
      return this.clear();
    if (this.matches(status) && ["playing", "paused"].includes(status.state)) {
      if (!a.confirmed && status.state === "playing") {
        a.itemId = status.itemId;
        a.confirmed = true;
        clearTimeout(this.timeout);
      }
    } else if (a.confirmed) this.clear();
  }
  view(status) {
    const a = this.current;
    return {
      auditionBlock: this.blocked(status) || undefined,
      auditionIssue: this.issue,
      audition:
        a && (!a.confirmed || this.matches(status))
          ? {
              id: a.id,
              key: a.key,
              title: a.title,
              artist: a.artist,
              starting: !a.confirmed,
            }
          : undefined,
    };
  }
  async play(user, body) {
    const room = this.room;
    const { player, library } = room;
    const first = player.status();
    const guard = () => {
      player.ensureReady?.();
      const status = player.status();
      const reason = this.blocked(status);
      check(!reason, reason, 409);
      check(user.host, "Unlock host controls first.", 403);
      check(
        body.zone &&
          body.zone === room.settings.id &&
          status.outputKey === first.outputKey,
        "The playback device changed. Check the output and try again.",
        409,
      );
      check(
        !busy(status) ||
          (this.current?.confirmed && this.matches(status)) ||
          (body.replace === true &&
            first.itemId === status.itemId &&
            first.now?.title === status.now?.title),
        "The device is already playing. Check it before replacing the music.",
        409,
      );
      if (body.mapping !== undefined) room.checkMapping(body);
      else library.reviewed(body);
    };
    guard();
    const key = body.mapping ?? body.key;
    const expected =
      body.mapping !== undefined
        ? body.token
          ? room.take(user, body.token, "edit:" + key, false)
          : room.mapping(key)
        : library.recording(room, user, body, false);
    // Keep the original result list usable for approval and comparison.
    // Roon item keys belong to a single Browse session and cannot be persisted.
    const candidates = expected.playlist
      ? [await player.playlistTrack(expected, room.profile)]
      : await player.search(searchTerms(expected), "audition", room.profile);
    const artwork = expected.artwork || expected.imageKey;
    const track =
      candidates.find(
        (t) =>
          t.title === expected.title &&
          t.artist === expected.artist &&
          (!artwork || t.imageKey === artwork),
      ) ??
      candidates.find(
        (t) =>
          t.artist &&
          words(t.title) === words(expected.title) &&
          lineup(t.artist) === lineup(expected.artist) &&
          (!artwork || t.imageKey === artwork),
      );
    check(
      track,
      "This recording is no longer available. Search Roon again.",
      409,
    );
    guard();
    await player.select(track, "now", true, guard);
    this.clear();
    const id = randomUUID();
    this.current = {
      id,
      key,
      outputKey: first.outputKey,
      title: track.title,
      artist: displayTrack(expected, room.cards.source(key)).artist,
      credits: track.artist,
      fromPlaylist: Boolean(expected?.playlist),
      imageKey: track.imageKey,
    };
    this.timeout = setTimeout(() => {
      if (this.current?.id !== id || this.current.confirmed) return;
      this.clear();
      this.issue =
        "Roon did not confirm the recording. Check the active device.";
      room.changed();
    }, 15000).unref();
    this.sync();
    room.changed();
    return { ok: true, id };
  }
  async control({ id, action }) {
    const room = this.room;
    const status = room.player.status();
    const reason = this.blocked(status);
    check(!reason, reason, 409);
    check(
      this.current?.confirmed && this.current.id === id && this.matches(status),
      "This recording is no longer active.",
      409,
    );
    check(
      (action === "pause" && status.state === "playing") ||
        (action === "play" && status.state === "paused"),
      "Playback changed. Check the active device.",
      409,
    );
    await room.player.control(action);
    return { ok: true };
  }
}
