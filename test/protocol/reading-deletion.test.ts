/**
 * The device's reading of deletions (deletion design 3.6) on real bytes: what is dropped, never shown,
 * judged at the relay's end, swept and kept with the store. A test named after one of the executable
 * model's ends with ` [model X]`; the model's sequences are in `actions/scripts/2026-11-13-app-protocol-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import type { Tombstone } from "../../src/protocol/deletion.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import {
  decodeMessage,
  type MessageHeader,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import { DELETION_TYPE, dropCovered, type OutboxItem } from "../../src/protocol/outbox.ts";
import { type Kept, newKept, Reading } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, type Keyed, keyed, sentBy, signedBy, signedDeletion } from "../relay/world.ts";
import { copyKept, itemList } from "../support/records.ts";
import { addChannel, kinds, play, scene } from "./reading-world.ts";

function rig() {
  const s = scene();
  const epoch = s.epoch();
  let counter = 0;
  const ref = (by: Keyed, n: number): Reference => ({ device: by.id, name: fill(n, 16) });
  const say = (by: Keyed, n: number, over: Partial<MessageHeader> = {}, content = "{}") => {
    const header = {
      channel: s.channel,
      counter: ++counter,
      epoch: epoch.id,
      sender: by.id,
      run: fill(4, 16),
      incarnation: s.wire.incarnation,
      time: 1,
      ...head("text"),
      name: fill(n, 16),
      ...over,
    };
    return s.wire.put(
      4,
      sentBy(by, sealMessage(platform, epoch.key, header, { files: [], content })),
    );
  };
  const alice = s.alice.first;
  const prompt = (n: number, over: Partial<MessageHeader> = {}) =>
    say(alice, n, { ...head("prompt"), to: s.bot.id, ...over });
  /** The bot's start of the turn of the prompt `n`, which the sequence does not hold here. */
  const started = (n: number): Reference => ({
    device: s.bot.id,
    name: fill(n, 16).fill(0xaa, 15),
  });
  /** The bot's part of the turn of the prompt `n` (alice's), in its thread. */
  const part = (n: number, prompt: number) =>
    say(s.bot, n, { ...head("piece"), re: started(prompt), thread: ref(alice, prompt) });
  const del = (n: number, targets: Reference[], by: Keyed = alice, over = {}) => {
    const sorted = [...targets].sort((a, b) =>
      (toHex(a.device) + toHex(a.name)).localeCompare(toHex(b.device) + toHex(b.name)),
    );
    return s.wire.put(
      6,
      signedDeletion(by, {
        channel: s.channel,
        signerPerson: s.alice.id,
        name: fill(n, 16),
        targets: sorted,
        ...over,
      }),
    );
  };
  /** The frames of a read from `from`, the items at `erased` as the relay serves them after erasing: a tombstone with the item's id. */
  const frames = (erased: number[] = [], from = 0): Frame[] =>
    s.wire.read(from).map((f) => {
      if (f.type !== "item" || !erased.includes(f.position) || f.kind === 5) return f;
      const id = signedId(platform, f.signed);
      const m = f.kind === 4 ? decodeMessage(f.signed) : undefined;
      const h = m?.ok ? m.value.header : undefined;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id,
          kind: f.kind,
          channel: s.channel,
          header: h && { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
  const read = (erased: number[] = [], kept?: Kept) => {
    const r = new Reading(s.who, kept);
    const outs = play(r, [s.wire.served(), ...frames(erased)]);
    return { r, outs };
  };
  const held = (by: Keyed, n: number, re?: Reference) => ({ sender: by.id, name: fill(n, 16), re });
  return { s, epoch, who: s.who, say, prompt, part, started, del, frames, read, ref, alice, held };
}

const shown = (outs: ReturnType<typeof play>) =>
  outs.flatMap((o) => (o.do === "message" ? [toHex(o.message.header.name)] : []));
const name = (n: number) => toHex(fill(n, 16));

test("a deletion drops what it covers and a part of the deleted prompt's thread never shows, before or after it [model X1]", () => {
  const t = rig();
  t.prompt(1);
  t.part(2, 1);
  t.del(9, [t.ref(t.alice, 1)]);
  t.part(3, 1); // placed after the deletion: tied to the prompt by its thread alone
  const { r, outs } = t.read();
  assert.deepEqual(shown(outs), [name(1), name(2)], "read before the deletion, so shown then");
  assert.deepEqual(kinds(outs), ["incarnation", "read", "message", "message", "deletion", "rest"]);
  const d = outs.find((o) => o.do === "deletion");
  assert.ok(d?.do === "deletion");
  assert.equal(d.deletion.scope, "messages");
  assert.equal(d.position, 6);
  // The caller drops the copies it holds: the prompt, and the part read before the deletion.
  const answer = t.started(1);
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.alice, 1)), true);
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.s.bot, 2, answer)), true);
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.alice, 7)),
    false,
    "an unrelated message stays",
  );
});

