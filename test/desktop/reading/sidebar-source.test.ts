/** R's real sidebar source passes the contract the stand-in passes (plan 2.6), over a real store told link events; and what the contract leaves out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sidebarSource } from "../../../app/pages/shared/reading/sidebar-source.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { head } from "../../../src/protocol/items.ts";
import { stillHeld } from "../../support/heap.ts";
import { fakeLink } from "./fake-link.ts";
import { filled, hexOf } from "./fixtures.ts";
import { sidebarContract } from "./sidebar-contract.ts";
import { linkHarness } from "./sidebar-link.ts";

sidebarContract("the store's source", linkHarness);

test("the person's name and picture are the ones the names show, and go with them", () => {
  const link = fakeLink();
  const source = sidebarSource(startReading(link.host, { messages: true, pages: link.host }));
  assert.equal(source.get().personName, undefined);
  assert.equal(source.get().personIcon, undefined);
  const icon = filled(7, 8);
  const person = (name: string | null, picture: Uint8Array | null) =>
    link.reading({
      is: "names",
      value: { names: [{ row: "person", target: filled(5, 32), name, icon: picture }] },
    });
  person("alice", icon);
  const named = source.get();
  assert.equal(named.personName, "alice");
  assert.equal(named.personIcon, icon);
  assert.equal(source.get(), named, "asked again, the same object");
  person(null, null);
  const gone = source.get();
  assert.notEqual(gone, named);
  assert.equal(gone.personName, undefined);
  assert.equal(gone.personIcon, undefined);
});

test("the channels are by id whatever order the model met them in", () => {
  const link = fakeLink();
  const source = sidebarSource(startReading(link.host, { messages: true, pages: link.host }));
  for (const [position, channel] of [9, 1, 5].entries())
    link.reading({
      is: "delivered",
      views: [
        {
          do: "message",
          position,
          channel: filled(channel, 32),
          sender: filled(2, 32),
          name: filled(position, 16),
          time: 1,
          ...head("text"),
          text: "{}",
        },
      ],
    });
  assert.deepEqual(
    source.get().channels.map((entry) => entry.id),
    [hexOf(1, 32), hexOf(5, 32), hexOf(9, 32)],
  );
});

test("a source nobody asks holds nothing of what was read after a reset or a stop()", async () => {
  for (const end of ["reset", "stop"] as const) {
    const link = fakeLink();
    const store = startReading(link.host, { messages: true, pages: link.host });
    const source = sidebarSource(store);
    /** Weak references alone to what the source reads, made in a call of its own so that the test holds none. */
    const read = () => {
      link.reading({
        is: "names",
        value: { names: [{ row: "channel-name", target: filled(1, 32), name: "general" }] },
      });
      const snapshot = store.snapshot();
      assert.equal(source.get().names, snapshot.reading.names);
      return {
        snapshot: new WeakRef(snapshot),
        names: new WeakRef(snapshot.reading.names),
        sidebar: new WeakRef(source.get()),
      };
    };
    const refs = read();
    if (end === "stop") store.stop();
    else link.reading({ is: "reset" });
    assert.deepEqual(await stillHeld(refs), [], end);
    assert.equal(source.get().names.channels.size, 0, end);
  }
});

test("a channel is marked while a thread of it is on its way, and every channel while the start is", () => {
  const link = fakeLink();
  const source = sidebarSource(startReading(link.host, { messages: true, pages: link.host }));
  for (const [position, channel] of [1, 5].entries())
    link.reading({
      is: "delivered",
      views: [
        {
          do: "message",
          position,
          channel: filled(channel, 32),
          sender: filled(2, 32),
          name: filled(channel, 16),
          epoch: filled(3, 32),
          time: 1,
          ...head("text"),
          blobs: [],
          again: false,
          text: JSON.stringify({ markdown: "hi" }),
        },
      ],
    });
  const marked = () => source.get().channels.map((entry) => entry.coming === true);
  assert.deepEqual(marked(), [true, true], "none was told: everything is");
  const coming = (channels: Uint8Array[]) =>
    link.reading({ is: "coming", value: { do: "coming", all: false, channels } as never });
  coming([filled(5, 32)]);
  assert.deepEqual(marked(), [false, true]);
  const before = source.get().channels;
  coming([filled(5, 32)]);
  assert.equal(source.get().channels, before, "told again, nothing changes");
  link.reading({ is: "unreached" });
  assert.deepEqual(marked(), [false, false], "no read ends: what is held is all there is to say");
});
