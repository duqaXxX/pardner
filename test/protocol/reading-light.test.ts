/**
 * The light read and the pages of paged history (design 4.3 points 1 and 2) on real bytes: a message
 * read as a stub, asked by position, given as a `got` and checked as a whole one is. A test named
 * after one of the model's ends with ` [model L...]`; the model's rules are in
 * `actions/scripts/2026-11-13-app-protocol-model` (README, "The light device and its pages").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import {
  decodeHeader,
  decodeMessage,
  encodeHeader,
  type MessageHeader,
  type Reference,
} from "../../src/protocol/messages.ts";
import { newKept, type Out, Reading } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, keyed, message, signedDeletion } from "../relay/world.ts";
import { copyKept } from "../support/records.ts";
import { addChannel, kinds, play, scene } from "./reading-world.ts";

/** A scene with an epoch, and `say` to put alice's messages to the bot on the wire, each with a counter of its own. */
function rig(over: { light?: boolean } = {}) {
  const s = scene();
  const epoch = s.epoch();
  let counter = 0;
  const alice = s.alice.first;
  const say = (n: number, header: Partial<MessageHeader> = {}) =>
    s.wire.put(
      4,
      message(alice, s.channel, epoch, {
        ...head("prompt"),
        to: s.bot.id,
        name: fill(n, 16),
        counter: ++counter,
        incarnation: s.wire.incarnation,
        ...header,
      }),
    );
  const who = over.light === false ? s.who : { ...s.who, light: true as const };
  /** A reading served by the wire that has read it as stubs, to rest. */
  const light = (reading = new Reading(who)) => ({
    r: reading,
    outs: play(reading, [s.wire.served(), ...s.wire.readLight()]),
  });
  const ref = (n: number): Reference => ({ device: alice.id, name: fill(n, 16) });
  const del = (n: number, targets: Reference[]) =>
    s.wire.put(
      6,
      signedDeletion(alice, {
        channel: s.channel,
        signerPerson: s.alice.id,
        name: fill(n, 16),
        targets,
      }),
    );
  return { s, epoch, say, light, ref, del, who };
}

/** A `got` of a message as the wire builds it. */
type WholeGot = {
  type: "got";
  request: number;
  position: number;
  kind: 1 | 2 | 3 | 4 | 6;
  signed: Uint8Array;
  sig: Uint8Array;
};
const messages = (outs: Out[]) => outs.filter((o) => o.do === "message");
/** A message the way a whole read gives it: a got adds the request that asked it (search design 3.2), which a pass never names. */
const unasked = (outs: Out[]) =>
  outs.map((o) => {
    if (o.do !== "message") return o;
    const { request: _request, ...whole } = o;
    return whole;
  });
const names = (outs: Out[]) =>
  messages(outs).map((o) => (o.do === "message" ? toHex(o.message.header.name).slice(0, 2) : ""));
const fault = (outs: Out[]) => outs.find((o) => o.do === "fault");

test("a light read folds each message as its stub: the running hash is a whole read's, nothing is delivered and no index is kept [model L1]", () => {
  const t = rig();
  t.say(1);
  t.say(2);
  const { r, outs } = t.light();
  assert.deepEqual(kinds(outs), ["incarnation", "read", "rest"]);
  assert.deepEqual(outs[1], { do: "read", from: 0, light: true });
  assert.equal(r.state, "rest");
  const whole = new Reading(t.s.who);
  const all = play(whole, [t.s.wire.served(), ...t.s.wire.read()]);
  assert.deepEqual(kinds(all), ["incarnation", "read", "message", "message", "rest"]);
  assert.deepEqual(outs[1] && "light" in outs[1], true);
  assert.deepEqual(all[1], { do: "read", from: 0 });
  assert.deepEqual([r.kept.ids.length, r.kept.items.length], [0, 0]);
  assert.equal(whole.kept.ids.length, t.s.wire.items.length);
  assert.deepEqual(r.kept.head?.head, whole.kept.head?.head);
});

test("a stub whose id is not the relay's at its position fails the head, and one that differs from what the device read is given back [model L1]", () => {
  const t = rig();
  t.say(1);
  t.say(2);
  const frames = t.s.wire.readLight();
  const at = frames.findIndex((f) => f.type === "stub");
  const stub = frames[at] as Extract<Frame, { type: "stub" }>;
  const forged = [...frames];
  forged[at] = { ...stub, id: fill(77) };
  const r = new Reading(t.who);
  assert.deepEqual(fault(play(r, [t.s.wire.served(), ...forged])), {
    do: "fault",
    why: "a head that is not the running hash of the items given",
  });
  // A device that read the sequence and meets another id at a position gives its head back.
  const { r: first } = t.light();
  const again = new Reading(t.who, copyKept(first.kept));
  const outs = play(again, [t.s.wire.served(), ...forged]);
  assert.equal(kinds(outs).includes("give-back"), true);
});

test("a stub is a message the hash holds and nothing else: a hash over a position left out fails at the head [model L1]", () => {
  const t = rig();
  t.say(1);
  t.say(2);
  const frames = t.s.wire.readLight().filter((f) => !(f.type === "stub" && f.position === 4));
  const outs = play(new Reading(t.who), [t.s.wire.served(), ...frames]);
  assert.equal(kinds(outs).includes("rest"), false);
});

test("a reading that is not light takes no stub, and a stub whose header does not read is a fault", () => {
  const t = rig({ light: false });
  t.say(1);
  const whole = new Reading(t.who);
  assert.deepEqual(fault(play(whole, [t.s.wire.served(), ...t.s.wire.readLight()])), {
    do: "fault",
    why: "a stub nobody asked for or one that does not read",
  });
  const l = rig();
  l.say(1);
  const frames = l.s.wire
    .readLight()
    .map((f) => (f.type === "stub" ? { ...f, header: fill(1, 9) } : f));
  assert.equal(fault(play(new Reading(l.who), [l.s.wire.served(), ...frames]))?.do, "fault");
});

test("the read goes light for the first pass only: a resume before its rest stays light, one after it is whole, and so is one under a new incarnation, which goes on [model L11]", () => {
  const t = rig();
  t.say(1);
  t.say(2);
  const r = new Reading(t.who);
  assert.equal(r.lightRead, true);
  const frames = t.s.wire.readLight();
  // The connection drops in the middle of the first pass: the resume is light, from the cursor.
  play(r, [t.s.wire.served(), ...frames.slice(0, 3)]);
  assert.equal(r.cursor, 2);
  r.dropped();
  const resumed = r.take(t.s.wire.served());
  assert.deepEqual(resumed[1], { do: "read", from: 2, light: true });
  play(r, t.s.wire.readLight(2));
  assert.equal(r.state, "rest");
  assert.equal(r.lightRead, false);
  // After the rest a resume reads whole, what was placed meanwhile included.
  t.say(3);
  r.dropped();
  const whole = r.take(t.s.wire.served());
  assert.deepEqual(whole[1], { do: "read", from: t.s.wire.items.length - 1 });
  const more = play(r, t.s.wire.read(t.s.wire.items.length - 1));
  assert.deepEqual(names(more), ["03"]);
  // Another incarnation goes on from the cursor, whole as any resume.
  const other = r.take({ type: "served", incarnation: fill(8, 16) });
  assert.deepEqual(other[1], { do: "read", from: r.cursor });
  assert.equal(r.lightRead, false);
});