test("a message of a deleted thread the deletion does not list is covered, and what names it with it [model X8, review 1]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const inThread = { thread: root };
  t.prompt(1);
  t.del(9, [root]);
  t.prompt(5, inThread); // a second prompt of the thread, placed after the deletion
  t.say(t.s.bot, 6, { ...head("closing"), re: t.started(5), ...inThread }); // the bot's answer to it
  const { r, outs } = t.read();
  assert.deepEqual(
    shown(outs),
    [name(1)],
    "neither the prompt of the thread nor the answer to it shows",
  );
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.s.bot, 6, t.started(5))), true);
});

test("a deletion the relay would have refused is not applied: a target of a device the log never named [model X2]", () => {
  const t = rig();
  const stranger = { id: fill(77) } as Keyed;
  t.prompt(1);
  t.del(9, [t.ref(stranger, 1), t.ref(t.alice, 1)]);
  const { r, outs } = t.read();
  assert.equal(r.state, "rest");
  assert.deepEqual(kinds(outs), ["incarnation", "read", "message", "rest"]);
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.alice, 1)), false, "nothing of it applies");
});

test("a deletion that names a deletion, or one it cannot decode, or a channel it does not know", () => {
  const t = rig();
  t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)]);
  t.del(10, [t.ref(t.alice, 9)]); // names the first deletion (its signer and name)
  const { outs } = t.read();
  assert.equal(
    outs.filter((o) => o.do === "deletion").length,
    1,
    "the second is refused as the relay refuses it",
  );
  const other = rig();
  other.del(9, [other.ref(other.alice, 1)], other.alice, { channel: fill(8) });
  assert.deepEqual(other.read().outs.at(-1), {
    do: "fault",
    why: "a deletion of a channel it does not know",
  });
});

test("a tombstone is judged when the read ends: before its deletion is fine, with none it is a fault [model X5, X6]", () => {
  const t = rig();
  const at = t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)]);
  const { r, outs } = t.read([at]);
  assert.equal(r.state, "rest", "the head is the running hash: the tombstone keeps the id");
  assert.deepEqual(outs.at(-1), { do: "rest", first: true });
  assert.deepEqual(shown(outs), [], "the erased prompt is never shown");
  assert.equal(r.kept.ids.length, t.s.wire.items.length);

  const lone = rig();
  const erased = lone.prompt(1);
  const bad = lone.read([erased]);
  assert.deepEqual(bad.outs.at(-1), { do: "fault", why: "a tombstone no deletion covers" });
  assert.equal(bad.r.state, "fault");
});

test("what stays of an erased message is told to the caller: its header alone", () => {
  const t = rig();
  const at = t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)]);
  const told = t.read([at]).outs.flatMap((o) => (o.do === "tombstone" ? [o.header] : []));
  assert.deepEqual(
    told.map((h) => [toHex(h.sender), toHex(h.name)]),
    [[toHex(t.alice.id), name(1)]],
  );
});

test("a tombstone a deletion covers only through the closure is covered [model review 1]", () => {
  const t = rig();
  t.prompt(1);
  const at = t.part(2, 1);
  t.del(9, [t.ref(t.alice, 1)]);
  assert.equal(t.read([at]).r.state, "rest");
  const loose = rig();
  loose.prompt(1);
  const stray = loose.part(2, 5); // of the thread of a prompt no deletion lists
  loose.del(9, [loose.ref(loose.alice, 1)]);
  assert.equal(loose.read([stray]).r.state, "fault");
});

