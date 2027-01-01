/**
 * The names the app's link shows (names design 3): what a body that does not open does to them, which no
 * call of the link shows, since the person's name it would tell again is the one already shown.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppNames } from "../../src/protocol/app-names.ts";
import { Boxes } from "../../src/protocol/app-outbox.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { head } from "../../src/protocol/items.ts";
import type { MessageHeader } from "../../src/protocol/messages.ts";
import {
  encodeName,
  encodePersonProfile,
  readName,
  readPush,
  withNoteKey,
} from "../../src/protocol/profile.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";

test("a person's name body that does not open adds no touch of its own", () => {
  const space = fill(7);
  const names = new AppNames({
    platform,
    person: fill(1),
    self: fill(2),
    state: () => "reading",
    outbox: {
      boxes: new Boxes(undefined, fill(2)),
      failed: false,
      put: () => {},
      setNames: () => {},
    },
    reading: { channel: () => undefined, channels: () => [], devices: [], space: () => space },
    ownName: undefined,
    typedName: undefined,
  });
  const header = {
    ...head("person"),
    channel: space,
    sender: fill(2),
    name: fill(1, 16),
    blobs: [],
  } as unknown as MessageHeader;
  const content = encodePersonProfile({ name: "Alice", icon: null });
  names.take(1, header, { ok: true, value: { content } });
  assert.deepEqual(names.told(), [
    {
      do: "names",
      names: [{ row: "person", target: fill(1), name: "Alice", icon: null }],
    },
  ]);
  // Another incarnation empties the fold, so a touch added by the body below would show: it would tell no name.
  names.rewind();
  names.take(1, header, { ok: false, error: "open-failed" });
  assert.deepEqual(names.told(), [], "a touch here would tell no name from the empty fold");
});

test("a rename of this device keeps its push registration: the pending one first, else the one read back (push design 5)", () => {
  const [space, self] = [fill(7), fill(2)];
  const boxes = new Boxes(undefined, fill(2));
  const names = new AppNames({
    platform,
    person: fill(1),
    self,
    state: () => "reading",
    outbox: {
      boxes,
      failed: false,
      put: () => {},
      setNames: (next) => {
        boxes.names = [...next];
      },
    },
    reading: {
      channel: () => ({ key: fill(1), epochs: [fill(1)] }) as never, // the space, whose first epoch is open
      channels: () => [],
      devices: [],
      space: () => space,
    },
    ownName: undefined,
    typedName: undefined,
  });
  const registration = {
    token: fill(3),
    environment: "production" as const,
    topic: "com.example.phone",
    key: fill(9),
  };
  const rename = (text: string) => {
    assert.ok(typeof names.set("device", undefined, text) !== "string");
    assert.equal(boxes.names.length, 1);
    names.write(); // what the link does at a rest once loaded
    assert.equal(boxes.names[0]?.pushUndecided, undefined, "decided by the write");
    const { content } = boxes.names[0] as { content: string };
    assert.deepEqual(readName("device", content), { ok: true, value: text });
    assert.ok(!content.includes(toHex(registration.key)), "no note key in the entry");
    return readPush(withNoteKey(content, () => registration.key) as string);
  };
  assert.equal(rename("Before"), undefined, "nothing registered, nothing written");
  boxes.names = [];
  const header = {
    ...head("device"),
    channel: space,
    sender: self,
    name: fill(1, 16),
    blobs: [],
  } as unknown as MessageHeader;
  const content = encodeName("device", "Phone", registration);
  names.take(1, header, { ok: true, value: { content } });
  // `set` decides nothing from what is read: its caller may not have read the space yet.
  assert.ok(typeof names.set("device", undefined, "Early") !== "string");
  assert.deepEqual(
    boxes.names.map((n) => [n.pushUndecided, readPush(n.content)]),
    [[true, undefined]],
  );
  boxes.names = [];
  assert.deepEqual(rename("Renamed"), registration, "from the message read back");
  assert.deepEqual(rename("Again"), registration, "from the pending entry");
  // A pending entry with none removes the registration, and a rename over it brings none back.
  boxes.names = [
    { row: "device", content: '{"name":"Off"}', name: fill(4, 16), setup: false },
  ] as unknown as typeof boxes.names;
  assert.equal(rename("Still off"), undefined);
});