test("a get is asked only once the first pass has rested, while served, for stubs, ascending, at most 256, and once [model L2]", () => {
  const t = rig();
  const at = [t.say(1), t.say(2), t.say(3)];
  const r = new Reading(t.who);
  const refused = (request: number, positions: number[]) => r.ask(request, positions).ok === false;
  assert.equal(refused(1, at), true, "not served");
  play(r, [t.s.wire.served(), ...t.s.wire.readLight().slice(0, 6)]);
  assert.equal(
    refused(1, [at[0] as number]),
    true,
    "the first pass has not rested, its first stub is read",
  );
  play(r, t.s.wire.readLight(r.cursor));
  assert.equal(r.state, "rest");
  assert.equal(refused(1, []), true, "nothing to ask");
  assert.equal(refused(1, [0]), true, "a device entry is no stub");
  assert.equal(refused(1, [at[1] as number, at[0] as number]), true, "descending");
  assert.equal(refused(1, [at[0] as number, at[0] as number]), true, "a position twice");
  assert.equal(refused(1, [(at[2] as number) + 1]), true, "past what is read");
  assert.equal(r.ask(1, at).ok, true);
  assert.equal(refused(1, at), true, "a request already in flight");
  r.dropped();
  assert.equal(refused(2, at), true, "a dropped connection");
  const wide = rig();
  const many = Array.from({ length: 257 }, (_, i) => wide.say(i % 200));
  const { r: big } = wide.light();
  assert.equal(big.ask(1, many.slice(0, 256)).ok, true, "256 is the largest");
  assert.equal(big.ask(2, many.slice(0, 257)).ok, false, "257 is one too many");
});

test("a got is taken for a position asked and delivers the message the whole read delivers, checked against the epoch it names [model L2, L3]", () => {
  const t = rig();
  const a = t.say(1);
  const b = t.say(2);
  const { r } = t.light();
  const whole = new Reading(t.s.who);
  const expected = messages(play(whole, [t.s.wire.served(), ...t.s.wire.read()]));
  assert.equal(r.ask(7, [a, b]).ok, true);
  const second = play(r, [t.s.wire.got(7, b)]);
  const first = play(r, [t.s.wire.got(7, a), { type: "result", request: 7, code: 0 }]);
  assert.deepEqual(unasked([...first, ...second]), [...expected], "every Out, the request apart");
  const got = messages([...first, ...second]);
  assert.deepEqual(
    got.map((o) => o.do === "message" && o.request),
    [7, 7],
    "each names the request that asked it",
  );
  assert.equal(r.state, "rest");
  assert.equal(r.cursor, t.s.wire.items.length, "nothing is added to what was read");
});

test("a got no one asked for, one for a position asked twice, or one after the connection dropped is a fault [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  const b = t.say(2);
  const fresh = () => {
    const { r } = t.light();
    assert.equal(r.ask(7, [a]).ok, true);
    return r;
  };
  assert.equal(fault(play(fresh(), [t.s.wire.got(7, b)]))?.do, "fault", "a position not asked");
  assert.equal(fault(play(fresh(), [t.s.wire.got(8, a)]))?.do, "fault", "another request");
  assert.equal(
    fault(play(fresh(), [t.s.wire.got(7, a), t.s.wire.got(7, a)]))?.do,
    "fault",
    "twice",
  );
  const r = fresh();
  r.dropped();
  play(r, [t.s.wire.served()]);
  assert.equal(fault(play(r, [t.s.wire.got(7, a)]))?.do, "fault", "asked on another connection");
  const { r: plain } = t.light();
  assert.equal(fault(play(plain, [t.s.wire.got(1, a)]))?.do, "fault", "never asked");
  // A got that arrives while the connection is not served is dropped like an item.
  const idle = fresh();
  idle.dropped();
  assert.deepEqual(play(idle, [t.s.wire.got(7, a)]), []);
});

test("a got under another incarnation than the one it was asked under is a fault: the ask went with the connection [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  const { r } = t.light();
  assert.equal(r.ask(7, [a]).ok, true);
  play(r, [{ type: "served", incarnation: fill(8, 16) }]);
  assert.equal(r.ask(7, [a]).ok, false, "no get before the rest under the new incarnation");
  assert.equal(fault(play(r, [t.s.wire.got(7, a)]))?.do, "fault");
});

test("a got is held to the id at its position and to its stub's header; anything else is a fault [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  const b = t.say(2);
  // The same epoch and sender, another name: another header and another id.
  const other = t.say(3);
  const wrong = (item: WholeGot) => {
    const { r } = t.light();
    assert.equal(r.ask(7, [a]).ok, true);
    return fault(play(r, [item]));
  };
  const ok = t.s.wire.got(7, a) as WholeGot;
  assert.equal(wrong({ ...ok, position: a }), undefined, "the position's own item");
  const another = t.s.wire.got(7, other) as WholeGot;
  assert.deepEqual(wrong({ ...another, position: a }), {
    do: "fault",
    why: "a got that is not what the position holds",
  });
  assert.equal(wrong({ ...ok, kind: 2 })?.do, "fault", "an item-kind that is no message");
  const flipped = Uint8Array.from(ok.signed);
  flipped[flipped.length - 1] = (flipped[flipped.length - 1] as number) ^ 1;
  assert.equal(wrong({ ...ok, signed: flipped })?.do, "fault", "the header's, another body");
  assert.equal(
    wrong({ ...ok, signed: new Uint8Array([1]) })?.do,
    "fault",
    "bytes that do not read",
  );
  // An id the stub does not carry but the bytes hash to: the stub lies about the header.
  const frames = t.s.wire.readLight();
  const lie = frames.map((f) => {
    if (f.type !== "stub" || f.position !== a) return f;
    const header = decodeMessage((t.s.wire.items[b] as { signed: Uint8Array }).signed);
    assert.ok(header.ok);
    const real = t.s.wire.stub(b) as Extract<Frame, { type: "stub" }>;
    return { ...f, header: real.header };
  });
  const r = new Reading(t.who);
  play(r, [t.s.wire.served(), ...lie]);
  assert.equal(r.ask(7, [a]).ok, true);
  assert.deepEqual(play(r, [t.s.wire.got(7, a)]), [
    { do: "fault", why: "a got that is not what the position holds" },
  ]);
  assert.ok(b);
});