test("a channel's deletion ends its epochs and keys, and every later message; its tombstones are all covered [model X7, X11]", () => {
  const t = rig();
  t.prompt(1);
  t.del(9, []);
  t.part(3, 1);
  const { r, outs } = t.read();
  assert.equal(r.deleted.deleted(t.s.channel), true);
  assert.equal(r.channel(t.s.channel), undefined);
  assert.deepEqual(r.channels(), []);
  assert.equal(r.key(t.s.channel, t.epoch.id), undefined);
  assert.deepEqual(shown(outs), [name(1)], "the part placed after it never shows");
  // After the relay erased the channel, a read from 0 meets its epoch entry and message as tombstones.
  const erased = t.read([3, 4]).r;
  assert.equal(erased.state, "rest");
  assert.equal(erased.deleted.deleted(t.s.channel), true);
});

/** The kept state of a device that dropped an outbox line of `fed` in `channel`: its name is covered by something outside the sequence (design 3.2). */
const fedKept = (channel: Uint8Array, fed: Reference): Kept =>
  newKept({ fed: [{ channel, device: fed.device, name: fed.name }] });

test("a message of its own in a deleted thread is not owed a deletion: the relay's closure takes it, placed before the deletion or after [model X12, Q4]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const inThread = { thread: root };
  t.prompt(1);
  t.say(t.s.bot, 4, inThread); // a bot's line of the thread, placed between the deleting device's last read and the deletion
  t.say(t.s.bot, 8, { re: t.ref(t.alice, 1) }); // one that names the root
  t.del(9, [root]);
  t.say(t.s.bot, 5, inThread); // and one placed after it
  assert.deepEqual(t.read().r.deleted.owed(t.s.channel), []);
});

test("a message of its own that names a fed name outside the deleted thread is owed a deletion, once the read ends [model X16, Q4]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const fed = t.ref(t.s.bot, 40); // the name of an outbox line the deletion covered, which the sequence never held
  t.prompt(1);
  t.del(9, [root]);
  t.say(t.s.bot, 41, { re: fed }); // placed after a relay restart forgot the refusal of the line it names
  t.say(t.s.bot, 42, { thread: root }); // a thread member beside it: the relay takes it
  const { r } = t.read([], fedKept(t.s.channel, fed));
  assert.deepEqual(r.deleted.owed(t.s.channel), [t.ref(t.s.bot, 41)]);
  const unfed = t.read();
  assert.deepEqual(unfed.r.deleted.owed(t.s.channel), [], "with no name fed, nothing covers it");

  const swept = rig();
  swept.prompt(1);
  swept.del(9, [root]);
  swept.say(swept.s.bot, 41, { re: fed });
  swept.del(10, [swept.ref(swept.s.bot, 41)], swept.s.bot, { signer: swept.s.bot.id }); // its own deletion, read back
  assert.deepEqual(
    swept.read([], fedKept(swept.s.channel, fed)).r.deleted.owed(swept.s.channel),
    [],
    "a deletion of its own already covers it",
  );
});

test("a tombstone of a message that has a thread and no `re` is covered by its thread: a read from 0 after the relay erased the thread meets no fault [model X14, Q4]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  t.prompt(1);
  const line = t.say(t.s.bot, 4, { thread: root }); // a bot line with no `re`
  t.del(9, [root]);
  const { r, outs } = t.read([line]);
  assert.equal(r.state, "rest");
  assert.deepEqual(outs.at(-1), { do: "rest", first: true });
  const other = rig();
  other.prompt(1);
  const stray = other.say(other.s.bot, 4, { thread: other.ref(other.alice, 7) }); // a thread no deletion names
  other.del(9, [root]);
  assert.equal(other.read([stray]).r.state, "fault", "a tombstone of another thread is no one's");
});

test("a read again from 0, with the kept of the first, does not owe what its own deletion covers [model review 2]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const fed = t.ref(t.s.bot, 40);
  t.prompt(1);
  t.say(t.s.bot, 4, { re: fed });
  t.del(9, [root]);
  const first = t.read([], fedKept(t.s.channel, fed));
  assert.deepEqual(first.r.deleted.owed(t.s.channel), [t.ref(t.s.bot, 4)]);
  t.del(10, [t.ref(t.s.bot, 4)], t.s.bot, { signer: t.s.bot.id }); // its own deletion, read back
  const again = t.read([], first.r.kept);
  assert.equal(again.r.state, "rest");
  assert.deepEqual(again.r.deleted.owed(t.s.channel), []);
});

