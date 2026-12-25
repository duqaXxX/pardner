/**
 * The names the app's link shows (names design 3): what a body that does not open does to them, which no
 * call of the link shows, since the person's name it would tell again is the one already shown.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppNames } from "../../src/protocol/app-names.ts";
import { Boxes } from "../../src/protocol/app-outbox.ts";
import { KIND_PERSON_NAME } from "../../src/protocol/kinds.ts";
import type { MessageHeader } from "../../src/protocol/messages.ts";
import { encodePersonProfile } from "../../src/protocol/profile.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";

test("a person's name body that does not open adds no touch of its own", () => {
  const space = fill(7);
  const names = new AppNames({
    platform,
    person: fill(1),
    self: fill(2),
    state: () => "reading",
    outbox: { boxes: new Boxes(), failed: false, put: () => {}, setNames: () => {} },
    reading: { channel: () => undefined, channels: () => [], devices: [], space: () => space },
    ownName: undefined,
    typedName: undefined,
  });
  const header = {
    kind: KIND_PERSON_NAME,
    channel: space,
    sender: fill(2),
    name: fill(1, 16),
    blobs: [],
  } as unknown as MessageHeader;
  names.take(1, header, encodePersonProfile({ base: null, name: "Alice", icon: null, rest: {} }));
  assert.deepEqual(names.told(), [
    {
      do: "names",
      names: [{ kind: KIND_PERSON_NAME, target: fill(1), name: "Alice", icon: null }],
    },
  ]);
  // Another incarnation empties the fold, so a touch added by the body below would show: it would tell no name.
  names.rewind();
  names.take(1, header, undefined);
  assert.deepEqual(names.told(), [], "a touch here would tell no name from the empty fold");
});