test("a stub's header that differs from its message's in any one field is a fault at the got (#722)", () => {
  const t = rig();
  const root = t.say(1);
  const a = t.say(2, { ...head("decision"), re: t.ref(1), thread: t.ref(1) });
  const signed = (t.s.wire.items[a] as { signed: Uint8Array }).signed;
  const decoded = decodeMessage(signed);
  assert.ok(decoded.ok && root >= 0);
  const h = decoded.value.header;
  const other: Partial<Record<keyof typeof h, unknown>> = {
    channel: fill(90),
    counter: h.counter + 1,
    epoch: fill(91),
    sender: fill(92),
    run: fill(93, h.run.length),
    incarnation: fill(94, 16),
    time: h.time + 1,
    type: h.type + 1,
    topic: h.topic + 1,
    closes: !h.closes,
    to: fill(95),
    re: { device: fill(96), name: fill(96, 16) },
    thread: { device: fill(97), name: fill(97, 16) },
    blobs: [fill(98)],
    name: fill(99, 16),
  };
  const read = (header: typeof h) => {
    const r = new Reading(t.who);
    const frames = t.s.wire
      .readLight()
      .map((f) =>
        f.type === "stub" && f.position === a ? { ...f, header: encodeHeader(header) } : f,
      );
    play(r, [t.s.wire.served(), ...frames]);
    assert.equal(r.ask(7, [a]).ok, true);
    return play(r, [t.s.wire.got(7, a)]);
  };
  assert.equal(fault(read(h)), undefined, "its own header");
  for (const [field, value] of Object.entries(other))
    assert.deepEqual(
      read({ ...h, [field]: value }),
      [{ do: "fault", why: "a got that is not what the position holds" }],
      field,
    );
});

test("the headers a light reading holds share the values they repeat (#722)", () => {
  const t = rig();
  t.say(1);
  const at = [
    t.say(2, { ...head("decision"), re: t.ref(1), thread: t.ref(1) }),
    t.say(3, { thread: t.ref(1) }),
  ];
  const { r } = t.light();
  const [a, b] = at.map((p) => r.stubsOf(t.s.channel).find((x) => x.position === p)?.h);
  assert.ok(a && b);
  for (const field of ["channel", "epoch", "sender", "run", "incarnation", "thread"] as const)
    assert.equal(a[field], b[field], field);
  assert.equal(a.re, a.thread, "one object for a message named twice");
  assert.equal(a.thread?.device, a.sender);
});

test("a get answered 0 with a position left is a fault, and one answered 1 or 5 is dropped with no fault and no ask left [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  const b = t.say(2);
  const asked = () => {
    const { r } = t.light();
    assert.equal(r.ask(7, [a, b]).ok, true);
    return r;
  };
  const r = asked();
  play(r, [t.s.wire.got(7, a)]);
  assert.deepEqual(play(r, [{ type: "result", request: 7, code: 0 }]), [
    { do: "fault", why: "a get that left a position unanswered" },
  ]);
  for (const code of [1, 5] as const) {
    const q = asked();
    assert.deepEqual(play(q, [{ type: "result", request: 7, code }]), []);
    assert.equal(q.state, "rest");
    assert.equal(fault(play(q, [t.s.wire.got(7, a)]))?.do, "fault", "no ask is left");
  }
  const done = asked();
  play(done, [t.s.wire.got(7, a), t.s.wire.got(7, b)]);
  assert.deepEqual(play(done, [{ type: "result", request: 7, code: 0 }]), []);
  assert.deepEqual(
    play(done, [{ type: "result", request: 99, code: 0 }]),
    [],
    "a result no get asked",
  );
});

test("a message passes condition 4 only where the first message of its triple passed: a replay is dropped after its original, shown in its place when it passes first (case A13), and a page asked again delivers again [model L9, L16]", () => {
  const t = rig();
  t.say(1);
  const original = t.s.wire.items.length - 1;
  const item = t.s.wire.items[original] as { kind: 4; signed: Uint8Array; sig: Uint8Array };
  const replay = t.s.wire.put(4, { ...item }); // the same sender, run, counter and epoch again
  const check = (order: number[]) => {
    const { r } = t.light();
    const delivered: number[] = [];
    order.forEach((p, i) => {
      assert.equal(r.ask(i + 1, [p]).ok, true);
      const outs = play(r, [t.s.wire.got(i + 1, p), { type: "result", request: i + 1, code: 0 }]);
      for (const o of outs) if (o.do === "message") delivered.push(o.position);
    });
    return { r, delivered };
  };
  assert.deepEqual(
    check([replay, original]).delivered,
    [replay],
    "newest first: the replay passed first",
  );
  assert.deepEqual(check([original, replay]).delivered, [original], "oldest first");
  assert.deepEqual(check([original, original]).delivered, [original, original], "asked again");
  assert.deepEqual(check([replay, replay]).delivered, [replay, replay], "the replay asked again");
});

test("a whole reading drops a replay and a message that fails 5.6 takes no triple, so its sound copy after it is shown [model L9]", () => {
  const t = rig({ light: false });
  t.say(1);
  const original = t.s.wire.items.length - 1;
  const item = t.s.wire.items[original] as { kind: 4; signed: Uint8Array; sig: Uint8Array };
  const bad = t.s.wire.put(4, { signed: item.signed, sig: new Uint8Array(64) });
  // Order: the unsound copy at `original`, the sound one after it.
  t.s.wire.items[original] = t.s.wire.items[bad] as typeof item;
  t.s.wire.items[bad] = item;
  const outs = play(new Reading(t.who), [t.s.wire.served(), ...t.s.wire.read()]);
  assert.deepEqual(
    messages(outs).map((o) => o.do === "message" && o.position),
    [bad],
  );
  const replayed = rig({ light: false });
  replayed.say(1);
  const first = replayed.s.wire.items.length - 1;
  replayed.s.wire.put(4, { ...(replayed.s.wire.items[first] as typeof item) });
  const again = play(new Reading(replayed.who), [
    replayed.s.wire.served(),
    ...replayed.s.wire.read(),
  ]);
  assert.deepEqual(
    messages(again).map((o) => o.do === "message" && o.position),
    [first],
  );
});