test("a part of its own that names the answer is not owed when the prompt is listed [model review 2]", () => {
  const t = rig();
  t.prompt(1);
  t.part(2, 1);
  t.del(9, [t.ref(t.alice, 1)]);
  const { r } = t.read();
  assert.deepEqual(
    r.deleted.owed(t.s.channel),
    [],
    "the closure of the listed prompt takes its parts",
  );
});

test("names fed from an outbox the deletion covered are kept with the store, and cover what names them after a restart [model review 1, finding 2]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  t.prompt(1);
  t.del(9, [root]);
  const first = t.read();
  // The bot's outbox holds a line of the deleted thread (covered by it, not by the closure), and an edit of that line (covered only through it).
  const line = {
    name: fill(40, 16),
    ...head("text"),
    thread: root,
    content: "{}",
    files: [],
  } as OutboxItem;
  const edit = {
    name: fill(41, 16),
    ...head("change"),
    re: { device: t.s.bot.id, name: line.name },
    thread: root,
    content: "{}",
    files: [],
  } as OutboxItem;
  const other = { name: fill(42, 16), ...head("text"), content: "{}", files: [] } as OutboxItem;
  const { kept, dropped } = dropCovered(first.r.deleted, t.s.channel, t.s.bot.id, [
    edit,
    other,
    line,
  ]);
  assert.deepEqual(
    dropped.map((i) => toHex(i.name)),
    [toHex(edit.name), toHex(line.name)],
    "each is covered by the thread, one at a time",
  );
  assert.deepEqual(kept, [other]);
  assert.equal(first.r.kept.fed?.length, 2);

  // After a restart the sequence is read again, and an edit of the dropped line arrives: only the kept name covers it.
  t.say(t.s.bot, 43, { ...head("change"), re: { device: t.s.bot.id, name: fill(40, 16) } });
  const kept2: Kept = copyKept(first.r.kept);
  assert.ok(!shown(t.read([], kept2).outs).includes(name(43)), "covered through the kept name");
  const fresh = t.read([], newKept());
  assert.ok(
    shown(fresh.outs).includes(name(43)),
    "and shown without it, since nothing else covers it",
  );
});

test("a chain of replies read before the deletion is covered whole, from the messages read [model X1]", () => {
  const t = rig();
  t.prompt(1);
  t.say(t.alice, 5, { ...head("change"), re: t.ref(t.alice, 1) }); // an edit of the prompt
  const thread = t.ref(t.alice, 1); // what names a message that is no root carries its thread (messages design 8)
  t.say(t.alice, 6, { ...head("change"), re: t.ref(t.alice, 5), thread }); // an edit of that edit
  t.del(9, [t.ref(t.alice, 1)]);
  const { r } = t.read();
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.alice, 6, t.ref(t.alice, 5))), true);
  assert.deepEqual(r.deleted.owed(t.s.channel), []);
});

test("the outbox rule: a channel's deletion covers a deletion in the outbox too, and a covered deletion feeds nothing", () => {
  const t = rig();
  t.del(9, []);
  const { r } = t.read();
  const mine: OutboxItem = {
    name: fill(50, 16),
    type: DELETION_TYPE,
    topic: 0,
    closes: false,
    content: "",
    files: [],
  };
  const { kept, dropped } = dropCovered(r.deleted, t.s.channel, t.s.bot.id, [mine]);
  assert.deepEqual([kept, dropped.length], [[], 1]);
  assert.equal(r.kept.fed?.length, 0, "a deletion's name is no message's");
});

test("the deletion's own name read back is in the Out, for the outbox to clear [model review 1]", () => {
  const t = rig();
  t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)], t.s.bot, { signer: t.s.bot.id });
  const d = t.read().outs.find((o) => o.do === "deletion");
  assert.ok(d?.do === "deletion");
  assert.deepEqual(d.deletion.signer, t.s.bot.id);
  assert.deepEqual(d.deletion.name, fill(9, 16));
});

