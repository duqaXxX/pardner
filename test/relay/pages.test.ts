/**
 * The light read and the `get` of paged history (design 4.1, 4.2, PD 6.7) against the relay's own
 * requests: what a first pass sends as stubs, what a `get` answers, and where it runs in the outbox.
 * A round is held with `hold`, as in `requests.test.ts`, never faked.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { decodeMessage, encodeHeader, sealMessage } from "../../src/protocol/messages.ts";
import { Reading } from "../../src/protocol/reading.ts";
import { DELETION, MESSAGE, name, results, world } from "./deletion-world.ts";
import { type Device, hold, settle } from "./session.ts";
import { platform } from "./support.ts";
import { keyed, sentBy } from "./world.ts";

type Of<T extends Frame["type"]> = Extract<Frame, { type: T }>;
const only = <T extends Frame["type"]>(d: Device, type: T) =>
  d.sent.filter((f): f is Of<T> => f.type === type);
const ask = async (d: Device, request: number, positions: number[]) => {
  d.frame({ type: "get", request, positions: positions.map((position) => ({ position })) });
  await settle();
};
const resultOf = (d: Device, request: number) =>
  results(d).find((r) => r.request === request)?.code;
const reader = async (w: Awaited<ReturnType<typeof world>>) =>
  w.connect().prove(w.alice.first, w.alice);

test("a read-light sends each message of its first pass as a stub, with the id the journal holds and the header as signed, and everything else whole (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const d = await reader(w);
  d.frame({ type: "read-light", from: 0 });
  await settle();
  const placed = w.journal.placed;
  const frames = d.sent.filter((f) => f.type === "stub" || f.type === "item");
  assert.equal(frames.length, placed.length);
  for (const f of frames) {
    const position = (f as { position: number }).position;
    const at = placed.at(position);
    assert.ok(at);
    if (at.kind !== 4) {
      assert.equal(f.type, "item", `position ${position} is not a message`);
      continue;
    }
    assert.equal(f.type, "stub");
    const stub = f as Of<"stub">;
    assert.deepEqual(stub.id, at.id);
    const held = w.journal.read(position);
    assert.deepEqual(stub.id, signedId(platform, held.signed));
    const m = decodeMessage(held.signed);
    assert.ok(m.ok);
    assert.deepEqual(stub.header, encodeHeader(m.value.header));
  }
  assert.deepEqual(d.types().slice(0, 3), ["served", "position", "item"]);
  assert.equal(d.types().at(-1), "head");
  assert.equal(only(d, "stub").length, 2);
});

test("a read-light's first pass is the only one that sends stubs: a message placed after its head is pushed whole (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const d = await reader(w);
  d.frame({ type: "read-light", from: 0 });
  await settle();
  const before = d.sent.length;
  await w.sent(w.make.text(2));
  await settle();
  const after = d.sent.slice(before);
  assert.deepEqual(
    after.map((f) => f.type),
    ["item", "head"],
  );
});

test("a read sends no stub, and a read-light from the middle sends stubs from there (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const whole = await reader(w);
  whole.frame({ type: "read", from: 0 });
  await settle();
  assert.equal(only(whole, "stub").length, 0);
  const light = await reader(w);
  const from = w.journal.placed.length - 1;
  light.frame({ type: "read-light", from });
  await settle();
  assert.deepEqual(
    only(light, "stub").map((s) => s.position),
    [from],
  );
  assert.equal(only(light, "item").length, 0);
});

test("a read-light sends a message the relay erased as its tombstone, whole, not as a stub (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  const d = await reader(w);
  d.frame({ type: "read-light", from: 0 });
  await settle();
  assert.equal(only(d, "stub").length, 1);
  assert.equal(
    only(d, "item").filter((i) => i.kind === 5).length,
    1,
    "the tombstone of the first text",
  );
});

test("a get is answered with a got per position, ascending, each the item as a read gives it, then result 0, and nothing is written (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2), w.make.text(3));
  const at = w.journal.placed.length - 3;
  const d = await reader(w);
  const written = w.journal.placed.length;
  await ask(d, 5, [at, at + 2]);
  assert.deepEqual(
    d.sent.slice(-3).map((f) => f.type),
    ["got", "got", "result"],
  );
  const gots = only(d, "got");
  assert.deepEqual(
    gots.map((g) => g.position),
    [at, at + 2],
  );
  for (const g of gots) {
    assert.equal(g.request, 5);
    assert.equal(g.kind, 4);
    const held = w.journal.read(g.position);
    assert.deepEqual((g as { signed: Uint8Array }).signed, held.signed);
    assert.deepEqual((g as { sig: Uint8Array }).sig, held.sig);
  }
  assert.equal(resultOf(d, 5), 0);
  assert.equal(w.journal.placed.length, written);
});

test("a get of a message erased since its stub is answered with its tombstone (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const at = w.journal.placed.length - 2;
  const d = await reader(w);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  await ask(d, 5, [at, at + 1]);
  const [gone, kept] = only(d, "got");
  assert.equal(gone?.kind, 5);
  assert.equal((gone as Of<"got"> & { kind: 5 }).tombstone.kind, 4);
  assert.deepEqual((gone as Of<"got"> & { kind: 5 }).tombstone.id, w.journal.placed.at(at)?.id);
  assert.equal(kept?.kind, 4);
  assert.equal(resultOf(d, 5), 0);
});

test("a get that is not ascending, names a position twice, is over 256 long or reaches past the disk is answered 1 and sends no got (4.1)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const n = w.journal.placed.length;
  const d = await reader(w);
  const refused = [[n - 1, n - 2], [n - 1, n - 1], [n - 1, n], [n]];
  for (const [i, positions] of refused.entries()) {
    await ask(d, 10 + i, positions);
    assert.equal(resultOf(d, 10 + i), 1, `list ${i}`);
  }
  assert.equal(only(d, "got").length, 0);
});

test("a get of 256 positions is the largest answered, and an empty one is answered 0 (4.1)", async () => {
  const w = await world();
  for (let i = 1; i <= 128; i++) await w.sent(w.make.text(i));
  for (let i = 129; i <= 256; i++) await w.sent(w.make.text(i));
  const d = await reader(w);
  assert.ok(w.journal.placed.length > 256);
  await ask(
    d,
    1,
    Array.from({ length: 256 }, (_, i) => i),
  );
  assert.equal(only(d, "got").length, 256);
  assert.equal(resultOf(d, 1), 0);
  await ask(
    d,
    3,
    Array.from({ length: 257 }, (_, i) => i),
  );
  assert.equal(resultOf(d, 3), 1, "257 is one too many");
  await ask(d, 2, []);
  assert.equal(resultOf(d, 2), 0);
  assert.equal(only(d, "got").length, 256, "none for the empty list or the list of 257");
});

test("a get from a device the log no longer holds is answered 5 (4.1)", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const bob = keyed();
  w.join(bob);
  await w.flush();
  const gone = await w.connect().prove(bob, w.alice);
  // The first device, still served, removes bob.
  w.me.frame({ type: "submit", request: 70, kind: 1, ...w.alice.remove(w.log(), bob) });
  await settle();
  await ask(gone, 3, [0]);
  assert.equal(resultOf(gone, 3), 5);
  assert.equal(only(gone, "got").length, 0);
});

test("a get is answered only once the round it was asked after is on disk, as a read is (3.6)", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const at = w.journal.placed.length - 1;
  const d = await reader(w);
  const release = hold(w);
  w.me.frame({
    type: "submit",
    request: 90,
    kind: MESSAGE,
    ...w.make.text(2),
  });
  d.frame({ type: "get", request: 6, positions: [{ position: at }] });
  await settle();
  assert.deepEqual(only(d, "got"), [], "nothing is given while a write it follows is held");
  await release();
  assert.equal(resultOf(d, 6), 0);
});

test("a socket that does not drain holds one got and the rest follows on drain, with no gap (4.5)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2), w.make.text(3));
  const at = w.journal.placed.length - 3;
  const d = await reader(w);
  d.blockAfter(1);
  await ask(d, 4, [at, at + 1, at + 2]);
  assert.equal(only(d, "got").length, 1);
  for (let i = 0; i < 6 && resultOf(d, 4) === undefined; i++) {
    d.blockAfter(1);
    await d.flush();
  }
  assert.deepEqual(
    only(d, "got").map((g) => g.position),
    [at, at + 1, at + 2],
  );
  assert.equal(resultOf(d, 4), 0);
});

test("a get sent while a file downloads is answered before the file ends: it is a pass of the outbox, ahead of the stream (4.2)", async () => {
  const w = await world();
  const data = new Uint8Array(8 * 512 * 1024).fill(2);
  assert.equal(await w.put(data), 0);
  const file = platform.sha256(data);
  assert.equal(await w.code(MESSAGE, w.make.text(1, {}, [file])), 0);
  const at = w.journal.placed.length - 1;
  const d = await reader(w);
  const before = d.sent.length;
  d.blockAfter(1);
  d.frame({ type: "get-blob", request: 40, blob: file, offset: 0 });
  await settle();
  assert.equal(only(d, "blob").length, 1, "the file is on its way");
  d.frame({ type: "get", request: 41, positions: [{ position: at }] });
  await settle();
  for (let i = 0; i < 20 && only(d, "blob").length < 8; i++) {
    d.blockAfter(1);
    await d.flush();
  }
  assert.equal(only(d, "blob").length, 8);
  const types = d.types(before);
  const last = types.lastIndexOf("blob");
  assert.ok(types.indexOf("got") !== -1 && types.indexOf("got") < last, types.join(" "));
  assert.ok(
    types.indexOf("result") !== -1 && types.indexOf("result") < last,
    `the get's result comes before the file's last chunk: ${types.join(" ")}`,
  );
});

test("a connection that closes while its get waits is sent nothing more (4.2)", async () => {
  const w = await world();
  await w.sent(w.make.text(1), w.make.text(2));
  const at = w.journal.placed.length - 2;
  const d = await reader(w);
  d.blockAfter(1);
  await ask(d, 4, [at, at + 1]);
  assert.equal(only(d, "got").length, 1);
  d.session.closed();
  await d.flush();
  assert.equal(only(d, "got").length, 1);
  assert.equal(resultOf(d, 4), undefined);
});

test("a message whose got would pass 1 MiB is answered 8 and placed nowhere, and the largest one that fits is given by a get (6.7)", async () => {
  const w = await world();
  const header = decodeMessage(w.make.text(60).signed);
  assert.ok(header.ok);
  const text = (counter: number, characters: number) =>
    sentBy(
      w.alice.first,
      sealMessage(
        platform,
        w.epoch.key,
        { ...header.value.header, counter, name: name(counter % 200) },
        { files: [], content: "x".repeat(characters) },
      ),
    );
  // A got is the type, a request, a position, an item-kind and two lengths around the signed bytes and the signature: 22 bytes.
  const largest = 1_048_576 - 22 - text(9000, 0).sig.length;
  const characters = largest - text(9000, 0).signed.length;
  assert.equal(text(9001, characters).signed.length, largest, "the size is linear in the content");
  const placed = w.journal.placed.length;
  assert.equal(await w.code(MESSAGE, text(9002, characters + 1)), 8, "one byte over");
  assert.equal(w.journal.placed.length, placed);
  assert.equal(await w.code(MESSAGE, text(9003, characters)), 0, "the largest that fits");
  const d = await reader(w);
  await ask(d, 7, [placed]);
  assert.equal(only(d, "got").length, 1, "a got at the limit is sent, not thrown");
  assert.equal(resultOf(d, 7), 0);
});

test("a message placed after a first pass's head reaches its device whole, a read-light probe that crossed the head included (4.3 point 1)", async () => {
  const w = await world();
  await w.sent(w.make.text(1));
  const probe = await reader(w);
  const before = probe.sent.length;
  probe.frame({ type: "read-light", from: 0 });
  await settle();
  const pass = probe.sent.length - before;
  const d = await reader(w);
  const r = new Reading({
    platform,
    relay: w.relay,
    person: w.alice.id,
    self: w.alice.first.id,
    receiving: w.alice.first.sign.replace(/\.s$/, ".r"),
    light: true,
  });
  let fed = 0;
  /** What the device's reading does with the frames the relay wrote since the last call. */
  const feed = () => {
    const outs = d.sent.slice(fed).flatMap((f) => r.take(f));
    fed = d.sent.length;
    return outs;
  };
  d.blockAfter(pass); // the head is the frame that fills the socket: the app reads slowly
  d.frame({ type: "read-light", from: 0 });
  await settle();
  assert.deepEqual(
    feed().map((o) => o.do),
    ["incarnation", "read", "rest"],
  );
  const cursor = r.cursor;
  await w.sent(w.make.text(2)); // its round kicks the follow: the pass waits behind the full socket
  d.frame({ type: "read-light", from: 0 }); // the probe sent before the head arrived, held while the socket is full
  for (let i = 0; i < 4; i++) await d.flush();
  assert.ok(
    only(d, "stub").some((f) => f.position === cursor),
    "the relay sends the new message as a stub, after the head the device rests on",
  );
  const asked = feed();
  assert.deepEqual(asked, [{ do: "read", from: cursor }], "the device asks a whole read, no fault");
  d.frame({ type: "read", from: cursor });
  await settle();
  const outs = feed();
  assert.deepEqual(
    outs.map((o) => o.do),
    ["message", "rest"],
  );
  assert.equal(outs[0]?.do === "message" && outs[0].position, cursor);
  assert.equal(r.state, "rest");
});