test("a stub claims no triple, and a got that fails 5.6 claims none: the sound copy after it is shown [model L16]", () => {
  const t = rig();
  t.say(1);
  const original = t.s.wire.items.length - 1;
  const item = t.s.wire.items[original] as { kind: 4; signed: Uint8Array; sig: Uint8Array };
  t.s.wire.items[original] = { kind: 4, signed: item.signed, sig: new Uint8Array(64) };
  const later = t.s.wire.put(4, item);
  const { r } = t.light();
  assert.equal(r.ask(1, [original, later]).ok, true);
  assert.deepEqual(
    messages(play(r, [t.s.wire.got(1, original), t.s.wire.got(1, later)])).map(
      (o) => o.do === "message" && o.position,
    ),
    [later],
    "the first fails 5.6, so the second passes first",
  );
});

test("a deletion read after the stubs: a got of a message its own signed header shows covered is never delivered [model L4, L16]", () => {
  const t = rig();
  const p = t.say(1);
  const reply = t.s.wire.items.length;
  t.s.wire.put(
    4,
    message(t.s.bot, t.s.channel, t.epoch, {
      ...head("piece"),
      name: fill(2, 16),
      counter: 1,
      incarnation: t.s.wire.incarnation,
      re: { device: t.s.bot.id, name: fill(0xaa, 16) }, // the start of its turn, which the sequence does not hold
      thread: t.ref(1),
    }),
  );
  const other = t.say(3);
  t.del(9, [t.ref(1)]);
  const { r, outs } = t.light();
  assert.deepEqual(kinds(outs), ["incarnation", "read", "deletion", "rest"]);
  assert.equal(r.ask(1, [p, reply, other]).ok, true);
  const got = play(r, [t.s.wire.got(1, p), t.s.wire.got(1, reply), t.s.wire.got(1, other)]);
  assert.deepEqual(names(got), ["03"], "the target and what is in its thread are covered");
});

test("a stub decides nothing a deletion's check or its closure reads: a target held in another channel, as a stub or fetched, says nothing of the deletion (#641), and a message that names a covered one only through a stub is delivered until that stub's got grows the closure [model L1, L4, L16]", () => {
  const t = rig();
  t.say(1);
  t.del(9, [t.ref(1)]);
  assert.equal(
    t.light().outs.some((o) => o.do === "deletion"),
    true,
    "a target nothing holds elsewhere is applied",
  );
  // The same target in another channel: read as a stub alone it is the relay's word, fetched it is held.
  const elsewhere = (fetch: boolean) => {
    const u = rig();
    const other = addChannel(u.s, fill(31, 16));
    const at = u.s.wire.put(
      4,
      message(u.s.alice.first, other.id, other.epoch(), { name: fill(5, 16) }),
    );
    const { r } = u.light();
    if (fetch) {
      assert.equal(r.ask(1, [at]).ok, true);
      assert.equal(messages(play(r, [u.s.wire.got(1, at)])).length, 1);
    }
    const from = u.s.wire.items.length;
    u.del(9, [u.ref(5)]);
    return play(r, u.s.wire.push(from)).some((o) => o.do === "deletion");
  };
  assert.equal(elsewhere(false), true, "a stub in another channel refuses nothing");
  assert.equal(
    elsewhere(true),
    true,
    "nor does the message once fetched: the deletion is its channel's",
  );
  const v = rig();
  v.say(1);
  const reply = v.s.wire.items.length;
  // A thread that stays, so that what goes with message 1 is found by `re` alone.
  const thread = v.ref(100);
  const author = v.s.alice.first;
  v.s.wire.put(
    4,
    message(author, v.s.channel, v.epoch, {
      ...head("change"),
      name: fill(2, 16),
      counter: 101,
      re: v.ref(1),
      thread,
    }),
  );
  const names = v.s.wire.items.length;
  v.s.wire.put(
    4,
    message(author, v.s.channel, v.epoch, {
      ...head("change"),
      name: fill(3, 16),
      counter: 102,
      re: v.ref(2),
      thread,
    }),
  );
  v.del(9, [v.ref(1)]);
  const { r } = v.light();
  assert.equal(r.ask(1, [names]).ok, true);
  assert.equal(
    messages(play(r, [v.s.wire.got(1, names)])).length,
    1,
    "the reply it names is a stub: nothing covers it yet (case A1)",
  );
  assert.deepEqual(r.deleted.grown(), [], "no closure grew");
  assert.equal(r.ask(2, [reply]).ok, true);
  assert.deepEqual(messages(play(r, [v.s.wire.got(2, reply)])), [], "the reply is covered");
  const grown = r.deleted.grown();
  assert.deepEqual(
    grown.map((g) => toHex(g.name).slice(0, 2)),
    ["09"],
    "and the deletion's closure grew to what named it",
  );
  assert.deepEqual(
    r.deleted
      .members(v.s.channel, fill(9, 16))
      .map((m) => toHex(m.name).slice(0, 2))
      .sort(),
    ["01", "02", "03"],
  );
});

test("a tombstone a got brings is judged at the next head: covered it is nothing, one no deletion covers is a fault, and one of a channel deleted since gives none [model L4]", () => {
  const t = rig();
  const a = t.say(1);
  const b = t.say(2);
  const c = t.say(3);
  t.del(9, [t.ref(1)]);
  const { r } = t.light();
  const tombOf = (position: number, request = 1): Frame => {
    const m = decodeMessage((t.s.wire.items[position] as { signed: Uint8Array }).signed);
    assert.ok(m.ok);
    const h = m.value.header;
    return {
      type: "got",
      request,
      position,
      kind: 5,
      tombstone: {
        id: signedId(platform, (t.s.wire.items[position] as { signed: Uint8Array }).signed),
        kind: 4,
        channel: t.s.channel,
        header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
      },
    };
  };
  assert.equal(r.ask(1, [a]).ok, true);
  // The relay's end, where it is judged, is asked at once (local copy design 9), and once while that read is unanswered.
  assert.deepEqual(play(r, [tombOf(a), t.s.wire.head()]), [
    { do: "read", from: r.cursor },
    { do: "rest", first: false },
  ]);
  assert.equal(r.ask(2, [b]).ok, true);
  assert.deepEqual(play(r, [tombOf(b, 2), t.s.wire.head()]), [
    { do: "fault", why: "a tombstone no deletion covers" },
  ]);
  // A tombstone whose id or item-kind is not the position's is a fault at once.
  const { r: q } = t.light();
  assert.equal(q.ask(1, [c]).ok, true);
  const bad = tombOf(c) as Extract<Frame, { kind: 5; type: "got" }>;
  assert.equal(
    fault(play(q, [{ ...bad, tombstone: { ...bad.tombstone, id: fill(1) } }]))?.do,
    "fault",
  );
});