test("a member of a deleted thread read before the deletion, unlisted, feeds the closure: what names it later is covered, and the relay's takes it too, so nothing is owed [model X8, unit 3 row 1, Q4]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const inThread = { thread: root };
  t.prompt(1);
  t.prompt(5, inThread); // in the thread, placed before the deletion, which does not list it
  t.del(9, [root]);
  t.say(t.s.bot, 6, { ...head("closing"), re: t.started(5), ...inThread }); // the bot's answer to it
  t.say(t.alice, 7, { ...head("change"), re: t.ref(t.alice, 5), ...inThread }); // an edit of the member
  const { r, outs } = t.read();
  assert.deepEqual(
    shown(outs),
    [name(1), name(5)],
    "read before the deletion, so shown then; nothing after",
  );
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.alice, 5)),
    true,
    "the member itself, with no thread given",
  );
  assert.deepEqual(
    r.deleted.owed(t.s.channel),
    [],
    "the relay's closure reads the thread: its answer is erased",
  );
});

test("a tombstone placed after its channel's deletion is a fault, a device entry passed off as an epoch tombstone included [unit 3 row 3, P7]", () => {
  const t = rig();
  const carol = keyed("app");
  t.s.entry(t.s.alice.add(t.s.log, carol));
  t.prompt(1);
  t.del(9, []); // the channel is deleted
  const at = t.s.entry(t.s.alice.remove(t.s.log, carol)); // a stolen device removed
  const frames = t.frames().map((f) =>
    f.type === "item" && f.kind !== 5 && f.position === at
      ? ({
          type: "item",
          position: at,
          kind: 5,
          tombstone: {
            id: signedId(platform, f.signed),
            kind: 3,
            channel: t.s.channel,
            header: undefined,
          },
        } as Frame)
      : f,
  );
  const r = new Reading(t.who);
  const outs = play(r, [t.s.wire.served(), ...frames]);
  assert.equal(r.state, "fault");
  assert.deepEqual(outs.at(-1), {
    do: "fault",
    why: "a tombstone placed after its channel's deletion",
  });
  assert.equal(r.devices.length, 3, "the removal was never read");
});

test("a deletion in a channel already deleted is not applied, and no world is built for it [unit 3 row 5, P4]", () => {
  const t = rig();
  t.prompt(1);
  t.del(9, []);
  t.del(10, [t.ref(t.alice, 1)]); // the relay answers it 12
  const { r, outs } = t.read();
  assert.equal(outs.filter((o) => o.do === "deletion").length, 1);
  assert.equal(r.deletionWorld(t.s.channel), undefined);
});

test("a deletion that does not decode, or names an unknown channel under a signature that does not hold, is not applied and is no fault; one that holds and names an unknown channel is, and so are bytes that are no deletion's [unit 3 row 5]", () => {
  const garbage = rig();
  garbage.s.wire.put(
    6,
    signedBy(garbage.alice, new Uint8Array([...labelBytes("deletion"), ...fill(3, 40)])),
  );
  assert.equal(
    garbage.read().r.state,
    "rest",
    "a deletion's label, then a form this reader does not know",
  );
  const unlabelled = rig();
  unlabelled.s.wire.put(6, signedBy(unlabelled.alice, fill(3, 40)));
  assert.deepEqual(unlabelled.read().outs.at(-1), {
    do: "fault",
    why: "an item that is not of its kind",
  });

  const forged = rig();
  forged.del(9, [forged.ref(forged.alice, 1)], keyed("app"), { channel: fill(8) });
  assert.equal(
    forged.read().r.state,
    "rest",
    "the signer is no device of the person: refused as the relay refuses it",
  );

  const known = rig();
  known.del(9, [known.ref(known.alice, 1)], known.alice, { channel: fill(8) });
  assert.deepEqual(known.read().outs.at(-1), {
    do: "fault",
    why: "a deletion of a channel it does not know",
  });
});

test("the Deleted a caller holds is the one the reading keeps, across another incarnation [unit 3 row 5]", () => {
  const t = rig();
  t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)]);
  const r = new Reading(t.who);
  play(r, [t.s.wire.served(), ...t.frames()]);
  const held = r.deleted;
  assert.equal(held.covers(t.s.channel, t.held(t.alice, 1)), true);
  const next = { ...t.s.wire.served(), incarnation: fill(77, 16) };
  r.take(next);
  assert.equal(r.deleted, held, "the same object");
  assert.equal(held.has(t.s.channel), false, "forgotten with the rewind");
});

