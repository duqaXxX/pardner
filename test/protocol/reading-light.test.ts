/**
 * The light read and the pages of paged history (design 4.3 points 1 and 2) on real bytes: a message
 * read as a stub, asked by position, given as a `got` and checked as a whole one is. A test named
 * after one of the model's ends with ` [model L...]`; the model's rules are in
 * `actions/scripts/2026-11-13-app-protocol-model` (README, "The light device and its pages").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import { encodeDeletion } from "../../src/protocol/deletion.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import {
  answerName,
  decodeMessage,
  type MessageHeader,
  type Reference,
} from "../../src/protocol/messages.ts";
import { type Out, Reading } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, keyed, message, signedBy } from "../relay/world.ts";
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
        kind: 2,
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
      signedBy(
        alice,
        encodeDeletion({
          channel: s.channel,
          signerPerson: s.alice.id,
          signer: alice.id,
          name: fill(n, 16),
          scope: targets.length ? "messages" : "channel",
          targets,
        }),
      ),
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

test("a light read folds each message as its stub: the ids and the running hash are a whole read's, and nothing is delivered [model L1]", () => {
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
  assert.deepEqual(r.kept.ids, whole.kept.ids);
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
  const again = new Reading(t.who, structuredClone(first.kept));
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

test("the read goes light for the first pass under an incarnation only: a resume before its rest stays light, one after it is whole, a new incarnation starts light again [model L11]", () => {
  const t = rig();
  t.say(1);
  t.say(2);
  const r = new Reading(t.who);
  assert.equal(r.lightRead, true);
  const frames = t.s.wire.readLight();
  // The connection drops in the middle of the first pass: the resume is light, from the cursor.
  play(r, [t.s.wire.served(), ...frames.slice(0, 4)]);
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
  // Another incarnation reads from the start, light again.
  const other = r.take({ type: "served", incarnation: fill(8, 16) });
  assert.deepEqual(other[1], { do: "read", from: 0, light: true });
  assert.equal(r.lightRead, true);
});

test("a get is asked only once the first pass has rested, while served, for stubs, ascending, at most 256, and once [model L2]", () => {
  const t = rig();
  const at = [t.say(1), t.say(2), t.say(3)];
  const r = new Reading(t.who);
  const refused = (request: number, positions: number[]) => r.ask(request, positions).ok === false;
  assert.equal(refused(1, at), true, "not served");
  play(r, [t.s.wire.served(), ...t.s.wire.readLight().slice(0, 7)]);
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
  assert.equal(r.kept.ids.length, t.s.wire.items.length, "nothing is added to what was read");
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

test("a got under another incarnation than the one it was asked under is a fault: the ask went with the rewind [model L2]", () => {
  const t = rig();
  const a = t.say(1);
  const { r } = t.light();
  assert.equal(r.ask(7, [a]).ok, true);
  play(r, [{ type: "served", incarnation: fill(8, 16) }]);
  assert.equal(r.ask(7, [a]).ok, false, "a rewind forgets the stubs and the first pass is owed");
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

test("a message passes condition 4 only at the first position of its triple, whatever order the pages come in, and a page asked again delivers again [model L9]", () => {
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
  assert.deepEqual(check([replay, original]).delivered, [original], "newest first");
  assert.deepEqual(check([original, replay]).delivered, [original], "oldest first");
  assert.deepEqual(check([original, original]).delivered, [original, original], "asked again");
  assert.deepEqual(check([replay, replay]).delivered, [], "the replay alone is never shown");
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

test("a stub whose header claims a triple holds it: the sound copy after it is dropped as a replay, which hiding a message already allows (4.5)", () => {
  const t = rig();
  t.say(1);
  const original = t.s.wire.items.length - 1;
  const item = t.s.wire.items[original] as { kind: 4; signed: Uint8Array; sig: Uint8Array };
  t.s.wire.items[original] = { kind: 4, signed: item.signed, sig: new Uint8Array(64) };
  const later = t.s.wire.put(4, item);
  const { r } = t.light();
  assert.equal(r.ask(1, [original, later]).ok, true);
  assert.deepEqual(
    messages(play(r, [t.s.wire.got(1, original), t.s.wire.got(1, later)])),
    [],
    "the first fails 5.6 and the second is a replay",
  );
});

test("a deletion read after the stubs covers what their headers name, so a got of a covered message is never delivered [model L4]", () => {
  const t = rig();
  const p = t.say(1);
  const reply = t.s.wire.items.length;
  t.s.wire.put(
    4,
    message(t.s.bot, t.s.channel, t.epoch, {
      kind: 4,
      name: fill(2, 16),
      counter: 1,
      incarnation: t.s.wire.incarnation,
      re: { device: t.s.bot.id, name: answerName(platform, t.ref(1)) },
    }),
  );
  const other = t.say(3);
  t.del(9, [t.ref(1)]);
  const { r, outs } = t.light();
  assert.deepEqual(kinds(outs), ["incarnation", "read", "deletion", "rest"]);
  assert.equal(r.ask(1, [p, reply, other]).ok, true);
  const got = play(r, [t.s.wire.got(1, p), t.s.wire.got(1, reply), t.s.wire.got(1, other)]);
  assert.deepEqual(names(got), ["03"], "the target and the answer named after it are covered");
});

test("the stubs hold what a deletion's check and its closure read: a target held in another channel is refused, and a message that names a covered one is covered though that one is never fetched [model L1, L4]", () => {
  const t = rig();
  t.say(1);
  t.del(9, [t.ref(1)]);
  assert.equal(
    t.light().outs.some((o) => o.do === "deletion"),
    true,
    "a target nothing holds elsewhere is applied",
  );
  const u = rig();
  const other = addChannel(u.s, fill(31, 16));
  u.s.wire.put(4, message(u.s.alice.first, other.id, other.epoch(), { name: fill(5, 16) }));
  u.del(9, [u.ref(5)]);
  assert.equal(
    u.light().outs.some((o) => o.do === "deletion"),
    false,
    "a target the stubs hold in another channel is refused, as it is for a whole read",
  );
  const v = rig();
  v.say(1);
  const bot = v.s.bot;
  const reply = v.s.wire.items.length;
  const re = { device: bot.id, name: answerName(platform, v.ref(1)) };
  v.s.wire.put(
    4,
    message(bot, v.s.channel, v.epoch, { kind: 4, name: fill(2, 16), counter: 1, re }),
  );
  const names = v.s.wire.items.length;
  v.s.wire.put(
    4,
    message(bot, v.s.channel, v.epoch, {
      kind: 4,
      name: fill(3, 16),
      counter: 2,
      re: { device: bot.id, name: fill(2, 16) },
    }),
  );
  v.del(9, [v.ref(1)]);
  const { r } = v.light();
  assert.equal(r.ask(1, [names]).ok, true);
  assert.deepEqual(
    messages(play(r, [v.s.wire.got(1, names)])),
    [],
    "covered through a reply nobody fetched",
  );
  assert.ok(reply);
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
  assert.deepEqual(play(r, [tombOf(a), t.s.wire.head()]), [{ do: "rest", first: false }]);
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
  assert.deepEqual(kinds(outs), ["deletion", "rest", "rest"]);
});

test("a stub of the device's own message notes it as its own, for the sweep of a deletion it did not see (4.3 point 3)", () => {
  const t = rig();
  const bot = t.s.bot;
  const mine = t.s.wire.items.length;
  t.s.wire.put(
    4,
    message(bot, t.s.channel, t.epoch, {
      kind: 4,
      name: fill(2, 16),
      counter: 1,
      incarnation: t.s.wire.incarnation,
      re: { device: t.s.alice.first.id, name: fill(1, 16) },
    }),
  );
  t.say(1);
  t.del(9, [t.ref(1)]);
  const { r } = t.light();
  assert.deepEqual(
    r.deleted.owed(t.s.channel).map((x) => toHex(x.name).slice(0, 2)),
    [],
    "what the relay's closure erases is not owed",
  );
  assert.equal(
    r.deleted.covers(t.s.channel, {
      sender: bot.id,
      name: fill(2, 16),
      re: { device: t.s.alice.first.id, name: fill(1, 16) },
    }),
    true,
  );
  assert.ok(mine);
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
  assert.equal(r.kept.ids.length, cursor);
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
  assert.deepEqual(play(r, t.s.wire.readLight(0).slice(0, 4)), [], "the same stub again");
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
      kind: 2,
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
    kind: 2,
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

test("the headers a light reading holds are its stubs by channel in position order, a whole message the follow brings joins them, and a rewind forgets them (design 4.3 point 4)", () => {
  const t = rig();
  const at = [t.say(1), t.say(2), t.say(3)];
  const { r } = t.light();
  assert.deepEqual(
    r.headers(t.s.channel).map((x) => x.position),
    at,
  );
  assert.deepEqual(r.headers(fill(99)), [], "a channel nobody read");
  const stub = r.headers(t.s.channel)[1];
  assert.deepEqual(stub?.h.name, fill(2, 16));
  // The follow brings a message whole: its header is a stub's, so that a page can ask it once it is dropped.
  const later = t.say(4);
  play(r, t.s.wire.push(later));
  assert.deepEqual(
    r.headers(t.s.channel).map((x) => x.position),
    [...at, later],
  );
  assert.equal(r.ask(5, [later]).ok, true, "the whole message is a position a page may ask");
  const out = play(r, [t.s.wire.got(5, later), { type: "result", request: 5, code: 0 }]);
  assert.deepEqual(
    names(out),
    ["04"],
    "it passes condition 4 at its own position, delivered again",
  );
  r.take({ type: "served", incarnation: fill(8, 16) });
  assert.deepEqual(r.headers(t.s.channel), [], "another incarnation reads again from the start");
});