test("a channel deleted while a get waited: the follow brings the deletion before the tombstone, and the next head faults nothing [model L4]", () => {
  const t = rig();
  const a = t.say(1);
  const { r } = t.light();
  assert.equal(r.ask(1, [a]).ok, true);
  const gone = t.del(9, []);
  const m = decodeMessage((t.s.wire.items[a] as { signed: Uint8Array }).signed);
  assert.ok(m.ok);
  const tomb: Frame = {
    type: "got",
    request: 1,
    position: a,
    kind: 5,
    tombstone: {
      id: signedId(platform, (t.s.wire.items[a] as { signed: Uint8Array }).signed),
      kind: 4,
      channel: t.s.channel,
      header: { sender: m.value.header.sender, name: m.value.header.name },
    },
  };
  const outs = play(r, [...t.s.wire.push(gone), tomb, t.s.wire.head()]);
  assert.equal(fault(outs), undefined);
  assert.deepEqual(kinds(outs), ["deletion", "rest", "read", "rest"]);
});

test("a stub of the device's own message is no row of the sweep until its got passes: then it is owed, covered through a fed name (case A5) [model L16]", () => {
  const t = rig();
  const bot = t.s.bot;
  const fed = { channel: t.s.channel, device: bot.id, name: fill(5, 16) }; // an outbox item a deletion covered, dropped and fed
  const mine = t.s.wire.items.length;
  t.s.wire.put(
    4,
    message(bot, t.s.channel, t.epoch, {
      ...head("piece"),
      name: fill(2, 16),
      counter: 1,
      incarnation: t.s.wire.incarnation,
      re: { device: bot.id, name: fill(5, 16) },
    }),
  );
  t.say(1);
  t.del(9, [t.ref(1)]);
  const { r } = t.light(new Reading(t.who, newKept({ fed: [fed] })));
  assert.deepEqual(r.deleted.owed(t.s.channel), [], "its stub is the relay's word");
  assert.equal(r.ask(1, [mine]).ok, true);
  assert.deepEqual(
    messages(play(r, [t.s.wire.got(1, mine)])),
    [],
    "covered: it answers a fed name",
  );
  assert.deepEqual(
    r.deleted.owed(t.s.channel).map((x) => toHex(x.name).slice(0, 2)),
    ["02"],
    "the relay's closure does not take it: the sweep owes it",
  );
});

test("a position asked twice is noted once in a reading [model L16]", () => {
  const t = rig();
  const p = t.say(1, { ...head("change"), to: undefined, re: t.ref(7) });
  const { r } = t.light();
  let noted = 0;
  const note = r.deleted.note.bind(r.deleted);
  r.deleted.note = (...args: Parameters<typeof note>) => {
    noted += 1;
    note(...args);
  };
  for (const request of [1, 2]) {
    assert.equal(r.ask(request, [p]).ok, true);
    assert.equal(messages(play(r, [t.s.wire.got(request, p)])).length, 1, "delivered each time");
  }
  assert.equal(noted, 1);
});

/** The light read of `t`'s wire with the stub at `position` given `over` its header, as a relay at fault may: its id, and so the running hash, hold. */
const relabel = (t: ReturnType<typeof rig>, position: number, over: Partial<MessageHeader>) =>
  t.s.wire.readLight().map((f) => {
    if (f.type !== "stub" || f.position !== position) return f;
    const h = decodeHeader(f.header);
    assert.ok(h.ok);
    return { ...f, header: encodeHeader({ ...h.value, ...over }) };
  });

test("a stub relabelled to answer a deleted message, under the key of a real one, hides nothing: the real message is shown once fetched [model L16]", () => {
  const t = rig();
  t.say(1); // the message the deletion names
  const filler = t.say(2, { ...head("text"), to: undefined }); // a message whose stub the relay relabels
  const real = t.say(3); // the message the relabelled stub would hide
  t.del(9, [t.ref(1)]);
  const r = new Reading(t.who);
  const first = play(r, [
    t.s.wire.served(),
    ...relabel(t, filler, { name: fill(3, 16), re: t.ref(1) }),
  ]);
  assert.equal(fault(first), undefined);
  assert.equal(r.state, "rest");
  assert.equal(r.ask(1, [real]).ok, true);
  assert.deepEqual(names(play(r, [t.s.wire.got(1, real)])), ["03"]);
  assert.deepEqual(r.deleted.owed(t.s.channel), []);
});

test("a stub relabelled with the triple of a later message claims nothing: that message, fetched, is shown and nothing faults [model L16]", () => {
  const fetchLater = (forge: boolean) => {
    const t = rig();
    const q = t.say(1); // an old message the relay relabels
    const m = t.say(2); // the message it would hide
    const stub = t.s.wire.stub(m);
    assert.ok(stub.type === "stub");
    const h = decodeHeader(stub.header);
    assert.ok(h.ok);
    const { epoch, run, counter } = h.value;
    const r = new Reading(t.who);
    const frames = forge ? relabel(t, q, { epoch, run, counter }) : t.s.wire.readLight();
    assert.equal(fault(play(r, [t.s.wire.served(), ...frames])), undefined);
    assert.equal(r.ask(7, [m]).ok, true);
    const outs = play(r, [t.s.wire.got(7, m), { type: "result", request: 7, code: 0 }]);
    assert.equal(fault(outs), undefined, "the get was answered whole");
    return names(outs);
  };
  assert.deepEqual(fetchLater(false), ["02"], "honest stubs");
  assert.deepEqual(fetchLater(true), ["02"], "the relabelled stub, never fetched, decides nothing");
});

test("a member who deletes a message and sends another under its triple, placed by an honest relay: a light reading that held the first as a stub shows it, one where the first passed drops it, and neither faults (case A14) [model L16]", () => {
  const app = (fetched: boolean, reuse = true) => {
    const t = rig();
    const q = t.say(1, { counter: 50 }); // read as a stub in the first pass
    const { r } = t.light();
    if (fetched) {
      assert.equal(r.ask(1, [q]).ok, true);
      assert.deepEqual(names(play(r, [t.s.wire.got(1, q)])), ["01"]);
    }
    const from = t.s.wire.items.length;
    // While the app is open: the sender deletes q, then sends p under q's triple, or under a fresh counter.
    t.del(10, [t.ref(1)]);
    t.say(2, { counter: reuse ? 50 : 51 }); // p, read whole in the follow
    const outs = play(r, t.s.wire.push(from));
    assert.equal(fault(outs), undefined);
    assert.equal(r.state, "rest");
    return names(outs);
  };
  assert.deepEqual(app(false, false), ["02"], "under a fresh counter");
  assert.deepEqual(app(false), ["02"], "q's stub claims nothing");
  assert.deepEqual(app(true), [], "q passed in this reading: p is a replay of its triple");
});