test("owed asked again with nothing new does no work, and a new row costs what it adds, never a history's worth [unit 3 row 4]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const inThread = { thread: root };
  t.prompt(1);
  const fed = t.ref(t.alice, 250); // a name no sequence holds, fed from a dropped outbox line
  for (let i = 0; i < 60; i++) {
    t.prompt(100 + i);
    t.part(200 + i, 100 + i);
    t.say(t.s.bot, 4 + i, { thread: fed }); // the residual of the sweep: the relay's closure never meets `fed`
    t.say(t.s.bot, 64 + i, inThread); // and a member of the thread, which it takes
  }
  t.del(9, [root, t.ref(t.alice, 100)]);
  let hashes = 0;
  const counting = {
    ...t.s.who.platform,
    sha256: (b: Uint8Array) => {
      hashes++;
      return platform.sha256(b);
    },
  };
  const r = new Reading({ ...t.who, platform: counting }, fedKept(t.s.channel, fed));
  play(r, [t.s.wire.served(), ...t.frames()]);
  const first = r.deleted.owed(t.s.channel);
  assert.equal(
    first.length,
    60,
    "a bot line that names the fed name each, the relay's closure takes none",
  );
  hashes = 0;
  assert.deepEqual(r.deleted.owed(t.s.channel), first);
  assert.equal(hashes, 0, "nothing was read since");
  const before = t.s.wire.items.length;
  t.say(t.s.bot, 400, { thread: fed });
  play(r, t.s.wire.push(before));
  hashes = 0;
  assert.deepEqual(r.deleted.owed(t.s.channel).length, 61);
  assert.ok(hashes < 20, `a new row costs a few hashes, not a history's worth: ${hashes}`);
});

/** The frames of a read, the item at `at` served as the relay's own tombstone with the header `header` in `channel`: what a relay at fault writes. */
const forge = (
  t: ReturnType<typeof rig>,
  at: number,
  channel: Uint8Array,
  header: { sender: Uint8Array; name: Uint8Array; re: Reference },
): Frame[] =>
  t.frames().map((f) =>
    f.type === "item" && f.position === at && f.kind !== 5
      ? ({
          type: "item",
          position: at,
          kind: 5,
          tombstone: { id: signedId(platform, f.signed), kind: 4, channel, header },
        } as Frame)
      : f,
  );
const applied = (outs: ReturnType<typeof play>) =>
  outs.flatMap((o) => (o.do === "deletion" ? [toHex(o.channel)] : []));

test("a tombstone header the relay made up covers nothing a device holds, and the judge asks no closure that decides what is hidden [tombstone headers, 3.6 point 2]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const target = t.ref(t.alice, 2);
  t.say(t.alice, 1);
  t.say(t.alice, 2);
  t.say(t.s.bot, 3, { thread: root });
  t.del(9, [target]);
  const forgedAt = t.say(t.alice, 60);
  const r = new Reading(t.who);
  const outs = play(r, [
    t.s.wire.served(),
    ...forge(t, forgedAt, t.s.channel, { sender: t.alice.id, name: root.name, re: target }),
  ]);
  assert.equal(r.state, "rest", "the tombstone is judged covered: no fault");
  // Asked after the head, which is when the judge has run.
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.alice, 1)),
    false,
    "the message held is not covered",
  );
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.s.bot, 3), root),
    false,
    "nor a line of the bot in its thread",
  );
  assert.deepEqual(r.deleted.owed(t.s.channel), [], "the bot owes no deletion of its line");
  assert.deepEqual(
    shown(outs).slice(0, 3),
    [name(1), name(2), name(3)],
    "root and the line were shown",
  );
});

test("a tombstone header of another channel naming a message of this one does not make a real deletion of it refused [tombstone headers, 3.4]", () => {
  const t = rig();
  const other = addChannel(t.s, fill(5, 16));
  const target = t.ref(t.alice, 2);
  t.say(t.alice, 1);
  t.del(8, [target], t.alice, { channel: other.id });
  const forgedAt = t.say(t.alice, 60);
  t.del(9, [t.ref(t.alice, 1)]);
  const outs = play(new Reading(t.who), [
    t.s.wire.served(),
    ...forge(t, forgedAt, other.id, {
      sender: t.alice.id,
      name: t.ref(t.alice, 1).name,
      re: target,
    }),
  ]);
  assert.deepEqual(
    applied(outs),
    [toHex(other.id), toHex(t.s.channel)],
    "both deletions are applied",
  );
});

