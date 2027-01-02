/**
 * The keeper (device pairing design 3.11, security design 5.7): the epochs a device owes after it
 * reads its person's logs. The reading is real, on the frames of `reading-world.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { starts } from "../../src/protocol/keeper.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { Reading, type Who } from "../../src/protocol/reading.ts";
import { keyed } from "../relay/world.ts";
import { play, type Scene, scene } from "./reading-world.ts";

/** The reading of `who` (the scene's bot by default) at rest on the scene's wire. */
function readOf(s: Scene, who: Who = s.who): Reading {
  const r = new Reading(who);
  play(r, [s.wire.served(), ...s.wire.read()]);
  assert.equal(r.state, "rest");
  return r;
}

test("the keeper starts the epoch of a closed channel, and none when the channel is open", () => {
  const s = scene();
  s.epoch();
  assert.deepEqual(starts(readOf(s)), []);
  // A device added within a generation closes nothing: a removal brings a new one, and that does.
  const phone = keyed("app");
  s.entry(s.alice.add(s.log, phone));
  assert.deepEqual(starts(readOf(s)), []);
  s.entry(s.alice.remove(s.log, phone));
  const [start] = starts(readOf(s));
  assert.equal(start?.why, "closed");
  assert.ok(bytesEqual(start?.channel as Bytes, s.channel));
});

test("the keeper starts the first epoch of a channel that has none", () => {
  const s = scene();
  assert.equal(starts(readOf(s))[0]?.why, "no-epoch");
});

test("the keeper names a rollover for the channels the caller marks, and none for the others", () => {
  const s = scene();
  s.epoch();
  assert.deepEqual(starts(readOf(s)), []);
  const [start] = starts(readOf(s), (c) => bytesEqual(c, s.channel));
  assert.equal(start?.why, "rollover");
  assert.deepEqual(
    starts(readOf(s), () => false),
    [],
  );
});