test("a copy of a removed device's message, placed after the removal and read first, claims nothing: the original is shown in its place [model L16]", () => {
  const s = scene();
  const x = keyed("app");
  s.entry(s.alice.add(s.log, x));
  const old = s.epoch(); // x is a recipient
  const sent = message(x, s.channel, old, {
    ...head("text"),
    name: fill(41, 16),
    counter: 1,
    incarnation: s.wire.incarnation,
  });
  const original = s.wire.put(4, sent);
  s.entry(s.alice.remove(s.log, x));
  s.epoch(); // the next epoch, without x
  const copy = s.wire.put(4, { ...sent }); // the same bytes again, after the removal
  const shown = (order: number[]) => {
    const r = new Reading({ ...s.who, light: true });
    play(r, [s.wire.served(), ...s.wire.readLight()]);
    return order.flatMap((p, i) => {
      assert.equal(r.ask(i + 1, [p]).ok, true);
      return messages(play(r, [s.wire.got(i + 1, p)])).map((o) => o.do === "message" && o.position);
    });
  };
  assert.deepEqual(
    shown([copy, original]),
    [original],
    "the removal closed the copy's epoch, so it fails its check before it can claim (keys design 5)",
  );
  assert.deepEqual(shown([original, copy]), [original]);
});

test("a stub after the first rest is no answer of this reading: a whole read is asked from the cursor, once, and delivers what the stub named [model L11]", () => {
  const t = rig();
  t.say(1);
  const { r } = t.light();
  assert.equal(r.lightRead, false, "past the first rest a read is whole");
  const cursor = r.cursor;
  // A read-light probe sent during the first pass crossed its head: the relay answers it with a light follow.
  const fresh = t.say(2);
  const asked = play(r, t.s.wire.readLight(0));
  assert.deepEqual(asked, [{ do: "read", from: cursor }], "a whole read, once, and no fault");
  assert.equal(r.cursor, cursor, "the stub was not folded");
  const answered = play(r, t.s.wire.read(cursor));
  assert.deepEqual(kinds(answered), ["message", "rest"]);
  assert.equal(answered[0]?.do === "message" && answered[0].position, fresh);
  // A stub answering a plain read after a reconnection is asked again the same way.
  const more = t.say(3);
  r.dropped();
  assert.deepEqual(r.take(t.s.wire.served())[1], { do: "read", from: cursor + 1 });
  assert.deepEqual(play(r, [...t.s.wire.readLight(cursor + 1)]), [
    { do: "read", from: cursor + 1 },
  ]);
  assert.deepEqual(names(play(r, t.s.wire.read(cursor + 1))), ["03"]);
  assert.ok(more);
});

test("a stub the device read at a position before its cursor is a replay: the id is held to the one kept, no read is asked [model L11]", () => {
  const t = rig();
  t.say(1);
  const { r } = t.light();
  assert.deepEqual(play(r, t.s.wire.readLight(0).slice(0, 3)), [], "the same stub again");
  const forged = t.s.wire.readLight(0).map((f) => (f.type === "stub" ? { ...f, id: fill(77) } : f));
  assert.equal(kinds(play(r, forged)).includes("give-back"), true);
});

test("a got is opened and placed as a whole read places it, by the epoch and the log at its position, after the channel rotated [model L2, L3]", () => {
  const t = rig();
  const a = t.say(1);
  // Another device of alice's joins and the channel rotates: the epoch and the log have grown since a's position.
  t.s.entry(t.s.alice.add(t.s.log, keyed()));
  const e2 = t.s.epoch();
  const c = t.s.wire.put(
    4,
    message(t.s.alice.first, t.s.channel, e2, {
      ...head("prompt"),
      to: t.s.bot.id,
      name: fill(5, 16),
      counter: 1,
      incarnation: t.s.wire.incarnation,
    }),
  );
  const whole = messages(play(new Reading(t.s.who), [t.s.wire.served(), ...t.s.wire.read()]));
  assert.equal(whole.length, 2);
  const { r } = t.light();
  assert.equal(r.ask(1, [a, c]).ok, true);
  const got = messages(play(r, [t.s.wire.got(1, a), t.s.wire.got(1, c)]));
  assert.deepEqual(unasked(got), whole, "each at its own epoch, member, key and log length");
  const [old] = got;
  assert.ok(old?.do === "message");
  assert.deepEqual(old.place.epoch, t.epoch.id, "the epoch of its position, not the newest");
  assert.equal(old.place.length, 2, "alice's log held two entries there, not three");
});

test("a got of a message whose epoch entered after its position is dropped, as a whole read drops it [model L2, L3]", () => {
  const t = rig();
  const e2 = t.s.epoch();
  const early = message(t.s.alice.first, t.s.channel, e2, {
    ...head("prompt"),
    to: t.s.bot.id,
    name: fill(5, 16),
    counter: 1,
    incarnation: t.s.wire.incarnation,
  });
  // The message sits before the entry of its epoch in the sequence.
  const at = t.s.wire.put(4, early);
  const items = t.s.wire.items;
  [items[at - 1], items[at]] = [
    items[at] as (typeof items)[number],
    items[at - 1] as (typeof items)[number],
  ];
  assert.deepEqual(
    messages(play(new Reading(t.s.who), [t.s.wire.served(), ...t.s.wire.read()])),
    [],
    "a whole read refuses it",
  );
  const { r } = t.light();
  assert.equal(r.ask(1, [at - 1]).ok, true);
  assert.deepEqual(play(r, [t.s.wire.got(1, at - 1)]), []);
});

test("a got tombstone must name the stub header's channel, else it is a fault [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  t.del(9, [t.ref(1)]);
  const { r } = t.light();
  const m = decodeMessage((t.s.wire.items[a] as { signed: Uint8Array }).signed);
  assert.ok(m.ok);
  const h = m.value.header;
  const tomb = (channel: Uint8Array): Frame => ({
    type: "got",
    request: 1,
    position: a,
    kind: 5,
    tombstone: {
      id: signedId(platform, (t.s.wire.items[a] as { signed: Uint8Array }).signed),
      kind: 4,
      channel,
      header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
    },
  });
  assert.equal(r.ask(1, [a]).ok, true);
  assert.deepEqual(play(r, [tomb(fill(8, 32))]), [
    { do: "fault", why: "a got that is not what the position holds" },
  ]);
  const { r: honest } = t.light();
  assert.equal(honest.ask(1, [a]).ok, true);
  assert.equal(fault(play(honest, [tomb(t.s.channel)])), undefined);
});