test("a target read signed in another channel says nothing of the deletion's own, which is applied [tombstone headers, 3.4, #641]", () => {
  const t = rig();
  const other = addChannel(t.s, fill(5, 16));
  const e = other.epoch();
  const header = {
    channel: other.id,
    counter: 100,
    epoch: e.id,
    sender: t.alice.id,
    run: fill(4, 16),
    incarnation: t.s.wire.incarnation,
    time: 1,
    ...head("text"),
    name: fill(70, 16),
  };
  t.s.wire.put(
    4,
    sentBy(t.alice, sealMessage(platform, e.key, header, { files: [], content: "{}" })),
  );
  t.del(9, [t.ref(t.alice, 70)]);
  const outs = play(new Reading(t.who), [t.s.wire.served(), ...t.frames()]);
  assert.equal(applied(outs).length, 1);
});

test("a message item the relay made up, naming a device of the person but not signed by it, grows no closure [tombstone headers, review row 14]", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const target = t.ref(t.alice, 2);
  t.say(t.alice, 1);
  t.say(t.alice, 2);
  t.say(t.s.bot, 3, { thread: root });
  t.del(9, [target]);
  // The header names the root and answers the deleted message; the checker refuses its signature before the reading notes anything.
  const stray = keyed();
  const wrong = { ...t.alice, sign: stray.sign, messageSign: stray.messageSign } as Keyed;
  const forged = t.say(wrong, 1, { re: target });
  assert.ok(forged > 3, "it is placed after the real ones");
  const r = new Reading(t.who);
  const outs = play(r, [t.s.wire.served(), ...t.frames()]);
  assert.equal(r.state, "rest");
  assert.equal(r.deleted.covers(t.s.channel, t.held(t.alice, 1)), false, "the root is not covered");
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.s.bot, 3), root),
    false,
    "nor the bot's line in its thread",
  );
  assert.deepEqual(r.deleted.owed(t.s.channel), []);
  assert.equal(
    r.deleted.covers(t.s.channel, t.held(t.alice, 1), undefined, true),
    false,
    "nor does the judge's closure",
  );
  assert.deepEqual(shown(outs).sort(), [name(1), name(2), name(3)].sort());
});

/** The frames of a read from 0, the items at `erased` as the relay's tombstones and the item at `at` as `posed` with the id the position holds: what a relay at fault serves. */
const posing = (
  t: ReturnType<typeof rig>,
  erased: number[],
  at: number,
  posed: Omit<Tombstone, "id">,
): Frame[] =>
  t.frames(erased).map((f) =>
    f.type === "item" && f.position === at
      ? ({
          type: "item",
          position: at,
          kind: 5,
          tombstone: { ...posed, id: f.kind === 5 ? f.tombstone.id : signedId(platform, f.signed) },
        } as Frame)
      : f,
  );
/** A read again from 0 with what `kept` holds, under another incarnation, as after a restart of the relay. */
const again = (t: ReturnType<typeof rig>, kept: Kept, frames: Frame[]) => {
  const r = new Reading(t.who, copyKept(kept), { incarnation: t.s.wire.incarnation });
  const outs = play(r, [{ ...t.s.wire.served(), incarnation: fill(77, 16) } as Frame, ...frames]);
  return { r, outs };
};
const NOT_READ = { do: "fault", why: "a tombstone or a stub that is not what was read there" };

test("on a read again from 0, a tombstone where this device read a device, member, deletion or epoch entry, or a message of another header, is a fault", () => {
  const t = rig();
  const carol = keyed("app");
  t.s.entry(t.s.alice.add(t.s.log, carol));
  const target = t.ref(t.alice, 1);
  const erased = t.prompt(1);
  t.prompt(2);
  const deletion = t.del(9, [target]);
  const message = t.prompt(3);
  const removal = t.s.entry(t.s.alice.remove(t.s.log, carol));
  const first = t.read([erased]);
  assert.equal(first.r.state, "rest");
  assert.equal(first.r.devices.length, 4, "the removal is read");
  const asTarget = { sender: t.alice.id, name: target.name };
  const cases: [string, number, Omit<Tombstone, "id">][] = [
    [
      "a removal as a deleted message",
      removal,
      { kind: 4, channel: t.s.channel, header: asTarget },
    ],
    ["a removal as an epoch entry", removal, { kind: 3, channel: t.s.channel }],
    ["the channel's entry 0", 2, { kind: 4, channel: t.s.channel, header: asTarget }],
    ["a deletion", deletion, { kind: 4, channel: t.s.channel, header: asTarget }],
    ["an epoch entry as a message", 3, { kind: 4, channel: t.s.channel, header: asTarget }],
    [
      "a message under a deleted one's header",
      message,
      { kind: 4, channel: t.s.channel, header: asTarget },
    ],
    [
      "a message under its own header in another channel",
      message,
      { kind: 4, channel: fill(8), header: { sender: t.alice.id, name: fill(3, 16) } },
    ],
  ];
  for (const [what, at, posed] of cases) {
    const { r, outs } = again(t, first.r.kept, posing(t, [erased], at, posed));
    assert.deepEqual(outs.at(-1), NOT_READ, what);
    assert.equal(r.state, "fault", what);
  }
});

test("on a read again from 0, an epoch entry cannot pass for the tombstone of an epoch of another channel, deleted", () => {
  const t = rig();
  const x = addChannel(t.s, fill(5, 16));
  x.epoch();
  const live = t.s.epoch(); // the conversation's next epoch
  const at = t.s.wire.items.length - 1;
  assert.ok(live);
  t.del(9, [], t.alice, { channel: x.id }); // channel x is deleted
  const first = t.read();
  assert.equal(first.r.state, "rest");
  const { r, outs } = again(t, first.r.kept, posing(t, [], at, { kind: 3, channel: x.id }));
  assert.deepEqual(outs.at(-1), NOT_READ);
  assert.equal(r.channel(t.s.channel)?.epochs.length ?? 0, 1, "the reading stopped there");
});

test("an honest relay faults nothing on a read again from 0: messages erased since, a thread erased, a channel deleted, under the same incarnation or another", () => {
  const t = rig();
  const root = t.ref(t.alice, 1);
  const a = t.prompt(1);
  const line = t.say(t.s.bot, 4, { thread: root });
  const b = t.prompt(2);
  const first = t.read();
  t.del(9, [root]);
  const second = t.read([a, line], copyKept(first.r.kept));
  assert.equal(
    second.r.state,
    "rest",
    "a message and a line of its thread erased after they were read whole",
  );
  t.del(10, [t.ref(t.alice, 2)]);
  assert.equal(
    again(t, second.r.kept, t.frames([a, line, b])).r.state,
    "rest",
    "a tombstone read before reproduces itself",
  );
  t.del(11, []);
  const gone = again(t, second.r.kept, t.frames([3, a, line, b]));
  assert.equal(gone.r.state, "rest", "the channel's epoch and messages erased");
  assert.equal(gone.r.deleted.deleted(t.s.channel), true);
  // A restart under the same incarnation reads from 0 too.
  const same = play(new Reading(t.who, copyKept(gone.r.kept)), [
    t.s.wire.served(),
    ...t.frames([3, a, line, b]),
  ]);
  assert.deepEqual(same.at(-1), { do: "rest", first: true });
});

test("a store that lost its items is not checked and is filled from the next read, whose kept holds then", () => {
  const t = rig();
  const carol = keyed("app");
  t.s.entry(t.s.alice.add(t.s.log, carol));
  const erased = t.prompt(1);
  t.del(9, [t.ref(t.alice, 1)]);
  const removal = t.s.entry(t.s.alice.remove(t.s.log, carol));
  const first = t.read([erased]);
  const old = () => newKept({ ids: copyKept(first.r.kept).ids, head: first.r.kept.head });
  const posed = {
    kind: 4,
    channel: t.s.channel,
    header: { sender: t.alice.id, name: fill(1, 16) },
  };
  const unchecked = again(t, old(), posing(t, [erased], removal, posed));
  assert.equal(unchecked.r.state, "rest", "nothing kept of the position: a first read's limit");
  const filled = again(t, old(), t.frames([erased]));
  assert.equal(filled.r.state, "rest");
  assert.equal(filled.r.kept.items.length, t.s.wire.items.length, "every position filled");
  assert.deepEqual(
    itemList(filled.r.kept.items),
    itemList(first.r.kept.items),
    "as a read with items fills it",
  );
  assert.deepEqual(
    again(t, filled.r.kept, posing(t, [erased], removal, posed)).outs.at(-1),
    NOT_READ,
  );
});