test("a got tombstone must carry the stub header's sender, name, re and thread, else it is a fault: a header of a deleted message cannot cover another", () => {
  const t = rig();
  t.say(1);
  const b = t.say(2, { ...head("text"), to: undefined, re: t.ref(1), thread: t.ref(1) });
  const kept = t.say(3);
  t.del(9, [t.ref(1), t.ref(2)]);
  const headerAt = (position: number) => {
    const m = decodeMessage((t.s.wire.items[position] as { signed: Uint8Array }).signed);
    assert.ok(m.ok);
    const h = m.value.header;
    return { sender: h.sender, name: h.name, re: h.re, thread: h.thread };
  };
  const tomb = (position: number, header: ReturnType<typeof headerAt>): Frame => ({
    type: "got",
    request: 1,
    position,
    kind: 5,
    tombstone: {
      id: signedId(platform, (t.s.wire.items[position] as { signed: Uint8Array }).signed),
      kind: 4,
      channel: t.s.channel,
      header,
    },
  });
  const read = (position: number, header: ReturnType<typeof headerAt>) => {
    const { r } = t.light();
    assert.equal(r.ask(1, [position]).ok, true);
    return play(r, [tomb(position, header), t.s.wire.head()]);
  };
  const wrong = [{ do: "fault", why: "a got that is not what the position holds" }];
  const h = headerAt(b);
  for (const [what, header] of [
    ["another sender", { ...h, sender: fill(5, 32) }],
    ["another name", { ...h, name: fill(5, 16) }],
    ["no re", { ...h, re: undefined }],
    ["another thread", { ...h, thread: t.ref(7) }],
    ["no thread", { ...h, thread: undefined }],
  ] as const)
    assert.deepEqual(read(b, header), wrong, what);
  assert.deepEqual(
    read(kept, { ...headerAt(kept), name: fill(1, 16) }),
    wrong,
    "a message no deletion names, under the name of one deleted",
  );
  assert.equal(fault(read(b, h)), undefined, "the stub's own header, deleted, faults nothing");
});

test("the headers a light reading holds are its stubs by channel in position order, a whole message the follow brings joins them, and a new incarnation keeps them (design 4.3 point 4)", () => {
  const t = rig();
  const at = [t.say(1), t.say(2), t.say(3)];
  const { r } = t.light();
  assert.deepEqual(
    r.stubsOf(t.s.channel).map((x) => x.position),
    at,
  );
  assert.deepEqual(r.stubsOf(fill(99)), [], "a channel nobody read");
  const stub = r.stubsOf(t.s.channel)[1];
  assert.deepEqual(stub?.h.name, fill(2, 16));
  // The follow brings a message whole: its header is a stub's, so that a page can ask it once it is dropped.
  const later = t.say(4);
  play(r, t.s.wire.push(later));
  assert.deepEqual(
    r.stubsOf(t.s.channel).map((x) => x.position),
    [...at, later],
  );
  assert.equal(r.ask(5, [later]).ok, true, "the whole message is a position a page may ask");
  const out = play(r, [t.s.wire.got(5, later), { type: "result", request: 5, code: 0 }]);
  assert.deepEqual(
    names(out),
    ["04"],
    "it passes condition 4 at its own position, delivered again",
  );
  const kept = r.stubsOf(t.s.channel);
  r.take({ type: "served", incarnation: fill(8, 16) });
  assert.deepEqual(r.stubsOf(t.s.channel), kept, "another incarnation keeps the headers it read");
});

/** A light reading of two messages at rest, whose relay then starts again; `served` is what it says of the new start. */
function restarted(t = rig()) {
  t.say(1);
  t.say(2);
  const { r } = t.light();
  r.dropped();
  t.s.wire.incarnation = fill(8, 16);
  const served = r.take(t.s.wire.served());
  /** The relay's answer to the read from the cursor. */
  const read = (): Out[] => play(r, t.s.wire.read(r.cursor));
  return { t, r, served, read };
}

test("a light reading goes on across a restart of the relay: it reads from its cursor, keeps what it read, and asks and sends nothing before the new head [model copy rule 2]", () => {
  const { t, r, served, read } = restarted();
  assert.deepEqual(served, [
    {
      do: "incarnation",
      incarnation: fill(8, 16),
      first: false,
      changed: false,
      restarted: true,
    },
    { do: "read", from: r.cursor },
  ]);
  assert.equal(r.stubsOf(t.s.channel).length, 2);
  assert.deepEqual([r.sendable, r.asking, r.lightRead], [false, false, false]);
  assert.equal(r.ask(7, [r.stubsOf(t.s.channel)[0]?.position ?? 0]).ok, false);
  const added = t.say(3);
  assert.deepEqual(kinds(read()), ["message", "rest"]);
  assert.equal(r.stubsOf(t.s.channel).at(-1)?.position, added);
  assert.deepEqual([r.sendable, r.asking, r.kept.head?.head.n], [true, true, r.cursor]);
  r.dropped();
  const same = r.take(t.s.wire.served());
  assert.ok(same[0]?.do === "incarnation" && !same[0].changed && !same[0].restarted);
});

test("a restart is said again until the reading rests, through a drop and another restart [model copy rule 2]", () => {
  const { t, r, read } = restarted();
  for (const incarnation of [fill(8, 16), fill(9, 16)]) {
    r.dropped();
    t.s.wire.incarnation = incarnation;
    const again = r.take(t.s.wire.served());
    assert.ok(again[0]?.do === "incarnation" && again[0].restarted && !again[0].changed);
  }
  read();
  assert.equal(r.state, "rest");
});

test("with no head to give back, or nothing read, a restart reads from the start as before [model copy rule 2]", () => {
  // Cut in the first pass of a device that never rested: it holds no signed head.
  const t = rig();
  t.say(1);
  t.say(2);
  const r = new Reading(t.who);
  play(r, [t.s.wire.served(), ...t.s.wire.readLight().slice(0, 3)]);
  assert.ok(r.cursor > 0 && !r.kept.head);
  r.dropped();
  t.s.wire.incarnation = fill(8, 16);
  const served = r.take(t.s.wire.served());
  assert.ok(served[0]?.do === "incarnation" && served[0].changed && !served[0].restarted);
  assert.deepEqual(served[1], { do: "read", from: 0, light: true });
  // A head held from another run, and nothing read in this one.
  const held = new Reading(t.who, copyKept(t.light().r.kept));
  held.take(t.s.wire.served());
  held.dropped();
  t.s.wire.incarnation = fill(9, 16);
  const again = held.take(t.s.wire.served());
  assert.ok(again[0]?.do === "incarnation" && again[0].changed && !again[0].restarted);
});

test("after a restart a head that is not the running hash of what was read is given back, and the device stops whatever the relay answers [model copy rule 3]", () => {
  const other = new Uint8Array(32).fill(5);
  // With nothing new, and with an item past what was read.
  for (const more of [false, true]) {
    const { t, r } = restarted();
    const from = r.cursor;
    if (more) t.say(3);
    const frames = t.s.wire.read(from).slice(0, -1);
    const outs = play(r, [...frames, t.s.wire.head(t.s.wire.items.length, other)]);
    assert.equal(outs.at(-1)?.do, "give-back", String(more));
    assert.deepEqual(r.gaveBack(0), [{ do: "put-back" }]);
  }
  // A relay that ends before what was read.
  const { t, r } = restarted();
  const short = [...t.s.wire.read(r.cursor).slice(0, -1), t.s.wire.head(r.cursor - 1)];
  assert.equal(play(r, short).at(-1)?.do, "give-back");
  // The same under the incarnation the head was read under: a light reading gives it back too.
  const same = rig();
  same.say(1);
  const at = same.light().r;
  const lie = same.s.wire.head(at.cursor, other);
  assert.equal(at.take(lie).at(-1)?.do, "give-back");
  // A whole reading keeps today's rule.
  const bot = rig();
  bot.say(1);
  const whole = new Reading(bot.s.who);
  play(whole, [bot.s.wire.served(), ...bot.s.wire.read()]);
  assert.equal(whole.take(bot.s.wire.head(whole.cursor, other)).at(-1)?.do, "fault");
});

/** `restarted`, with the scene's first entry placed again past what was read: one the log refuses. */
function refusing() {
  const world = restarted();
  const { items } = world.t.s.wire;
  const at = world.r.cursor;
  items.push(items[0] as (typeof items)[number]);
  return { ...world, at };
}

test("an entry refused before the first head under a restart gives the head back first: with no answer it is no fault yet [model copy rule 1]", () => {
  const { t, r, read, at } = refusing();
  const outs = read();
  assert.deepEqual(kinds(outs), ["give-back"]);
  assert.equal(r.cursor, at, "nothing of it is taken");
  assert.deepEqual(r.gaveBack(undefined), []);
  assert.equal(r.state, "reading");
  r.dropped();
  r.take(t.s.wire.served());
  assert.deepEqual(kinds(read()), ["give-back"], "asked again at the next connection");
  // A relay that holds the head is at fault; one that does not was put back by hand.
  assert.equal(r.gaveBack(0)[0]?.do, "fault");
  // The entry's fault is that give-back's alone: a relay that then ends before what was read is put back.
  const later = refusing();
  later.read();
  later.r.gaveBack(undefined);
  later.r.dropped();
  later.r.take(later.t.s.wire.served());
  assert.deepEqual(kinds(play(later.r, [later.t.s.wire.head(later.at - 1)])), []);
  const behind = [
    { type: "position", from: later.at, incarnation: later.t.s.wire.incarnation } as const,
    later.t.s.wire.head(later.at - 1),
  ];
  assert.deepEqual(kinds(play(later.r, behind)), ["give-back"]);
  assert.deepEqual(later.r.gaveBack(0), [{ do: "put-back" }]);
  const put = refusing();
  put.read();
  assert.deepEqual(put.r.gaveBack(undefined, 6), [{ do: "put-back" }]);
});

test("after the rest under the new incarnation a refused entry stops at once", () => {
  const { t, r, read } = restarted();
  read();
  const { items } = t.s.wire;
  items.push(items[0] as (typeof items)[number]);
  assert.deepEqual(kinds(play(r, t.s.wire.push(r.cursor))), ["fault"]);
});

/** What a whole read of `t`'s wire keeps. */
const keptOfWhole = (t: ReturnType<typeof rig>) => {
  const whole = new Reading(t.s.who);
  play(whole, [t.s.wire.served(), ...t.s.wire.read()]);
  assert.equal(whole.state, "rest");
  return whole.kept;
};
/** The light read of `t`'s wire with the item at `at` replaced by `frame`. */
const lightWith = (t: ReturnType<typeof rig>, at: number, frame: Frame): Frame[] =>
  t.s.wire
    .readLight()
    .map((f) => ((f.type === "item" || f.type === "stub") && f.position === at ? frame : f));
/** The tombstone the relay leaves of the message at `at`. */
const erasedAt = (t: ReturnType<typeof rig>, at: number): Frame => {
  const signed = (t.s.wire.items[at] as { signed: Uint8Array }).signed;
  const m = decodeMessage(signed);
  assert.ok(m.ok);
  const h = m.value.header;
  return {
    type: "item",
    position: at,
    kind: 5,
    tombstone: {
      id: signedId(platform, signed),
      kind: 4,
      channel: t.s.channel,
      header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
    },
  };
};

test("on a light read with what this device kept, a stub where it read a device entry or an epoch entry, or a stub under another message's header, is a fault", () => {
  const t = rig();
  const carol = keyed("app");
  t.s.entry(t.s.alice.add(t.s.log, carol));
  const a = t.say(1);
  const b = t.say(2);
  const removal = t.s.entry(t.s.alice.remove(t.s.log, carol));
  const kept = keptOfWhole(t);
  const header = (t.s.wire.stub(a) as Extract<Frame, { type: "stub" }>).header;
  const posed = (at: number): Frame => ({
    type: "stub",
    position: at,
    id: signedId(platform, (t.s.wire.items[at] as { signed: Uint8Array }).signed),
    header,
  });
  for (const [what, at] of [
    ["a removal", removal],
    ["an epoch entry", 3],
    ["a message under another's header", b],
  ] as const) {
    const r = new Reading(t.who, copyKept(kept));
    const outs = play(r, [t.s.wire.served(), ...lightWith(t, at, posed(at))]);
    assert.deepEqual(
      fault(outs),
      { do: "fault", why: "a tombstone or a stub that is not what was read there" },
      what,
    );
  }
});

test("a light read with what a whole read kept, and a whole read with what a light read kept, fault nothing; a message erased since a light read reproduces its stub", () => {
  const t = rig();
  const a = t.say(1);
  t.say(2);
  const whole = keptOfWhole(t);
  const { r } = t.light(new Reading(t.who, copyKept(whole)));
  assert.equal(r.state, "rest");
  assert.equal(r.ask(1, [a]).ok, true);
  assert.deepEqual(
    names(play(r, [t.s.wire.got(1, a)])),
    ["01"],
    "and its got is checked as before",
  );
  const light = t.light().r;
  const back = new Reading(t.s.who, copyKept(light.kept));
  play(back, [t.s.wire.served(), ...t.s.wire.read()]);
  assert.equal(back.state, "rest");
  t.del(9, [t.ref(1)]);
  const after = new Reading(t.who, copyKept(light.kept));
  const outs = play(after, [t.s.wire.served(), ...lightWith(t, a, erasedAt(t, a))]);
  assert.deepEqual(outs.at(-1), { do: "rest", first: true });
});
