/**
 * The app's link (app data design, 3.3 to 5): the store's writes as `AppLink` hands them to the app,
 * the state it is given back, a message opened with its own epoch's key or delivered again once that
 * key arrives, and the shown profile of a bot. The relay is the frames of `reading-world.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import { decodeDeletion } from "../../src/protocol/deletion.ts";
import { generated } from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  decodeDeviceEntry,
  encodeDeviceEntry,
  idKey,
} from "../../src/protocol/device-log.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { decodeEpochEntry } from "../../src/protocol/epochs.ts";
import { SEAL_OVERHEAD, sealBlobUnderKey } from "../../src/protocol/files.ts";
import { decodeFrame, encodeFrame, type Frame } from "../../src/protocol/frames.ts";
import { signedId } from "../../src/protocol/ids.ts";
import {
  type AppEffect,
  type AppLinkOptions,
  type AppOutbox,
  type AppPersist,
  appLink,
  type MessageView,
  type NameShown,
} from "../../src/protocol/index.ts";
import { head, readItem, rowOf, writeItem } from "../../src/protocol/items.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import {
  checkMemberEntry,
  decodeMemberEntry,
  type LoggedMember,
  spaceNonce,
} from "../../src/protocol/member-log.ts";
import {
  decodeHeader,
  decodeMessage,
  encodeHeader,
  type MessageHeader,
  type Reference,
  sealMessage,
} from "../../src/protocol/messages.ts";
import { DELETION_TYPE, Run } from "../../src/protocol/outbox.ts";
import { shortForm } from "../../src/protocol/pairing-string.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import {
  type Arrangement,
  encodeName,
  encodePersonProfile,
  encodeProfile,
  readName,
  readPersonProfile,
  readPush,
  withNoteKey,
} from "../../src/protocol/profile.ts";
import type { PushRegistration } from "../../src/protocol/push.ts";
import type { RowName } from "../../src/protocol/table.ts";
import { platform } from "../relay/support.ts";
import {
  epochEntry,
  fill,
  type Keyed,
  keyed,
  memberEntry,
  message,
  person,
  sentBy,
  signedBy,
  signedDeletion,
} from "../relay/world.ts";
import { idList, idRecords, itemList, itemRecords } from "../support/records.ts";
import { BINDING, deviceOf, gate, getsOf, RELAY_BINDING, rig } from "./app-link-rig.ts";
import { makeProof } from "./proof.ts";
import {
  addChannel,
  lateEpoch,
  lateGap,
  prompt,
  receivingOf,
  recoveryOf,
  type Scene,
  scene,
} from "./reading-world.ts";

const messages = (fx: AppEffect[]): MessageView[] =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []));
const kept = (w: AppPersist | undefined) => {
  assert.ok(w, "a write");
  return { ...w.kept, ids: idList(w.kept.ids), items: itemList(w.kept.items) };
};

test("a write of kept carries only the ids after the ones the store confirmed, and a head without the relay's id", () => {
  const s = scene();
  const epoch = s.epoch();
  s.wire.put(4, prompt(s, epoch));
  const r = rig(s);
  r.connect();
  assert.ok(r.writes[0]?.incarnation, "the incarnation's write comes first");
  assert.deepEqual(kept(r.writes[0]).ids, [], "and carries kept, as every write does [ledger M1]");
  const first = kept(r.writes.at(-1));
  assert.equal(first.from, 0);
  assert.equal(first.ids.length, s.wire.items.length);
  assert.ok(first.head);
  assert.deepEqual(Object.keys(first.head).sort(), ["chain", "mark", "n"]);
  assert.equal(first.head.n, s.wire.items.length);
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch, fill(30, 16), 2));
  r.give(s.wire.push(n), 1);
  const second = kept(r.writes.at(-1));
  assert.equal(second.from, n);
  assert.equal(second.ids.length, 1);
});

test("what was read at each position is written as the ids are, and a store written before it gets them all once, from 0", () => {
  const s = scene();
  const epoch = s.epoch();
  s.wire.put(4, prompt(s, epoch));
  const r = rig(s);
  r.connect();
  const first = kept(r.writes.at(-1));
  assert.equal(first.itemsFrom, 0);
  assert.equal(first.items.length, s.wire.items.length);
  assert.deepEqual(
    first.items.map((i) => i.kind),
    s.wire.items.map((i) => i.kind),
  );
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch, fill(30, 16), 2));
  r.give(s.wire.push(n), 1);
  const more = kept(r.writes.at(-1));
  assert.deepEqual([more.itemsFrom, more.items.length], [n, 1]);

  // A store that lost its items: the ids alone. The next pass writes them all, once.
  const ids = [...first.ids, ...more.ids];
  const old = rig(s, {
    stored: {
      ids: idRecords(ids),
      items: itemRecords([]),
      fed: [],
      head: more.head,
      putBack: false,
      fault: false,
      incarnation: s.wire.incarnation,
    },
  });
  old.connect();
  const filled = old.writes.filter((w) => w.kept.items.length > 0);
  assert.equal(filled.length, 1, "written once");
  assert.equal(kept(filled[0]).itemsFrom, 0);
  assert.deepEqual(kept(filled[0]).items, [...first.items, ...more.items]);
  assert.deepEqual(kept(filled[0]).ids, [], "and no id again");
});

test("a failed write is asked again from the same count: the ids it may have appended are written over", () => {
  const s = scene();
  s.epoch();
  const r = rig(s);
  let failures = 1;
  r.failWrites((w) => w.kept.ids.length > 0 && failures-- > 0);
  r.connect();
  const [failed, ...rest] = r.writes.filter((w) => w.kept.ids.length > 0);
  assert.equal(kept(failed).from, 0);
  assert.equal(rest.length, 0, "the failed write dropped the connection");
  r.connect(60_000);
  const again = r.writes.at(-1);
  assert.equal(kept(again).from, 0, "asked again from the count the store confirmed");
  assert.equal(kept(again).ids.length, s.wire.items.length);
});

test("messages rule 6: the app's link says the version the app gives it, before its proof", () => {
  const s = scene();
  s.epoch();
  const said = (r: ReturnType<typeof rig>) =>
    r.connect().flatMap((e) => {
      if (e.do !== "send") return [];
      const frame = decodeFrame(e.bytes, false, "relay");
      return frame.ok && ["my-version", "prove-active"].includes(frame.value.type)
        ? [frame.value.type === "my-version" ? frame.value.version : "proof"]
        : [];
    });
  assert.deepEqual(said(rig(s, { version: "0.23.0" })), ["0.23.0", "proof"]);
  assert.deepEqual(said(rig(s)), ["proof"]);
});

test("the stored state is given back: an id that differs from the relay's is a relay put back, and a stored fault never dials", () => {
  const s = scene();
  s.epoch();
  const r = rig(s);
  r.connect();
  const w = kept(r.writes.at(-1));
  const ids = w.ids.map((id, i) => (i === 1 ? fill(77) : id));
  const again = rig(s, {
    stored: {
      ids: idRecords(ids),
      items: itemRecords([]),
      fed: [],
      head: w.head,
      putBack: false,
      fault: false,
    },
  });
  const fx = again.connect();
  assert.ok(
    fx.some((e) => e.do === "dial" && e.purpose === "upload") ||
      again.writes.some((x) => x.kept.putBack),
    "the item read at a position differs: give back or put back",
  );
  const faulted = appLink(deviceOf(s), {
    relay: s.wire.key.id,
    person: s.alice.id,
    ...s.bot.device,
    stored: {
      ids: idRecords([]),
      items: itemRecords([]),
      fed: [],
      putBack: false,
      fault: true,
    },
  });
  const start = faulted.start(0);
  assert.ok(!start.some((e) => e.do === "dial"));
  assert.ok(start.some((e) => e.do === "deliver" && e.out.do === "fault"));
});

test("a message of an older epoch opens with its own epoch's key [ledger F4]", () => {
  const s = scene();
  const old = s.epoch();
  s.epoch();
  const m = message(s.alice.first, s.channel, old, { ...head("text"), name: fill(31, 16) });
  s.wire.put(4, m);
  const r = rig(s);
  const [view] = messages(r.connect());
  assert.ok(view);
  assert.equal(view.text, "{}");
  assert.equal(view.again, false);
  assert.equal(view.position, s.wire.items.length - 1);
  assert.equal(rowOf(view), "text");
  assert.deepEqual(view.files, []);
});

test("a message whose key arrives later, with the recovery key, is delivered unopened, then again, opened", () => {
  const s = scene();
  const { epoch } = lateEpoch(s);
  s.wire.put(4, message(s.alice.first, s.channel, epoch, { ...head("text"), name: fill(32, 16) }));
  const r = rig(s);
  const [unopened] = messages(r.connect());
  assert.ok(unopened);
  assert.equal(unopened.text, undefined);
  assert.equal(unopened.files, undefined);
  const fx = r.holdRecovery(1);
  const [opened] = messages(fx);
  assert.ok(opened, "delivered again once the key is held");
  assert.equal(opened.again, true);
  assert.equal(opened.position, unopened.position);
  assert.equal(opened.text, "{}");
  const n = s.wire.items.length;
  s.wire.put(
    4,
    message(s.alice.first, s.channel, epoch, { ...head("text"), name: fill(34, 16), counter: 2 }),
  );
  const later = messages(r.give(s.wire.push(n), 61_000));
  assert.deepEqual(
    later.map((v) => [v.position, v.again]),
    [[n, false]],
    "the waiting message is delivered again once",
  );
});

test("a bot's profile is told once when it changes", () => {
  const s = scene({ space: true });
  const epoch = s.epoch();
  const profile = (name: string, n: number) =>
    sentBy(
      s.bot,
      sealMessage(
        platform,
        epoch.key,
        {
          channel: s.channel,
          counter: n,
          epoch: epoch.id,
          sender: s.bot.id,
          run: fill(4, 16),
          incarnation: s.wire.incarnation,
          time: 1_700_000_000_000,
          ...head("profile"),
          name: fill(40 + n, 16),
        },
        { files: [], content: encodeProfile({ name }) },
      ),
    );
  s.wire.put(4, profile("mini", 1));
  const talk = addChannel(s, fill(9, 16));
  const talkEpoch = talk.epoch();
  s.wire.put(
    4,
    message(s.alice.first, talk.id, talkEpoch, { ...head("text"), name: fill(33, 16) }),
  );
  const r = rig(s);
  const told = r.connect().filter((e) => e.do === "profile");
  assert.equal(told.length, 1);
  assert.equal(told[0]?.do === "profile" && told[0].profile?.name, "mini");
  const n = s.wire.items.length;
  s.wire.put(4, profile("mini-dev", 2));
  const next = r.give(s.wire.push(n), 1).filter((e) => e.do === "profile");
  assert.equal(next.length, 1);
  assert.equal(next[0]?.do === "profile" && next[0].profile?.name, "mini-dev");
});

/** A profile of `bot` in `channel`, sealed in `epoch`. */
function profileIn(
  s: Scene,
  channel: Bytes,
  epoch: { id: Bytes; key: Bytes },
  name: string,
  n: number,
) {
  return sentBy(
    s.bot,
    sealMessage(
      platform,
      epoch.key,
      {
        channel,
        counter: n,
        epoch: epoch.id,
        sender: s.bot.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("profile"),
        name: fill(60 + n, 16),
      },
      { files: [], content: encodeProfile({ name }) },
    ),
  );
}

test("personal space 2.3, review K1: the space and a spare are no conversation: no message view of theirs reaches the screen, and the profile still does", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, profileIn(s, s.channel, home, "mini", 1));
  const spare = addChannel(s, spaceNonce(platform, s.alice.id), "bot");
  s.wire.put(4, profileIn(s, spare.id, spare.epoch(), "rogue", 2));
  const talk = addChannel(s, fill(9, 16));
  s.wire.put(
    4,
    message(s.alice.first, talk.id, talk.epoch(), { ...head("text"), name: fill(33, 16) }),
  );
  const fx = rig(s).connect();
  assert.deepEqual(
    messages(fx).map((m) => Buffer.from(m.channel).toString("hex")),
    [Buffer.from(talk.id).toString("hex")],
    "only the conversation channel's message",
  );
  const told = fx.flatMap((e) => (e.do === "profile" && e.profile ? [e.profile.name] : []));
  assert.deepEqual(told, ["mini"], "review K5: the space's profile, not the spare's");
});

test("a relay recreated reads the profiles again, and tells nothing when the shown one is the same", () => {
  const s = scene({ space: true });
  const epoch = s.epoch();
  s.wire.put(
    4,
    sentBy(
      s.bot,
      sealMessage(
        platform,
        epoch.key,
        {
          channel: s.channel,
          counter: 1,
          epoch: epoch.id,
          sender: s.bot.id,
          run: fill(4, 16),
          incarnation: s.wire.incarnation,
          time: 1_700_000_000_000,
          ...head("profile"),
          name: fill(41, 16),
        },
        { files: [], content: encodeProfile({ name: "mini" }) },
      ),
    ),
  );
  const r = rig(s);
  assert.equal(r.connect().filter((e) => e.do === "profile").length, 1);
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  const fx = r.connect(60_000);
  const inc = fx.find((e) => e.do === "deliver" && e.out.do === "incarnation");
  assert.ok(inc?.do === "deliver" && inc.out.do === "incarnation" && inc.out.changed);
  assert.deepEqual(
    fx.filter((e) => e.do === "profile"),
    [],
    "the same profile read again is no change",
  );
});

/** A message of the bot's own of `kind` in `channel`, sealed in `epoch`, with `content`. */
function botItem(
  s: Scene,
  channel: Bytes,
  epoch: { id: Bytes; key: Bytes },
  row: RowName,
  content: string,
  n: number,
) {
  return sentBy(
    s.bot,
    sealMessage(
      platform,
      epoch.key,
      {
        channel,
        counter: n,
        epoch: epoch.id,
        sender: s.bot.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head(row),
        name: fill(80 + n, 16),
      },
      { files: [], content },
    ),
  );
}
const usageAt = (at: number) =>
  writeItem("usage", { at, session: { percent: 5, resetsAt: null }, week: null });
const usages = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "usage" ? [e.usage?.at ?? null] : []));

test("paged-history design 4.8: a bot's usage is told once when it changes, from the person's space alone; a `usage` item never reaches the screen as a message", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(10), 1));
  const spare = addChannel(s, spaceNonce(platform, s.alice.id), "bot");
  s.wire.put(4, botItem(s, spare.id, spare.epoch(), "usage", usageAt(999), 2));
  const talk = addChannel(s, fill(9, 16));
  s.wire.put(
    4,
    message(s.alice.first, talk.id, talk.epoch(), { ...head("text"), name: fill(33, 16) }),
  );
  const r = rig(s);
  const fx = r.connect();
  assert.deepEqual(usages(fx), [10], "the space's usage, not the spare's");
  assert.equal(
    messages(fx).some((m) => rowOf(m) === "usage"),
    false,
  );
  const n = s.wire.items.length;
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(20), 3));
  assert.deepEqual(usages(r.give(s.wire.push(n), 1)), [20], "a newer one is told");
  const m = s.wire.items.length;
  s.wire.put(4, botItem(s, s.channel, home, "usage", "{", 4));
  assert.deepEqual(
    usages(r.give(s.wire.push(m), 2)),
    [],
    "one that does not read leaves the earlier",
  );
  const o = s.wire.items.length;
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(20), 5));
  assert.deepEqual(usages(r.give(s.wire.push(o), 3)), [], "the same usage again is no change");
});

test("paged-history design 4.8: a relay recreated reads the usage again and tells nothing when the shown one is the same", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(10), 1));
  const r = rig(s);
  assert.deepEqual(usages(r.connect()), [10]);
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  assert.deepEqual(usages(r.connect(60_000)), [], "the same usage read again is no change");
});

test("paged-history design 4.8: a bot's state in a conversation channel reaches the screen as a message view with its content, as an answer does", () => {
  const s = scene({ space: true });
  const talk = addChannel(s, fill(9, 16));
  const epoch = talk.epoch();
  const content = writeItem("channel", {
    folder: "/work/docs",
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
  });
  s.wire.put(4, botItem(s, talk.id, epoch, "channel", content, 1));
  const [view] = messages(rig(s).connect()).filter((m) => rowOf(m) === "channel");
  assert.ok(view, "delivered");
  assert.equal(view.text, content);
  assert.deepEqual(view.channel, talk.id);
});

/**
 * A late epoch whose key comes inside a call that reads the relay: the link holds the recovery key from the start, and the
 * platform refuses to open with it until `open` is called; the next epoch entry read makes the reading try its seals again.
 */
function keyInTheCall(s: Scene) {
  const { epoch } = lateEpoch(s);
  const { on, open } = gate(s);
  const r = () => {
    const made = rig(s, {}, s.bot, on);
    made.holdRecovery(0);
    return made;
  };
  /** From here the key opens, and a new epoch is on the wire: reading it brings the key. */
  const comes = () => {
    open();
    s.epoch();
  };
  return { epoch, rig: r, open, comes };
}

test("a message opened by a key that came in a call ending with a persist is delivered before that persist", () => {
  const s = scene();
  const late = keyInTheCall(s);
  s.wire.put(
    4,
    message(s.alice.first, s.channel, late.epoch, { ...head("text"), name: fill(35, 16) }),
  );
  const r = late.rig();
  r.connect();
  r.drop(1);
  const from = s.wire.items.length;
  s.wire.put(
    4,
    message(s.alice.first, s.channel, late.epoch, {
      ...head("text"),
      name: fill(36, 16),
      counter: 2,
    }),
  );
  late.comes();
  const fx = r.connectInOne(60_000, from);
  assert.equal(messages(fx).filter((v) => v.again).length, 1);
});

/**
 * A call that brings the waiting message's key (a new epoch entry) and then a refusal, in one chunk: the link reads nothing after the refusal, so
 * what follows it in the list is the view of content received before it (#314). Returns the effects of the call, and the unopened view's position.
 */
function keyThenRefusal(refusal: Extract<Frame, { type: "refused" }> | "fault") {
  const s = scene();
  const late = keyInTheCall(s);
  s.wire.put(
    4,
    message(s.alice.first, s.channel, late.epoch, { ...head("text"), name: fill(39, 16) }),
  );
  const r = late.rig();
  const [unopened] = messages(r.connect());
  assert.ok(unopened && unopened.text === undefined, "the message waits for its key");
  r.drop(1);
  const from = s.wire.items.length;
  late.comes();
  r.connect(60_000, from, (frames) => frames.slice(0, 1)); // the position alone: the epoch comes in the call under test
  const bad = s.wire.head(s.wire.items.length, fill(1)); // a head the link's chain does not match: a fault
  const [entry] = s.wire.push(from);
  assert.ok(entry);
  const fx = r.chunk([entry, refusal === "fault" ? bad : refusal], 60_001);
  return { fx, lists: r.lists, position: unopened.position };
}

const outsOf = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "deliver" ? [e.out.do] : e.do === "persist" ? ["persist"] : []));

test("a refused 3 and the message its key opened in the same call: the list holds the refusal, then the opened message (#314)", () => {
  const { fx, position } = keyThenRefusal({ type: "refused", reason: 3 });
  assert.deepEqual(outsOf(fx), ["refused", "message"]);
  const [opened] = messages(fx);
  assert.ok(opened);
  assert.equal(opened.position, position);
  assert.equal(opened.again, true);
  assert.equal(opened.text, "{}", "opened, not the unopened view again");
});

test("a put-back (refused 6) or a fault in the call that brings a key: the opened message goes before the persist, nothing follows the refusal (#314)", () => {
  for (const refusal of [{ type: "refused", reason: 6 }, "fault"] as const) {
    const { fx, lists, position } = keyThenRefusal(refusal);
    const ending = refusal === "fault" ? "fault" : "put-back";
    assert.deepEqual(outsOf(fx), ["message", "persist", ending], ending);
    assert.equal(messages(fx)[0]?.position, position, ending);
    assert.deepEqual(outsOf(lists.at(-1) ?? []), [ending], `${ending} ends the last list`);
  }
});

test("a waiting message that does not open under its key is not delivered again", () => {
  const s = scene();
  const { epoch } = lateEpoch(s);
  const other = { id: epoch.id, key: platform.random(32) }; // sealed under a key that is not the epoch's
  s.wire.put(4, message(s.alice.first, s.channel, other, { ...head("text"), name: fill(37, 16) }));
  const r = rig(s);
  assert.equal(messages(r.connect()).length, 1);
  assert.deepEqual(messages(r.holdRecovery(1)), []);
});

test("a relay recreated empties the waiting list: a message is delivered again once, from the new pass", () => {
  const s = scene();
  const late = keyInTheCall(s);
  s.wire.put(
    4,
    message(s.alice.first, s.channel, late.epoch, { ...head("text"), name: fill(38, 16) }),
  );
  const r = late.rig();
  r.connect();
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  late.open(); // no new entry: the new pass is the first to open with it
  const views = messages(r.connect(60_000));
  assert.deepEqual(
    views.map((v) => [v.again, v.text]),
    [[true, "{}"]],
    "the new pass opens it at once, told again to the screens that hold it unopened; the old waiting entry is gone",
  );
});

type Devices = Extract<AppEffect, { do: "devices" }>;
const devicesOf = (fx: AppEffect[]): Devices[] =>
  fx.flatMap((e) => (e.do === "devices" ? [e] : []));
const frameTypes = (fx: AppEffect[]) =>
  fx.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    assert.ok(g.ok);
    return [g.value.type];
  });

test("device pairing 3.5.7 enrol goes before the proof until the first served, then never", () => {
  const s = scene({ space: true });
  s.epoch(); // a channel with no epoch is the keeper's to start, which sends a submit after the read
  const enrol = { secret: fill(3), signed: s.alice.genesis.signed, sig: s.alice.genesis.sig };
  const r = rig(s, { enrol });
  // The two `about`s go between the proof and the first read (#705).
  const first = ["enrol", "prove-active", "about", "about", "read-light"];
  assert.deepEqual(frameTypes(r.connect()).slice(0, 5), first);
  r.drop(10);
  assert.deepEqual(frameTypes(r.connect(2000)).slice(0, 2), ["prove-active", "read"]);
});

test("device pairing 3.5 AppLink.enrol refuses a secret that cannot be framed, and any once served has cleared it", () => {
  const s = scene();
  const enrol = { secret: fill(3), signed: s.alice.genesis.signed, sig: s.alice.genesis.sig };
  const r = rig(s, { enrol });
  const first = r.connect();
  assert.equal(first.filter((e) => e.do === "enrolled").length, 1, "served tells the app once");
  assert.throws(() => rig(s, { enrol: { ...enrol, secret: fill(3, 31) } }), RangeError);
  assert.deepEqual(r.link.enrol(fill(3, 31), enrol.signed, enrol.sig), {
    ok: false,
    error: "bad-input",
  });
  assert.deepEqual(r.link.enrol(enrol.secret, enrol.signed, enrol.sig), {
    ok: false,
    error: "bad-input",
  });
  r.drop(10);
  assert.deepEqual(
    frameTypes(r.connect(2000)).slice(0, 2),
    ["prove-active", "read"],
    "served cleared the enrolment: the setter does not bring it back",
  );
});

test("device pairing 3.5 AppLink.enrol on a link not yet served hands the secret to the next connection", () => {
  const s = scene();
  s.epoch();
  const enrol = { secret: fill(3), signed: s.alice.genesis.signed, sig: s.alice.genesis.sig };
  const r = rig(s);
  assert.deepEqual(r.link.enrol(enrol.secret, enrol.signed, enrol.sig), {
    ok: true,
    value: undefined,
  });
  assert.deepEqual(frameTypes(r.connect()).slice(0, 2), ["enrol", "prove-active"]);
});

test("device pairing 3.6 addDevice and removeDevice are busy until the log is at rest", () => {
  const s = scene();
  const r = rig(s);
  const other = keyed();
  const proof = makeProof(platform, other.sign, s.alice.id, other.device);
  assert.deepEqual(r.link.addDevice({ device: other.device, proof }, 5), {
    ok: false,
    error: "busy",
  });
  assert.deepEqual(r.link.removeDevice(s.alice.first.id, 5), { ok: false, error: "busy" });
});

test("device pairing 3.6 addDevice answers bad-input to a pairing of the wrong shape, never throws", () => {
  const s = scene();
  const r = rig(s);
  r.connect();
  const other = keyed();
  const proof = makeProof(platform, other.sign, s.alice.id, other.device);
  const cases = [
    { device: { ...other.device, kind: "robot" }, proof },
    { device: { ...other.device, signing: fill(1, 64) }, proof },
    { device: other.device, proof: "x" },
    { device: other.device, proof: fill(1, 63) },
    {},
  ];
  for (const bad of cases)
    assert.deepEqual(r.link.addDevice(bad as never, 5), { ok: false, error: "bad-input" });
});

test("device pairing 4.2 the devices effect: every device the log names, at the first rest", () => {
  const s = scene();
  const fx = devicesOf(rig(s).connect());
  assert.equal(fx.length, 1);
  assert.deepEqual(fx[0], {
    do: "devices",
    person: s.alice.id,
    length: 2,
    last: s.log[1]?.id,
    entries: s.log.map((e) => e.id),
    self: s.bot.id,
    devices: [
      {
        id: s.alice.first.id,
        kind: "app",
        active: true,
        addedBy: null,
        position: 0,
        short: shortForm(platform, s.alice.first.device),
      },
      {
        id: s.bot.id,
        kind: "bot",
        active: true,
        addedBy: s.alice.first.id,
        position: 1,
        short: shortForm(platform, s.bot.device),
      },
    ],
  });
});

test("device pairing 4.2 a link that remembers no read tells the devices of a cut or forked log; one that remembers its read never rests on them", () => {
  const s = scene();
  s.epoch();
  const phone = keyed();
  s.entry(s.alice.add(s.log, phone));
  const before = [...s.log];
  s.entry(s.alice.remove(s.log, phone)); // the last item on the wire
  const r = rig(s);
  assert.equal(devicesOf(r.connect()).at(-1)?.length, 4);
  const ids = r.writes.flatMap((w) => idList(w.kept.ids));
  const stored = {
    ids: idRecords(ids),
    items: itemRecords([]),
    fed: [],
    head: kept(r.writes.at(-1)).head,
    putBack: false,
    fault: false,
  };
  const removal = s.wire.items.pop();
  assert.ok(removal?.kind === 1);
  const fork = s.alice.entry(before, { kind: "remove", device: s.alice.first.id }, phone);
  for (const [what, served] of [
    ["cut", []],
    ["forked", [{ kind: 1, ...fork }]],
  ] as const) {
    s.wire.items.push(...served);
    const fresh = devicesOf(rig(s).connect()).at(-1);
    assert.equal(fresh?.length, what === "cut" ? 3 : 4, `${what}: read to rest and told`);
    const again = rig(s, { stored });
    const fx = again.connect();
    assert.deepEqual(devicesOf(fx), [], `${what}: never at rest against what was read`);
    assert.ok(
      fx.some((e) => e.do === "dial" && e.purpose === "upload") ||
        again.writes.some((x) => x.kept.putBack),
      `${what}: give back or put back`,
    );
    s.wire.items.splice(s.wire.items.length - served.length);
  }
});

test("device pairing 4.2 the devices effect comes again only when the log changed, removed devices kept", () => {
  const s = scene();
  const epoch = s.epoch();
  const r = rig(s);
  r.connect();
  let n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch));
  assert.deepEqual(devicesOf(r.give(s.wire.push(n), 1)), [], "no change in the log, no effect");
  const other = keyed();
  n = s.wire.items.length;
  s.entry(s.alice.add(s.log, other));
  const added = devicesOf(r.give(s.wire.push(n), 2));
  assert.equal(added.length, 1);
  assert.equal(added[0]?.length, 3);
  assert.equal(added[0]?.devices.at(-1)?.active, true);
  n = s.wire.items.length;
  s.entry(s.alice.remove(s.log, other));
  const removed = devicesOf(r.give(s.wire.push(n), 3));
  assert.equal(removed[0]?.length, 4);
  assert.deepEqual(removed[0]?.devices.at(-1), {
    id: other.id,
    kind: "app",
    active: false,
    addedBy: s.alice.first.id,
    position: 2,
    short: shortForm(platform, other.keys),
  });
});

test("a message whose sender the log read at its position does not show active is not shown, by a page or by the follow; one it sent before its removal stays shown", () => {
  const s = scene();
  const x = keyed("app");
  s.entry(s.alice.add(s.log, x));
  const old = s.epoch(); // x is a recipient
  let counter = 0;
  const byX = (n: number) =>
    s.wire.put(
      4,
      message(x, s.channel, old, {
        ...head("text"),
        name: fill(n, 16),
        counter: ++counter,
        incarnation: s.wire.incarnation,
      }),
    );
  byX(41);
  s.entry(s.alice.remove(s.log, x));
  s.epoch(); // the next epoch, without x
  byX(42); // under the epoch x held, placed after its removal
  const names = (fx: AppEffect[]) => messages(fx).map((m) => toHex(m.name));
  const r = rig(s);
  const paged = names(r.connect());
  assert.ok(paged.includes(toHex(fill(41, 16))), "sent while x was active: shown");
  assert.equal(paged.includes(toHex(fill(42, 16))), false, "sent after its removal: not shown");
  const n = s.wire.items.length;
  byX(43);
  assert.deepEqual(names(r.give(s.wire.push(n), 5)), [], "nor one the follow brings");
});

test("a copy of a removed device's message, placed after the removal and read whole before the original's page, takes nothing from it: the original is shown [model L16]", () => {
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
  s.wire.put(4, sent);
  s.entry(s.alice.remove(s.log, x));
  s.epoch(); // the next epoch, without x
  const r = rig(s);
  r.answering(false);
  const names = (fx: AppEffect[]) => messages(fx).map((m) => toHex(m.name));
  const launched = r.serve(r.connect());
  assert.equal(r.link.loaded, true);
  assert.deepEqual(names(launched), [], "the original waits for a page");
  const from = s.wire.items.length;
  s.wire.put(4, { ...sent }); // the same bytes again, after the removal, read whole in the follow
  assert.deepEqual(names(r.give(s.wire.push(from), 5)), [], "the copy is not shown");
  const page = r.link.page(s.channel, 6);
  assert.ok(typeof page === "object");
  assert.deepEqual(names(r.serve(page.effects, 6)), [toHex(fill(41, 16))], "the original is");
});

test("device pairing 3.4, 3.6 addDevice builds an entry the log accepts and sends nothing", () => {
  const s = scene();
  const r = rig(s, {}, s.alice.first); // M1: only an app signs an add, and the scene's bot is not one
  r.connect();
  const other = keyed();
  const proof = makeProof(platform, other.sign, s.alice.id, other.device);
  const built = r.link.addDevice({ device: other.device, proof }, 5);
  assert.ok(built.ok, JSON.stringify(built));
  const verdict = checkDeviceEntry(platform, s.log, built.value.signed, built.value.sig);
  assert.ok(verdict.ok);
  assert.deepEqual(verdict.value.id, built.value.id);
  assert.equal((verdict.value.entry as { signer: Bytes }).signer.join(), s.alice.first.id.join());
});

test("device pairing 3.4 addDevice refuses a proof for another person and a device already named", () => {
  const s = scene();
  const r = rig(s);
  r.connect();
  const other = keyed();
  const stranger = makeProof(platform, other.sign, fill(8), other.device);
  assert.deepEqual(r.link.addDevice({ device: other.device, proof: stranger }, 5), {
    ok: false,
    error: "proof",
  });
  const own = makeProof(platform, s.bot.sign, s.alice.id, s.bot.device);
  assert.deepEqual(r.link.addDevice({ device: s.bot.device, proof: own }, 5), {
    ok: false,
    error: "named",
  });
});

test("device pairing 3.9 removeDevice builds a remove the log accepts, and refuses this device", () => {
  const s = scene();
  const r = rig(s, {}, s.alice.first); // M1: only an app signs a remove
  r.connect();
  assert.deepEqual(r.link.removeDevice(s.alice.first.id, 5), { ok: false, error: "bad-input" });
  const built = r.link.removeDevice(s.bot.id, 5);
  assert.ok(built.ok);
  assert.ok(checkDeviceEntry(platform, s.log, built.value.signed, built.value.sig).ok);
});

/** The frames the effects send, decoded, in order. */
const sentFrames = (fx: AppEffect[]): Frame[] =>
  fx.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    assert.ok(g.ok);
    return [g.value];
  });
type Sent<T extends Frame["type"]> = Extract<Frame, { type: T }>;
const only = <T extends Frame["type"]>(fx: AppEffect[], type: T): Sent<T>[] =>
  sentFrames(fx).filter((f): f is Sent<T> => f.type === type);
const epochSubmits = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 3);

test("keys design 4: a seal to this app that does not open brings one renew, and no other once it is placed", () => {
  const s = scene();
  s.epoch();
  lateEpoch(s); // a generation whose seal to each device holds another secret
  const r = rig(s, {}, s.alice.first);
  const connected = r.connect();
  const renews = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 1);
  assert.equal(renews(connected).length, 1);
  assert.deepEqual(epochSubmits(connected), [], "no epoch without the current secret");
  // Unanswered: what the next read still lacks is owed again, and built again with a new secret.
  r.drop(11);
  const again = r.connect(2000);
  assert.equal(renews(again).length, 1);
  const after = drive(s, r, again, 2001);
  assert.equal(renews(after).length, 1, "placed, it brings no other");
  assert.equal(r.link.renewOwed(), false);
  assert.ok(epochSubmits(after).length > 0, "then the channel's epoch starts");
});

test("keys design 4: a renew the relay refused is not sent again for the same state of the log", () => {
  const s = scene();
  s.epoch();
  lateEpoch(s);
  const r = rig(s, {}, s.alice.first);
  const renews = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 1);
  const connected = r.connect();
  const [first] = renews(connected);
  assert.ok(first);
  assert.deepEqual(renews(r.give([s.wire.head()], 3)), [], "nothing is sent twice while pending");
  const answered = r.give([{ type: "result", request: first.request, code: 1 }], 4);
  assert.deepEqual(renews(answered), [], "no answer is a rest: nothing loops");
  assert.deepEqual(renews(r.give([s.wire.head()], 5)), [], "once for that entry");
});

test("keys design 4: a key store that fails under an earlier secret leaves no old key done with", () => {
  const s = scene();
  s.epoch();
  // A `renew` whose block holds nothing: the first secret comes from the first seal alone.
  const at = {
    person: s.alice.id,
    seq: s.log.length,
    prev: s.log.at(-1)?.id as Bytes,
    signer: s.alice.first.id,
  };
  const renew = generated(platform, s.log, at, { kind: "renew" }, new Map());
  s.entry(signedBy(s.alice.first, encodeDeviceEntry(renew)));
  const app = s.alice.first;
  let opens = 0;
  const flaky: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) => {
      if (a[0] === receivingOf(app) && ++opens === 2) throw new Error("the key store failed");
      return platform.hpkeOpen(...a);
    },
  });
  const r = rig(s, {}, app, flaky);
  const connected = r.connect();
  assert.equal(r.link.renewOwed(), true, "what the last block lacks is not known yet");
  assert.deepEqual(
    only(connected, "submit").filter((f) => f.kind === 1),
    [],
  );
});

test("keys design 4: a key store that fails once is not a seal that does not open: no renew, and the next rest learns", () => {
  const s = scene();
  s.epoch();
  const app = s.alice.first;
  let fails = 1;
  const flaky: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) => {
      if (a[0] === receivingOf(app) && fails-- > 0) throw new Error("the key store failed");
      return platform.hpkeOpen(...a);
    },
  });
  const r = rig(s, {}, app, flaky);
  const connected = r.connect();
  // Kind 2 is the space's entry, owed whatever the keys.
  const owed = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind !== 2);
  assert.deepEqual(owed(connected), []);
  assert.ok(
    connected.some((f) => f.do === "key-store-failed"),
    "the host has a word to log",
  );
  assert.equal(
    r.writes.some((w) => "fault" in w),
    false,
  );
  assert.equal(r.link.epochs()[0]?.open, false);
  assert.equal(r.link.renewOwed(), true, "what it holds is not known: no old key is done with");
  const pushed = r.give([s.wire.head()], 5);
  assert.deepEqual(owed(pushed), []);
  assert.equal(r.link.epochs()[0]?.open, true);
  assert.equal(r.link.renewOwed(), false);
});

test("keys design 4: a key store that fails as a renew is written loses nothing of the call, and a later one writes it", () => {
  const s = scene();
  s.epoch();
  lateEpoch(s);
  const app = s.alice.first;
  let fails = 1;
  const flaky: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) => {
      // The probe an app opens before it writes a `renew`: nothing else asks under this label.
      if (Buffer.from(a[2]).equals(labelBytes("reading-probe")) && fails-- > 0)
        throw new Error("the key store failed");
      return platform.hpkeOpen(...a);
    },
  });
  const r = rig(s, {}, app, flaky);
  const renews = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 1);
  const connected = r.connect();
  assert.ok(connected.some((f) => f.do === "key-store-failed"));
  assert.ok(
    connected.some((f) => f.do === "loaded"),
    "the rest of the call's list is whole",
  );
  // A later call writes it, one of the connection's own or the next push.
  assert.equal(renews([...connected, ...r.give([s.wire.head()], 5)]).length, 1);
});

test("keys design 4 and 5: an app that cannot open a seal made to its own key writes no renew and starts no epoch", () => {
  const s = scene();
  s.epoch();
  s.entry(s.alice.entry(s.log, { kind: "renew" })); // the channel is closed: an app with its secret starts the next
  const app = s.alice.first;
  const broken: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) =>
      a[0] === receivingOf(app) ? { ok: false, error: "open-failed" } : platform.hpkeOpen(...a),
  });
  const r = rig(s, {}, app, broken);
  assert.deepEqual(
    only(r.connect(), "submit").filter((f) => f.kind !== 2),
    [],
  );
});

test("device pairing 3.11 the app starts the epoch of a closed channel, and no epoch when one is open", () => {
  const s = scene();
  const first = s.epoch();
  s.entry(s.alice.entry(s.log, { kind: "renew" }));
  const [start] = epochSubmits(rig(s).connect());
  assert.ok(start, "the closed channel gets its next epoch");
  const decoded = decodeEpochEntry(start.signed);
  assert.ok(decoded.ok);
  assert.equal(decoded.value.seq, 1);
  assert.deepEqual(decoded.value.prev, first.id);
  assert.deepEqual(decoded.value.signerDevice, s.bot.id);
  // Another device started it first: the channel is open, nothing is submitted.
  const t = scene();
  t.epoch();
  t.entry(t.alice.entry(t.log, { kind: "renew" }));
  t.epoch();
  assert.deepEqual(epochSubmits(rig(t).connect()), []);
});

test("keys design 4: without the current reading secret checkPairing answers busy, as addDevice does", () => {
  const s = scene();
  s.epoch();
  lateEpoch(s); // a generation whose seal to this app holds another secret
  const r = rig(s, {}, s.alice.first);
  r.connect();
  const other = keyed();
  const pairing = {
    device: other.device,
    proof: makeProof(platform, other.sign, s.alice.id, other.device),
  };
  assert.deepEqual(r.link.addDevice(pairing, 5), { ok: false, error: "busy" });
  assert.deepEqual(r.link.checkPairing(pairing, 5), { ok: false, error: "busy" });
});

test("device pairing 3.4 checkPairing says what addDevice would refuse, without signing", () => {
  const s = scene();
  const r = rig(s);
  assert.deepEqual(r.link.checkPairing({ device: keyed().device, proof: fill(1, 64) }, 5), {
    ok: false,
    error: "busy",
  });
  r.connect();
  const other = keyed();
  const proof = makeProof(platform, other.sign, s.alice.id, other.device);
  assert.deepEqual(r.link.checkPairing({ device: other.device, proof }, 5), { ok: true });
  const stranger = makeProof(platform, other.sign, fill(8), other.device);
  assert.deepEqual(r.link.checkPairing({ device: other.device, proof: stranger }, 5), {
    ok: false,
    error: "proof",
  });
  const own = makeProof(platform, s.bot.sign, s.alice.id, s.bot.device);
  assert.deepEqual(r.link.checkPairing({ device: s.bot.device, proof: own }, 5), {
    ok: false,
    error: "named",
  });
  assert.deepEqual(r.link.checkPairing({} as never, 5), { ok: false, error: "bad-input" });
});

// New channel and the app's outbox (design 2026-11-21, 3 and 7): the app is alice's first device, the bot is the scene's.
type Rig = ReturnType<typeof rig>;
const homed = new WeakSet<Scene>();
// The app finds the person's space at rest or makes it (personal space design 3): these scenes already hold one, so a creation here is the test's own.
const appRig = (s: Scene, over: Partial<AppLinkOptions> = {}) => {
  if (!homed.has(s) && !s.members[0]?.space) {
    homed.add(s);
    addChannel(s, spaceNonce(platform, s.alice.id)).epoch();
  }
  return rig(s, over, s.alice.first);
};
const outboxes = (fx: AppEffect[]): AppOutbox[] =>
  fx.flatMap((e) => (e.do === "write" ? [e.outbox] : []));
const draftTo = (s: Scene, text = "hi") => ({
  ...head("prompt"),
  to: s.bot.id,
  content: JSON.stringify({ text }),
});
const fxOf = <D extends AppEffect["do"]>(fx: AppEffect[], d: D) =>
  fx.filter((e): e is Extract<AppEffect, { do: D }> => e.do === d);
const itemsOf = (o: AppOutbox | undefined, channel: Bytes) =>
  o?.channels.find((c) => bytesEqual(c.channel, channel))?.items ?? [];
type Code = Sent<"result">["code"];
const results = (fx: AppEffect[], code: Code): Frame[] =>
  only(fx, "submit").map((f): Frame => ({ type: "result", request: f.request, code }));

/** The relay takes what the effects submitted, in order, answers `code`, and pushes it to the reading. */
function place(s: Scene, r: Rig, fx: AppEffect[], now: number, code: Code = 0): AppEffect[] {
  const from = s.wire.items.length;
  for (const f of only(fx, "submit"))
    if (!s.wire.items.some((i) => bytesEqual(i.signed, f.signed)))
      s.wire.put(f.kind, { signed: f.signed, sig: f.sig });
  return r.give([...results(fx, code), ...s.wire.push(from)], now);
}

/** `place`, again and again on what each pass submitted, until nothing is submitted: the effects of all. */
function drive(s: Scene, r: Rig, fx: AppEffect[], now: number): AppEffect[] {
  const all = [...fx];
  for (let last = fx, n = 0; only(last, "submit").length; n++) {
    assert.ok(n < 12, "the exchange ends");
    last = place(s, r, last, now + n);
    all.push(...last);
  }
  return all;
}

/** `createChannel` and `send`, their effects taken through the rig's store. */
const create = (r: Rig, _s: Scene, now = 10, name = "work") => {
  const made = r.link.createChannel({ name }, now);
  assert.ok(typeof made === "object", `a channel is made, not ${made}`);
  return { channel: made.channel, effects: r.settle(made.effects, now) };
};
const post = (r: Rig, channel: Bytes, draft: Parameters<Rig["link"]["send"]>[1], now = 10) => {
  const sent = r.link.send(channel, draft, now);
  assert.ok(typeof sent === "object", `a message is queued, not ${sent}`);
  return { name: sent.name, effects: r.settle(sent.effects, now) };
};

test("new channel 3.2 createChannel writes entry 0 and the name in one write, with no bind item, then submits the same bytes", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  r.hold(true);
  const made = create(r, s);
  assert.deepEqual(only(made.effects, "submit"), [], "nothing is submitted before the write");
  const [w] = outboxes(made.effects);
  assert.ok(w?.pending, "entry 0 is in the write");
  const entry = decodeMemberEntry(w.pending.signed);
  assert.ok(entry.ok);
  assert.equal(entry.value.kind, "create");
  assert.equal(entry.value.seq, 0);
  assert.deepEqual(entry.value.signerDevice, s.alice.first.id);
  assert.deepEqual(entry.value.signerPerson, s.alice.id);
  assert.deepEqual(signedId(platform, w.pending.signed), made.channel);
  assert.deepEqual(
    itemsOf(w, made.channel),
    [],
    "no bind and no first message: the outbox holds nothing",
  );
  assert.deepEqual(
    w.names?.map((n) => [n.row, n.content]),
    [["channel-name", encodeName("channel-name", "work")]],
    "the name goes in the same write",
  );
  const after = r.answer(true, 11);
  const [sent] = only(after, "submit");
  assert.equal(sent?.kind, 2);
  assert.deepEqual(sent?.signed, w.pending.signed);
  assert.deepEqual(sent?.sig, w.pending.sig);
  const answered = r.give([{ type: "result", request: sent?.request ?? 0, code: 0 }], 12);
  assert.deepEqual(fxOf(answered, "answer"), [], "the request is the link's own, not the driver's");
});

test("new channel 3.2 createChannel is not-ready before the log reads active, busy while one is pending, bad-input for a name that is none or that readName refuses", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  assert.equal(r.link.createChannel({ name: "x" }, 1), "not-ready");
  r.connect();
  const bad = (name: unknown) => r.link.createChannel({ name } as { name: string }, 2);
  assert.equal(bad(undefined), "bad-input", "the name is required");
  assert.equal(bad(""), "bad-input", "an empty name");
  assert.equal(bad(5), "bad-input", "not a string");
  assert.equal(bad("Not Allowed"), "bad-input", "a name readName refuses");
  assert.equal(bad("a".repeat(81)), "bad-input", "one past the 80 characters of the rule");
  assert.equal(bad("name\n"), "bad-input", "a line feed after the name");
  assert.equal(r.outWrites.length, 0, "a refused call leaves nothing to write");
  create(r, s, 3, "a".repeat(80)); // the longest name the rule takes
  assert.equal(r.link.createChannel({ name: "y" }, 4), "busy");
});

test("new channel 3.2 entry 0 is sent as the same bytes after a reconnection and a restart, and at the next rest after a busy", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s);
  const first = only(made.effects, "submit")[0];
  assert.ok(first, "submitted when the reading is at rest");
  r.drop(11);
  const [again] = only(r.connect(2000), "submit");
  assert.deepEqual(again?.signed, first.signed, "a reconnection sends the entry as it is");
  assert.deepEqual(again?.sig, first.sig);
  const stored = r.outWrites.at(-1);
  const t = appRig(s, stored && { outbox: stored });
  const [restart] = only(t.connect(), "submit").filter((f) => f.kind === 2);
  assert.deepEqual(restart?.signed, first.signed, "a restart sends the stored entry");
  assert.deepEqual(restart?.sig, first.sig);
  // Written while the reading is not at rest: the submit is owed to the next rest.
  const u = appRig(s);
  u.connect();
  u.drop(5);
  const late = create(u, s, 6);
  assert.deepEqual(only(late.effects, "submit"), []);
  assert.equal(only(u.connect(2000), "submit").filter((f) => f.kind === 2).length, 1);
});

test("new channel 3.2 a read back entry 0 drops the pending creation by a write and the keeper starts the first epoch; no bind is built", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  r.hold(true);
  const made = create(r, s);
  const sent = r.answer(true, 11);
  r.hold(false);
  const placed = place(s, r, sent, 12);
  const dropped = r.outWrites.at(-1);
  assert.equal(dropped?.pending, null, "read back: the pending creation is dropped");
  assert.deepEqual(
    itemsOf(dropped, made.channel).map((i) => rowOf(i)),
    ["channel-name"],
    "the name is the one item: no bind",
  );
  const [start] = only(placed, "submit").filter((f) => f.kind === 3);
  assert.ok(start, "the keeper owes the first epoch");
  const epoch = decodeEpochEntry(start.signed);
  assert.ok(epoch.ok);
  assert.deepEqual(epoch.value.channel, made.channel);
  assert.deepEqual(
    only(placed, "submit").filter((f) => f.kind === 4),
    [],
    "nothing is sent while the channel has no open epoch",
  );
});

test("new channel 3.2 while a channel is being created, it alone takes a message and reads as the person's alone: no other id the reading lacks", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s);
  assert.deepEqual(
    [made.channel, fill(8)].map((id) => r.link.aloneIn(id)),
    [true, false],
  );
  assert.equal(r.link.send(fill(8), draftTo(s), 11), "not-member");
  post(r, made.channel, draftTo(s), 12);
});

test("new channel 3.2 the first epoch of an entry 0 read back is asked again in the call that drops it, when the rest's own start was refused while a write was held", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s);
  const [entry] = only(made.effects, "submit");
  assert.ok(entry);
  r.hold(true);
  post(r, s.channel, draftTo(s), 11); // its write stays unanswered, so entry 0 is not dropped yet
  const from = s.wire.items.length;
  s.wire.put(2, { signed: entry.signed, sig: entry.sig });
  const placed: Frame[] = [{ type: "result", request: entry.request, code: 0 }];
  const [start] = epochSubmits(r.give([...placed, ...s.wire.push(from)], 12));
  assert.ok(start, "the rest starts the first epoch with the write held");
  const refused: Frame = { type: "result", request: start.request, code: 2 };
  assert.deepEqual(epochSubmits(r.give([refused], 13)), []);
  r.hold(false);
  assert.equal(epochSubmits(r.answer(true, 14)).length, 1);
});

test("new channel 3.2 a channel is created with a name and no first message: entry 0, the keeper's first epoch and the name, nothing else is sent", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s, 10, "docs");
  const fx = drive(s, r, made.effects, 11);
  assert.ok(
    namesOf(fx).some(
      ([k, t, n]) => k === "channel-name" && t === idKey(made.channel) && n === "docs",
    ),
    "the name is read in the channel",
  );
  assert.deepEqual(
    only(fx, "submit").map((f) => f.kind),
    [2, 3, 4],
    "entry 0, the first epoch and the name's message: no prompt of any bot",
  );
  assert.ok(
    r.outWrites.flatMap((w) => itemsOf(w, made.channel)).every((i) => rowOf(i) === "channel-name"),
    "the outbox never held an item but the name",
  );
  assert.equal(r.outWrites.at(-1)?.pending, null, "entry 0 is placed");
  assert.deepEqual(
    fxOf(fx, "creating").map((e) => e.channel),
    [made.channel, null],
  );
});

test("new channel 3.2 a result 1 or 5 for entry 0 drops the creation and its outbox with channel-refused; 2 is treated as 1; 0 keeps it", () => {
  for (const [code, dropped] of [
    [1, true],
    [2, true],
    [5, true],
    [0, false],
  ] as const) {
    const s = scene();
    s.epoch();
    const r = appRig(s);
    r.connect();
    const made = create(r, s);
    const fx = r.give(results(made.effects, code), 12);
    assert.deepEqual(
      fxOf(fx, "channel-refused").map((e) => [e.channel, e.code]),
      dropped ? [[made.channel, code]] : [],
    );
    const last = r.outWrites.at(-1);
    assert.equal(last?.pending === null, dropped, `result ${code}`);
    assert.equal(itemsOf(last, made.channel).length, 0, "no outbox either way");
    assert.deepEqual(
      (last?.names ?? []).map((n) => n.row),
      dropped ? [] : ["channel-name"],
      "the name goes with a refused channel",
    );
  }
});

test("new channel 3.3 send queues and writes first, builds in the open epoch and writes the built bytes before it submits", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  r.hold(true);
  const sent = post(r, s.channel, draftTo(s));
  assert.deepEqual(only(sent.effects, "submit"), [], "queued and written first");
  assert.equal(itemsOf(outboxes(sent.effects)[0], s.channel)[0]?.built, undefined);
  const second = r.answer(true, 11);
  assert.deepEqual(only(second, "submit"), [], "the built bytes are written before the submit");
  const built = itemsOf(outboxes(second)[0], s.channel)[0]?.built;
  assert.ok(built);
  const header = decodeMessage(built.signed);
  assert.ok(header.ok);
  assert.deepEqual(header.value.header.name, sent.name);
  assert.deepEqual(header.value.header.sender, s.alice.first.id);
  const third = r.answer(true, 12);
  const [submit] = only(third, "submit");
  assert.equal(submit?.kind, 4);
  assert.deepEqual(submit?.signed, built.signed);
  // The effect lets a screen draw the pending message.
  const told = fxOf(sent.effects, "outbox")[0];
  assert.deepEqual(
    told?.items.map((i) => i.state),
    ["waiting"],
  );
  assert.deepEqual(told?.items[0]?.name, sent.name);
});

test("new channel 3.3 the outbox effect carries each item's content, so a screen can draw the text after a restart", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const draft = draftTo(s);
  const sent = post(r, s.channel, draft);
  const told = fxOf(sent.effects, "outbox")[0];
  assert.equal(told?.items[0]?.content, draft.content);
});

test("new channel 3.3 send refuses a draft the package refuses, and a channel it does not hold", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const bad = [
    { ...draftTo(s), to: fill(1, 5) },
    { type: 99, topic: 0, closes: false, content: "{}" },
  ];
  for (const d of bad) assert.equal(r.link.send(s.channel, d, 5), "bad-input");
  assert.equal(r.link.send(fill(8), draftTo(s), 5), "not-member");
  assert.equal(r.outWrites.length, 0, "a refusal writes nothing");
});

// Attachments in messages (design 2026-11-29, 3.2, U1): the files of a draft, their blobs put before the message.
const fileDraft = (s: Scene) => ({
  ...draftTo(s),
  files: [
    { bytes: fill(1, 4), type: "image/png", name: "a.png" },
    { bytes: fill(2, 6), type: "text/plain", name: "b.txt" },
  ],
});
const putsOf = (fx: AppEffect[]) => only(fx, "put-blob");
const answerPut = (r: Rig, fx: AppEffect[], code: Code, now: number) =>
  r.give(
    putsOf(fx).map((p): Frame => ({ type: "result", request: p.request, code })),
    now,
  );

/** A message with two files sent, both puts answered 0: the effects that end in its submit. */
function sentWithFiles(r: Rig, s: Scene) {
  const posted = post(r, s.channel, fileDraft(s));
  const puts = [putsOf(posted.effects)];
  const second = answerPut(r, posted.effects, 0, 11);
  puts.push(putsOf(second));
  const third = answerPut(r, second, 0, 12);
  return { name: posted.name, puts: puts.flat(), effects: third };
}

test("attachments 3.2 a draft with two files puts two blobs, one after the other, then sends one message whose header names them", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, fileDraft(s));
  assert.equal(putsOf(posted.effects).length, 1, "one put in flight");
  assert.deepEqual(only(posted.effects, "submit"), [], "no message before its blobs");
  const second = answerPut(r, posted.effects, 0, 11);
  assert.equal(putsOf(second).length, 1);
  assert.deepEqual(only(second, "submit"), [], "no message before every blob");
  const third = answerPut(r, second, 0, 12);
  const submits = only(third, "submit");
  assert.equal(submits.length, 1);
  const first = putsOf(posted.effects)[0];
  const next = putsOf(second)[0];
  assert.ok(first && next);
  assert.deepEqual(
    [first.size, next.size],
    [4 + SEAL_OVERHEAD, 6 + SEAL_OVERHEAD],
    "the sealed sizes",
  );
  const m = decodeMessage((submits[0] as Sent<"submit">).signed);
  assert.ok(m.ok);
  assert.deepEqual(
    m.value.header.blobs.map(toHex).sort(),
    [first.blob, next.blob].map(toHex).sort(),
  );
  assert.deepEqual(m.value.header.name, posted.name);
});

test("#215 a file of more than one chunk: each chunk is a paced send, the next goes once the driver reports it sent, and the message follows the put's answer", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const bytes = new Uint8Array(600 * 1024).fill(7);
  const posted = post(r, s.channel, {
    ...draftTo(s),
    files: [{ bytes, type: "application/octet-stream", name: "big.bin" }],
  });
  const paced = fxOf(posted.effects, "send").filter((e) => e.paced);
  assert.equal(paced.length, 1, "one chunk in flight");
  assert.deepEqual(
    putsOf(posted.effects).map((p) => p.offset),
    [0],
  );
  const next = r.sent(11);
  const second = putsOf(next);
  assert.deepEqual(
    second.map((p) => p.offset),
    [524_288],
    "the second chunk",
  );
  assert.equal(fxOf(next, "send").filter((e) => e.paced).length, 1);
  assert.equal(second[0]?.chunk.length, bytes.length + SEAL_OVERHEAD - 524_288);
  const last = r.sent(12);
  assert.deepEqual(putsOf(last), [], "no third chunk");
  assert.deepEqual(only(last, "submit"), [], "no message before the put's answer");
  const done = answerPut(r, posted.effects, 0, 13);
  assert.equal(only(done, "submit").length, 1, "the message is submitted");
});

test("attachments 3.2 a put the relay refuses, removed or finds too large refuses the message: dropped, told once, nothing sent, the channel goes on", () => {
  for (const code of [8, 1, 5] as const) {
    const s = scene();
    s.epoch();
    const r = appRig(s);
    r.connect();
    const posted = post(r, s.channel, fileDraft(s));
    const fx = answerPut(r, posted.effects, code, 11);
    assert.deepEqual(only(fx, "submit"), [], `put ${code}: no message`);
    assert.deepEqual(putsOf(fx), [], `put ${code}: no second blob`);
    assert.deepEqual(
      fxOf(fx, "outbox")[0]?.items.map((i) => i.state),
      ["refused"],
    );
    assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 0);
  }
});

test("attachments 3.2 a connection dropped during a put keeps the message waiting: the blob is put again on the next one, and no message goes before it", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, fileDraft(s));
  const first = putsOf(posted.effects)[0];
  assert.ok(first);
  r.drop(11);
  const next = r.connect(2000);
  assert.deepEqual(
    putsOf(next).map((p) => toHex(p.blob)),
    [toHex(first.blob)],
  );
  assert.deepEqual(
    only(next, "submit").filter((f) => f.kind === 4),
    [],
  );
});

// Send progress (#216): `size` and `sent` of an item with files, in sealed bytes.
const PROGRESS_BIG = 1100 * 1024; // three chunks once sealed
const progressDraft = (s: Scene) => ({
  ...draftTo(s),
  files: [
    { bytes: fill(1, 4), type: "image/png", name: "a.png" },
    {
      bytes: new Uint8Array(PROGRESS_BIG).fill(7),
      type: "application/octet-stream",
      name: "b.bin",
    },
  ],
});
const SMALL = 4 + SEAL_OVERHEAD;
const BIG = PROGRESS_BIG + SEAL_OVERHEAD;
/** The share each `outbox` effect of `fx` tells for the item, in order. */
const shares = (fx: AppEffect[]) =>
  fxOf(fx, "outbox").flatMap((o) => o.items.map((i) => [i.state, i.sent, i.size] as const));

test("#216 an item with two files tells size and a growing sent across the chunks, below size until both blobs are accepted, and none once it is sent", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, progressDraft(s));
  assert.deepEqual(shares(posted.effects).at(-1), ["waiting", 0, SMALL + BIG]);
  const second = answerPut(r, posted.effects, 0, 11);
  assert.deepEqual(shares(second), [["waiting", SMALL, SMALL + BIG]], "told at the first answer");
  r.sent(11); // the first file's only chunk, reported late: the second file's first chunk is still unwritten
  const one = r.sent(12);
  assert.deepEqual(shares(one), [["waiting", SMALL + 524_288, SMALL + BIG]]);
  const two = r.sent(13);
  assert.deepEqual(shares(two), [["waiting", SMALL + 2 * 524_288, SMALL + BIG]]);
  const last = r.sent(14);
  assert.deepEqual(
    shares(last),
    [["waiting", SMALL + BIG - 1, SMALL + BIG]],
    "every byte written, the relay not yet answered: one short of the end",
  );
  const done = answerPut(r, second, 0, 15);
  assert.deepEqual(shares(done), [["waiting", SMALL + BIG, SMALL + BIG]], "both accepted");
  const sent = r.give(results(done, 0), 16);
  const [item] = fxOf(sent, "outbox").flatMap((o) => o.items);
  assert.equal(item?.state, "sent");
  assert.ok(item && !("sent" in item) && !("size" in item), "no share on a sent item");
});

test("#216 an item with no file carries neither size nor sent", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const [item] = fxOf(post(r, s.channel, draftTo(s)).effects, "outbox").flatMap((o) => o.items);
  assert.ok(item && !("sent" in item) && !("size" in item));
});

test("#216 a drop mid-put tells the channel at once with the share of the files accepted, and the file starts again at 0", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, progressDraft(s));
  answerPut(r, posted.effects, 0, 11);
  r.sent(11);
  r.sent(12);
  const dropped = r.drop(13);
  assert.deepEqual(shares(dropped), [["waiting", SMALL, SMALL + BIG]]);
  const again = r.connect(2000);
  assert.equal(putsOf(again).length, 1, "the put starts again");
  assert.deepEqual(shares(r.sent(2001)), [["waiting", SMALL + 524_288, SMALL + BIG]]);
});

test("#216 a stopped link tells the channel with the share of the files accepted", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, progressDraft(s));
  answerPut(r, posted.effects, 0, 11);
  r.sent(12);
  assert.deepEqual(shares(r.settle(r.link.stop(13), 13)), [["waiting", SMALL, SMALL + BIG]]);
});

test("#216 a relay that lacks a blob (7) takes the bar back to 0 with the puts", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const size = 4 + 6 + 2 * SEAL_OVERHEAD;
  assert.deepEqual(
    shares(r.give(results(sent.effects, 7), 13)),
    [["waiting", 0, size]],
    "put again",
  );
});

test("#216 a new incarnation mid-put: the old put sends again and the new one waits behind it, so the bar holds at the accepted share (accepted case)", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, progressDraft(s));
  answerPut(r, posted.effects, 0, 11);
  r.sent(11);
  r.sent(12);
  r.drop(13);
  s.wire.incarnation = fill(8, 16);
  assert.equal(putsOf(r.connect(2000)).length, 1, "the old put goes again");
  assert.deepEqual(shares(r.sent(2001)), [], "the new put has written nothing: the bar holds");
});

test("#216 a relay that serves another incarnation on the same connection mid-put: the chunks of the put sent before move no bar", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, progressDraft(s));
  answerPut(r, posted.effects, 0, 11);
  r.sent(11); // the first file's one chunk
  assert.deepEqual(
    shares(r.sent(12)),
    [["waiting", SMALL + 524_288, SMALL + BIG]],
    "control: a chunk written moves the bar",
  );
  s.wire.incarnation = fill(8, 16);
  r.give([s.wire.served()], 13);
  const next = r.sent(14);
  assert.equal(putsOf(next).length, 1, "control: the earlier put still sends");
  assert.deepEqual(shares(next), []);
});

test("attachments 3.2 a relay recreated mid-put: the answer to the put sent before starts no other, so each blob goes once more and the message follows", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, fileDraft(s));
  const [a] = putsOf(posted.effects).map((p) => toHex(p.blob));
  r.drop(11);
  s.wire.incarnation = fill(8, 16);
  const before = r.connect(2000);
  const own = answerPut(r, before, 0, 2001);
  const second = answerPut(r, own, 0, 2002);
  const third = answerPut(r, second, 0, 2003);
  const blobs = (fx: AppEffect[]) => putsOf(fx).map((p) => toHex(p.blob));
  assert.deepEqual(
    [blobs(before), blobs(own)],
    [[a], [a]],
    "control: the earlier put, then its own",
  );
  assert.equal(blobs(second).length, 1, "control: the second file");
  assert.notEqual(blobs(second)[0], a);
  assert.deepEqual(blobs(third), [], "no blob goes a third time");
  assert.equal(only(third, "submit").filter((f) => f.kind === 4).length, 1);
});

test("attachments 3.2 a put the link ends unanswered (it stopped) leaves the message waiting, not refused", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, fileDraft(s));
  assert.equal(putsOf(posted.effects).length, 1);
  const stopped = r.settle(r.link.stop(11), 11);
  assert.deepEqual(
    fxOf(stopped, "outbox").flatMap((o) => o.items.map((i) => i.state)),
    ["waiting"],
    "told once as waiting (its bar goes back), never as refused",
  );
});

test("attachments 3.2 D1 outbox.json holds no file, no key and no byte: every write leaves the item with files out, the text ones as before", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  assert.equal(only(sent.effects, "submit").length, 1);
  post(r, s.channel, draftTo(s, "after"), 13);
  assert.ok(r.outWrites.length > 0);
  for (const w of r.outWrites)
    for (const i of w.channels.flatMap((c) => c.items)) {
      assert.deepEqual(i.files, [], "no file in a write");
      assert.notDeepEqual(i.name, sent.name, "the item with files is not written at all");
    }
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 1, "the text item is written");
});

test("attachments 3.2 D1 an item with files is not restored after a restart, and a stored item with files is never loaded", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  post(r, s.channel, fileDraft(s));
  const stored = r.outWrites.at(-1);
  const t = appRig(s, stored && { outbox: stored });
  const fx = t.connect();
  assert.deepEqual(putsOf(fx), []);
  assert.deepEqual(
    only(fx, "submit").filter((f) => f.kind === 4),
    [],
  );
  const forged = {
    pending: null,
    channels: [
      {
        channel: s.channel,
        items: [
          {
            name: fill(7, 16),
            ...head("prompt"),
            to: s.bot.id,
            content: "{}",
            files: [{ id: fill(3), key: fill(4), blob: fill(5, 9), size: 1, type: "x", name: "f" }],
          },
        ],
      },
    ],
  } as unknown as AppOutbox;
  const u = appRig(s, { outbox: forged });
  const loaded = u.connect();
  assert.deepEqual(putsOf(loaded), []);
  assert.deepEqual(
    only(loaded, "submit").filter((f) => f.kind === 4),
    [],
  );
});

test("attachments 3.2 M6 the outbox effect names each file and its type and carries no key", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const posted = post(r, s.channel, fileDraft(s));
  const told = fxOf(posted.effects, "outbox")[0]?.items[0];
  assert.deepEqual(told?.files, [
    { name: "a.png", type: "image/png" },
    { name: "b.txt", type: "text/plain" },
  ]);
  for (const f of told?.files ?? []) assert.deepEqual(Object.keys(f).sort(), ["name", "type"]);
  const text = fxOf(post(r, s.channel, draftTo(s), 13).effects, "outbox")[0]?.items;
  assert.deepEqual(text?.at(-1)?.files, []);
});

test("attachments 3.2 M1 a result 7 puts the blobs again and sends the same bytes; a second 7 in the rest waits", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const [first] = only(sent.effects, "submit");
  assert.ok(first);
  const missing = r.give(results(sent.effects, 7), 13);
  assert.deepEqual(only(missing, "submit"), [], "the blobs go before the message");
  assert.deepEqual(
    putsOf(missing).map((p) => toHex(p.blob)),
    [toHex((sent.puts[0] as Sent<"put-blob">).blob)],
  );
  const mid = answerPut(r, missing, 0, 14);
  assert.deepEqual(only(mid, "submit"), []);
  const done = answerPut(r, mid, 0, 15);
  const [again] = only(done, "submit");
  assert.ok(again);
  assert.deepEqual(again.signed, first.signed, "the same bytes");
  assert.deepEqual(again.sig, first.sig);
  const twice = r.give(results(done, 7), 16);
  assert.deepEqual([...putsOf(twice), ...only(twice, "submit")], [], "waits for the next rest");
});

test("attachments 3.2 M1 a blob the relay lacks again after the next rest is put again: the message is not held for good", () => {
  const s = scene();
  const epoch = s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const missing = r.give(results(sent.effects, 7), 13);
  const done = answerPut(r, answerPut(r, missing, 0, 14), 0, 15);
  assert.deepEqual(putsOf(r.give(results(done, 7), 16)), [], "control: a second 7 waits");
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch, fill(40, 16), 1));
  const rested = r.give(s.wire.push(n), 20);
  assert.equal(only(rested, "submit").length, 1, "control: the same message goes at the rest");
  assert.deepEqual(
    putsOf(r.give(results(rested, 7), 21)).map((p) => toHex(p.blob)),
    [toHex((sent.puts[0] as Sent<"put-blob">).blob)],
  );
});

test("attachments 3.2 M1 a result 9 drops the item and tells it as refused", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const fx = r.give(results(sent.effects, 9), 13);
  assert.deepEqual(
    fxOf(fx, "outbox")[0]?.items.map((i) => i.state),
    ["refused"],
  );
  assert.deepEqual([...putsOf(fx), ...only(fx, "submit")], []);
});

test("attachments 3.2 D2 the item and its bytes stay at acceptance (a later 7 still puts them) and go at read-back", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const [submit] = only(sent.effects, "submit");
  assert.ok(submit);
  const accepted = r.give(results(sent.effects, 0), 13);
  assert.deepEqual(
    fxOf(accepted, "outbox")[0]?.items.map((i) => i.state),
    ["sent"],
    "accepted: kept until read back",
  );
  // The connection drops before the read-back: the item is sent again, and the relay now lacks a blob.
  r.drop(20);
  const resent = only(r.connect(2000), "submit").filter((f) => f.kind === 4);
  assert.deepEqual(resent[0]?.signed, submit.signed);
  const again = r.give(
    [{ type: "result", request: (resent[0] as Sent<"submit">).request, code: 7 }],
    2003,
  );
  assert.equal(putsOf(again).length, 1, "the bytes were still held after acceptance");
  // Read back: the item, with its bytes, leaves.
  const n = s.wire.items.length;
  s.wire.put(4, { signed: submit.signed, sig: submit.sig });
  const back = r.give(s.wire.push(n), 2004);
  assert.deepEqual(fxOf(back, "outbox")[0]?.items, [], "read back: no item left to hold a file");
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 0);
});

test("new channel 3.1 a failed write sends nothing more, says store-failed, and refuses what follows", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  r.hold(true);
  post(r, s.channel, draftTo(s));
  assert.deepEqual(r.answer(false, 11), [{ do: "store-failed" }]);
  assert.equal(r.link.send(s.channel, draftTo(s), 12), "not-ready");
  assert.equal(r.link.createChannel({ name: "x" }, 12), "not-ready");
  assert.deepEqual(only(r.link.tick(5000), "submit"), []);
  assert.equal(r.outWrites.length, 1, "no other write is emitted");
});

test("new channel 3.1 the outbox's write never shares a list with Link's persist: a change made in the list that ends with one is written in the next", () => {
  const s = scene();
  const epoch = s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = post(r, s.channel, draftTo(s));
  // The answer 3 and the next read in one chunk: the answer changes the outbox in the list whose rest ends with Link's persist.
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch, fill(31, 16), 1));
  const before = r.lists.length;
  r.chunk([...results(sent.effects, 3), ...s.wire.push(n)], 20);
  const ends = r.lists.slice(before).map((l) => l.at(-1)?.do);
  assert.ok(ends.includes("persist"), "the list ended with a persist");
  assert.ok(ends.indexOf("persist") < ends.lastIndexOf("write"), "the write comes in a later list");
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 1, "the change is written");
});

test("new channel 3.3 result 0 keeps the item until its device reads it back by name", () => {
  const s = scene();
  const epoch = s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = post(r, s.channel, draftTo(s));
  const [submit] = only(sent.effects, "submit");
  assert.ok(submit);
  const kept = r.give(results(sent.effects, 0), 11);
  assert.deepEqual(
    fxOf(kept, "outbox")[0]?.items.map((i) => i.state),
    ["sent"],
  );
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 1, "kept until read back");
  const n = s.wire.items.length;
  s.wire.put(4, { signed: submit.signed, sig: submit.sig });
  const back = r.give(s.wire.push(n), 12);
  assert.equal(
    itemsOf(outboxes(back).at(-1), s.channel).length,
    0,
    "read back: removed by a write",
  );
  assert.equal(epoch.id.length, 32);
});

test("new channel 3.3 results 3 and 4 build the same message again in the next epoch, never in the epoch that answered", () => {
  for (const code of [3, 4] as const) {
    const s = scene();
    const first = s.epoch();
    const r = appRig(s);
    r.connect();
    const sent = post(r, s.channel, draftTo(s));
    const [one] = only(sent.effects, "submit");
    assert.ok(one);
    const again = r.give(results(sent.effects, code), 11);
    assert.deepEqual(only(again, "submit"), [], `result ${code}: not in the same epoch`);
    const held = itemsOf(r.outWrites.at(-1), s.channel);
    assert.equal(held.length, 1);
    assert.equal(held[0]?.built, undefined, "rebuilt: to be built again");
    assert.deepEqual(held[0]?.name, sent.name, "the same name");
    // The next epoch is read: built in it, with the same name and under its own epoch.
    const next = s.epoch();
    const n = s.wire.items.length - 1;
    const read = r.give(s.wire.push(n), 12);
    const [two] = only(read, "submit");
    assert.ok(two, "built in the next epoch");
    const [h1, h2] = [decodeMessage(one.signed), decodeMessage(two.signed)];
    assert.ok(h1.ok && h2.ok);
    assert.deepEqual(h1.value.header.epoch, first.id);
    assert.deepEqual(h2.value.header.epoch, next.id);
    assert.deepEqual(h2.value.header.name, sent.name);
    assert.deepEqual(h2.value.header.incarnation, h1.value.header.incarnation);
  }
});

test("new channel 3.3 a message answered 3 or 4 with no newer epoch is built in the same one at the next rest, not held for good", () => {
  for (const code of [3, 4] as const) {
    const s = scene();
    const epoch = s.epoch();
    const r = appRig(s);
    r.connect();
    const sent = post(r, s.channel, draftTo(s));
    assert.deepEqual(only(r.give(results(sent.effects, code), 11), "submit"), []);
    const n = s.wire.items.length;
    s.wire.put(4, prompt(s, epoch, fill(40, 16), 1));
    const [again] = only(r.give(s.wire.push(n), 20), "submit");
    assert.ok(again, `result ${code}: sent again at the rest`);
    const decoded = decodeMessage(again.signed);
    assert.ok(decoded.ok);
    assert.deepEqual(decoded.value.header.name, sent.name);
    assert.deepEqual(decoded.value.header.epoch, epoch.id);
  }
});

test("new channel 3.3 a result 1 that the package's checks explain drops the item as refused; a result 8 and a result 5 drop it too", () => {
  for (const code of [1, 8, 5] as const) {
    const s = scene();
    s.epoch();
    const r = appRig(s);
    r.connect();
    // `to` an app, not a bot: the package's own check refuses it (a prompt goes to a bot).
    const sent = post(r, s.channel, { ...head("prompt"), to: s.alice.first.id, content: "{}" });
    const fx = r.give(results(sent.effects, code), 11);
    assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 0, `result ${code}: dropped`);
    assert.deepEqual(
      fxOf(fx, "outbox")[0]?.items.map((i) => i.state),
      ["refused"],
    );
  }
});

/** The items told as not delivered: message name and the relay's code. */
const refusedOf = (fx: AppEffect[]) =>
  fxOf(fx, "outbox")
    .flatMap((e) => e.items)
    .filter((i) => i.state === "refused");
const toldRefused = (fx: AppEffect[]) => refusedOf(fx).map((i) => [idKey(i.name), i.code]);
const namesSubmitted = (fx: AppEffect[]) =>
  only(fx, "submit").flatMap((f) => {
    const m = decodeMessage(f.signed);
    return m.ok ? [idKey(m.value.header.name)] : [];
  });

test("messages design 10: a message the relay refuses for good leaves the outbox, is told once with the relay's code, and the channel goes on", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const one = post(r, s.channel, draftTo(s, "one"));
  const two = post(r, s.channel, draftTo(s, "two"));
  const fx = r.give(results(one.effects, 1), 11);
  assert.deepEqual(toldRefused(fx), [[idKey(one.name), 1]]);
  assert.deepEqual(namesSubmitted(fx), [idKey(two.name)], "the next message goes");
  const t = appRig(s, { outbox: r.outWrites.at(-1) as AppOutbox });
  assert.deepEqual(
    namesSubmitted(t.connect()),
    [idKey(two.name)],
    "a restart sends no refused one",
  );
});

test("new channel 3.3 a rollover starts the next epoch once, and the mark ends with the epoch it was met in", () => {
  const s = scene();
  const first = s.epoch();
  // A run with no counter left in the first epoch, as after 100,000 messages.
  class Spent extends Run {
    override next(epoch: Bytes): number | undefined {
      return bytesEqual(epoch, first.id) ? undefined : super.next(epoch);
    }
  }
  const r = appRig(s, { run: new Spent(platform) });
  const connected = r.connect();
  assert.deepEqual(epochSubmits(connected), []);
  const sent = post(r, s.channel, draftTo(s));
  const [start] = epochSubmits(sent.effects);
  assert.ok(start, "the keeper starts the next epoch");
  assert.deepEqual(
    only(sent.effects, "submit").filter((f) => f.kind === 4),
    [],
  );
  // Not sent twice while its answer is pending.
  assert.deepEqual(epochSubmits(r.link.tick(11)), []);
  const read = place(s, r, sent.effects, 12);
  const [message] = only(drive(s, r, read, 13), "submit").filter((f) => f.kind === 4);
  assert.ok(message, "the message goes in the new epoch");
  const decoded = decodeMessage(message.signed);
  assert.ok(decoded.ok);
  assert.notDeepEqual(decoded.value.header.epoch, first.id);
  // Another rest: the mark is gone with its epoch, so no further start.
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, first, fill(21, 16), 1));
  assert.deepEqual(epochSubmits(r.give(s.wire.push(n), 20)), []);
});

// The seam between the sending and the keeper: the mark `roll` leaves is what `owes` answers until the epoch turns.
test("new channel 3.3 after a rollover nothing is built under that epoch again while its next is pending", () => {
  const s = scene();
  const first = s.epoch();
  let asked = 0;
  class Spent extends Run {
    override next(epoch: Bytes): number | undefined {
      if (!bytesEqual(epoch, first.id)) return super.next(epoch);
      asked++;
      return undefined;
    }
  }
  const r = appRig(s, { run: new Spent(platform) });
  r.connect();
  post(r, s.channel, draftTo(s));
  assert.equal(asked, 1);
  r.link.tick(11);
  assert.equal(asked, 1);
});

test("new channel 3.3 a message written after a device is removed waits for the next epoch: nothing goes under the one that device holds", () => {
  const s = scene();
  const lost = keyed();
  s.entry(s.alice.add(s.log, lost));
  const first = s.epoch();
  const r = appRig(s);
  r.connect();
  const n = s.wire.items.length;
  s.entry(s.alice.remove(s.log, lost));
  const starts = r.give(s.wire.push(n), 5);
  assert.ok(epochSubmits(starts).length, "control: the next epoch is asked, and not read yet");
  const sent = post(r, s.channel, draftTo(s));
  assert.deepEqual(only(sent.effects, "submit"), []);
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel)[0]?.built, undefined, "nor built");
  const [message] = only(drive(s, r, place(s, r, starts, 12), 13), "submit").filter(
    (f) => f.kind === 4,
  );
  assert.ok(message, "it goes once the next epoch is read");
  const decoded = decodeMessage(message.signed);
  assert.ok(decoded.ok);
  assert.deepEqual(decoded.value.header.name, sent.name);
  assert.notDeepEqual(decoded.value.header.epoch, first.id);
});

test("new channel 3.3 an incarnation change gives an item not built the new incarnation and leaves a built one its own", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const old = post(r, s.channel, draftTo(s, "a"));
  const [builtOld] = only(old.effects, "submit");
  assert.ok(builtOld);
  r.drop(11);
  s.wire.incarnation = fill(8, 16);
  const again = r.connect(2000);
  const [resent] = only(again, "submit");
  assert.deepEqual(resent?.signed, builtOld.signed, "a built item is sent as it is");
  const fresh = post(r, s.channel, draftTo(s, "b"), 2001);
  assert.deepEqual(
    only(fresh.effects, "submit"),
    [],
    "one item in flight: the new one follows its answer",
  );
  const bytes = only(r.give(results(again, 0), 2002), "submit")[0];
  assert.ok(bytes);
  const [h1, h2] = [decodeMessage(builtOld.signed), decodeMessage(bytes.signed)];
  assert.ok(h1.ok && h2.ok);
  assert.deepEqual(h1.value.header.incarnation, fill(7, 16));
  assert.deepEqual(h2.value.header.incarnation, fill(8, 16));
});

test("fix round: a result no rule handles holds the channel until the next rest, with no resubmit loop", () => {
  for (const code of [2, 7, 9, 11] as const) {
    const s = scene();
    const epoch = s.epoch();
    const r = appRig(s);
    r.connect();
    const sent = post(r, s.channel, draftTo(s));
    assert.deepEqual(only(r.give(results(sent.effects, code), 11), "submit"), [], `result ${code}`);
    assert.deepEqual(only(r.link.tick(12), "submit"), []);
    const n = s.wire.items.length;
    s.wire.put(4, prompt(s, epoch, fill(40, 16), 1));
    assert.equal(only(r.give(s.wire.push(n), 20), "submit").length, 1, "sent again at the rest");
  }
});

test("fix round: after 3 or 4 the epoch to avoid is the one the item was built in, so a newer epoch already read is used at once", () => {
  const s = scene();
  const first = s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = post(r, s.channel, draftTo(s));
  const next = s.epoch();
  const n = s.wire.items.length - 1;
  r.give(s.wire.push(n), 12);
  const [again] = only(r.give(results(sent.effects, 4), 13), "submit");
  assert.ok(again, "built in the newer epoch without waiting for another rest");
  const h = decodeMessage(again.signed);
  assert.ok(h.ok);
  assert.deepEqual(h.value.header.epoch, next.id);
  assert.notDeepEqual(h.value.header.epoch, first.id);
});

test("fix round: a stored outbox with a malformed item or entry is cleaned at load, and nothing throws", () => {
  const s = scene();
  s.epoch();
  const good = { name: fill(1, 16), ...head("prompt"), to: s.bot.id, content: "{}", files: [] };
  const stored = {
    pending: { signed: "x", sig: fill(1, 64) },
    channels: [
      {
        channel: s.channel,
        items: [
          { ...good, name: fill(2, 16), to: fill(2, 31) },
          { ...good, name: fill(3, 16), type: 99 },
          { ...good, name: fill(4, 16), re: { device: fill(1, 5), name: fill(1, 16) } },
          { ...good, name: fill(5, 16), built: { signed: "x", signature: fill(1, 64) } },
          good,
        ],
      },
    ],
  } as unknown as AppOutbox;
  const r = appRig(s, { outbox: stored });
  assert.doesNotThrow(() => r.connect());
  const sent = post(r, s.channel, draftTo(s, "after"));
  const held = itemsOf(r.outWrites.at(-1), s.channel);
  assert.deepEqual(
    held.map((i) => i.name).filter((n) => !bytesEqual(n, good.name) && !bytesEqual(n, fill(5, 16))),
    [sent.name],
  );
  assert.equal(r.outWrites.at(-1)?.pending, null);
});

test("fix round: a name already in the channel's outbox is refused", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const name = fill(5, 16);
  post(r, s.channel, { ...draftTo(s), name });
  assert.equal(r.link.send(s.channel, { ...draftTo(s, "again"), name }, 11), "bad-input");
});

test("fix round: nothing is submitted while the store's write is unanswered", () => {
  const s = scene();
  s.epoch();
  const first = appRig(s);
  first.connect();
  const a = post(first, s.channel, draftTo(s, "a"));
  first.give(results(a.effects, 0), 11);
  post(first, s.channel, draftTo(s, "b"), 12);
  const r = appRig(s, { outbox: first.outWrites.at(-1) });
  const connected = r.connect();
  const [one] = only(connected, "submit");
  assert.ok(one, "the first item goes at the rest");
  r.hold(true);
  create(r, s, 20);
  assert.equal(r.outWrites.length, 1, "a write is held");
  const fx = r.give(results(connected, 0), 21);
  assert.deepEqual(only(fx, "submit"), [], "the next item waits for the write");
  assert.deepEqual(only(r.link.tick(22), "submit"), []);
});

test("fix round: on the same connection, an answer to a request sent before a second served frees and changes nothing", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const a = post(r, s.channel, draftTo(s, "a"));
  const [old] = only(a.effects, "submit");
  assert.ok(old);
  const made = create(r, s, 12);
  const [oldEntry] = only(made.effects, "submit");
  assert.ok(oldEntry, "entry 0 is in flight");
  // The relay serves again with another incarnation on the same connection: the pass reads again, and the next rest submits again.
  s.wire.incarnation = fill(8, 16);
  const again = r.give([s.wire.served(), ...s.wire.read(0)], 13);
  const [item, entry] = [
    only(again, "submit").find((f) => f.kind === 4),
    only(again, "submit").find((f) => f.kind === 2),
  ];
  assert.ok(
    item && entry && item.request !== old.request && entry.request !== oldEntry.request,
    "sent again as new requests",
  );
  const writes = r.outWrites.length;
  // The old requests' answers arrive late: nothing is rebuilt, refused or freed.
  const stale = r.give(
    [
      { type: "result", request: old.request, code: 4 },
      { type: "result", request: oldEntry.request, code: 1 },
    ],
    14,
  );
  assert.equal(r.outWrites.length, writes, "no write");
  assert.deepEqual(fxOf(stale, "channel-refused"), []);
  assert.deepEqual(only(stale, "submit"), [], "the new requests are still in flight");
  const held = itemsOf(r.outWrites.at(-1), s.channel).find((i) => bytesEqual(i.name, a.name));
  assert.ok(held?.built, "not rebuilt");
  assert.ok(r.outWrites.at(-1)?.pending, "entry 0 is still pending");
});

test("new channel 5 start tells the stored outbox: an outbox effect for each channel and a creating effect for a pending creation", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s, 10, "y");
  const told = fxOf(made.effects, "creating").flatMap((e) => (e.channel ? [e] : []));
  assert.deepEqual(
    told.map((e) => e),
    [{ do: "creating", channel: made.channel }],
    "createChannel tells the creation, with no bot and no folder",
  );
  const stored = r.outWrites.at(-1);
  assert.ok(stored?.pending, "the creation is stored");
  const t = appRig(s, { outbox: stored });
  const start = t.connect();
  assert.deepEqual(
    fxOf(start, "creating").flatMap((e) => (e.channel ? [e] : [])),
    [{ do: "creating", channel: made.channel, name: "y" }],
    "a restart tells the stored creation, read from the pending entry 0, with the name stored beside it",
  );
  assert.equal(fxOf(appRig(s).connect(), "creating").length, 0, "nothing stored, nothing told");
});

test("new channel 5 a creation read back or refused is told as creating null", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = create(r, s);
  const placed = place(s, r, made.effects, 12);
  assert.deepEqual(
    fxOf(placed, "creating").map((e) => e.channel),
    [null],
  );
  const u = appRig(s);
  u.connect();
  const refused = create(u, s);
  const fx = u.give(results(refused.effects, 1), 12);
  assert.deepEqual(
    fxOf(fx, "creating").map((e) => e.channel),
    [null],
  );
});

test("review: send refuses a kind only a bot may send", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  // The bot's rows, which an app queues none of.
  for (const row of ["started", "piece", "channel", "work-done", "profile"] as const)
    assert.equal(r.link.send(s.channel, { ...head(row), content: "{}" }, 5), "bad-input", row);
  assert.equal(r.outWrites.length, 0);
});

test("send refuses a text every reader would skip, so it never waits for ever: one that names something, one in the space (messages design 8)", () => {
  const s = scene();
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  home.epoch();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const named = { device: s.alice.first.id, name: fill(5, 16) };
  const text = { ...head("text"), content: '{"markdown":"hi"}' };
  assert.equal(r.link.send(s.channel, { ...text, re: named, thread: named }, 5), "bad-input");
  assert.equal(r.link.send(home.id, text, 5), "bad-input");
  assert.equal(r.outWrites.length, 0);
});

test("review: at a rest the accepted items go back to waiting and the screen is told", () => {
  const s = scene();
  const epoch = s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = post(r, s.channel, draftTo(s));
  const kept = r.give(results(sent.effects, 0), 11);
  assert.deepEqual(
    fxOf(kept, "outbox")[0]?.items.map((i) => i.state),
    ["sent"],
  );
  const n = s.wire.items.length;
  s.wire.put(4, prompt(s, epoch, fill(41, 16), 1));
  const rest = r.give(s.wire.push(n), 20);
  assert.deepEqual(
    fxOf(rest, "outbox")[0]?.items.map((i) => i.state),
    ["waiting"],
  );
});

test("a reading recovery tells the devices of the log it read, with the id of the recovery key, and stops (recovery design 2.3, 2.4)", () => {
  const s = scene();
  s.epoch();
  const fresh = keyed();
  const r = rig(s, {}, fresh);
  const key = {
    id: s.alice.recovery.recoveryId,
    sign: s.alice.recovery.sign,
    receiving: receivingOf(s.alice.recovery),
  };
  assert.deepEqual(r.link.recover({ key }), { ok: true, value: undefined });
  const dial = r.settle(r.link.start(0), 0).find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial" && dial.purpose === "recover");
  r.settle(r.link.opened(dial.conn, BINDING, RELAY_BINDING, 0), 0);
  const entries = s.wire.items.filter((i) => i.kind === 1);
  const fx = [
    s.wire.hello(fill(4), RELAY_BINDING),
    { type: "log", request: 1, entries },
    { type: "result", request: 1, code: 0 },
  ].flatMap((f, i) => r.settle(r.link.received(dial.conn, encodeFrame(f as Frame, i > 0), 1), 1));
  const told = fx.find((e) => e.do === "recovery-log");
  assert.ok(told?.do === "recovery-log");
  assert.deepEqual(told.person, s.alice.id);
  assert.equal(told.length, 2);
  assert.deepEqual(told.recovery, s.alice.recovery.recoveryId);
  assert.deepEqual(told.recoveries, [s.alice.recovery.recoveryId]);
  assert.deepEqual(
    told.devices.map((d) => [d.active, d.kind]),
    [
      [true, "app"],
      [true, "bot"],
    ],
    "no secret and no entry crosses: the devices as the person sees them",
  );
  assert.equal(
    r.link.tick(10 ** 9).some((e) => e.do === "dial"),
    false,
    "the link is spent",
  );
  assert.deepEqual(r.link.recover({ key }), { ok: false, error: "bad-input" });
});

test("a recovery key held after the read opens the epochs it was sealed in, and done reads the epochs and the current recovery key from the link", () => {
  const s = scene();
  const epoch = s.epoch();
  s.wire.put(4, prompt(s, epoch));
  const fresh = keyed();
  const r = rig(s, {}, fresh);
  const fx = r.connect();
  assert.deepEqual(
    messages(fx).map((m) => m.text),
    [undefined],
    "no seal to this device: delivered unopened",
  );
  assert.deepEqual(r.link.currentRecovery(), s.alice.recovery.recoveryId);
  assert.equal(r.link.epochs()[0]?.open, false);
  const opened = r.link.holdRecovery(
    { id: s.alice.recovery.recoveryId, receiving: receivingOf(s.alice.recovery) },
    2,
  );
  assert.equal(r.link.epochs()[0]?.open, true);
  assert.ok(opened.ok);
  assert.equal(
    messages(opened.ok ? opened.effects : []).length,
    1,
    "the waiting message is opened and delivered again",
  );
});

test("keys design 4: an earlier recovery key typed after a reset is not done with until a renew holds its secrets, and the history opens after a restart", () => {
  const s = scene();
  const earlier = s.epoch();
  s.wire.put(4, prompt(s, earlier));
  // A reset whose maker held no earlier secret: its block holds none, so only the first recovery key opens what came before.
  const next = keyed();
  const at = {
    person: s.alice.id,
    seq: s.log.length,
    prev: s.log.at(-1)?.id as Bytes,
    signer: s.alice.recovery.recoveryId,
  };
  const set = [s.alice.first.id, s.bot.id];
  const reset = generated(
    platform,
    s.log,
    at,
    { kind: "reset", set, recovery: next.keys },
    new Map(),
  );
  s.entry(signedBy(s.alice.recovery, encodeDeviceEntry(reset)));
  const fresh = keyed();
  s.entry(s.alice.add(s.log, fresh));
  s.epoch();
  const r = rig(s, {}, fresh);
  const connected = r.connect();
  assert.equal(r.link.epochs()[0]?.open, false);
  assert.equal(r.link.renewOwed(), false, "the block holds all this app holds");
  const deviceSubmits = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 1);
  assert.deepEqual(deviceSubmits(connected), []);
  const held = r.link.holdRecovery(
    { id: s.alice.recovery.recoveryId, receiving: receivingOf(s.alice.recovery) },
    2,
  );
  assert.ok(held.ok);
  assert.equal(r.link.epochs()[0]?.open, true);
  assert.equal(r.link.renewOwed(), true, "the last block lacks what the earlier key opened");
  const sent = r.settle(held.effects, 2);
  const [renew] = deviceSubmits(sent);
  assert.ok(renew, "the renew goes at once");
  const entry = decodeDeviceEntry(renew.signed);
  assert.ok(entry.ok && entry.value.kind === "renew");
  place(s, r, sent, 3);
  assert.equal(r.link.renewOwed(), false, "placed, its block holds every secret held");
  // A restart holds the device's own keys alone, and no recovery key.
  const again = rig(s, {}, fresh);
  again.connect();
  assert.deepEqual(
    again.link.epochs().map((e) => e.open),
    [true, true],
  );
});

const DAY = 86_400_000;
const FLOOR = Date.UTC(2026, 10, 14);

/** A recovering app that holds none of the scene's keys, with a message at each of `times` in one epoch it cannot open. */
function unopened(times: number[]) {
  const s = scene();
  const epoch = s.epoch();
  times.forEach((time, i) => {
    s.wire.put(
      4,
      message(s.alice.first, s.channel, epoch, {
        ...head("text"),
        time,
        counter: i + 1,
        name: fill(20 + i, 16),
      }),
    );
  });
  const r = rig(s, {}, keyed());
  r.connect();
  return { s, r, epoch };
}

test("epoch dates: an epoch not open tells how many messages it holds unopened and the smallest and largest signed time, whatever the order (issue 95)", () => {
  const t = Date.now() - 5 * DAY;
  const { r } = unopened([t + 3000, t, t + 1000]);
  assert.deepEqual(r.link.epochs()[0]?.unopened, { count: 3, first: t, last: t + 3000 });
});

test("epoch dates: a time a day ahead of the clock or before 2026-11-14 is counted and left out of the range, and none left gives no dates", () => {
  const ok = Date.now() - DAY;
  const wild = [Date.now() + DAY + 60_000, FLOOR - 1];
  assert.deepEqual(unopened([...wild, ok]).r.link.epochs()[0]?.unopened, {
    count: 3,
    first: ok,
    last: ok,
  });
  assert.deepEqual(unopened(wild).r.link.epochs()[0]?.unopened, { count: 2 });
});

test("epoch dates: an epoch of the person's space tells so, and one of a conversation does not (review D3)", () => {
  const s = scene({ space: true });
  s.epoch();
  const talk = addChannel(s, fill(9, 16));
  talk.epoch();
  const r = rig(s, {}, keyed());
  r.connect();
  const by = (c: Bytes) => r.link.epochs().find((e) => bytesEqual(e.channel, c));
  assert.equal(by(s.channel)?.space, true);
  assert.equal(by(talk.id)?.space, false);
});

test("epoch dates: an epoch not open with no message has a count of 0 and no dates", () => {
  assert.deepEqual(unopened([]).r.link.epochs()[0]?.unopened, { count: 0 });
});

test("epoch dates: an epoch whose key arrives is open and carries no unopened; an open epoch never does", () => {
  const { s, r } = unopened([Date.now() - DAY]);
  assert.ok(r.link.epochs()[0]?.unopened);
  const held = r.link.holdRecovery(
    { id: s.alice.recovery.recoveryId, receiving: receivingOf(s.alice.recovery) },
    2,
  );
  assert.ok(held.ok);
  const e = r.link.epochs()[0];
  assert.equal(e?.open, true);
  assert.equal(e && "unopened" in e, false);
});

test("epoch dates: after an incarnation change the dates are those of the new pass, not the sum of both", () => {
  const t = Date.now() - 2 * DAY;
  const { s, r } = unopened([t]);
  assert.deepEqual(r.link.epochs()[0]?.unopened, { count: 1, first: t, last: t });
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  r.connect(60_000);
  assert.deepEqual(r.link.epochs()[0]?.unopened, { count: 1, first: t, last: t });
});

test("the recovery keys this person's log named come in order from the link and on the recovery-log effect, apart from the devices the seals name (recovery design 2.6)", () => {
  const s = scene();
  s.epoch();
  const next = keyed();
  const reset = s.alice.entry(
    s.log,
    {
      kind: "reset",
      set: [s.alice.first.id],
      recovery: next.keys,
    },
    s.alice.recovery,
  );
  s.entry(reset);
  const fresh = keyed();
  const r = rig(s, {}, fresh);
  r.connect();
  const ids = r.link.recoveries();
  assert.deepEqual(
    ids,
    [s.alice.recovery.recoveryId, next.recoveryId],
    "oldest first; the last is current",
  );
  assert.deepEqual(r.link.currentRecovery(), next.recoveryId);
  const sealed = r.link.epochs()[0]?.sealedTo ?? [];
  assert.ok(
    sealed.some((id) => bytesEqual(id, s.alice.first.id)),
    "a device is among the seals",
  );
  assert.equal(
    ids.some((id) => bytesEqual(id, s.alice.first.id)),
    false,
  );
});

test("AppLink.recover and holdRecovery refuse values of the wrong shape as bad input", () => {
  const s = scene();
  const r = rig(s, {}, keyed());
  assert.deepEqual(r.link.recover({ key: { id: new Uint8Array(3), sign: "x", receiving: "y" } }), {
    ok: false,
    error: "bad-input",
  });
  const bad = r.link.holdRecovery({ id: new Uint8Array(3), receiving: "x" }, 0);
  assert.deepEqual(bad, { ok: false, error: "bad-input" });
  const good = r.link.holdRecovery({ id: fill(1), receiving: "x" }, 0);
  assert.ok(good.ok);
});

test("the recovery-log effect names both recovery keys of a log whose reset replaced the first, the current last", () => {
  const s = scene();
  s.epoch();
  const next = keyed();
  s.entry(
    s.alice.entry(
      s.log,
      { kind: "reset", set: [s.alice.first.id], recovery: next.keys },
      s.alice.recovery,
    ),
  );
  const r = rig(s, {}, keyed());
  const key = { id: next.recoveryId, sign: next.sign, receiving: receivingOf(next) };
  assert.deepEqual(r.link.recover({ key }), {
    ok: true,
    value: undefined,
  });
  const dial = r.settle(r.link.start(0), 0).find((e) => e.do === "dial");
  assert.ok(dial?.do === "dial");
  r.settle(r.link.opened(dial.conn, BINDING, RELAY_BINDING, 0), 0);
  const entries = s.wire.items.filter((i) => i.kind === 1);
  const told = [
    s.wire.hello(fill(4), RELAY_BINDING),
    { type: "log", request: 1, entries },
    { type: "result", request: 1, code: 0 },
  ]
    .flatMap((f, i) => r.settle(r.link.received(dial.conn, encodeFrame(f as Frame, i > 0), 1), 1))
    .find((e) => e.do === "recovery-log");
  assert.ok(told?.do === "recovery-log");
  assert.deepEqual(told.recoveries, [s.alice.recovery.recoveryId, next.recoveryId]);
  assert.deepEqual(told.recovery, next.recoveryId);
});

// The personal space in the app (personal space design 2.3, 2.6, 3): made at rest, never a fault target, spares skipped.
const entryZeros = (fx: AppEffect[]) =>
  only(fx, "submit").flatMap((f) => {
    const e = f.kind === 2 ? decodeMemberEntry(f.signed) : undefined;
    return e?.ok && e.value.kind === "create" ? [e.value] : [];
  });

test("personal space 3: an app that reads to rest and finds no space makes it with the space nonce, once, and the keeper opens its first epoch", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  const fx = r.connect();
  const [made] = entryZeros(fx);
  assert.ok(made, "entry 0 of the space is submitted");
  assert.deepEqual(made.nonce, spaceNonce(platform, s.alice.id));
  assert.deepEqual(made.signerDevice, s.alice.first.id);
  assert.deepEqual(fxOf(fx, "channel-refused"), []);
  const all = drive(s, r, fx, 5);
  assert.equal(
    only(all, "submit").filter((f) => f.kind === 3).length > 0,
    true,
    "the keeper starts its first epoch",
  );
  assert.equal(r.outWrites.at(-1)?.space ?? null, null, "read back: no space creation left");
  r.drop(100);
  assert.deepEqual(entryZeros(r.connect(2000)), [], "the next rest finds it");
});

test("personal space 3: no second space is made where one is read", () => {
  const s = scene({ space: true });
  s.epoch();
  assert.deepEqual(entryZeros(rig(s, {}, s.alice.first).connect()), []);
});

test("personal space 3: a space another device placed first answers 2: no refusal for the screen, no second try in the run", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  const fx = r.connect();
  const from = s.wire.items.length;
  addChannel(s, spaceNonce(platform, s.alice.id), "bot").epoch(); // the bot placed it first
  const refused = r.give([...results(fx, 2), ...s.wire.push(from)], 5);
  assert.deepEqual(fxOf(refused, "channel-refused"), []);
  assert.deepEqual(fxOf(refused, "creating"), [], "the space is no creation for the screen");
  assert.equal(r.outWrites.at(-1)?.space ?? null, null);
  assert.deepEqual(entryZeros(refused), [], "its own entry is not made again");
});

/** The app over a spare of its space that the store holds one item of. */
function spared() {
  const s = scene({ space: true });
  s.epoch();
  const spare = addChannel(s, spaceNonce(platform, s.alice.id), "bot");
  spare.epoch();
  const stale = {
    name: fill(70, 16),
    ...head("text"),
    content: "{}",
    to: null,
    re: null,
    files: [],
    built: null,
  };
  const r = rig(
    s,
    {
      outbox: {
        pending: null,
        channels: [{ channel: spare.id, items: [stale as never] }],
      },
    },
    s.alice.first,
  );
  return { s, spare, r };
}

test("personal space 2.3: a spare takes no message, and its stored items are dropped as not delivered", () => {
  const { s, spare, r } = spared();
  const fx = r.connect();
  assert.deepEqual(only(fx, "submit"), [], "nothing is built or sent into a spare");
  assert.deepEqual(itemsOf(r.outWrites.at(-1), spare.id), [], "its items are gone");
  assert.deepEqual(
    fxOf(fx, "outbox").flatMap((e) =>
      bytesEqual(e.channel, spare.id) ? e.items.filter((i) => i.state === "refused") : [],
    ),
    [],
    "review P6: a spare's items are dropped silently, no refused row waits for a screen that never clears it",
  );
  assert.equal(r.link.send(spare.id, draftTo(s), 9), "not-member");
});

/** A name message (`channel-name`, `person` or `device`) of alice's first device in `channel`, sealed in `epoch`. */
function nameIn(
  s: Scene,
  channel: Bytes,
  epoch: { id: Bytes; key: Bytes },
  row: RowName,
  content: string,
  n: number,
) {
  return sentBy(
    s.alice.first,
    sealMessage(
      platform,
      epoch.key,
      {
        channel,
        counter: n,
        epoch: epoch.id,
        sender: s.alice.first.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head(row),
        name: fill(80 + n, 16),
      },
      { files: [], content },
    ),
  );
}
const namesOf = (fx: AppEffect[]) =>
  fx.flatMap((e) =>
    e.do === "names" ? e.names.map((n) => [n.row, idKey(n.target), n.name] as const) : [],
  );
/** A `person` item content (messages design 14, `person`): the profile `name` with `icon`. */
const personContent = (name: string, icon: Bytes | null = null) =>
  encodePersonProfile({ name, icon });
/** `setProfile`'s entry stored through the rig's store: its message name, and its effects settled. */
const savedBy = (r: Rig, patch: Parameters<Rig["link"]["setProfile"]>[0], now = 10) => {
  const set = r.link.setProfile(patch, now);
  assert.ok(typeof set === "object", `a profile is saved, not ${String(set)}`);
  return { ...set, effects: r.settle(set.effects, now) };
};
const save = (r: Rig, patch: Parameters<Rig["link"]["setProfile"]>[0], now = 10) =>
  savedBy(r, patch, now).effects;

test("names 3: a channel's, the person's and a device's names are told from their own channels, the latest place winning", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  const talk = addChannel(s, fill(9, 16));
  const spare = addChannel(s, spaceNonce(platform, s.alice.id), "bot");
  s.wire.put(
    4,
    nameIn(s, talk.id, talk.epoch(), "channel-name", encodeName("channel-name", "docs"), 1),
  );
  s.wire.put(4, nameIn(s, s.channel, home, "person", personContent("Alice"), 2));
  s.wire.put(4, nameIn(s, s.channel, home, "device", encodeName("device", "Mac one"), 3));
  s.wire.put(4, nameIn(s, spare.id, spare.epoch(), "person", personContent("From a spare"), 4));
  s.wire.put(
    4,
    nameIn(s, talk.id, talk.epoch(), "channel-name", encodeName("channel-name", "web"), 5),
  );
  s.wire.put(4, nameIn(s, talk.id, talk.epoch(), "channel-name", "not json", 6));
  const r = rig(s);
  const fx = r.connect();
  // Told as the reading goes, one call at a time: the last word of each target is its shown name.
  const last = new Map(namesOf(fx).map(([kind, target, name]) => [`${kind} ${target}`, name]));
  assert.deepEqual(
    last,
    new Map([
      [`channel-name ${idKey(talk.id)}`, "web"],
      [`person ${idKey(s.alice.id)}`, "Alice"],
      [`device ${idKey(s.alice.first.id)}`, "Mac one"],
    ]),
    "in no order: the channel's name is asked after the space's",
  );
});

test("names 3: a relay recreated reads the names again, and tells nothing when the shown one is the same", () => {
  const s = scene({ space: true });
  const talk = addChannel(s, fill(9, 16));
  s.wire.put(
    4,
    nameIn(s, talk.id, talk.epoch(), "channel-name", encodeName("channel-name", "docs"), 1),
  );
  const r = rig(s);
  assert.equal(namesOf(r.connect()).length, 1);
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  assert.deepEqual(namesOf(r.connect(60_000)), []);
});

test("names 2.2 (D-N3 A): a `channel-name` item refused with result 1 by a relay older than the kind stops no channel", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = post(r, s.channel, {
    ...head("channel-name"),
    content: encodeName("channel-name", "general"),
  });
  assert.equal(only(sent.effects, "submit").length, 1, "submitted");
  r.give(results(sent.effects, 1), 11);
  assert.equal(typeof r.link.send(s.channel, draftTo(s), 12), "object", "the channel goes on");
});

test("personal space 2.6, review K4: a `person` item refused with result 1 in the space drops the item", () => {
  const s = scene({ space: true });
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = save(r, { name: "Alice" }, 10);
  assert.equal(only(sent, "submit").length, 1, "submitted");
  r.give(results(sent, 1), 11);
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 0, "dropped");
});

test("names 2.1: a name is queued only in its own class and only when its content reads, with no file", () => {
  const conv = scene();
  conv.epoch();
  const rc = appRig(conv);
  rc.connect();
  const space = scene({ space: true });
  space.epoch();
  const rs = appRig(space);
  rs.connect();
  const bytes = new Uint8Array([1]);
  const file = [{ bytes, type: "text/plain", name: "a" }];
  assert.equal(
    rc.link.send(conv.channel, { ...head("person"), content: personContent("Alice") }, 10),
    "bad-input",
    "a person's profile in a conversation channel",
  );
  assert.equal(
    rs.link.send(space.channel, { ...head("person"), content: personContent("Alice") }, 10),
    "bad-input",
    "a person's profile in the space: `setProfile` alone writes it",
  );
  assert.equal(
    rc.link.send(conv.channel, { ...head("device"), content: encodeName("device", "Mac") }, 10),
    "bad-input",
    "a device name in a conversation channel",
  );
  assert.equal(
    rs.link.send(
      space.channel,
      { ...head("channel-name"), content: encodeName("channel-name", "docs") },
      10,
    ),
    "bad-input",
    "a channel name in the space",
  );
  assert.equal(
    rc.link.send(
      conv.channel,
      { ...head("channel-name"), content: JSON.stringify({ name: "Docs" }) },
      10,
    ),
    "bad-input",
    "a content readName refuses",
  );
  assert.equal(
    rc.link.send(
      conv.channel,
      { ...head("channel-name"), content: encodeName("channel-name", "docs"), files: file },
      10,
    ),
    "bad-input",
    "a name with a file",
  );
  assert.equal(
    rs.link.send(space.channel, { ...head("sidebar"), content: `{"sections":[]}` }, 10),
    "bad-input",
    "an arrangement, which `arrange` alone writes",
  );
  assert.equal(
    typeof rc.link.send(
      conv.channel,
      { ...head("channel-name"), content: encodeName("channel-name", "docs") },
      10,
    ),
    "object",
  );
  assert.equal(
    typeof rs.link.send(
      space.channel,
      { ...head("device"), content: encodeName("device", "Mac") },
      10,
    ),
    "object",
  );
});

test("names 3: a name whose message opens in a later call, when its epoch key arrives, is told then", () => {
  const s = scene();
  const { epoch } = lateEpoch(s);
  s.wire.put(4, nameIn(s, s.channel, epoch, "channel-name", encodeName("channel-name", "docs"), 1));
  const r = rig(s);
  assert.deepEqual(namesOf(r.connect()), [], "no key yet");
  assert.deepEqual(namesOf(r.holdRecovery(1)), [["channel-name", idKey(s.channel), "docs"]]);
});

test("names 3: a first copy the device cannot open still places its later copy", () => {
  const s = scene();
  // The first copy of "docs", in an epoch whose key never arrives.
  const open = lateGap(s, (late) =>
    s.wire.put(
      4,
      nameIn(s, s.channel, late, "channel-name", encodeName("channel-name", "docs"), 1),
    ),
  );
  s.wire.put(4, nameIn(s, s.channel, open, "channel-name", encodeName("channel-name", "web"), 2));
  s.wire.put(4, nameIn(s, s.channel, open, "channel-name", encodeName("channel-name", "docs"), 1)); // the same name sent again, after "web"
  const last = namesOf(rig(s).connect()).at(-1);
  assert.deepEqual(last, ["channel-name", idKey(s.channel), "web"]);
});

test("names 3: a new incarnation whose pass cannot open the epoch loses its key, and the name that key opened is told as none", () => {
  const s = scene();
  const { epoch } = lateEpoch(s);
  s.wire.put(4, nameIn(s, s.channel, epoch, "channel-name", encodeName("channel-name", "docs"), 1));
  const r = rig(s);
  r.connect();
  assert.deepEqual(
    namesOf(r.holdRecovery(1)).map((n) => n[2]),
    ["docs"],
    "shown once the recovery key opened it",
  );
  r.drop(1);
  s.wire.incarnation = fill(8, 16); // a relay started again: a new incarnation, the same items
  platform.deleteKey(receivingOf(s.alice.recovery)); // the key is no longer there to open with
  assert.deepEqual(
    namesOf(r.connect(60_000)).map((n) => n[2]),
    [null],
    "the key is gone with the rewind: the name is told as none",
  );
});

test("review P1: the space's entry 0 has a slot of its own, so the person's New channel is never busy for it", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  const fx = r.connect();
  assert.equal(entryZeros(fx).length, 1, "the space is being made");
  const w = r.outWrites.at(-1);
  assert.ok(w?.space, "kept in its own slot");
  assert.equal(w.pending, null, "the creation slot is free");
  const made = r.link.createChannel({ name: "x" }, 10);
  assert.ok(typeof made === "object", `a channel is made, not ${made}`);
  const sent = only(r.settle(made.effects, 10), "submit").filter((f) => f.kind === 2);
  assert.equal(sent.length, 1, "its entry goes beside the space's");
});

test("review P1: a restart with the space's creation kept sends the same entry again, in its slot", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  const first = entryZeros(r.connect());
  const stored = r.outWrites.at(-1);
  assert.ok(stored?.space);
  r.drop(10);
  const t = rig(s, { outbox: stored }, s.alice.first);
  const [again] = only(t.connect(), "submit").filter((f) => f.kind === 2);
  assert.deepEqual(again?.signed, stored.space.signed);
  assert.equal(first.length, 1);
  assert.deepEqual(t.outWrites.at(-1)?.space ?? stored.space, stored.space);
});

test("review P1: a restart with the space's creation pending, the bot having placed the space meanwhile: no second space, nothing kept, no refusal shown", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  assert.equal(entryZeros(r.connect()).length, 1, "made");
  const stored = r.outWrites.at(-1);
  assert.ok(stored?.space, "kept before it is sent");
  r.drop(10);
  addChannel(s, spaceNonce(platform, s.alice.id), "bot").epoch(); // the bot placed its space first
  const t = rig(s, { outbox: stored }, s.alice.first);
  const again = t.connect();
  assert.deepEqual(entryZeros(again), [], "review P3: not sent again once another space is read");
  assert.deepEqual(fxOf(again, "channel-refused"), []);
  assert.equal(t.outWrites.at(-1)?.space ?? null, null, "nothing kept");
});

// The names design, step N2 (sections 2.2, 4 and 4.4): the pending names of the app and when it writes them, as the model's rules say.
const storedNames = (r: Rig) => r.outWrites.at(-1)?.names ?? [];
const kindsOf = (fx: AppEffect[]) =>
  only(fx, "submit").map((f) => {
    const m = decodeMessage(f.signed);
    assert.ok(m.ok, "a message");
    return rowOf(m.value.header);
  });
const rename = (
  r: Rig,
  row: NameShown["row"],
  target: Bytes | undefined,
  text: string,
  now = 10,
) => {
  const set = r.link.setName(row, target, text, now);
  assert.ok(typeof set === "object", `a name is set, not ${set}`);
  return r.settle(set.effects, now);
};
const spaceRig = (over: Partial<AppLinkOptions> = {}) => {
  const s = scene({ space: true });
  const home = s.epoch();
  return { s, home, r: rig(s, over, s.alice.first) };
};

test("names 4.2, 4.4: a person's name is pending in the store, written into the space under its message name, and cleared when it is read back", () => {
  const { s, r } = spaceRig();
  r.connect();
  const fx = save(r, { name: "Alice" }, 10);
  assert.deepEqual(
    storedNames(r).map((n) => n.row),
    ["person"],
    "kept in the store in one write",
  );
  const mine = storedNames(r)[0] as NonNullable<AppOutbox["names"]>[number];
  const sent = drive(s, r, fx, 11);
  const built = only(sent, "submit")
    .map((f) => decodeMessage(f.signed))
    .find((m) => m.ok && rowOf(m.value.header) === "person");
  assert.ok(built?.ok, "submitted");
  assert.deepEqual(built.value.header.channel, s.channel, "into the space");
  assert.deepEqual(built.value.header.name, mine.name, "under the pending entry's message name");
  assert.deepEqual(storedNames(r), [], "read back: no longer pending");
  assert.deepEqual(namesOf(sent).at(-1), ["person", idKey(s.alice.id), "Alice"]);
});

test("names 4.4: a restart before the send keeps the name and sends it under the same message name", () => {
  const { s, r } = spaceRig();
  r.connect();
  r.hold(true);
  const set = r.link.setProfile({ name: "Alice" }, 10);
  assert.ok(typeof set === "object");
  const w = r.settle(set.effects, 10).at(-1);
  assert.ok(w?.do === "write");
  const stored = w.outbox;
  const t = rig(s, { outbox: stored }, s.alice.first);
  const sent = only(drive(s, t, t.connect(), 5), "submit").map((f) => decodeMessage(f.signed));
  const own = sent.find((m) => m.ok && rowOf(m.value.header) === "person");
  assert.ok(own?.ok);
  assert.deepEqual(own.value.header.name, (stored.names ?? [])[0]?.name);
});

test("names 4.4, R3-1: a name renamed back to an earlier one is cleared by its message name alone: the earlier message of that name clears nothing", () => {
  const { s, r } = spaceRig();
  r.connect();
  drive(s, r, save(r, { name: "Alpha" }), 11);
  drive(s, r, save(r, { name: "Beta" }, 30), 31);
  save(r, { name: "Alpha" }, 50); // back to the first name, under a new message name
  const stored = storedNames(r);
  assert.equal(stored.length, 1);
  const t = rig(s, { outbox: r.outWrites.at(-1) as AppOutbox }, s.alice.first); // a restart: every start reads from position 0
  const fx = drive(s, t, t.connect(), 60);
  assert.deepEqual(
    namesOf(fx).at(-1),
    ["person", idKey(s.alice.id), "Alpha"],
    "it shows after the restart",
  );
  assert.deepEqual(storedNames(t), []);
});

test("messages design 10: a refused name is pending no longer and is told as refused, and the next name goes", () => {
  const { r } = spaceRig();
  r.connect();
  r.hold(true);
  const a = r.link.setProfile({ name: "Alice" }, 10);
  const b = r.link.setName("device", undefined, "Mac one", 10);
  assert.ok(typeof a === "object" && typeof b === "object");
  r.hold(false);
  const fx = r.settle([...a.effects, ...b.effects], 10).concat(r.answer(true, 10));
  assert.deepEqual(kindsOf(fx), ["person"], "one name in flight");
  const after = r.give(results(fx, 1), 12);
  assert.deepEqual(
    refusedOf(after).map((i) => rowOf(i)),
    ["person"],
  );
  assert.equal(fxOf(after, "profile-write").at(-1)?.pending, null, "the value in force shows");
  assert.deepEqual(kindsOf(after), ["device"]);
  assert.deepEqual(
    storedNames(r).map((n) => n.row),
    ["device"],
  );
});

test("messages design 10: a name the app writes by itself is not written again on the connection that refused it", () => {
  const { r } = spaceRig({ ownName: "Mac" });
  const first = r.connect();
  assert.deepEqual(kindsOf(first), ["device"]);
  const after = r.give(results(first, 1), 12);
  assert.deepEqual(kindsOf(after), []);
  assert.deepEqual(storedNames(r), []);
  assert.equal(r.link.pushState()?.refused, true);
  r.drop(13);
  assert.deepEqual(kindsOf(r.connect(2000)), ["device"], "the next connection writes it");
});

test("messages design 10: a pending name of a channel that is the space is never queued", () => {
  const s = scene({ space: true });
  s.epoch();
  const content = encodeName("channel-name", "docs");
  const entry = {
    row: "channel-name" as const,
    channel: s.channel,
    name: fill(7, 16),
    content,
    setup: false,
  };
  const r = rig(s, { outbox: { pending: null, channels: [], names: [entry] } }, s.alice.first);
  const fx = r.connect();
  assert.deepEqual(kindsOf(fx), []);
  assert.deepEqual(
    outboxes(fx).flatMap((o) => itemsOf(o, s.channel)),
    [],
  );
});

test("names 4.2: a setup name is dropped once the sequence holds a `person` item of the person under another message name, and a rename is not", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  const first = rig(s, { typedName: "First setup" }, s.alice.first);
  first.hold(true);
  first.connect();
  const outbox = first.outWrites.at(-1) as AppOutbox;
  assert.equal(
    outbox.names?.filter((n) => n.row === "person").length,
    1,
    "the setup name is stored",
  );
  s.wire.put(4, nameIn(s, s.channel, home, "person", personContent("Set since"), 2));
  const r = rig(s, { outbox }, s.alice.first);
  const fx = r.connect();
  assert.deepEqual(
    kindsOf(fx).filter((k) => k === "person"),
    [],
    "never sent",
  );
  assert.deepEqual(storedNames(r), [], "dropped from the store");
  assert.deepEqual(namesOf(fx).at(-1), ["person", idKey(s.alice.id), "Set since"]);
  save(r, { name: "A rename" }, 20);
  assert.equal(storedNames(r).length, 1, "a rename has no such condition");
});

test("names 4.2: the person's and the device's names wait for the space's first epoch, then go", () => {
  const s = scene({ space: true });
  const r = rig(s, {}, s.alice.first);
  r.connect();
  const fx = save(r, { name: "Alice" });
  assert.deepEqual(kindsOf(fx), []);
  assert.deepEqual(
    itemsOf(r.outWrites.at(-1), s.channel),
    [],
    "nothing queued while the space has no epoch",
  );
  s.epoch();
  r.drop(11);
  assert.deepEqual(kindsOf(r.connect(2000)), ["person"]);
});

test("names 4.1: a channel's rename is pending, kept in the store, and written in its own channel; a space or an unknown channel is refused", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  r.connect();
  assert.equal(r.link.setName("channel-name", fill(1, 32), "docs", 5), "not-member");
  assert.equal(r.link.setName("channel-name", s.channel, "Not Allowed", 5), "bad-input");
  const fx = rename(r, "channel-name", s.channel, "docs");
  assert.deepEqual(
    storedNames(r).map((n) => n.row),
    ["channel-name"],
  );
  const sent = drive(s, r, fx, 11);
  assert.deepEqual(namesOf(sent).at(-1), ["channel-name", idKey(s.channel), "docs"]);
  assert.deepEqual(storedNames(r), []);
});

/** A space whose sequence holds this device's `device` with a push registration (push design 5). */
const registration = {
  token: fill(3),
  environment: "production" as const,
  topic: "com.example.phone",
  key: fill(9),
};
/** As the iPhone's link gives it: the note key a registration's message takes as it is built. */
const noteKeyed = { noteKey: () => registration.key };
const registered = () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(
    4,
    nameIn(s, s.channel, home, "device", encodeName("device", "Phone", registration), 3),
  );
  return { s, r: rig(s, noteKeyed, s.alice.first) };
};
/** A stored content's registration, which holds no note key, as it is sent. */
const readStored = (content: string) => readPush(withNoteKey(content, noteKeyed.noteKey) ?? "");
/** The name and the registration of the last `device` the link queued for the space. */
const queuedDevice = (s: Scene, r: Rig) => {
  const queued = r.outWrites
    .flatMap((w) => itemsOf(w, s.channel))
    .findLast((i) => rowOf(i) === "device");
  return queued && [readName("device", queued.content), readStored(queued.content)];
};
const keptAs = (name: string) => [{ ok: true, value: name }, registration];

test("push 5: a rename made once the reading is loaded keeps the registration", () => {
  const { s, r } = registered();
  r.connect();
  rename(r, "device", undefined, "Renamed");
  assert.deepEqual(queuedDevice(s, r), keptAs("Renamed"));
});

test("push 5: a rename made before the relay is reached keeps the registration, a second one over it too", () => {
  const { s, r } = registered();
  rename(r, "device", undefined, "Renamed", 1);
  rename(r, "device", undefined, "Again", 2);
  assert.deepEqual(
    storedNames(r).map((n) => [n.pushUndecided, readStored(n.content)]),
    [[true, undefined]],
    "not decided before the read",
  );
  drive(s, r, r.connect(), 5);
  assert.deepEqual(queuedDevice(s, r), keptAs("Again"));
  assert.deepEqual(storedNames(r), [], "read back");
});

test("push 5: a rename made while the first pass's bodies are still being fetched keeps the registration", () => {
  const { s, r } = registered();
  r.answering(false);
  const fx = r.connect();
  assert.equal(r.link.loaded, false);
  const renamed = rename(r, "device", undefined, "Renamed", 5);
  r.serve([...fx, ...renamed], 5);
  assert.deepEqual(queuedDevice(s, r), keptAs("Renamed"));
});

test("push 5: a restart keeps a rename's registration undecided until the reading is loaded", () => {
  const { s, r } = registered();
  rename(r, "device", undefined, "Renamed", 1);
  const t = rig(s, { ...noteKeyed, outbox: r.outWrites.at(-1) as AppOutbox }, s.alice.first);
  drive(s, t, t.connect(), 5);
  assert.deepEqual(queuedDevice(s, t), keptAs("Renamed"));
});

// The iPhone's push (iPhone push design 5.2, 6, 11.1): the registration set through the link, what it is judged on, and the
// relay's answer to it.
const setPush = (r: Rig, push: PushRegistration | undefined, now = 10) => {
  const made = r.link.setPush(push, now);
  assert.ok(typeof made === "object", `a registration is set, not ${made}`);
  return { name: made.name, effects: r.settle(made.effects, now) };
};
const otherToken = { ...registration, token: fill(5) };
const answersTo = (fx: AppEffect[]) =>
  fxOf(fx, "device-name-answered").map(({ name, code }) => ({ name, code }));

test("iPhone push 6: the registration is judged at rest and loaded alone, set over the name read back, and answered", () => {
  const { s, r } = registered();
  assert.equal(r.link.pushState(), undefined, "before the relay is reached");
  r.answering(false);
  const fx = r.connect();
  assert.equal(r.link.pushState(), undefined, "at rest, not loaded");
  r.serve(fx);
  r.answering(true);
  assert.deepEqual(r.link.pushState()?.registration, registration);
  assert.equal(r.link.pushState()?.pending, undefined);
  assert.equal(r.link.pushState()?.refused, false);

  const set = setPush(r, otherToken);
  assert.deepEqual(queuedDevice(s, r), [{ ok: true, value: "Phone" }, otherToken]);
  assert.deepEqual(r.link.pushState()?.pending, { name: set.name, registration: otherToken });
  assert.equal(r.link.spaceMoving(), true);
  const answered = place(s, r, set.effects, 11);
  assert.deepEqual(answersTo(answered), [{ name: set.name, code: 0 }]);
  assert.equal(r.link.spaceMoving(), false);
  assert.deepEqual(r.link.pushState()?.registration, otherToken, "read back");
  assert.equal(r.link.pushState()?.pending, undefined);

  // A removal is the same message with the name alone.
  const gone = setPush(r, undefined, 20);
  assert.deepEqual(queuedDevice(s, r), [{ ok: true, value: "Phone" }, undefined]);
  assert.deepEqual(r.link.pushState()?.pending, { name: gone.name, registration: undefined });
  place(s, r, gone.effects, 21);
  assert.equal(r.link.pushState()?.registration, undefined);
});

test("iPhone push 6: a dropped connection answers the message in flight, and nothing is judged until the next rest", () => {
  const { r } = registered();
  r.connect();
  const set = setPush(r, otherToken);
  assert.deepEqual(answersTo(r.drop(50)), [{ name: set.name, code: "unanswered" }]);
  assert.equal(r.link.spaceMoving(), false);
  assert.equal(r.link.pushState(), undefined);
  r.connect(3000);
  assert.deepEqual(r.link.pushState()?.pending, { name: set.name, registration: otherToken });
});

test("iPhone push 6: a registration the relay refused is pending no longer, and is told as refused until the next connection", () => {
  const { s, r } = registered();
  r.connect();
  const set = setPush(r, otherToken);
  const answered = r.give(results(set.effects, 1), 11);
  assert.deepEqual(answersTo(answered), [{ name: set.name, code: 1 }]);
  assert.equal(r.link.pushState()?.refused, true);
  r.drop(50);
  assert.equal(r.link.pushState()?.pending, undefined);
  const again = r.connect(3000);
  assert.equal(r.link.pushState()?.refused, false);
  drive(s, r, again, 3001);
  assert.deepEqual(r.link.pushState()?.registration, registration, "the one in force");
  drive(s, r, setPush(r, otherToken, 3100).effects, 3101);
  assert.deepEqual(r.link.pushState()?.registration, otherToken);
});

test("iPhone push 6: a registration set before the first name is read builds over the pending name, and none invents one", () => {
  const { s, r } = spaceRig({ ...noteKeyed, ownName: "Phone of mine" });
  r.hold(true);
  const fx = r.connect();
  assert.equal(storedNames(r).length, 1, "the first name, held at the first rest");
  const set = setPush(r, registration, 5);
  r.hold(false);
  const written = r.answer(true, 6); // the write the store held, then the one with the registration
  assert.deepEqual(
    r.outWrites
      .at(-1)
      ?.names?.map((n) => [n.row, readName("device", n.content), readStored(n.content)]),
    [["device", { ok: true, value: "Phone of mine" }, registration]],
  );
  drive(s, r, [...fx, ...set.effects, ...written], 7);
  assert.deepEqual(r.link.pushState()?.registration, registration);

  const nameless = spaceRig();
  nameless.r.connect();
  assert.equal(nameless.r.link.setPush(registration, 5), "not-ready");
  assert.deepEqual(storedNames(nameless.r), []);
});

test("iPhone push 6: over a rename that has not decided its registration, the name stays and the registration is set", () => {
  const { s, r } = registered();
  rename(r, "device", undefined, "Renamed", 1);
  const set = setPush(r, otherToken, 2);
  assert.deepEqual(
    storedNames(r).map((n) => [
      n.pushUndecided,
      readName("device", n.content),
      readStored(n.content),
    ]),
    [[undefined, { ok: true, value: "Renamed" }, otherToken]],
  );
  assert.deepEqual(r.link.pushState(), undefined);
  drive(s, r, [...set.effects, ...r.connect()], 5);
  assert.deepEqual(r.link.pushState()?.registration, otherToken);
});

test("iPhone push 6: a rename made while a registration is pending keeps it, a removal too", () => {
  const { s, r } = registered();
  r.connect();
  const set = setPush(r, otherToken);
  const renamed = rename(r, "device", undefined, "Later", 12);
  assert.deepEqual(queuedDevice(s, r), [{ ok: true, value: "Later" }, otherToken]);
  drive(s, r, [...set.effects, ...renamed], 13);
  assert.deepEqual(r.link.pushState()?.registration, otherToken);

  const gone = setPush(r, undefined, 30);
  const again = rename(r, "device", undefined, "Latest", 32);
  drive(s, r, [...gone.effects, ...again], 33);
  assert.equal(r.link.pushState()?.registration, undefined);
});

test("iPhone push 6: a new registration replaces the pending one unless it is built, and then follows it", () => {
  const { s, r } = registered();
  rename(r, "device", undefined, "Phone", 1); // the name a registration is kept beside, while nothing is read
  setPush(r, otherToken, 1);
  const last = { ...registration, token: fill(6) };
  setPush(r, last, 2);
  assert.equal(storedNames(r).length, 1);
  assert.deepEqual(readStored(storedNames(r)[0]?.content ?? ""), last, "none was built");

  const fx = r.connect();
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 1);
  const next = setPush(r, otherToken, 5);
  assert.equal(itemsOf(r.outWrites.at(-1), s.channel).length, 2, "the built one stays");
  assert.equal(storedNames(r).length, 1, "one entry pending");
  assert.equal(r.link.spaceMoving(), true, "the built one is on its way, this one behind it");
  drive(s, r, [...fx, ...next.effects], 6);
  assert.deepEqual(r.link.pushState()?.registration, otherToken);
});

test("iPhone push 11.1: the space moves while the reading is on its way, and while a message of it is submitted", () => {
  const { s, r } = registered();
  assert.equal(r.link.spaceMoving(), false, "before the relay is reached");
  r.answering(false);
  const fx = r.connect();
  assert.equal(r.link.spaceMoving(), true, "at rest, the start set asked");
  r.serve(fx);
  r.answering(true);
  assert.equal(r.link.spaceMoving(), false, "at rest and loaded, nothing submitted");

  const set = setPush(r, otherToken);
  const gone = setPush(r, undefined, 11);
  const first = place(s, r, set.effects, 12);
  assert.deepEqual(answersTo(first), [{ name: set.name, code: 0 }]);
  assert.equal(r.link.spaceMoving(), true, "the one behind it follows");
  assert.deepEqual(answersTo(place(s, r, first, 13)), [{ name: gone.name, code: 0 }]);
  assert.equal(r.link.spaceMoving(), false);

  // Answered 3, an epoch is behind: the message waits for the next rest.
  const late = setPush(r, otherToken, 20);
  r.give(results(late.effects, 3), 21);
  assert.equal(r.link.spaceMoving(), false, "nothing of the space is submitted");

  const reading = registered().r;
  reading.connect(0, 0, (frames) => frames.slice(0, -1));
  assert.equal(reading.link.spaceMoving(), true, "the first reading has not ended");
});

test("keys 7: a registration is stored without its note key, which its message takes each time it is built", () => {
  const { s, r } = registered();
  r.connect();
  r.drop(5);
  const set = setPush(r, otherToken); // offline: the entry is stored, no message is made
  const stored = r.outWrites.at(-1) as AppOutbox;
  assert.deepEqual(readPush(stored.names?.[0]?.content ?? ""), undefined, "no key in the entry");

  // A restart after a removal of the key: what is built from the stored entry takes the key of then.
  const now = fill(8);
  const t = rig(s, { noteKey: () => now, outbox: stored }, s.alice.first);
  drive(s, t, t.connect(), 20);
  assert.deepEqual(t.link.pushState()?.registration, { ...otherToken, key: now });
  const items = t.outWrites
    .flatMap((w) => itemsOf(w, s.channel))
    .filter((i) => rowOf(i) === "device");
  assert.ok(items.some((i) => i.built && bytesEqual(i.name, set.name)));
  assert.ok(
    items.every((i) => !i.content.includes(toHex(now))),
    "a built one keeps no key",
  );
});

test("keys 7: a rename of a registration read back stores no note key, in the entry or the item", () => {
  const { r } = registered();
  rename(r, "device", undefined, "Renamed", 1); // undecided: the write takes the registration read back
  r.connect();
  const stored = r.outWrites.flatMap((w) => [
    ...(w.names ?? []),
    ...w.channels.flatMap((c) => c.items),
  ]);
  assert.ok(
    stored.some((n) => n.content.includes(toHex(registration.token))),
    "registered",
  );
  assert.ok(stored.every((n) => !n.content.includes(toHex(registration.key))));
});

test("keys 7: a registration with no note key to take waits and holds nothing back; it is judged as another and can be taken back", () => {
  const { s, r } = registered();
  r.connect();
  r.drop(5);
  setPush(r, otherToken);
  let key: Bytes | undefined;
  const outbox = r.outWrites.at(-1) as AppOutbox;
  const t = rig(s, { noteKey: () => key, outbox }, s.alice.first);
  const fx = t.connect();
  const profile = t.link.setProfile({ name: "Alice" }, 20);
  assert.ok(typeof profile === "object", String(profile));
  drive(s, t, [...fx, ...t.settle(profile.effects, 20)], 21);
  assert.deepEqual(
    t.outWrites.at(-1)?.names?.map((n) => n.row),
    ["device"],
    "the person's name went, the registration waits",
  );
  const pending = t.link.pushState()?.pending?.registration;
  assert.ok(pending, "a registration still");
  assert.notDeepEqual(pending, otherToken, "equal to none that holds a key");
  const gone = setPush(t, undefined, 30);
  drive(s, t, gone.effects, 31);
  assert.equal(t.link.pushState()?.pending, undefined, "read back");
  assert.equal(t.link.pushState()?.registration, undefined);
});

test("iPhone push 6: no registration is set once a write failed", () => {
  const { r } = registered();
  r.connect();
  r.failOutboxWrites(() => true);
  setPush(r, otherToken);
  assert.equal(r.link.setPush(registration, 11), "not-ready");
});

test("iPhone push 5.2: the entry is made from the active bots with their names, and the conversation channels", () => {
  const { s, r } = registered();
  const talk = addChannel(s, fill(9, 16));
  s.wire.put(
    4,
    nameIn(s, talk.id, talk.epoch(), "channel-name", encodeName("channel-name", "general"), 5),
  );
  const unnamed = addChannel(s, fill(8, 16));
  unnamed.epoch();
  r.connect();
  const state = r.link.pushState();
  assert.deepEqual(state?.bots, [{ id: s.bot.id, device: undefined, profile: undefined }]);
  assert.deepEqual(
    state?.channels.map((c) => [toHex(c.id), c.name]).sort(),
    [
      [toHex(talk.id), "general"],
      [toHex(unnamed.id), undefined],
    ].sort(),
    "the person's space is none of them",
  );
});

test("keys 7: the push state names the generation of the log, which a removal changes and an add does not", () => {
  const { s, r } = registered();
  r.connect();
  const generation = () => toHex(r.link.pushState()?.generation as Uint8Array);
  const first = generation();
  assert.equal(first, toHex(s.log[0]?.id as Uint8Array), "the entry that made it");
  const other = keyed();
  let n = s.wire.items.length;
  s.entry(s.alice.add(s.log, other));
  r.give(s.wire.push(n), 2);
  assert.equal(generation(), first);
  n = s.wire.items.length;
  s.entry(s.alice.remove(s.log, other));
  r.give(s.wire.push(n), 3);
  assert.equal(generation(), toHex(s.log.at(-1)?.id as Uint8Array));
  assert.notEqual(generation(), first);
});

test("names 4.3: an app with no `device` item of its own takes the name it knows for itself, once", () => {
  const { s, r } = spaceRig({ ownName: "Mac one" });
  const fx = drive(s, r, r.connect(), 5);
  assert.deepEqual(namesOf(fx).at(-1), ["device", idKey(s.alice.first.id), "Mac one"]);
  r.drop(50);
  const again = r.connect(3000);
  assert.deepEqual(kindsOf(again), [], "not written again");
  assert.deepEqual(storedNames(r), []);
});

test("names 4.3: an app that holds a `device` item of its own in the sequence takes no name, and a name that does not read is none", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, nameIn(s, s.channel, home, "device", encodeName("device", "Mine"), 3));
  assert.deepEqual(kindsOf(rig(s, { ownName: "Mac one" }, s.alice.first).connect()), []);
  const t = spaceRig({ ownName: "bad\u0000name" });
  assert.deepEqual(kindsOf(t.r.connect()), []);
});

test("names 4.3, review T2: the name typed at a join is kept pending in the store at the first rest, so a restart before the space's epoch opens writes it, not the computer's name", () => {
  const s = scene({ space: true });
  const r = rig(s, { ownName: "Typed label" }, s.alice.first);
  r.connect();
  const stored = r.outWrites.at(-1);
  assert.deepEqual(
    (stored?.names ?? []).map((n) => [n.row, n.content]),
    [["device", encodeName("device", "Typed label")]],
    "pending in the store before any epoch is open",
  );
  s.epoch();
  const t = rig(s, { outbox: stored as AppOutbox, ownName: "Computer" }, s.alice.first); // after the join the typed name is gone: the Mac's is the fallback
  const sent = drive(s, t, t.connect(), 5);
  assert.deepEqual(namesOf(sent).at(-1), ["device", idKey(s.alice.first.id), "Typed label"]);
});

test("names 4.1, review T5: a second rename before the first went out replaces it, and only the second is sent", () => {
  const { s, r } = spaceRig();
  r.connect();
  r.hold(true);
  const a = r.link.setProfile({ name: "First" }, 10);
  assert.ok(typeof a === "object");
  r.settle(a.effects, 10);
  r.answer(true, 11); // the first is queued, not built, its write held
  const b = r.link.setProfile({ name: "Second" }, 12);
  assert.ok(typeof b === "object");
  r.hold(false);
  const fx = drive(s, r, [...r.settle(b.effects, 12), ...r.answer(true, 13)], 14);
  assert.deepEqual(kindsOf(fx), ["person"], "one name message goes out");
  assert.deepEqual(namesOf(fx).at(-1), ["person", idKey(s.alice.id), "Second"]);
});

// Names, step N2 unit 3: the person's name typed at the first device's setup, and a channel's name given at its creation.
test("names 4.2: the first device writes the name typed at setup as the person's name, and its own device name is the Mac's", () => {
  const { s, r } = spaceRig({ typedName: "Ada Lovelace", ownName: "Mac one" });
  const fx = drive(s, r, r.connect(), 5);
  assert.deepEqual(
    namesOf(fx)
      .filter(([k]) => k === "person")
      .at(-1),
    ["person", idKey(s.alice.id), "Ada Lovelace"],
  );
  assert.deepEqual(
    namesOf(fx)
      .filter(([k]) => k === "device")
      .at(-1),
    ["device", idKey(s.alice.first.id), "Mac one"],
  );
});

test("names 4.2: the setup name yields to a `person` item of the person already in the sequence", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, nameIn(s, s.channel, home, "person", personContent("Set elsewhere"), 2));
  const r = rig(s, { typedName: "Ada", ownName: "Mac one" }, s.alice.first);
  const fx = r.connect();
  assert.deepEqual(
    kindsOf(fx).filter((k) => k === "person"),
    [],
    "never sent",
  );
  assert.deepEqual(
    namesOf(fx)
      .filter(([k]) => k === "person")
      .at(-1),
    ["person", idKey(s.alice.id), "Set elsewhere"],
  );
});

test("names 4.3: a device that is not the first keeps the typed name as its device name and names no person", () => {
  const s = scene({ space: true });
  s.epoch();
  const r = rig(s, { typedName: "Studio label", ownName: "Computer" }); // the scene's bot stands in as a later device
  r.connect();
  assert.deepEqual(
    storedNames(r).map((n) => [n.row, n.content]),
    [["device", encodeName("device", "Studio label")]],
  );
});

test("names 4.1: a channel's name given at its creation is pending in the same write as entry 0, and shows once the channel is read", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  assert.equal(r.link.createChannel({ name: "Not Allowed" }, 5), "bad-input");
  r.hold(true);
  const made = r.link.createChannel({ name: "docs" }, 10);
  assert.ok(typeof made === "object");
  const [w] = outboxes(r.settle(made.effects, 10));
  assert.ok(w?.pending, "entry 0 is in the write");
  assert.deepEqual(
    w.names?.map((n) => [n.row, n.content]),
    [["channel-name", encodeName("channel-name", "docs")]],
    "and the name, in the one write",
  );
  assert.deepEqual(w.names?.[0]?.channel, made.channel);
  r.hold(false);
  const fx = drive(s, r, r.answer(true, 11), 12);
  assert.ok(
    namesOf(fx).some(
      ([k, t, n]) => k === "channel-name" && t === idKey(made.channel) && n === "docs",
    ),
  );
});

test("names 4.1, review V1: a refused creation leaves no pending name for the channel that never was", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = r.link.createChannel({ name: "docs" }, 10);
  assert.ok(typeof made === "object", `made: ${String(made)}`);
  const fx = r.settle(made.effects, 10);
  assert.equal(r.outWrites.at(-1)?.names?.length, 1, "the name is kept with entry 0");
  const refused = r.give(results(fx, 1), 12);
  assert.deepEqual(
    fxOf(refused, "channel-refused").map((e) => e.code),
    [1],
  );
  assert.deepEqual(
    (r.outWrites.at(-1)?.names ?? []).map((n) => n.row),
    [],
    "gone with the channel",
  );
});

// Sidebar sections design 3 to 3.2 (PR P, unit 2a): `arrange`, its gate, the pending `sidebar` entry and the order it goes out in.
type Act = Parameters<Rig["link"]["arrange"]>[0];
const SECTION = (n: number) => n.toString(16).padStart(2, "0").repeat(16);
/** A tree's content: `sections` are `[id, name, channels, parent]` (the parent's id, left out for top level); `more` its other fields. */
const treeOf = (
  sections: [string, string, Bytes[], string?][],
  more: Omit<Arrangement, "sections"> = {},
) =>
  writeItem("sidebar", {
    sections: sections.map(([id, name, channels, parent]) => ({
      id,
      name,
      channels: channels.map(toHex),
      ...(parent !== undefined && { parent }),
    })),
    ...more,
  });
/** A `sidebar` item message of `by` in the space, sealed in `epoch`; its message name is `fill(120 + n)`. */
function treeIn(s: Scene, epoch: { id: Bytes; key: Bytes }, by: Keyed, content: string, n: number) {
  return sentBy(
    by,
    sealMessage(
      platform,
      epoch.key,
      {
        channel: s.channel,
        counter: n,
        epoch: epoch.id,
        sender: by.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("sidebar"),
        name: fill(120 + n, 16),
      },
      { files: [], content },
    ),
  );
}
/** alice's first device as the app, a second app of hers, the space, two conversation channels. */
function sectionsRig(over: Partial<AppLinkOptions> = {}) {
  const s = scene({ space: true });
  const other = keyed("app");
  s.entry(s.alice.add(s.log, other));
  const home = s.epoch();
  const talk = addChannel(s, fill(9, 16));
  const docs = addChannel(s, fill(10, 16));
  return { s, other, home, talk, docs, r: rig(s, over, s.alice.first) };
}
const queuedBy = (r: Rig, act: Act, now = 10) => {
  const a = r.link.arrange(act, now);
  assert.ok(typeof a === "object", `queued, not ${a}`);
  return { ...a, effects: r.settle(a.effects, now) };
};
const NEW = (name: string): Act => ({ type: "section-new", name });
/** A sidebar's content as an app reads it, or `undefined`. */
const readTree = (content: string): Arrangement | undefined => {
  const read = readItem("sidebar", content, "app");
  return read.is === "read" ? read.value : undefined;
};
const pendingTrees = (r: Rig) =>
  storedNames(r)
    .filter((n) => n.row === "sidebar")
    .map((n) => ({ name: n.name, tree: readTree(n.content) }));
const submitted = (fx: AppEffect[]) =>
  only(fx, "submit").flatMap((f) => {
    const m = decodeMessage(f.signed);
    return m.ok && rowOf(m.value.header) === "sidebar" ? [m.value.header.name] : [];
  });

test("sections 3: arrange stores one pending `sidebar` entry, writes it into the space under its message name, and clears it when read back", () => {
  const { s, r } = sectionsRig();
  assert.equal(r.link.arrange(NEW("Work"), 5), "not-ready", "nothing is read");
  r.connect();
  const set = queuedBy(r, NEW("Work"));
  assert.equal(set.answer, "queued");
  const [mine] = storedNames(r);
  assert.ok(mine);
  assert.deepEqual([mine.row, mine.setup, mine.channel], ["sidebar", false, undefined]);
  assert.deepEqual(mine.name, set.name);
  const read = readTree(mine.content);
  assert.ok(read);
  assert.deepEqual(
    read.sections.map((x) => [x.name, x.channels]),
    [["Work", []]],
  );
  assert.match(read.sections[0]?.id ?? "", /^[0-9a-f]{32}$/);
  const sent = drive(s, r, set.effects, 11);
  assert.deepEqual(submitted(sent), [mine.name], "into the space, under the entry's name");
  assert.deepEqual(storedNames(r), [], "read back: no longer pending");
});

test("sections 3.1: arrange waits for the first rest of the connection; a push keeps it, a drop, a rewind and a refusal clear it", () => {
  const { s, r, home } = sectionsRig();
  const ok = () => typeof r.link.arrange(NEW("Work"), 12) === "object";
  assert.equal(ok(), false, "before any read");
  r.connect();
  assert.equal(ok(), true, "at rest");
  s.wire.put(4, nameIn(s, s.channel, home, "person", personContent("Alice"), 2));
  r.give(s.wire.push(s.wire.items.length - 1), 13);
  assert.equal(ok(), true, "a pushed message moves the reading to reading and back: kept");
  r.drop(20);
  assert.equal(ok(), false, "a dropped connection clears it");
  r.connect(30_000);
  assert.equal(ok(), true, "at rest again");
  s.wire.incarnation = fill(8, 16);
  r.give([s.wire.served()], 40);
  assert.equal(ok(), false, "a rewind clears it, until the pass reaches rest");
  r.give(s.wire.read(0), 41);
  assert.equal(ok(), true);
  r.give([{ type: "refused", reason: 3 }], 42);
  assert.equal(ok(), false, "refused");
  for (const [label, frame] of [
    ["put-back", () => ({ type: "refused", reason: 6 }) as const],
    ["fault", (of: Scene) => of.wire.head(of.wire.items.length, fill(1))],
  ] as const) {
    const t = sectionsRig();
    t.r.connect();
    assert.equal(typeof t.r.link.arrange(NEW("Work"), 12), "object", label);
    t.r.give([frame(t.s)], 13);
    assert.equal(t.r.link.arrange(NEW("Work"), 14), "not-ready", `after ${label}`);
  }
});

test("sections 3.1: no act while the first copy of a `sidebar` item of the space waits for its key, whenever it was placed; other kinds, spares and later copies do not wait", () => {
  const { s, r, other } = sectionsRig();
  const act = () => r.link.arrange(NEW("Work"), 12);
  // Placed before the tree that can be read, and unopened: a second tree is not enough.
  const next = lateGap(s, (late) => {
    s.wire.put(4, treeIn(s, late, other, treeOf([[SECTION(1), "Old", []]]), 1));
    s.wire.put(4, nameIn(s, s.channel, late, "person", personContent("Hidden"), 3)); // another kind, unopened: it does not count
  });
  s.wire.put(4, treeIn(s, next, other, treeOf([[SECTION(2), "New", []]]), 2));
  r.connect();
  assert.equal(act(), "not-ready", "behind");
  r.holdRecovery(13);
  assert.equal(typeof act(), "object", "the key came: current");
});

test("sections 3.1: a `sidebar` item that does not open under a key the device holds takes no part and is not waited for", () => {
  const { s, r, home, other } = sectionsRig();
  const wrong = { id: home.id, key: platform.random(32) };
  s.wire.put(4, treeIn(s, wrong, other, treeOf([[SECTION(1), "Gone", []]]), 1));
  r.connect();
  assert.equal(typeof r.link.arrange(NEW("Work"), 12), "object");
});

test("sections 3: arrange answers bad-input for a form, a name, a move before itself, an id the arrangement or the sequence does not hold, too-many past a limit, and stores nothing", () => {
  const { r, talk } = sectionsRig();
  r.connect();
  const first = queuedBy(r, { type: "section-new", name: "Work", channel: toHex(talk.id) });
  const id = readTree(storedNames(r)[0]?.content ?? "")?.sections[0]?.id ?? "";
  const bad: [string, unknown][] = [
    ["no type", {}],
    ["null", null],
    ["unknown type", { type: "section-copy", name: "x" }],
    ["name not a string", { type: "section-new", name: 5 }],
    ["name of spaces at the ends", NEW(" Work")],
    ["empty name", NEW("")],
    ["name past 64 code points", NEW("x".repeat(65))],
    ["channel not a string", { type: "section-new", name: "A", channel: 3 }],
    [
      "a channel the sequence lacks",
      { type: "section-new", name: "A", channel: SECTION(1).repeat(2) },
    ],
    ["rename of a section not there", { type: "section-rename", section: SECTION(9), name: "A" }],
    ["move before itself", { type: "section-move", section: id, before: id, parent: null }],
    [
      "move before a section not there",
      { type: "section-move", section: id, before: SECTION(9), parent: null },
    ],
    ["remove of a section not there", { type: "section-remove", section: SECTION(9) }],
    [
      "channel move of a channel the sequence lacks",
      { type: "channel-move", channel: SECTION(1).repeat(2), section: null, before: null },
    ],
    [
      "a section move with a stray channel field, before itself",
      { type: "section-move", section: id, before: id, parent: null, channel: toHex(talk.id) },
    ],
    ["an act typed constructor", { type: "constructor" }],
    ["an act typed __proto__", { type: "__proto__" }],
    ["an act typed hasOwnProperty", { type: "hasOwnProperty" }],
    ["an act typed toString", { type: "toString" }],
    [
      "channel move before itself",
      { type: "channel-move", channel: toHex(talk.id), section: id, before: toHex(talk.id) },
    ],
    [
      "channel move into a section not there",
      { type: "channel-move", channel: toHex(talk.id), section: SECTION(9), before: null },
    ],
    [
      "channel move before one not in that section",
      { type: "channel-move", channel: toHex(talk.id), section: id, before: SECTION(1).repeat(2) },
    ],
    [
      "channel move before with no section",
      { type: "channel-move", channel: toHex(talk.id), section: null, before: toHex(talk.id) },
    ],
  ];
  const before = JSON.stringify(storedNames(r));
  for (const [label, act] of bad) assert.equal(r.link.arrange(act as Act, 11), "bad-input", label);
  assert.equal(JSON.stringify(storedNames(r)), before, "nothing stored");
  assert.ok(first.name);
  for (let n = 1; n < 64; n++) queuedBy(r, NEW(`S${n}`));
  assert.equal(r.link.arrange(NEW("one too many"), 12), "too-many", "65 sections");
});

test("sections 3: section-new takes a null channel as none", () => {
  const { r } = sectionsRig();
  r.connect();
  queuedBy(r, { type: "section-new", name: "A", channel: null } as unknown as Act);
  assert.deepEqual(
    pendingTrees(r)[0]?.tree?.sections.map((x) => x.channels),
    [[]],
  );
});

// The Panels channel (files panel design 4, D5, U2c): the arrangement's carried field `panels`, written by one act and told with the tree.
const PANELS = "ab".repeat(32);
test("panels: aloneIn tells whether this person is the channel's one member, from its member log", () => {
  const { s, r } = sectionsRig();
  const create = memberEntry(s.alice, [], { kind: "create", nonce: fill(12, 16) });
  const id = signedId(platform, create.signed);
  const first = checkMemberEntry(platform, [], create.signed, create.sig, s.log);
  assert.ok(first.ok);
  const members: LoggedMember[] = [first.value];
  s.wire.put(2, create);
  r.connect();
  assert.equal(r.link.aloneIn(id), true, "a channel of this person's alone");
  assert.equal(r.link.aloneIn(fill(77, 32)), false, "a channel not read");
  const push = (body: Record<string, unknown>) => {
    const entry = memberEntry(s.alice, members, body);
    const checked = checkMemberEntry(platform, members, entry.signed, entry.sig, s.log);
    assert.ok(checked.ok);
    members.push(checked.value);
    const from = s.wire.items.length;
    s.wire.put(2, entry);
    r.give(s.wire.push(from), 20);
  };
  const bob = person();
  push({ kind: "add", person: bob.id, role: "member" });
  assert.equal(r.link.aloneIn(id), true, "an invited person holds no key until the accept");
  push({ kind: "remove", person: bob.id });
  assert.equal(r.link.aloneIn(id), true, "the invitation withdrawn");
});

test("panels: a channel this device is creating has its person alone, until the relay refuses it", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = r.link.createChannel({ name: "panels" }, 10);
  assert.ok(typeof made === "object", `made: ${String(made)}`);
  assert.equal(r.link.aloneIn(made.channel), true, "entry 0 is the person's own and no one else's");
  const fx = r.settle(made.effects, 10);
  r.give(results(fx, 1), 12);
  assert.equal(r.link.aloneIn(made.channel), false, "refused: no channel");
});

test("panels: ownAloneNamed lists the channels this person is the one member of and that carry the name", () => {
  const { s, r, talk, docs } = sectionsRig();
  const talkEpoch = talk.epoch();
  const docsEpoch = docs.epoch();
  s.wire.put(
    4,
    nameIn(s, talk.id, talkEpoch, "channel-name", encodeName("channel-name", "panels"), 1),
  );
  s.wire.put(
    4,
    nameIn(s, docs.id, docsEpoch, "channel-name", encodeName("channel-name", "docs"), 2),
  );
  // A channel with an invited person only: the invited holds no key, so this person is still alone in it.
  const create = memberEntry(s.alice, [], { kind: "create", nonce: fill(21, 16) });
  const invited = signedId(platform, create.signed);
  const first = checkMemberEntry(platform, [], create.signed, create.sig, s.log);
  assert.ok(first.ok);
  const members: LoggedMember[] = [first.value];
  s.wire.put(2, create);
  const add = memberEntry(s.alice, members, { kind: "add", person: person().id, role: "member" });
  const checked = checkMemberEntry(platform, members, add.signed, add.sig, s.log);
  assert.ok(checked.ok);
  members.push(checked.value);
  s.wire.put(2, add);
  const seq = {
    channels: new Map([[idKey(invited), { members, epochs: [] }]]),
    devices: new Map([[idKey(s.alice.id), s.log]]),
  } as unknown as Parameters<typeof epochEntry>[0];
  const e = epochEntry(seq, invited, { person: s.alice, device: s.alice.first }, [s.alice]);
  s.wire.put(3, e);
  s.wire.put(
    4,
    nameIn(
      s,
      invited,
      { id: signedId(platform, e.signed), key: e.key },
      "channel-name",
      encodeName("channel-name", "panels"),
      3,
    ),
  );
  r.connect();
  assert.deepEqual(
    r.link.ownAloneNamed("panels").map(toHex).sort(),
    [toHex(talk.id), toHex(invited)].sort(),
    "named so, an invited person being no member; the channel named docs is left",
  );
  assert.deepEqual(r.link.ownAloneNamed("docs").map(toHex), [toHex(docs.id)]);
  assert.deepEqual(r.link.ownAloneNamed("none"), []);
  const home = r.link.ownAloneNamed("panels").map(toHex);
  assert.ok(!home.includes(toHex(s.channel)), "the person's space is no conversation");
});

test("panels: ownAloneNamed tells the one being created by its stored name", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  assert.deepEqual(r.link.ownAloneNamed("panels"), []);
  const made = create(r, s, 10, "panels");
  assert.deepEqual(r.link.ownAloneNamed("panels").map(toHex), [toHex(made.channel)]);
  assert.deepEqual(r.link.ownAloneNamed("docs"), [], "its name is another");
  const start = appRig(s, { outbox: r.outWrites.at(-1) });
  const told = fxOf(start.connect(), "creating").flatMap((e) => (e.channel ? [e] : []));
  assert.deepEqual(
    told,
    [{ do: "creating", channel: made.channel, name: "panels" }],
    "a restart tells the stored creation with its name",
  );
  assert.deepEqual(
    start.link.ownAloneNamed("panels").map(toHex),
    [toHex(made.channel)],
    "found again after a restart",
  );
});

test("panels: the act writes the carried field beside the sections and the effect tells it", () => {
  const { r, talk } = sectionsRig();
  r.connect();
  const none = queuedBy(r, NEW("Work"));
  assert.equal(lastArrangement(none.effects)?.panels, null, "no field: none told");
  const set = queuedBy(r, { type: "panels", channel: PANELS });
  assert.equal(lastArrangement(set.effects)?.panels, PANELS);
  const tree = pendingTrees(r).at(-1)?.tree;
  assert.equal(tree?.panels, PANELS);
  assert.deepEqual(
    tree?.sections.map((x) => x.name),
    ["Work"],
    "the sections stay",
  );
  const edit = queuedBy(r, { type: "section-new", name: "More", channel: toHex(talk.id) });
  assert.equal(lastArrangement(edit.effects)?.panels, PANELS, "a sections act keeps the field");
  const again = queuedBy(r, { type: "panels", channel: "cd".repeat(32) });
  assert.equal(lastArrangement(again.effects)?.panels, "cd".repeat(32), "the field is replaced");
});

test("panels: every sections act, the nested ones too, writes the field back", () => {
  const { r, talk, docs } = sectionsRig();
  r.connect();
  queuedBy(r, { type: "panels", channel: PANELS });
  const told = (fx: AppEffect[]) => lastArrangement(fx);
  const top = told(queuedBy(r, NEW("Work")).effects);
  const work = top?.sections?.[0]?.id ?? "";
  const inside = told(
    queuedBy(r, { type: "section-new", name: "Inside", channel: toHex(talk.id), parent: work })
      .effects,
  );
  assert.equal(inside?.panels, PANELS, "section-new with a parent");
  const child = inside?.sections?.find((x) => x.name === "Inside");
  assert.equal(child?.parent, work);
  const acts: [string, Act][] = [
    ["section-new at top level", { type: "section-new", name: "Other", channel: toHex(docs.id) }],
    ["section-rename", { type: "section-rename", section: child?.id ?? "", name: "Renamed" }],
    [
      "section-move",
      { type: "section-move", section: child?.id ?? "", before: null, parent: null },
    ],
    [
      "section-move into a section",
      { type: "section-move", section: child?.id ?? "", before: null, parent: work },
    ],
    [
      "channel-move",
      { type: "channel-move", channel: toHex(docs.id), section: child?.id ?? "", before: null },
    ],
    ["section-remove of the parent", { type: "section-remove", section: work }],
  ];
  for (const [label, act] of acts) {
    const shown = told(queuedBy(r, act).effects);
    assert.equal(shown?.panels, PANELS, label);
    assert.equal(pendingTrees(r).at(-1)?.tree?.panels, PANELS, `${label}: the tree carries it`);
  }
});

test("panels: the act is refused unless the channel is 64 lowercase hex digits, and stores nothing", () => {
  const { r } = sectionsRig();
  r.connect();
  const before = JSON.stringify(storedNames(r));
  for (const channel of [
    "",
    "ab".repeat(31),
    "ab".repeat(33),
    "AB".repeat(32),
    "zz".repeat(32),
    null,
    7,
    undefined,
  ])
    assert.equal(
      r.link.arrange({ type: "panels", channel } as unknown as Act, 11),
      "bad-input",
      String(channel),
    );
  assert.equal(JSON.stringify(storedNames(r)), before, "nothing stored");
});

test("panels: an act that would pass the carried limit of the tree is refused, and stores nothing", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const full = `{"sections":[],"pad":"${"x".repeat(8_150)}"}`;
  pushTree(s, r, treeIn(s, home, other, full, 1), 12);
  const before = JSON.stringify(storedNames(r));
  assert.equal(r.link.arrange({ type: "panels", channel: PANELS }, 13), "too-many");
  assert.equal(JSON.stringify(storedNames(r)), before);
});

test("panels: a field another device wrote is told, and one that is not a channel id is not", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const mine = (field: string) =>
    `{"sections":[{"id":"${SECTION(1)}","name":"Theirs","channels":[]}],"panels":${field}}`;
  const theirs = pushTree(s, r, treeIn(s, home, other, mine(JSON.stringify(PANELS)), 1), 12);
  assert.equal(lastArrangement(theirs)?.panels, PANELS);
  const { s: s2, r: r2, home: home2, other: other2 } = sectionsRig();
  r2.connect();
  const odd = pushTree(s2, r2, treeIn(s2, home2, other2, mine('{"x":1}'), 1), 12);
  assert.equal(lastArrangement(odd)?.panels, null, "an object is carried and not shown");
});

// The owner's `askBeside` (#682): the arrangement's carried field, one value for every device of the person. True unless it is `false`.
const ASK = (ask: boolean): Act => ({ type: "ask-beside", ask });

test("askBeside: the link asks until the field is read as false, and the act changes it at once, before anything is read back", () => {
  const { r, talk } = sectionsRig();
  assert.equal(r.link.askBeside, true, "nothing is read yet");
  assert.equal(r.link.arrange(ASK(false), 5), "not-ready", "the value changes only while current");
  const first = r.connect();
  assert.equal(lastArrangement(first)?.askBeside, true);
  queuedBy(r, NEW("Work"));
  queuedBy(r, { type: "panels", channel: PANELS });
  const no = queuedBy(r, ASK(false));
  assert.equal(lastArrangement(no.effects)?.askBeside, false);
  assert.equal(r.link.askBeside, false, "the pending entry is read before the standing tree");
  const tree = pendingTrees(r).at(-1)?.tree;
  assert.equal(tree?.askBeside, false);
  assert.equal(tree?.panels, PANELS, "the Panels channel stays");
  assert.deepEqual(
    tree?.sections.map((x) => x.name),
    ["Work"],
    "the sections stay",
  );
  const edit = queuedBy(r, { type: "section-new", name: "More", channel: toHex(talk.id) });
  assert.equal(lastArrangement(edit.effects)?.askBeside, false, "a sections act keeps the field");
  assert.equal(pendingTrees(r).at(-1)?.tree?.askBeside, false);
  const yes = queuedBy(r, ASK(true));
  assert.equal(lastArrangement(yes.effects)?.askBeside, true);
  assert.equal(r.link.askBeside, true);
});

test("askBeside: what another device wrote is told; a content without the field, or with anything but false, asks", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  let n = 0;
  // Each tree is placed after the one before, so it takes its place.
  const push = (field: string) => {
    n++;
    return pushTree(s, r, treeIn(s, home, other, `{"sections":[]${field}}`, n), 11 + n);
  };
  assert.equal(lastArrangement(push(`,"askBeside":false`))?.askBeside, false);
  assert.equal(r.link.askBeside, false);
  assert.equal(lastArrangement(push(""))?.askBeside, true, "absent");
  assert.equal(r.link.askBeside, true);
  for (const field of ["null", "0", '"false"', '"no"', "{}"]) {
    push(`,"askBeside":false`);
    assert.equal(lastArrangement(push(`,"askBeside":${field}`))?.askBeside, true, field);
  }
});

// A tree of `other` that holds `askBeside`, its `n`th one.
const besideTree = (
  s: Scene,
  epoch: { id: Bytes; key: Bytes },
  other: Keyed,
  ask: boolean,
  n = 1,
) => treeIn(s, epoch, other, `{"sections":[],"askBeside":${ask}}`, n);
const queues = (r: Rig, s: Scene, channel: Bytes, now: number) =>
  typeof r.link.send(channel, draftTo(s), now) === "object";

test("askBeside: a false read by a pass that has not reached rest does not count: a message written then is asked about", () => {
  const { s, r, home, other, talk } = sectionsRig();
  s.wire.put(4, besideTree(s, home, other, false));
  s.wire.put(4, besideTree(s, home, other, true, 2));
  r.answering(false);
  // The trees of a first pass come by a `get`, one frame each: the older one is read first.
  const [get, ...more] = getsOf(r.connect());
  assert.ok(get && !more.length);
  const [older, newer] = get.positions.map((p) => s.wire.got(get.request, p.position));
  assert.ok(older && newer);
  const [told] = arrangementsOf(r.give([older], 1));
  assert.deepEqual([told?.askBeside, told?.current], [false, false], "control: the older is read");
  assert.equal(queues(r, s, talk.id, 1), true, "control: a message is taken meanwhile");
  assert.equal(r.link.askBeside, true);
  r.give([newer, { type: "result", request: get.request, code: 0 }], 2);
  assert.equal(r.link.loaded, true, "control: at rest");
  assert.equal(r.link.askBeside, true, "the newer tree");
});

for (const late_ of [true, false])
  test(`askBeside: a false does not count while a tree waits for its key; the one that opens, ${late_ ? "true" : "false"}, decides`, () => {
    const { s, r, home, other } = sectionsRig();
    s.wire.put(4, besideTree(s, home, other, false));
    lateGap(s, (late) => s.wire.put(4, besideTree(s, late, other, late_, 2)));
    r.connect();
    assert.equal(r.link.askBeside, true, "the newer tree is not read");
    r.holdRecovery(13);
    assert.equal(r.link.askBeside, late_, "the newer tree, read");
  });

test("askBeside: a false read at rest is kept through a drop, and no longer counts once a tree that waits for its key arrives", () => {
  const { s, r, home, other, talk } = sectionsRig();
  s.wire.put(4, besideTree(s, home, other, false));
  r.connect();
  assert.equal(r.link.askBeside, false);
  r.drop(13);
  assert.equal(queues(r, s, talk.id, 14), true, "control: queued offline");
  assert.equal(r.link.askBeside, false, "a drop keeps it");
  r.connect(60_000);
  const from = s.wire.items.length;
  lateGap(s, (late) => s.wire.put(4, besideTree(s, late, other, true, 2)));
  r.give(s.wire.push(from), 60_010);
  assert.equal(r.link.askBeside, true);
});

test("askBeside: a newer tree that waits for its key makes the device ask, over its own pending change too", () => {
  const { s, r, other } = sectionsRig();
  r.connect();
  queuedBy(r, ASK(false), 11);
  assert.equal(r.link.askBeside, false, "control: chosen here");
  const from = s.wire.items.length;
  lateGap(s, (late) => s.wire.put(4, besideTree(s, late, other, true)));
  r.give(s.wire.push(from), 12);
  assert.equal(r.link.askBeside, true);
});

test("askBeside: a false read by the pass of a reconnection does not count before its rest, and a drop in the middle leaves the value read at rest", () => {
  const { s, r, home, other, talk } = sectionsRig();
  s.wire.put(4, besideTree(s, home, other, true));
  r.connect();
  assert.equal(r.link.askBeside, true, "control: read at rest");
  r.drop(13);
  s.wire.put(4, besideTree(s, home, other, false, 2));
  s.wire.put(4, besideTree(s, home, other, true, 3));
  // The frames of the read up to the middle tree, that one included.
  const toMiddle = (frames: Parameters<NonNullable<Parameters<Rig["connect"]>[2]>>[0]) => {
    const at = frames.findIndex((f) => {
      if (f.type !== "item" || f.kind !== 4) return false;
      const m = decodeMessage(f.signed);
      return m.ok && bytesEqual(m.value.header.name, fill(122, 16));
    });
    assert.ok(at >= 0, "control: the tree is in the read");
    return frames.slice(0, at + 1);
  };
  const told = arrangementsOf(r.connect(60_000, 0, toMiddle)).at(-1);
  assert.deepEqual([told?.askBeside, told?.current], [false, false], "control: the older is read");
  assert.equal(queues(r, s, talk.id, 60_002), true, "control: a message is taken meanwhile");
  assert.equal(r.link.askBeside, true, "during the pass");
  r.drop(60_003);
  assert.equal(r.link.askBeside, true, "offline");
});

test("askBeside: this device's edit still on its way is what counts, another's tree placed meanwhile included: it arrives last", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, besideTree(s, home, other, false));
  r.connect();
  assert.equal(r.link.askBeside, false, "control: read at rest");
  queuedBy(r, { type: "section-new", name: "Work" });
  r.drop(13);
  s.wire.put(4, besideTree(s, home, other, true, 2));
  const fx = r.connect(60_000);
  assert.equal(r.link.askBeside, false, "the pending edit holds `askBeside` false and goes after");
  assert.equal(arrangementsOf(fx).at(-1)?.askBeside, false, "the Settings row shows the same");
});

test("askBeside: a change made over this device's own edit still on its way counts at once", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, besideTree(s, home, other, true));
  r.connect();
  r.answering(false);
  queuedBy(r, NEW("Work"), 10);
  queuedBy(r, ASK(false), 11);
  assert.equal(pendingTrees(r).length, 2, "control: the second is made over the first");
  assert.equal(r.link.askBeside, false);
});

test("askBeside: the act is refused unless `ask` is a boolean, and stores nothing", () => {
  const { r } = sectionsRig();
  r.connect();
  const before = JSON.stringify(storedNames(r));
  for (const ask of ["false", 0, null, undefined])
    assert.equal(
      r.link.arrange({ type: "ask-beside", ask } as unknown as Act, 11),
      "bad-input",
      String(ask),
    );
  assert.equal(JSON.stringify(storedNames(r)), before, "nothing stored");
});

test("askBeside: of this device's change and another's tree the one placed last stands, whatever each was made over (messages design 4)", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const mine = queuedBy(r, ASK(false), 11);
  pushTree(s, r, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1), 12); // placed before ours
  const placed = drive(s, r, mine.effects, 13);
  assert.equal(lastArrangement(placed)?.askBeside ?? false, false);
  assert.equal(r.link.askBeside, false, "ours is placed last");
  pushTree(s, r, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 2), 14);
  assert.equal(r.link.askBeside, true, "theirs is placed last");
});

test("sections 3.1: a connection the link ends itself (a deadline) clears the gate before the driver says closed, and a late closed of an earlier connection clears nothing", () => {
  const { r } = sectionsRig();
  const first = r.connect();
  const conn1 = (first.find((e) => e.do === "dial") as { conn: number }).conn;
  let now = 10;
  for (let i = 0; i < 40; i++) {
    now += 60_000;
    if (r.settle(r.link.tick(now), now).some((e) => e.do === "close")) break;
  }
  assert.equal(r.link.arrange(NEW("Offline"), now + 1), "not-ready", "the link's own close");
  now += 600_000;
  r.connect(now);
  assert.equal(typeof r.link.arrange(NEW("Back"), now + 1), "object");
  r.settle(r.link.closed(conn1, now + 2), now + 2);
  assert.equal(
    typeof r.link.arrange(NEW("Again"), now + 3),
    "object",
    "a stale closed changes nothing",
  );
});

test("sections 3: the five acts build the tree from the one shown, this device's pending entry first", () => {
  const { r, talk, docs } = sectionsRig();
  r.connect();
  const tree = () =>
    (pendingTrees(r).at(-1)?.tree?.sections ?? []).map((x) => [
      x.name,
      x.channels.map((c) => c.slice(0, 2)),
    ]);
  const c = (b: Bytes) => toHex(b);
  queuedBy(r, { type: "section-new", name: "A" });
  queuedBy(r, { type: "section-new", name: "B", channel: c(talk.id) });
  assert.deepEqual(tree(), [
    ["A", []],
    ["B", [c(talk.id).slice(0, 2)]],
  ]);
  const ids =
    pendingTrees(r)
      .at(-1)
      ?.tree?.sections.map((x) => x.id) ?? [];
  queuedBy(r, {
    type: "channel-move",
    channel: c(docs.id),
    section: ids[1] ?? null,
    before: c(talk.id),
  });
  assert.deepEqual(tree(), [
    ["A", []],
    ["B", [c(docs.id).slice(0, 2), c(talk.id).slice(0, 2)]],
  ]);
  queuedBy(r, { type: "channel-move", channel: c(talk.id), section: ids[0] ?? null, before: null });
  assert.deepEqual(tree(), [
    ["A", [c(talk.id).slice(0, 2)]],
    ["B", [c(docs.id).slice(0, 2)]],
  ]);
  queuedBy(r, {
    type: "section-move",
    section: ids[1] ?? "",
    before: ids[0] ?? null,
    parent: null,
  });
  assert.deepEqual(
    tree().map((x) => x[0]),
    ["B", "A"],
  );
  queuedBy(r, { type: "section-rename", section: ids[0] ?? "", name: "Renamed" });
  assert.deepEqual(
    tree().map((x) => x[0]),
    ["B", "Renamed"],
  );
  queuedBy(r, { type: "channel-move", channel: c(talk.id), section: null, before: null });
  assert.deepEqual(tree(), [
    ["B", [c(docs.id).slice(0, 2)]],
    ["Renamed", []],
  ]);
  queuedBy(r, { type: "section-remove", section: ids[0] ?? "" });
  assert.deepEqual(tree(), [["B", [c(docs.id).slice(0, 2)]]]);
});

test("sections 3: the channel ids the sequence does not hold are dropped from the tree an act builds, before the limits", () => {
  const { s, r, home, other, talk } = sectionsRig();
  const ghost = fill(77);
  s.wire.put(4, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", [talk.id, ghost]]]), 1));
  r.connect();
  queuedBy(r, { type: "section-rename", section: SECTION(1), name: "Mine" });
  const [entry] = pendingTrees(r);
  assert.deepEqual(
    entry?.tree?.sections[0]?.channels,
    [toHex(talk.id)],
    "the held channel stays, the ghost goes",
  );
});

test("sections 3: an act replaces the unsigned entry before it and goes over its tree; a signed entry stays beside the next one", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1));
  r.connect();
  r.hold(true);
  const a1 = r.link.arrange(NEW("A"), 10);
  const a2 = r.link.arrange(NEW("B"), 10);
  assert.ok(typeof a1 === "object" && typeof a2 === "object");
  r.settle(a1.effects, 10);
  r.settle(a2.effects, 10);
  r.hold(false);
  const sent = r.answer(true, 11);
  assert.deepEqual(submitted(sent), [a2.name], "one item: the replaced entry's is gone");
  const unsigned = pendingTrees(r);
  assert.equal(unsigned.length, 1, "the second replaced the first, which was not signed");
  assert.deepEqual(unsigned[0]?.name, a2.name);
  assert.deepEqual(
    unsigned[0]?.tree?.sections.map((x) => x.name),
    ["Theirs", "A", "B"],
  );
  // Signed now: the next act leaves it and goes over it.
  const next = queuedBy(r, NEW("C"), 12);
  assert.deepEqual(next.name.length, 16);
  assert.equal(pendingTrees(r).length, 2);
});

test("messages design 10: a sidebar item too large for the relay is not delivered, and the later change goes out", () => {
  const { r } = sectionsRig();
  r.connect();
  const e1 = queuedBy(r, NEW("A"));
  const e2 = queuedBy(r, NEW("B"), 11);
  assert.deepEqual(submitted(e1.effects), [e1.name], "the first is in flight");
  const after = r.give(results(e1.effects, 8), 12);
  assert.deepEqual(submitted(after), [e2.name]);
  assert.deepEqual(
    pendingTrees(r).map((p) => p.name),
    [e2.name],
  );
});

test("sections 3: an act replaces every entry with no signed item by one, over the last one's tree", () => {
  const { r } = sectionsRig();
  r.connect();
  const e1 = queuedBy(r, NEW("A"));
  queuedBy(r, NEW("B"), 11); // E1 is in flight and signed, E2 has no signed item
  const e3 = queuedBy(r, NEW("C"), 13);
  const trees = pendingTrees(r);
  assert.deepEqual(
    trees.map((t) => t.name),
    [e1.name, e3.name],
    "E2 is replaced",
  );
  assert.deepEqual(
    trees.at(-1)?.tree?.sections.map((x) => x.name),
    ["A", "B", "C"],
  );
});

test("messages design 10: a refused sidebar goes back to the one in force, and the next change goes", () => {
  const { r } = sectionsRig();
  r.connect();
  const e1 = queuedBy(r, NEW("A"));
  const refused = r.give(results(e1.effects, 1), 12);
  assert.equal(lastArrangement(refused)?.sections, null, "no tree stands");
  assert.deepEqual(
    refusedOf(refused).map((i) => rowOf(i)),
    ["sidebar"],
  );
  assert.deepEqual(pendingTrees(r), []);
  assert.equal(submitted(queuedBy(r, NEW("B"), 13).effects).length, 1);
});

test("messages design 10: a refused write the Mac made by itself raises no line and is not made again on that connection", () => {
  const { s, r } = sectionsRig();
  r.connect();
  const held: Act = { type: "notify", done: false, onlyAbsent: true };
  const own = queuedBy(r, held, 10);
  const stored = r.outWrites.at(-1) as AppOutbox;
  assert.equal(stored.names?.[0]?.unseen, true, "marked in the store");
  const refused = r.give(results(own.effects, 1), 12);
  assert.deepEqual(refusedOf(refused), []);
  assert.deepEqual(pendingTrees(r), []);
  assert.equal(r.link.arrange(held, 13), "nothing");
  assert.equal(
    submitted(queuedBy(r, { type: "notify", done: false }, 14).effects).length,
    1,
    "the owner's own choice goes",
  );
  const t = rig(s, { outbox: stored }, s.alice.first);
  const sent = t.connect();
  assert.deepEqual(refusedOf(t.give(results(sent, 1), 12)), [], "and after a restart too");
});

test("sections 5: a refused name holds back no `sidebar` item", () => {
  const { r } = sectionsRig();
  r.connect();
  const name = save(r, { name: "Alice" }, 10);
  r.give(results(name, 1), 11);
  const e = queuedBy(r, NEW("A"), 12);
  assert.equal(submitted(e.effects).length, 1);
});

test("sections 3: a `sidebar` item entry kept in the store goes out after a restart, under the same message name", () => {
  const { s, r } = sectionsRig();
  r.connect();
  r.hold(true);
  const set = r.link.arrange(NEW("A"), 10);
  assert.ok(typeof set === "object");
  const w = r.settle(set.effects, 10).at(-1);
  assert.ok(w?.do === "write");
  const t = rig(s, { outbox: w.outbox }, s.alice.first);
  const sent = submitted(drive(s, t, t.connect(), 5));
  assert.deepEqual(sent, [set.name]);
});

test("sections 2: send refuses a draft of `sidebar`, since arrange is its one writer", () => {
  const { s, r } = sectionsRig();
  r.connect();
  assert.equal(
    r.link.send(s.channel, { ...head("sidebar"), content: treeOf([]) }, 10),
    "bad-input",
  );
});

// Sidebar sections design 3.2 to 4.1 (PR P, unit 2b): the tree that stands, the shown arrangement and the effect.
const arrangementsOf = (fx: AppEffect[]) => fxOf(fx, "arrangement");
const lastArrangement = (fx: AppEffect[]) => arrangementsOf(fx).at(-1);
const names17 = (fx: AppEffect[]) =>
  lastArrangement(fx)?.sections?.map((x) => [x.name, x.channels.length]);
/** A `sidebar` item message is put on the wire after what is there and pushed to the reading. */
const pushTree = (s: Scene, r: Rig, tree: ReturnType<typeof treeIn>, now: number) => {
  const from = s.wire.items.length;
  s.wire.put(4, tree);
  return r.give(s.wire.push(from), now);
};

test("sections 4.1: the effect tells the shown tree, current and behind when any differs, and nothing when none does", () => {
  const { s, r, home, other } = sectionsRig();
  const first = r.connect();
  assert.deepEqual(
    arrangementsOf(first).map(({ do: _, ...e }) => e),
    [
      {
        sections: null,
        panels: null,
        current: true,
        behind: false,
        askBeside: true,
      },
    ],
    "at the first rest: none shown, current",
  );
  const theirs = pushTree(
    s,
    r,
    treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1),
    12,
  );
  assert.deepEqual(names17(theirs), [["Theirs", 0]], "a standing tree from another device");
  const quiet = pushTree(s, r, nameIn(s, s.channel, home, "person", personContent("Alice"), 2), 13);
  assert.deepEqual(arrangementsOf(quiet), [], "a message that changes nothing tells nothing");
  const mine = queuedBy(r, NEW("Mine"), 14);
  assert.deepEqual(
    names17(mine.effects),
    [
      ["Theirs", 0],
      ["Mine", 0],
    ],
    "this device's pending tree first",
  );
});

test("nested sections 2: the effect tells each section's parent, null for top level and for a parent that reads as absent", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const nested = pushTree(
    s,
    r,
    treeIn(
      s,
      home,
      other,
      treeOf([
        [SECTION(1), "Work", []],
        [SECTION(2), "Clients", [], SECTION(1)],
      ]),
      1,
    ),
    12,
  );
  assert.deepEqual(
    lastArrangement(nested)?.sections?.map((x) => [x.name, x.parent]),
    [
      ["Work", null],
      ["Clients", SECTION(1)],
    ],
  );
  // A dangling parent on the wire, as an older app leaves it when it removes a section: the effect tells top level.
  const dangling = JSON.stringify({
    base: { sender: toHex(other.id), name: toHex(fill(121, 16)) },
    sections: [
      { id: SECTION(1), name: "Work", channels: [] },
      { id: SECTION(2), name: "Clients", channels: [], parent: SECTION(9) },
    ],
  });
  const later = pushTree(s, r, treeIn(s, home, other, dangling, 2), 13);
  assert.deepEqual(
    lastArrangement(later)?.sections?.map((x) => x.parent),
    [null, null],
  );
});

test("sections 4.1: behind tells a first copy of a `sidebar` item that waits for its key, and current turns back on when it opens", () => {
  const { s, r, other } = sectionsRig();
  lateGap(s, (late) => s.wire.put(4, treeIn(s, late, other, treeOf([[SECTION(1), "Old", []]]), 1)));
  const fx = r.connect();
  assert.deepEqual(
    arrangementsOf(fx).map(({ do: _, ...e }) => e),
    [
      {
        sections: null,
        panels: null,
        current: false,
        behind: true,
        askBeside: true,
      },
    ],
  );
  r.drop(13);
  const again = [...r.holdRecovery(13), ...r.connect(60_000)];
  const { do: _, ...last } = lastArrangement(again) as Extract<AppEffect, { do: "arrangement" }>;
  assert.deepEqual(last, {
    sections: [{ id: SECTION(1), name: "Old", channels: [], parent: null }],
    panels: null,
    current: true,
    behind: false,
    askBeside: true,
  });
});

test("sections 3.2: an own tree placed after another device's stands, though it was made before that one was read", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const mine = queuedBy(r, NEW("Mine"), 11);
  pushTree(s, r, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1), 12); // placed before ours
  drive(s, r, mine.effects, 13);
  const fresh = rig(s, {}, s.alice.first);
  assert.deepEqual(names17(fresh.connect()), [["Mine", 0]]);
});

test("sections 3.2: of two trees in the space the one placed last stands, an own one of an earlier run included", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1));
  s.wire.put(4, treeIn(s, home, s.alice.first, treeOf([[SECTION(2), "Later", []]]), 2));
  assert.deepEqual(names17(r.connect()), [["Later", 0]]);
});

test("sections 3.2: another device's tree placed after this device's stands", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const mine = queuedBy(r, NEW("Mine"), 11);
  drive(s, r, mine.effects, 12);
  const over = treeOf([[SECTION(2), "Later", []]]);
  const later = pushTree(s, r, treeIn(s, home, other, over, 3), 30);
  assert.deepEqual(names17(later), [["Later", 0]]);
});

test("sections 3.2: acts queued before another device's tree is read are not dropped: they are placed after it and stand", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const e1 = queuedBy(r, NEW("A"), 11);
  const e2 = queuedBy(r, NEW("B"), 12); // its item waits behind E1's
  pushTree(s, r, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1), 13);
  drive(s, r, [...e1.effects, ...e2.effects], 14);
  assert.deepEqual(storedNames(r), [], "both read back: nothing pending");
  const fresh = rig(s, {}, s.alice.first);
  assert.deepEqual(names17(fresh.connect()), [
    ["A", 0],
    ["B", 0],
  ]);
});

test("sections 3.2: a stored entry is sent after a restart though another device's tree was placed meanwhile, and stands", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  queuedBy(r, NEW("A"), 11);
  const stored = r.outWrites.at(-1) as AppOutbox;
  s.wire.put(4, treeIn(s, home, other, treeOf([[SECTION(1), "Theirs", []]]), 1));
  const t = rig(s, { outbox: { ...stored, channels: [] } }, s.alice.first);
  drive(s, t, t.connect(), 20);
  assert.deepEqual(storedNames(t), [], "sent and read back");
  const fresh = rig(s, {}, s.alice.first);
  assert.deepEqual(names17(fresh.connect()), [["A", 0]]);
});

test("sections 4.1: a relay recreated with the same tree tells nothing new about it: current goes off for the pass and on at its rest (the none half is the next test)", () => {
  const { s, r, home, other } = sectionsRig();
  const content = treeOf([[SECTION(1), "Theirs", []]]);
  s.wire.put(4, treeIn(s, home, other, content, 1));
  r.connect();
  s.wire.incarnation = fill(8, 16);
  const same = r.give([s.wire.served(), ...s.wire.read(0)], 20);
  assert.deepEqual(
    arrangementsOf(same).map((e) => [e.current, e.sections?.map((x) => x.name)]),
    [
      [false, ["Theirs"]],
      [true, ["Theirs"]],
    ],
    "current goes off for the pass and on at its rest; the tree is never told as none",
  );
});

test("sections 4.1: after a rewind the tree is told as none at the rest when the new pass cannot open it, and not before", () => {
  const { s, r, other } = sectionsRig();
  lateGap(s, (late) => s.wire.put(4, treeIn(s, late, other, treeOf([[SECTION(1), "Old", []]]), 1)));
  assert.ok(r.link.holdRecovery(recoveryOf(s), 0).ok);
  assert.deepEqual(names17(r.connect()), [["Old", 0]]);
  platform.deleteKey(receivingOf(s.alice.recovery)); // no longer there to open with: the key is gone
  s.wire.incarnation = fill(9, 16);
  const none = r.give([s.wire.served(), ...s.wire.read(0)], 30);
  assert.deepEqual(
    arrangementsOf(none).map((e) => [e.current, e.behind, e.sections?.map((x) => x.name) ?? null]),
    [
      [false, false, ["Old"]],
      [false, true, null],
    ],
    "the tree stands for the pass, and none is told at its rest",
  );
});

/** A text of `sender` in `channel` naming `files` ({blob, key, size}), as `message` does but with the keys and sizes the test gives. */
const withFiles = (
  s: Scene,
  epoch: { id: Bytes; key: Bytes },
  counter: number,
  files: { blob: Bytes; key: Bytes; size: number }[],
) =>
  sentBy(
    s.alice.first,
    sealMessage(
      platform,
      epoch.key,
      {
        channel: s.channel,
        counter,
        epoch: epoch.id,
        sender: s.alice.first.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("text"),
        name: fill(60 + counter, 16),
      },
      {
        files: files.map(({ blob, key, size }) => ({
          blob,
          fileKey: key,
          size,
          type: "x",
          name: "f",
        })),
        content: "{}",
      },
    ),
  );

test("G 3.6: the package keeps the key of each file of a body it opens, and opens a fetched blob with it; a bad hash, a bad key, a wrong length is a file that can no longer be read, and a blob no opened body names is unknown", () => {
  const s = scene();
  const epoch = s.epoch();
  const text = Uint8Array.of(7, 8, 9, 10);
  const good = sealBlobUnderKey(platform, fill(9), text);
  const wrongKey = sealBlobUnderKey(platform, fill(7), text);
  assert.equal(good.blob.length, text.length + SEAL_OVERHEAD);
  s.wire.put(
    4,
    withFiles(s, epoch, 1, [
      { blob: good.id, key: fill(9), size: text.length },
      { blob: wrongKey.id, key: fill(9), size: text.length },
    ]),
  );
  const r = rig(s);
  const [view] = messages(r.connect());
  assert.ok(view);
  assert.ok(
    view.files?.every((f) => !("fileKey" in f)),
    "no key crosses the bridge",
  );
  const other = fill(8, 32);
  assert.deepEqual(r.link.openFile(s.channel, good.id, good.blob), { ok: true, value: text });
  const refused = { ok: false, error: "open-failed" };
  const unknown = { ok: false, error: "unknown" }; // no key held: the app may try again once the history is read
  assert.deepEqual(r.link.openFile(s.channel, good.id, wrongKey.blob), refused, "a bad hash");
  assert.deepEqual(r.link.openFile(s.channel, wrongKey.id, wrongKey.blob), refused, "a bad key");
  assert.deepEqual(
    r.link.openFile(s.channel, good.id, good.blob.slice(0, 5)),
    refused,
    "cut short",
  );
  assert.deepEqual(r.link.openFile(s.channel, other, good.blob), unknown, "no body names it");
  assert.deepEqual(r.link.openFile(other, good.id, good.blob), unknown, "another channel's");
  const fresh = rig(s); // a launch starts with no key: the history is read again first
  assert.deepEqual(fresh.link.openFile(s.channel, good.id, good.blob), unknown);
  fresh.connect();
  assert.deepEqual(fresh.link.openFile(s.channel, good.id, good.blob), { ok: true, value: text });
});

test("G4: getBlob takes the sealed size from the key map, never from the caller; a blob no opened body names is unknown", () => {
  const s = scene();
  const epoch = s.epoch();
  const good = sealBlobUnderKey(platform, fill(9), Uint8Array.of(7, 8, 9, 10));
  s.wire.put(4, withFiles(s, epoch, 1, [{ blob: good.id, key: fill(9), size: 4 }]));
  const r = rig(s);
  assert.equal(r.link.getBlob(s.channel, good.id, 0), "unknown", "before the history is read");
  r.connect();
  assert.equal(r.link.getBlob(s.channel, fill(8, 32), 0), "unknown", "no body names it");
  assert.equal(r.link.getBlob(fill(8, 32), good.id, 0), "unknown", "another channel's");
  const got = r.link.getBlob(s.channel, good.id, 0);
  assert.ok(typeof got !== "string", "a get");
  const ask = got.effects.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    return g.ok && g.value.type === "get-blob" ? [g.value] : [];
  })[0];
  assert.ok(ask, "the get-blob frame goes out");
  const sealed = 4 + SEAL_OVERHEAD;
  const frame = (size: number, request = ask.request): Frame => ({
    type: "blob",
    request,
    size,
    offset: 0,
    chunk: new Uint8Array(sealed),
  });
  const taken = r.give([frame(sealed)], 10);
  assert.equal(
    taken.filter((e) => e.do === "blob").length,
    1,
    "a frame of the sealed size (plaintext + tag) is taken",
  );
  const refused = r.link.getBlob(s.channel, good.id, 20);
  assert.ok(typeof refused !== "string");
  const wire = refused.effects.flatMap((e) => {
    if (e.do !== "send") return [];
    const f = decodeFrame(e.bytes, false, "relay");
    const g = f.ok ? f : decodeFrame(e.bytes, true, "relay");
    return g.ok && g.value.type === "get-blob" ? [g.value.request] : [];
  })[0] as number;
  const bad = r.give([frame(4, wire)], 30);
  assert.deepEqual(
    bad.filter((e) => e.do === "answer").map((e) => e.do === "answer" && e.code),
    [1],
    "a frame that says the plaintext size is refused",
  );
});

test("CR-3: the first key a blob was named with in a channel stays; a later body naming it with another key cannot swap it", () => {
  const s = scene();
  const epoch = s.epoch();
  const text = Uint8Array.of(7, 8, 9, 10);
  const good = sealBlobUnderKey(platform, fill(9), text);
  s.wire.put(4, withFiles(s, epoch, 1, [{ blob: good.id, key: fill(9), size: 4 }]));
  s.wire.put(4, withFiles(s, epoch, 2, [{ blob: good.id, key: fill(5), size: 4 }]));
  const r = rig(s);
  r.connect();
  assert.deepEqual(r.link.openFile(s.channel, good.id, good.blob), { ok: true, value: text });
});

test("CR-7: the keys go when the relay is another: the history is read again and names them anew", () => {
  const s = scene();
  const epoch = s.epoch();
  const good = sealBlobUnderKey(platform, fill(9), Uint8Array.of(7, 8, 9, 10));
  s.wire.put(4, withFiles(s, epoch, 1, [{ blob: good.id, key: fill(9), size: 4 }]));
  const r = rig(s);
  r.connect();
  r.drop(1);
  s.wire.items.splice(0, s.wire.items.length);
  s.wire.incarnation = fill(8, 16);
  r.connect(60_000);
  assert.equal(r.link.openFile(s.channel, good.id, good.blob).ok, false);
});

// Deleting from the app (deletion design 3.1, 3.6, 3.8, D7): the app is alice's first device, the bot another of hers.
const refOf = (by: Keyed, n: number): Reference => ({ device: by.id, name: fill(n, 16) });
/** A message of `by` put on the wire in `epoch`, each under a counter of its own. */
function talk(s: Scene, epoch: { id: Bytes; key: Bytes }, channel = s.channel) {
  let counter = 0;
  return (by: Keyed, n: number, over: Partial<MessageHeader> = {}, content = "{}") =>
    s.wire.put(
      4,
      sentBy(
        by,
        sealMessage(
          platform,
          epoch.key,
          {
            channel,
            counter: ++counter,
            epoch: epoch.id,
            sender: by.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: 1_700_000_000_000,
            ...head("text"),
            name: fill(n, 16),
            ...over,
          },
          { files: [], content },
        ),
      ),
    );
}
const deletionViews = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "deletion" ? [e.out] : []));
/** The first byte of each name, which the tests set to the number they call a message by. */
const named = (list: Reference[]) => list.map((t) => t.name[0] as number).sort((a, b) => a - b);
/** A scene with a prompt of the app (21), the bot's start of it (22) and an unrelated text of the app (23), read by a connected app. */
/** A scene with the app's rig; `gone` is a name the app's store holds as fed: the name of an outbox item a deletion covered. */
function deleting(gone?: Uint8Array) {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21, { ...head("prompt"), to: s.bot.id });
  say(s.bot, 22, { ...head("started"), re: refOf(app, 21) });
  say(app, 23);
  const stored = gone && {
    ids: idRecords([]),
    items: itemRecords([]),
    putBack: false,
    fault: false,
    fed: [{ channel: s.channel, device: s.bot.id, name: gone }],
  };
  const r = appRig(s, stored && { stored });
  const shown = messages(r.connect()).filter((m) => bytesEqual(m.channel, s.channel));
  assert.equal(shown.length, 3);
  return { s, epoch, say, app, r };
}
const deleted = (r: Rig, s: Scene, targets: Reference[], now = 20) => {
  const made = r.link.deleteMessages(s.channel, targets, now);
  assert.ok(typeof made === "object", `a deletion is queued, not ${made}`);
  return { name: made.name, effects: r.settle(made.effects, now) };
};

test("deletion 3.8 D7 deleteMessages keeps the signed deletion, hides what it covers before the relay has it, and sends the same bytes once a write holds it", () => {
  const { s, app, r } = deleting();
  r.hold(true);
  const made = r.link.deleteMessages(s.channel, [refOf(app, 21)], 20);
  assert.ok(typeof made === "object");
  const fx = r.settle(made.effects, 20);
  const [view] = deletionViews(fx);
  assert.equal(view?.scope, "messages");
  assert.deepEqual(named(view?.covered ?? []), [21, 22], "the target and what its closure covers");
  assert.deepEqual(only(fx, "submit"), [], "nothing is sent before the write holds it");
  const [w] = outboxes(fx);
  const [item] = itemsOf(w, s.channel);
  assert.equal(item?.type, DELETION_TYPE);
  assert.equal(item?.content, "");
  const d = decodeDeletion(item?.built?.signed as Bytes);
  assert.ok(d.ok);
  assert.deepEqual(d.value.name, made.name);
  assert.equal(made.name.length, 16);
  assert.deepEqual(named(d.value.targets), [21]);
  assert.deepEqual(
    fxOf(fx, "outbox").flatMap((o) => o.items),
    [],
    "no screen draws a deletion as a message",
  );
  const [sent] = only(r.answer(true, 21), "submit");
  assert.equal(sent?.kind, 6);
  assert.deepEqual(sent?.signed, item?.built?.signed);
  assert.deepEqual(sent?.sig, item?.built?.signature);
});

test("deletion 3.8 D7 a restart before the send hides what the outbox's deletion covers, and sends the same bytes", () => {
  const { s, app, r } = deleting();
  const { effects } = deleted(r, s, [refOf(app, 21)]);
  const stored = outboxes(effects).at(-1) as AppOutbox;
  const again = appRig(s, { outbox: stored });
  const fx = again.connect();
  assert.deepEqual(
    messages(fx)
      .filter((m) => bytesEqual(m.channel, s.channel))
      .map((m) => m.name[0]),
    [23],
    "the prompt and its start are never shown",
  );
  const [sent] = only(fx, "submit").filter((f) => f.kind === 6);
  assert.deepEqual(sent?.signed, itemsOf(stored, s.channel)[0]?.built?.signed);
  // A relay read again from its start under another incarnation keeps hiding them.
  again.drop(1);
  s.wire.incarnation = fill(8, 16);
  const rewound = again.connect(60_000);
  assert.deepEqual(
    messages(rewound)
      .filter((m) => bytesEqual(m.channel, s.channel))
      .map((m) => m.name[0]),
    [],
    "the screens hold 23: it is asked again silently (5.5), and the two the deletion covers stay hidden",
  );
});

test("deletion 3.6 the deletion read back leaves the outbox; the screens are told what it covers", () => {
  const { s, app, r } = deleting();
  const { effects } = deleted(r, s, [refOf(app, 21)]);
  const fx = place(s, r, effects, 30);
  assert.deepEqual(itemsOf(outboxes(fx).at(-1), s.channel), [], "read back, it is gone");
  const [view] = deletionViews(fx);
  assert.deepEqual(named(view?.covered ?? []), [21, 22]);
});

test("deletion 3.6 a deletion of another device of the person's covers what the screens hold, and a pending message of the app that names the deleted thread leaves the outbox", () => {
  const { s, app, say, r } = deleting();
  r.hold(false);
  const pending = post(r, s.channel, {
    ...head("prompt"),
    to: s.bot.id,
    thread: refOf(app, 23),
    content: JSON.stringify({ text: "more" }),
  });
  assert.ok(pending.name);
  const from = s.wire.items.length;
  s.wire.put(
    6,
    signedDeletion(s.bot, {
      channel: s.channel,
      signerPerson: s.alice.id,
      name: fill(60, 16),
      targets: [refOf(app, 23)],
    }),
  );
  say(s.bot, 24, { ...head("piece"), re: refOf(app, 23) }); // an answer arriving after the deletion is never shown
  const fx = r.give(s.wire.push(from), 40);
  assert.deepEqual(named(deletionViews(fx)[0]?.covered ?? []), [23]);
  assert.deepEqual(messages(fx), [], "what the deletion covers is not delivered");
  assert.deepEqual(
    itemsOf(outboxes(fx).at(-1), s.channel),
    [],
    "the pending reply to the thread left",
  );
  const persisted = fx.flatMap((e) => (e.do === "persist" ? [e.what] : []));
  assert.deepEqual(
    persisted.at(-1)?.kept.fed.map((f) => toHex(f.name)),
    [toHex(pending.name)],
    "its name is kept for what names it after a restart",
  );
});

test("deletion 3.6 a stub relabelled to answer the message the owner deletes widens nothing: the deletion signed names that message alone [model L16]", () => {
  const signed = (forge: boolean) => {
    const s = scene();
    const epoch = s.epoch();
    const app = s.alice.first;
    const say = talk(s, epoch);
    say(app, 21, { ...head("prompt"), to: s.bot.id }); // the message the owner will delete
    say(app, 23); // an unrelated text, which the owner then answers
    const filler = say(app, 25); // a message the relay relabels in the light read
    const r = appRig(s);
    r.answering(false);
    // The relabelled stub: its id, and the running hash, hold; its header names 23 as an answer to 21.
    const opened = r.connect(0, 0, (frames) =>
      frames.map((f) => {
        if (!forge || f.type !== "item" || f.position !== filler) return f;
        const real = s.wire.stub(filler);
        assert.ok(real.type === "stub");
        const h = decodeHeader(real.header);
        assert.ok(h.ok);
        return {
          ...real,
          header: encodeHeader({ ...h.value, name: fill(23, 16), re: refOf(app, 21) }),
        };
      }),
    );
    // The relay answers every get whole, but leaves the relabelled position out, ending that get with a result other than 0.
    let todo = getsOf(opened);
    const all = [...opened];
    for (let n = 0; todo.length && n < 20; n++) {
      const next = todo.flatMap((g) => {
        const skip = forge && g.positions.some((p) => p.position === filler);
        return r.give(
          [
            ...g.positions
              .filter((p) => !(forge && p.position === filler))
              .map((p) => s.wire.got(g.request, p.position)),
            { type: "result", request: g.request, code: skip ? 1 : 0 },
          ],
          0,
        );
      });
      all.push(...next);
      todo = getsOf(next);
    }
    assert.equal(
      all.some((e) => e.do === "deliver" && e.out.do === "fault"),
      false,
    );
    assert.equal(r.link.loaded, true);
    // The owner answers 23; the relay takes the submit and never answers it, so the item stays queued.
    const sent = r.link.send(
      s.channel,
      { ...head("text"), content: "{}", thread: refOf(app, 23), name: fill(31, 16) },
      10,
    );
    assert.ok(typeof sent === "object");
    r.settle(sent.effects, 10);
    const { effects } = deleted(r, s, [refOf(app, 21)]);
    const del = itemsOf(outboxes(effects).at(-1), s.channel).find((i) => i.type === DELETION_TYPE);
    assert.ok(del, "a deletion is queued");
    const d = decodeDeletion(del.built?.signed as Bytes);
    assert.ok(d.ok);
    return named(d.value.targets);
  };
  assert.deepEqual(signed(false), [21], "honest stubs");
  assert.deepEqual(
    signed(true),
    [21],
    "the relabelled stub, never fetched, makes the owner's device sign nothing more",
  );
});

test("deletion 3.2 the names the store gave back as fed count: what names one is covered by the next deletion read", () => {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21, { ...head("prompt"), to: s.bot.id });
  const gone = fill(70, 16);
  say(s.bot, 22, { ...head("piece"), re: { device: s.bot.id, name: gone } });
  s.wire.put(
    6,
    signedDeletion(s.bot, {
      channel: s.channel,
      signerPerson: s.alice.id,
      name: fill(60, 16),
      targets: [refOf(app, 21)],
    }),
  );
  // What the screens are told the deletion covers, at its read and again as the pages bring what it covers (stub headers design 2.3).
  const covered = (fed: boolean) =>
    named([
      ...new Map(
        deletionViews(
          appRig(s, {
            stored: {
              ids: idRecords([]),
              items: itemRecords([]),
              putBack: false,
              fault: false,
              fed: fed ? [{ channel: s.channel, device: s.bot.id, name: gone }] : [],
            },
          }).connect(),
        )
          .flatMap((v) => v.covered)
          .map((r) => [toHex(r.name), r]),
      ).values(),
    ]);
  assert.deepEqual(covered(false), [21], "without the name the part that names it is not covered");
  assert.deepEqual(
    covered(true),
    [21, 22],
    "with it the part that names it is covered too, once its got passes",
  );
});

test("deletion 12.5: a thread deleted by its root alone leaves the screen whole at the click, the members that name no `re` included", () => {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21, { ...head("prompt"), to: s.bot.id });
  say(s.bot, 22, { ...head("started"), re: refOf(app, 21) });
  say(app, 23, { ...head("prompt"), to: s.bot.id, thread: refOf(app, 21) }); // in the thread, naming no `re`
  say(s.bot, 24, { thread: refOf(app, 21) });
  say(app, 25); // outside the thread
  const r = appRig(s);
  r.connect();
  const made = r.link.deleteMessages(s.channel, [refOf(app, 21)], 20);
  assert.ok(typeof made === "object");
  const [view] = deletionViews(r.settle(made.effects, 20));
  assert.deepEqual(named(view?.covered ?? []).sort(), [21, 22, 23, 24]);
});

test("deletion 3.8 deleteChannel hides the channel at once and for good, and its pending names go", () => {
  const { s, say, r } = deleting();
  const renamed = r.link.setName("channel-name", s.channel, "old", 15);
  assert.ok(typeof renamed === "object");
  assert.equal(outboxes(r.settle(renamed.effects, 15)).at(-1)?.names?.length, 1);
  const { effects } = (() => {
    const made = r.link.deleteChannel(s.channel, 20);
    assert.ok(typeof made === "object");
    return { effects: r.settle(made.effects, 20) };
  })();
  const [view] = deletionViews(effects);
  assert.equal(view?.scope, "channel");
  assert.deepEqual(view?.covered, []);
  const [w] = outboxes(effects);
  assert.deepEqual(w?.names ?? [], [], "a name pending for the channel goes with it");
  // The name sent before the click waits with the deletion, unshown, until the deletion is read back.
  assert.equal(itemsOf(w, s.channel).length, 2);
  assert.deepEqual(fxOf(effects, "outbox").at(-1)?.items, []);
  const from = s.wire.items.length;
  say(s.alice.first, 80);
  assert.deepEqual(messages(r.give(s.wire.push(from), 30)), [], "nothing of it is shown after");
});

test("deletion 3.1 deleteMessages and deleteChannel queue nothing a relay would refuse", () => {
  const { s, app, r } = deleting();
  const before = r.outWrites.length;
  assert.equal(r.link.deleteMessages(fill(8), [refOf(app, 21)], 20), "not-member");
  assert.equal(r.link.deleteChannel(fill(8), 20), "not-member");
  assert.equal(r.link.deleteMessages(s.channel, [], 20), "bad-input");
  assert.equal(
    r.link.deleteMessages(s.channel, [{ device: fill(1, 5), name: fill(2, 16) }], 20),
    "bad-input",
  );
  assert.equal(r.link.deleteMessages(s.channel, [null] as never, 20), "bad-input");
  assert.equal(
    r.link.deleteMessages(s.channel, [{ device: fill(9), name: fill(2, 16) }], 20),
    "bad-input",
    "a device the person's log never named",
  );
  assert.equal(r.outWrites.length, before, "nothing was kept");
  const twice = r.link.deleteMessages(s.channel, [refOf(app, 21), refOf(app, 21)], 20);
  assert.ok(typeof twice === "object", "a target listed twice is listed once");
});

test("deletion 3.6 the relay's refusal 1 of a deletion drops it; 12 keeps it until a deletion read covers it", () => {
  const { s, app, r } = deleting();
  const { effects } = deleted(r, s, [refOf(app, 21)]);
  const stuck = r.give(results(effects, 12), 25);
  assert.deepEqual(outboxes(stuck), [], "kept: no write drops it");
  const refused = r.give(results(effects, 1), 26);
  assert.deepEqual(itemsOf(outboxes(refused).at(-1), s.channel), [], "dropped, not delivered");
  assert.deepEqual(
    fxOf(refused, "outbox").flatMap((o) => o.items),
    [],
    "and told to no screen as an undelivered message",
  );
});

// Fix round 1 of unit 4a (the ledger's rows 1 to 9).
/** The thread rooted at the message `n` of `app`, as a draft carries it in its header (paged-history design 4.7). */
const threadOfRoot = (app: Keyed, n: number, text = "more") => ({
  thread: refOf(app, n),
  content: JSON.stringify({ text }),
});
/** The deletion of `targets` signed by the scene's bot, on the wire. */
const putDeletion = (
  s: Scene,
  n: number,
  targets: Reference[],
  {
    scope = "messages",
    channel = s.channel,
  }: { scope?: "messages" | "channel"; channel?: Bytes } = {},
) =>
  s.wire.put(
    6,
    signedDeletion(s.bot, {
      channel,
      signerPerson: s.alice.id,
      name: fill(n, 16),
      scope,
      targets,
    }),
  );
const targetsOfOutbox = (o: AppOutbox | undefined, channel: Bytes) =>
  itemsOf(o, channel).flatMap((i) => {
    const d = i.type === DELETION_TYPE && i.built ? decodeDeletion(i.built.signed) : undefined;
    return d?.ok ? d.value.targets.map((t) => toHex(t.name)) : [];
  });

test("deletion 3.6 row 1: a deletion's view lists its own closure, not that of every deletion read before it", () => {
  const { s, app, say, r } = deleting();
  const from = s.wire.items.length;
  say(app, 31, { ...head("prompt"), to: s.bot.id });
  say(s.bot, 32, { ...head("started"), re: refOf(app, 31) });
  putDeletion(s, 60, [refOf(app, 21)]);
  putDeletion(s, 61, [refOf(app, 31)]);
  const views = deletionViews(r.give(s.wire.push(from), 40));
  assert.deepEqual(
    views.map((v) => named(v.covered)),
    [
      [21, 22],
      [31, 32],
    ],
  );
});

test("deletion 3.6 point 4 row 2: the click names the own outbox items its hold covers, a reply placed and not read back included", () => {
  const { s, app, r } = deleting();
  const sent = post(
    r,
    s.channel,
    { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
    12,
  );
  for (const f of only(sent.effects, "submit"))
    s.wire.put(f.kind, { signed: f.signed, sig: f.sig });
  r.give(results(sent.effects, 0), 13); // placed, and the push that reads it back has not come
  const made = deleted(r, s, [refOf(app, 23)]);
  const stored = outboxes(made.effects).at(-1);
  assert.deepEqual(
    targetsOfOutbox(stored, s.channel).sort(),
    [toHex(fill(23, 16)), toHex(sent.name)].sort(),
  );
  // The reply waits with the deletion, neither shown nor sent, until the deletion is read back.
  assert.equal(itemsOf(stored, s.channel).length, 2);
  assert.deepEqual(fxOf(made.effects, "outbox").at(-1)?.items, []);
});

test("deletion 3.6 point 4 row 2: send refuses a thread or a channel a deletion covers, held or read", () => {
  const { s, app, r } = deleting();
  const into = (text = "late") =>
    r.link.send(s.channel, { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23, text) }, 41);
  assert.ok(typeof into() === "object", "a thread nothing covers takes a reply");
  deleted(r, s, [refOf(app, 23)]);
  assert.equal(into(), "bad-input", "held");
  assert.ok(
    typeof r.link.send(s.channel, draftTo(s, "elsewhere"), 42) === "object",
    "another thread is open",
  );
  const read = deleting();
  const from = read.s.wire.items.length;
  putDeletion(read.s, 60, [refOf(read.app, 23)]);
  read.r.give(read.s.wire.push(from), 40);
  assert.equal(
    read.r.link.send(
      read.s.channel,
      { ...head("prompt"), to: read.s.bot.id, ...threadOfRoot(read.app, 23) },
      41,
    ),
    "bad-input",
    "read",
  );
  const whole = deleting();
  const made = whole.r.link.deleteChannel(whole.s.channel, 20);
  assert.ok(typeof made === "object");
  assert.equal(
    whole.r.link.send(whole.s.channel, draftTo(whole.s), 21),
    "bad-input",
    "a channel held",
  );
});

test("deletion 3.6 point 4 row 2: after another device's deletion the app deletes its own message the relay's closure does not take, once, and none of the thread's [Q4]", () => {
  const gone = fill(70, 16);
  const { s, app, say, r } = deleting(gone);
  const from = s.wire.items.length;
  say(app, 24, { ...head("prompt"), to: s.bot.id, thread: { device: s.bot.id, name: gone } }); // in the thread of a name fed from a dropped outbox item: no sequence holds it
  say(app, 25, { ...head("prompt"), to: s.bot.id, thread: refOf(app, 23) }); // in the thread, naming no `re`: the relay erases it
  putDeletion(s, 60, [refOf(app, 23)]);
  const fx = r.give(s.wire.push(from), 40);
  const all = drive(s, r, fx, 41);
  const sent = only(all, "submit").filter((f) => f.kind === 6);
  assert.equal(sent.length, 1, "one deletion of its own");
  const d = decodeDeletion(sent[0]?.signed as Bytes);
  assert.ok(d.ok);
  assert.deepEqual(named(d.value.targets), [24]);
  assert.deepEqual(d.value.signer, app.id);
  assert.notDeepEqual(d.value.name, fill(60, 16), "a name of its own");
});

test("deletion 3.6 row 3: a deletion refused for good, or read back, releases its hold: what it hid is shown after a restart", () => {
  const { s, app, r } = deleting();
  const { effects } = deleted(r, s, [refOf(app, 21)]);
  const refused = r.give(results(effects, 5), 26);
  const stored = outboxes(refused).at(-1) as AppOutbox;
  assert.deepEqual(itemsOf(stored, s.channel), [], "dropped");
  const again = appRig(s, { outbox: stored });
  const shown = messages(again.connect()).filter((m) => bytesEqual(m.channel, s.channel));
  assert.deepEqual(
    shown.map((m) => m.name[0]),
    [21, 22, 23],
  );
  // The device that saw it refused has them back at once (messages design 10); rewound, all three stay on its screens and are
  // asked again silently (design 5.5).
  assert.deepEqual(
    messages(refused).map((m) => m.name[0]),
    [21, 22],
  );
  r.drop(27);
  s.wire.incarnation = fill(8, 16);
  assert.deepEqual(
    messages(r.connect(60_000)).filter((m) => bytesEqual(m.channel, s.channel)),
    [],
  );
});

test("deletion 3.6 row 4: a tombstone only a deletion held and not read covers is a fault", () => {
  const { s, app, r } = deleting();
  deleted(r, s, [refOf(app, 21)]);
  r.drop(27);
  s.wire.incarnation = fill(8, 16);
  const at = s.wire
    .read(0)
    .find(
      (f) =>
        f.type === "item" &&
        f.kind === 4 &&
        decodeMessage(f.signed).ok &&
        bytesEqual(
          (decodeMessage(f.signed) as { value: { header: MessageHeader } }).value.header.name,
          fill(21, 16),
        ),
    );
  assert.ok(at?.type === "item" && at.kind === 4);
  const erased = (frames: Frame[]): Frame[] =>
    frames.map((f) => {
      if (f.type !== "item" || f.position !== at.position || f.kind !== 4) return f;
      const m = decodeMessage(f.signed);
      assert.ok(m.ok);
      const h = m.value.header;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, f.signed),
          kind: 4,
          channel: s.channel,
          header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
  const fx = r.connect(60_000, 0, erased);
  assert.ok(
    fx.some((e) => e.do === "deliver" && e.out.do === "fault"),
    "the relay erased a message no deletion read covers",
  );
});

test("deletion 3.6 row 5: a deletion refused with a code that cannot change is dropped and blocks nothing; 12 waits", () => {
  for (const code of [2, 5, 8, 9] as const) {
    const { s, app, r } = deleting();
    const { effects } = deleted(r, s, [refOf(app, 21)]);
    const refused = r.give(results(effects, code), 26);
    const written = outboxes(refused).at(-1);
    assert.ok(written, `${code}: the drop is written`);
    assert.deepEqual(itemsOf(written, s.channel), [], `${code}: dropped`);
    const next = post(r, s.channel, draftTo(s, "after"), 27);
    assert.equal(only(next.effects, "submit").length, 1, `${code}: the next item goes out`);
  }
});

test("deletion 3.1 row 6: a deletion is submitted before a message waiting to be built, and with no epoch key", () => {
  const { s, r } = deleting();
  const { app } = { app: s.alice.first };
  r.hold(true);
  const queued = r.link.send(s.channel, draftTo(s, "first"), 20);
  assert.ok(typeof queued === "object");
  const made = r.link.deleteMessages(s.channel, [refOf(app, 21)], 20);
  assert.ok(typeof made === "object");
  let fx = [...r.settle(queued.effects, 20), ...r.settle(made.effects, 20)];
  for (let i = 0; i < 6 && !only(fx, "submit").length; i++) fx = r.answer(true, 21 + i);
  assert.deepEqual(
    only(fx, "submit").map((f) => f.kind),
    [6],
    "the deletion goes first",
  );
});

test("deletion 3.1 row 6: a deletion goes out in a channel whose epoch key this device does not hold", () => {
  const s = scene();
  const { epoch } = lateEpoch(s);
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21);
  const r = appRig(s);
  r.connect();
  const made = r.link.deleteMessages(s.channel, [refOf(app, 21)], 20);
  assert.ok(typeof made === "object", `queued, not ${made}`);
  assert.deepEqual(
    only(r.settle(made.effects, 20), "submit").map((f) => f.kind),
    [6],
  );
});

test("messages design 10: a refused deletion leaves the outbox, what it hid is delivered again, and it is told with its targets", () => {
  for (const code of [1, 2, 5, 8, 9] as const) {
    const { s, app, r } = deleting();
    const { name, effects } = deleted(r, s, [refOf(app, 21)]);
    const refused = r.give(results(effects, code), 26);
    const all = r.serve(refused, 26);
    assert.deepEqual(
      refusedOf(all).map((i) => [idKey(i.name), i.type, i.code, i.targets?.map(refKey)]),
      [[idKey(name), DELETION_TYPE, code, [refKey(refOf(app, 21))]]],
      `result ${code}: not deleted`,
    );
    assert.deepEqual(
      named(messages(all).map((m) => ({ device: m.sender, name: m.name }))),
      [21, 22],
      `result ${code}: the messages are back`,
    );
    assert.deepEqual(itemsOf(outboxes(all).at(-1), s.channel), []);
    // Nothing is hidden any more: the thread is written into again.
    assert.equal(
      typeof r.link.send(s.channel, { ...head("text"), thread: refOf(app, 21), content: "{}" }, 27),
      "object",
    );
  }
});

test("messages design 10: a refused deletion of a channel gives its messages back", () => {
  const { s, r } = deleting();
  const made = r.link.deleteChannel(s.channel, 20);
  assert.ok(typeof made === "object");
  const effects = r.settle(made.effects, 20);
  const all = r.serve(r.give(results(effects, 1), 26), 26);
  assert.deepEqual(
    refusedOf(all).map((i) => [i.type, i.targets]),
    [[DELETION_TYPE, []]],
  );
  assert.deepEqual(
    named(messages(all).map((m) => ({ device: m.sender, name: m.name }))),
    [21, 22, 23],
  );
});

const channelsBack = (fx: AppEffect[]) =>
  fx.flatMap((e) => (e.do === "deliver" && e.out.do === "channel-back" ? [e.out.channel] : []));

test("messages design 10: a refused deletion of a channel says the channel is back, also one with no message", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const made = r.link.deleteChannel(s.channel, 20);
  assert.ok(typeof made === "object");
  const effects = r.settle(made.effects, 20);
  assert.deepEqual(channelsBack(effects), [], "not while it is asked");
  assert.deepEqual(channelsBack(r.give(results(effects, 1), 26)), [s.channel]);
});

test("messages design 10: a channel is back only when no other deletion of it holds", () => {
  const { s, r } = deleting();
  const [first, second] = [20, 21].map((now) => {
    const made = r.link.deleteChannel(s.channel, now);
    assert.ok(typeof made === "object");
    return r.settle(made.effects, now);
  }) as [AppEffect[], AppEffect[]];
  const one = r.give(results(first, 1), 26);
  assert.deepEqual(channelsBack(one), [], "the second still hides it");
  const two = r.give(results([...second, ...one], 1), 27);
  assert.deepEqual(channelsBack(two), [s.channel]);
});

/** The names of the messages of the scene's channel delivered in `fx`, by their first byte, in order. */
const shownIn = (s: Scene, fx: AppEffect[]) =>
  named(
    messages(fx)
      .filter((m) => bytesEqual(m.channel, s.channel))
      .map((m) => ({ device: m.sender, name: m.name })),
  );
/** A deletion of the whole channel made on the rig. */
const channelDeleted = (r: Rig, s: Scene, now = 20) => {
  const made = r.link.deleteChannel(s.channel, now);
  assert.ok(typeof made === "object");
  return r.settle(made.effects, now);
};
/** A reply of the app in the thread of 23 that the relay accepted, its push not come. */
const acceptedReply = (s: Scene, r: Rig) => {
  const app = s.alice.first;
  const sent = post(
    r,
    s.channel,
    { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
    12,
  );
  const from = s.wire.items.length;
  for (const f of only(sent.effects, "submit"))
    s.wire.put(f.kind, { signed: f.signed, sig: f.sig });
  r.give(results(sent.effects, 0), 13);
  return { ...sent, from };
};
const signedTargets = (fx: AppEffect[]) =>
  only(fx, "submit")
    .filter((f) => f.kind === 6)
    .flatMap((f) => {
      const d = decodeDeletion(f.signed);
      return d.ok ? d.value.targets.map((t) => toHex(t.name)) : [];
    });

test("messages design 10: what arrives while a refused deletion of a channel is held is shown after the refusal", () => {
  const { s, say, r } = deleting();
  const effects = channelDeleted(r, s);
  let from = s.wire.items.length;
  say(s.bot, 80);
  assert.deepEqual(shownIn(s, r.give(s.wire.push(from), 30)), [], "hidden while held");
  const back = r.give(results(effects, 1), 31);
  assert.deepEqual(shownIn(s, back), [21, 22, 23, 80]);
  from = s.wire.items.length;
  say(s.bot, 81);
  assert.deepEqual(shownIn(s, r.give(s.wire.push(from), 40)), [81]);
});

test("messages design 10: a page answered on both sides of a refused deletion shows what the deletion hid", () => {
  const s = scene();
  const say = talk(s, s.epoch());
  const app = s.alice.first;
  // One long thread beside the hidden one, so that the page needs two gets.
  say(app, 22);
  const long = (from: number, to: number) => {
    for (let n = from; n < to; n++) {
      const name = fill(7, 16);
      name.set([99, n & 255, n >> 8]);
      say(app, 23, { name, thread: refOf(app, 22) });
    }
  };
  long(0, 200);
  say(app, 21);
  const at = s.wire.items.length - 1;
  long(200, 290);
  const first = appRig(s);
  first.connect();
  const stored = outboxes(deleted(first, s, [refOf(app, 21)]).effects).at(-1) as AppOutbox;
  const r = appRig(s, { outbox: stored });
  r.answering(false);
  const all = r.serve(r.connect());
  const submit = all.filter((e) => only([e], "submit").some((f) => f.kind === 6));
  assert.equal(submit.length, 1, "the deletion goes, not answered yet");
  const page = r.link.page(s.channel, 10);
  assert.ok(typeof page === "object", String(page));
  const gets = getsOf(r.settle(page.effects, 10));
  assert.equal(gets.length, 2, "two gets");
  assert.ok(
    gets[0]?.positions.some((p) => p.position === at),
    "the first asks 21",
  );
  const answer = (g: (typeof gets)[number]): Frame[] => [
    ...g.positions.map((p) => s.wire.got(g.request, p.position)),
    { type: "result", request: g.request, code: 0 },
  ];
  const [one, two] = gets as [(typeof gets)[number], (typeof gets)[number]];
  all.push(...r.serve(r.give(answer(one), 11)));
  all.push(...r.serve(r.give(results(submit, 1), 12)));
  all.push(...r.serve(r.give(answer(two), 13)));
  assert.ok(shownIn(s, all).includes(21), "21 is shown");
});

test("messages design 10: a sweep's own deletion that is refused says nothing", () => {
  const gone = fill(70, 16);
  const { s, app, say, r } = deleting(gone);
  const from = s.wire.items.length;
  say(app, 24, { ...head("prompt"), to: s.bot.id, thread: { device: s.bot.id, name: gone } });
  putDeletion(s, 60, [refOf(app, 23)]);
  const fx = r.give(s.wire.push(from), 40);
  assert.equal(signedTargets(fx).length, 1, "the sweep deletes its own");
  const back = r.give(results(fx, 1), 41);
  assert.deepEqual(refusedOf(back), []);
  assert.deepEqual(itemsOf(outboxes(back).at(-1), s.channel), []);
});

test("messages design 10: a reply a refused deletion covered is left alone by a later one, after a restart too", () => {
  const { s, app, r } = deleting();
  const sent = acceptedReply(s, r);
  const first = deleted(r, s, [refOf(app, 23)]);
  const back = [...r.give(results(first.effects, 1), 21), ...r.give(s.wire.push(sent.from), 22)];
  assert.deepEqual(
    refusedOf(back).map((i) => i.type),
    [DELETION_TYPE],
    "the reply was delivered",
  );
  assert.ok(
    messages(back).some((m) => bytesEqual(m.name, sent.name)),
    "the reply is back",
  );
  assert.deepEqual(
    r.writes.flatMap((w) => w.kept.fed),
    [],
    "a deletion only held keeps no name",
  );
  const second = deleted(r, s, [refOf(app, 21)], 30);
  const placed = place(s, r, second.effects, 31);
  const after = [...second.effects, ...placed, ...drive(s, r, placed, 32)];
  assert.deepEqual(signedTargets(after), signedTargets(second.effects).slice(0, 1));
  const hidden = deletionViews(after).flatMap((v) => v.covered.map((c) => toHex(c.name)));
  assert.ok(!hidden.includes(toHex(sent.name)));
});

test("messages design 10: a message waiting under a deletion is neither sent nor shown, and is not delivered once it is refused", () => {
  const { s, app, r } = deleting();
  r.drop(11); // offline: nothing goes
  const sent = post(
    r,
    s.channel,
    { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
    12,
  );
  const made = r.link.deleteMessages(s.channel, [refOf(app, 23)], 13);
  assert.ok(typeof made === "object");
  const held = r.settle(made.effects, 13);
  assert.deepEqual(fxOf(held, "outbox").at(-1)?.items, [], "not shown");
  const stored = outboxes(held).at(-1) as AppOutbox;
  assert.equal(itemsOf(stored, s.channel).length, 2, "kept with the deletion");
  // A restart holds it again, and sends the deletion alone.
  const t = appRig(s, { outbox: stored });
  const start = t.connect();
  assert.deepEqual(
    only(start, "submit").map((f) => f.kind),
    [6],
  );
  assert.deepEqual(fxOf(start, "outbox").at(-1)?.items ?? [], []);
  const back = t.give(results(start, 1), 60_001);
  assert.deepEqual(
    refusedOf(back).map((i) => [i.type, i.code, idKey(i.name)]),
    [
      [DELETION_TYPE, 1, idKey(made.name)],
      [1, undefined, idKey(sent.name)],
    ],
  );
  assert.deepEqual(itemsOf(outboxes(back).at(-1), s.channel), []);
});

test("messages design 10: a message waiting under a deletion that is read back leaves with it, without a word", () => {
  const { s, app, r } = deleting();
  r.hold(true);
  const sent = post(
    r,
    s.channel,
    { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
    12,
  );
  const made = r.link.deleteMessages(s.channel, [refOf(app, 23)], 13);
  assert.ok(typeof made === "object");
  r.hold(false);
  const effects = [...r.settle(sent.effects, 13), ...r.settle(made.effects, 13)];
  const all = drive(s, r, place(s, r, effects, 14), 15);
  assert.deepEqual(itemsOf(r.outWrites.at(-1), s.channel), []);
  assert.deepEqual(refusedOf(all), []);
  assert.ok(
    r.writes.at(-1)?.kept.fed.some((f) => bytesEqual(f.name, sent.name)),
    "its name is kept",
  );
});

test("messages design 10: a placed message a held deletion hid from a restarted app is not told as not delivered", () => {
  const { s, app, r } = deleting();
  r.drop(11);
  const sent = post(
    r,
    s.channel,
    { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
    12,
  );
  const up = r.connect(60_000, s.wire.items.length);
  for (const f of only(up, "submit")) s.wire.put(f.kind, { signed: f.signed, sig: f.sig });
  const made = r.link.deleteMessages(s.channel, [refOf(app, 23)], 60_001);
  assert.ok(typeof made === "object");
  const stored = outboxes(r.settle(made.effects, 60_001)).at(-1) as AppOutbox;
  const t = appRig(s, { outbox: stored });
  const start = t.connect();
  const back = t.give(results(start, 1), 60_002);
  assert.deepEqual(
    refusedOf(back).map((i) => i.type),
    [DELETION_TYPE],
  );
  assert.ok(
    messages(back).some((m) => bytesEqual(m.name, sent.name)),
    "read back",
  );
});

test("messages design 10: an item refused and read back in one chunk is not told as not delivered", () => {
  const { s, r } = deleting();
  const sent = post(r, s.channel, draftTo(s, "one"), 12);
  const from = s.wire.items.length;
  for (const f of only(sent.effects, "submit"))
    s.wire.put(f.kind, { signed: f.signed, sig: f.sig });
  const fx = r.chunk([...results(sent.effects, 1), ...s.wire.push(from)], 13);
  assert.ok(
    messages(fx).some((m) => bytesEqual(m.name, sent.name)),
    "read back",
  );
  assert.deepEqual(refusedOf(fx), []);
});

test("messages design 10: a new key the relay refuses: what waits for it is refused and never sent by itself, and the next connection asks again", () => {
  const s = scene();
  const r = appRig(s);
  const [start] = epochSubmits(r.connect());
  assert.ok(start, "the channel's first key is asked for");
  const one = post(r, s.channel, draftTo(s, "waits for a key"));
  const fx = r.give([{ type: "result", request: start.request, code: 1 }], 11);
  assert.deepEqual(toldRefused(fx), [[idKey(one.name), 1]]);
  assert.deepEqual(epochSubmits(fx), [], "not asked again on this connection");
  const two = post(r, s.channel, draftTo(s, "written after"), 12);
  assert.deepEqual(toldRefused(two.effects), [[idKey(two.name), 1]], "refused at once");
  assert.deepEqual(epochSubmits(two.effects), []);
  assert.deepEqual(itemsOf(r.outWrites.at(-1), s.channel), []);
  r.drop(13);
  assert.equal(epochSubmits(r.connect(60_000)).length, 1, "the next connection asks again");
});

test("messages design 10: an epoch start answered 2 (another was first) refuses nothing", () => {
  const s = scene();
  const r = appRig(s);
  const [start] = epochSubmits(r.connect());
  assert.ok(start);
  const sent = post(r, s.channel, draftTo(s));
  const fx = r.give([{ type: "result", request: start.request, code: 2 }], 11);
  assert.deepEqual(toldRefused(fx), []);
  assert.deepEqual(
    itemsOf(r.outWrites.at(-1), s.channel).map((i) => idKey(i.name)),
    [idKey(sent.name)],
    "it waits for the key",
  );
});

// Fix round 2 of unit 4a (the ledger's rows 18 to 22).
test("deletion 3.6 point 4 row 18: send refuses a draft whose `re` a deletion read covers, an edit of a deleted prompt", () => {
  const { s, app, r } = deleting();
  const from = s.wire.items.length;
  putDeletion(s, 61, [refOf(app, 21)]);
  r.give(s.wire.push(from), 42);
  const edit = (to: Reference, thread?: Reference) => {
    const draft = { ...head("change"), re: to, ...(thread && { thread }) };
    return r.link.send(s.channel, { ...draft, content: JSON.stringify({ text: "edit" }) }, 43);
  };
  assert.equal(edit(refOf(app, 21)), "bad-input", "the prompt");
  // What names a message that is no root carries its thread (messages design 8).
  assert.equal(
    edit(refOf(s.bot, 22), refOf(app, 21)),
    "bad-input",
    "its answer, covered through it",
  );
  assert.ok(typeof edit(refOf(app, 23)) === "object", "a message nothing covers");
});

test("deletion 3.6 point 4 row 20: a sweep whose deletion cannot be built is not signed again at every rest", () => {
  const gone = fill(70, 16);
  const { s, app, say, r } = deleting(gone);
  const fed = { device: s.bot.id, name: gone };
  let signs = 0;
  const sign = platform.sign;
  // The app's key fails while the link reads; the scene signs its own messages with it too, so it is put back between the reads.
  const read = (from: number, now: number) => {
    platform.sign = (name, bytes) => {
      if (name !== app.sign) return sign.call(platform, name, bytes);
      signs++;
      return { ok: false, error: "bad-input" } as ReturnType<Platform["sign"]>;
    };
    try {
      r.give(s.wire.push(from), now);
    } finally {
      platform.sign = sign;
    }
  };
  let from = s.wire.items.length;
  say(app, 24, { ...head("prompt"), to: s.bot.id, thread: fed });
  putDeletion(s, 60, [refOf(app, 23)]);
  read(from, 40);
  const tried = signs;
  assert.ok(tried > 0, "tried");
  from = s.wire.items.length;
  say(app, 25);
  read(from, 41);
  from = s.wire.items.length;
  say(app, 26);
  read(from, 42);
  assert.equal(signs, tried, "the same owed set is not tried at the next rests");
  from = s.wire.items.length;
  say(app, 27, { ...head("prompt"), to: s.bot.id, thread: fed });
  read(from, 43);
  assert.ok(signs > tried, "a new owed message is tried");
});

test("deletion 3.6 row 22: a deletion past the frame limit leaves the outbox and is told as not deleted", () => {
  const { s, app, r } = deleting();
  const many = Array.from({ length: 22_000 }, (_, i) => ({
    device: app.id,
    name: Uint8Array.from({ length: 16 }, (_x, j) => (j < 4 ? (i >>> (8 * j)) & 255 : 7)),
  }));
  const { effects } = deleted(r, s, [refOf(app, 23), ...many]);
  assert.deepEqual(only(effects, "submit"), [], "a frame that large is not sent");
  assert.deepEqual(itemsOf(outboxes(effects).at(-1), s.channel), [], "it left the outbox");
  // The counts alone: a failed comparison of 22,000 targets takes minutes to print.
  assert.deepEqual(
    refusedOf(effects).map((i) => [i.type, i.code, i.targets?.length]),
    [[DELETION_TYPE, undefined, 22_001]],
  );
  assert.ok(
    typeof r.link.send(s.channel, draftTo(s, "again"), 30) === "object",
    "its hold is released",
  );
});

// Tombstone headers (review row 12): after a start the chain from an item of the outbox to a deleted
// reply of a thread passes through two tombstones, which the acting closure no longer grows over, while the relay's does.
function answeredDeleted(
  later: (app: Keyed) => Partial<Parameters<Rig["link"]["send"]>[1]>[] = () => [{}],
) {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  // The thread's root stays: what is deleted is its reply 21, so what names a reply by `re` and carries the thread goes with it.
  const thread = refOf(app, 20);
  say(app, 20);
  // No prompt among them: a thread with a turn still open would be read whole at the start, not as stubs.
  const at = [
    say(app, 21, { thread }),
    say(s.bot, 22, { ...head("not-run"), re: refOf(app, 21), thread }),
    say(app, 23, { ...head("decision"), to: s.bot.id, re: refOf(s.bot, 22), thread }),
  ];
  // The owner's reply to the third message, and a plain one after it, queued before the deletion exists.
  const before = appRig(s);
  before.connect();
  const reply = { ...head("change"), content: "{}", re: refOf(app, 23), thread };
  post(before, s.channel, { ...reply, name: fill(31, 16) }, 10);
  const after = later(app);
  let stored = post(
    before,
    s.channel,
    { ...head("text"), content: "{}", name: fill(32, 16), ...after[0] },
    11,
  );
  for (const [i, more] of after.slice(1).entries())
    stored = post(
      before,
      s.channel,
      { ...head("text"), content: "{}", name: fill(33 + i, 16), ...more },
      12 + i,
    );
  putDeletion(s, 60, [refOf(app, 21)]);
  /** The three messages as the relay serves them once it erased them: tombstones that keep the header. */
  const erased = (frames: Frame[]): Frame[] =>
    frames.map((f) => {
      if (f.type !== "item" || f.kind !== 4 || !at.includes(f.position)) return f;
      const m = decodeMessage(f.signed);
      assert.ok(m.ok);
      const h = m.value.header;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, f.signed),
          kind: 4,
          channel: s.channel,
          header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
  const outbox = outboxes(stored.effects).at(-1) as AppOutbox;
  assert.deepEqual(
    itemsOf(outbox, s.channel).map((i) => i.name[0]),
    [31, 32, ...after.slice(1).map((_, i) => 33 + i)],
    "the items are stored",
  );
  return { s, say, erased, outbox };
}

/** The first byte of the name each submitted message carries. */
const submittedNames = (fx: AppEffect[]) =>
  only(fx, "submit").map((f) => {
    const m = decodeMessage(f.signed);
    assert.ok(m.ok);
    return m.value.header.name[0];
  });

test("tombstone headers: an item the relay answered deleted that the judge alone covers leaves the app's outbox as not delivered, and the channel goes on [tombstone headers, review row 12]", () => {
  const { s, say, erased, outbox } = answeredDeleted();
  const r = appRig(s, { outbox });
  const first = r.connect(0, 0, erased);
  assert.deepEqual(submittedNames(first), [31], "the reply goes first, as the same bytes");
  // The relay erased the three messages by its own closure: the reply names an erased one, so it answers deleted.
  const answered = r.give(results(first, 12), 60_001);
  assert.deepEqual(
    submittedNames(answered),
    [32],
    "the plain message goes out behind it: the channel is not stopped",
  );
  const told = fxOf(answered, "outbox").flatMap((o) => o.items);
  assert.deepEqual(
    told.filter((i) => i.state === "refused").map((i) => i.name[0]),
    [31],
    "the screens are told the reply was not delivered, once",
  );
  // It is not fed: its name would start a closure, and the relay's answer must decide nothing the device hides.
  // The next read moves the store, whose write carries what the device keeps.
  const written = r.writes.length;
  const from = s.wire.items.length;
  say(s.alice.first, 24);
  r.give(s.wire.push(from), 60_002);
  assert.ok(r.writes.length > written, "the store was written");
  assert.deepEqual(r.writes.at(-1)?.kept.fed, [], "no name was kept");
  const left = outboxes(answered).at(-1);
  assert.deepEqual(
    itemsOf(left, s.channel).map((i) => i.name[0]),
    [32],
    "the reply is gone from the outbox",
  );
  // A start again, from what the store holds: the reply does not come back.
  const again = appRig(s, { outbox: left as AppOutbox });
  assert.deepEqual(submittedNames(again.connect(0, 0, erased)), [32]);
});

test("tombstone headers: read signed, the same reply is dropped once its chain is fetched; an item no deletion covers that is answered deleted stays and stops the channel [tombstone headers, review row 12]", () => {
  const { s, outbox } = answeredDeleted();
  const signed = appRig(s, { outbox });
  const fx = signed.connect(0, 0);
  assert.deepEqual(
    submittedNames(fx),
    [31],
    "control: at the deletion read the three messages are stubs, the relay's word, so the reply goes out (stub headers design, case A4)",
  );
  assert.deepEqual(
    itemsOf(outboxes(fx).at(-1), s.channel).map((i) => i.name[0]),
    [32],
    "the acting closure covers the reply once a page brings the three messages read signed",
  );
  // No deletion on the wire: a relay at fault answers deleted to the first item, and nothing covers it.
  const bare = scene();
  const epoch = bare.epoch();
  const say = talk(bare, epoch);
  say(bare.alice.first, 21);
  const r0 = appRig(bare);
  r0.connect();
  const change = { ...head("change"), content: "{}", re: refOf(bare.alice.first, 21) };
  post(r0, bare.channel, { ...change, name: fill(31, 16) }, 10);
  const stored = post(r0, bare.channel, { ...head("text"), content: "{}", name: fill(32, 16) }, 11);
  const r = appRig(bare, { outbox: outboxes(stored.effects).at(-1) as AppOutbox });
  const first = r.connect(0, 0);
  assert.deepEqual(submittedNames(first), [31]);
  const answered = r.give(results(first, 12), 5);
  assert.deepEqual(submittedNames(answered), [], "stuck until the next rest, as today");
  assert.deepEqual(
    itemsOf(outboxes(answered).at(-1) ?? outboxes(stored.effects).at(-1), bare.channel).map(
      (i) => i.name[0],
    ),
    [31, 32],
    "both items stay",
  );
});

// I (31) names the erased 23; J (32) names I, by its `re` or by the thread its header names; K (33) names nothing.
// Nothing is fed when I is dropped, so after a start the chain from J to the deletion has no row for I to run through.
const namesI: [string, (app: Keyed) => Partial<Parameters<Rig["link"]["send"]>[1]>][] = [
  ["its re", (app) => ({ ...head("change"), re: refOf(app, 31), thread: refOf(app, 20) })],
  ["its thread", (app) => ({ thread: refOf(app, 31) })],
];
for (const [how, j] of namesI)
  test(`tombstone headers: an item that names one the judge dropped by ${how} leaves with it as not delivered, so a start between the two answers leaves no item stuck [tombstone headers, review row 1]`, () => {
    const { s, say, erased, outbox } = answeredDeleted((app) => [j(app), {}]);
    const r = appRig(s, { outbox });
    const first = r.connect(0, 0, erased);
    assert.deepEqual(submittedNames(first), [31]);
    const answered = r.give(results(first, 12), 60_001);
    const left = outboxes(answered).at(-1) as AppOutbox;
    assert.deepEqual(
      itemsOf(left, s.channel).map((i) => i.name[0]),
      [33],
      "J leaves with I, before a start can lose its chain",
    );
    assert.deepEqual(
      fxOf(answered, "outbox")
        .flatMap((o) => o.items)
        .filter((i) => i.state === "refused")
        .map((i) => i.name[0]),
      [31, 32],
      "each is told not delivered, in outbox order",
    );
    // Neither name is fed: the next read's write carries what the device keeps.
    const from = s.wire.items.length;
    say(s.alice.first, 24);
    r.give(s.wire.push(from), 60_002);
    assert.deepEqual(
      (r.writes.at(-1)?.kept.fed ?? []).filter((f) => f.name[0] === 31 || f.name[0] === 32),
      [],
      "no name was kept",
    );
    // A start again, from the store: J is never sent, whatever the relay would answer it.
    const again = appRig(s, { outbox: left });
    const fx = again.connect(0, 0, erased);
    assert.deepEqual(submittedNames(fx), [33], "K goes out: the channel is not stuck");
    assert.deepEqual(
      itemsOf(outboxes(fx).at(-1) ?? left, s.channel).map((i) => i.name[0]),
      [33],
      "I and J are both gone",
    );
  });

test("tombstone headers: a relay that places a tombstone naming an item of the outbox as an answer to a deleted message, then answers the item deleted, leaves it shown as not delivered [not delivered]", () => {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21);
  putDeletion(s, 60, [refOf(app, 21)]);
  // A message at a new position, which the relay serves as a tombstone whose header is its own invention.
  const forged = say(app, 40);
  const forge = (frames: Frame[]): Frame[] =>
    frames.map((f) =>
      f.type === "item" && f.position === forged && f.kind === 4
        ? {
            type: "item",
            position: f.position,
            kind: 5,
            tombstone: {
              id: signedId(platform, f.signed),
              kind: 4,
              channel: s.channel,
              header: { sender: app.id, name: fill(31, 16), re: refOf(app, 21) },
            },
          }
        : f,
    );
  const r = appRig(s);
  r.connect(0, 0, forge);
  const sent = post(r, s.channel, { ...head("text"), content: "{}", name: fill(31, 16) }, 10);
  assert.deepEqual(submittedNames(sent.effects), [31], "the deciding closure reads no tombstone");
  const answered = r.give(results(sent.effects, 12), 11);
  assert.deepEqual(
    fxOf(answered, "outbox")
      .flatMap((o) => o.items)
      .filter((i) => i.state === "refused")
      .map((i) => i.name[0]),
    [31],
    "shown as not delivered, where it left with no word before",
  );
  assert.deepEqual(itemsOf(outboxes(answered).at(-1), s.channel), []);
  const from = s.wire.items.length;
  say(app, 24);
  r.give(s.wire.push(from), 12);
  assert.deepEqual(
    (r.writes.at(-1)?.kept.fed ?? []).filter((f) => f.name[0] === 31),
    [],
    "its name is not kept: the relay's word decides nothing the device hides",
  );
});

// The deletion and the answer 12 in one chunk, in either order: the reading holds the deletion when the answer is
// acted on, so the deciding closure takes the item first, fed and silent, with the item that names it.
for (const order of ["deletion first", "answer first"] as const)
  test(`tombstone headers: an item answered deleted in the chunk that brings the deletion covering it leaves fed and silent, ${order} [not delivered]`, () => {
    const s = scene();
    const epoch = s.epoch();
    const say = talk(s, epoch);
    const app = s.alice.first;
    say(app, 21);
    const r = appRig(s);
    r.connect();
    const sent = post(
      r,
      s.channel,
      { ...head("text"), content: "{}", thread: refOf(app, 21), name: fill(31, 16) },
      10,
    );
    post(
      r,
      s.channel,
      { ...head("text"), content: "{}", thread: refOf(app, 31), name: fill(32, 16) },
      11,
    );
    assert.deepEqual(submittedNames(sent.effects), [31], "X is in flight");
    const from = s.wire.items.length;
    putDeletion(s, 60, [refOf(app, 21)]);
    const frames = s.wire.push(from);
    const res = results(sent.effects, 12);
    const fx = r.chunk(order === "deletion first" ? [...frames, ...res] : [...res, ...frames], 20);
    assert.deepEqual(itemsOf(outboxes(fx).at(-1), s.channel), [], "both left the outbox");
    assert.deepEqual(
      fxOf(fx, "outbox")
        .flatMap((o) => o.items)
        .filter((i) => i.state === "refused"),
      [],
      "no screen is told of a refused row",
    );
    const next = s.wire.items.length;
    say(app, 24);
    r.give(s.wire.push(next), 30);
    assert.deepEqual(
      (r.writes.at(-1)?.kept.fed ?? []).map((f) => f.name[0]).sort(),
      [31, 32],
      "both names are kept, as a deletion read keeps them",
    );
  });

// Person profile design 3 to 4.1 (PR P): `setProfile`, its gate, the profile that stands, and the `profile-write` effect.
const PNG64 = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAElFTkSuQmCC", "base64"),
);
const JPEG64 = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCABAAEABAREA/9oACAEBAAA/ABI0/9k=",
    "base64",
  ),
);
/** A `person` item message of `by` in the space, sealed in `epoch`; its message name is `fill(140 + n)`. */
function personIn(
  s: Scene,
  epoch: { id: Bytes; key: Bytes },
  by: Keyed,
  content: string,
  n: number,
) {
  return sentBy(
    by,
    sealMessage(
      platform,
      epoch.key,
      {
        channel: s.channel,
        counter: n,
        epoch: epoch.id,
        sender: by.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("person"),
        name: fill(140 + n, 16),
      },
      { files: [], content },
    ),
  );
}
const writesOf = (fx: AppEffect[]) => fxOf(fx, "profile-write").map(({ do: _, ...rest }) => rest);
const lastWrite = (fx: AppEffect[]) => writesOf(fx).at(-1);
/** The name the last `names` effect of the list tells for the person, with its picture. */
const personShown = (fx: AppEffect[]) =>
  fxOf(fx, "names")
    .flatMap((e) => e.names)
    .filter((n) => n.row === "person")
    .map((n) => [n.name, n.icon] as const)
    .at(-1);
const pendingProfiles = (r: Rig) =>
  storedNames(r)
    .filter((n) => n.row === "person")
    .map((n) => {
      const read = readPersonProfile(n.content);
      assert.ok(read.ok, "a stored `person` reads");
      return { entry: n.name, setup: n.setup, ...read.value };
    });
test("person profile 3: setProfile stores one pending `person` entry over the profile shown, writes it into the space under its message name, and clears it when read back", () => {
  const { s, r, home, other } = sectionsRig();
  assert.equal(r.link.setProfile({ name: "Ada" }, 5), "not-ready", "nothing is read");
  r.connect();
  pushTree(s, r, personIn(s, home, other, personContent("Theirs"), 1), 11);
  const set = savedBy(r, { name: "Mine", icon: PNG64 }, 12);
  const [mine] = pendingProfiles(r);
  assert.ok(mine);
  assert.deepEqual([mine.entry, mine.setup, mine.icon], [set.name, false, PNG64]);
  const sent = drive(s, r, set.effects, 13);
  const built = only(sent, "submit")
    .map((f) => decodeMessage(f.signed))
    .find((m) => m.ok && rowOf(m.value.header) === "person");
  assert.ok(built?.ok, "submitted");
  assert.deepEqual(built.value.header.channel, s.channel, "into the space");
  assert.deepEqual(built.value.header.name, set.name, "under the entry's message name");
  assert.deepEqual(pendingProfiles(r), [], "read back: no longer pending");
  assert.deepEqual(personShown(sent), ["Mine", PNG64], "told with its picture");
});

test("person profile 3: setProfile refuses a field it cannot encode, and a profile with no name to start from; nothing is stored", () => {
  const { r } = sectionsRig();
  r.connect();
  const refused = (patch: unknown) =>
    assert.equal(r.link.setProfile(patch as never, 10), "bad-input", JSON.stringify(patch));
  refused({ icon: PNG64 }); // no profile to go over and no name
  refused({});
  refused(null);
  refused("Ada");
  refused({ name: "" });
  refused({ name: "a@b" });
  refused({ name: " Ada" });
  refused({ name: "a".repeat(65) });
  refused({ name: 7 });
  refused({ name: undefined });
  refused({ name: "Ada", icon: undefined });
  refused({ name: "Ada", icon: Uint8Array.of(1, 2, 3) });
  refused({ name: "Ada", icon: "iVBORw0KGgo=" });
  refused({ name: "Ada", icon: new Uint8Array(65_537) });
  assert.deepEqual(storedNames(r), [], "nothing was stored");
  assert.equal(typeof r.link.setProfile({ name: "Ada", icon: null }, 11), "object");
});

test("person profile 3.1: a Save waits for the first rest of the connection; a push keeps it, a drop, a rewind and a refusal clear it", () => {
  const { s, r, home, other } = sectionsRig();
  const ok = () => typeof r.link.setProfile({ name: "Ada" }, 12) === "object";
  assert.equal(ok(), false, "before any read");
  r.connect();
  assert.equal(ok(), true, "at rest");
  pushTree(s, r, personIn(s, home, other, personContent("Theirs"), 1), 13);
  assert.equal(ok(), true, "a pushed message moves the reading to reading and back: kept");
  r.drop(20);
  assert.equal(ok(), false, "a dropped connection clears it");
  r.connect(30_000);
  assert.equal(ok(), true, "at rest again");
  s.wire.incarnation = fill(8, 16);
  r.give([s.wire.served()], 40);
  assert.equal(ok(), false, "a rewind clears it, until the pass reaches rest");
  r.give(s.wire.read(0), 41);
  assert.equal(ok(), true);
  r.give([{ type: "refused", reason: 3 }], 42);
  assert.equal(ok(), false, "refused");
});

test("person profile 3.1: no Save while the first copy of a `person` item of the space waits for its key, whenever it was placed; other kinds and later copies do not wait", () => {
  const { s, r, other } = sectionsRig();
  const save = () => r.link.setProfile({ name: "Ada" }, 12);
  // Placed before the profile that can be read, and unopened: a second profile is not enough.
  const next = lateGap(s, (late) => {
    s.wire.put(4, personIn(s, late, other, personContent("Old"), 1));
    s.wire.put(4, treeIn(s, late, other, treeOf([[SECTION(1), "Hidden", []]]), 3)); // another kind, unopened: it does not count
    s.wire.put(4, nameIn(s, s.channel, late, "device", encodeName("device", "Mac"), 4)); // so is this
  });
  s.wire.put(4, personIn(s, next, other, personContent("New"), 2));
  const fx = r.connect();
  assert.equal(save(), "not-ready", "behind");
  assert.deepEqual(lastWrite(fx), {
    current: false,
    behind: true,
    base: true,
    pending: null,
  });
  r.drop(13);
  const again = [...r.holdRecovery(13), ...r.connect(60_000)];
  assert.deepEqual(lastWrite(again), {
    current: true,
    behind: false,
    base: true,
    pending: null,
  });
  assert.equal(typeof save(), "object", "the key came: current");
});

test("person profile 3.1: a `person` item whose body fails under a key the device holds takes no part, does not hold the Save and is not waited for", () => {
  const { s, r, home, other } = sectionsRig();
  const wrong = { id: home.id, key: platform.random(32) };
  s.wire.put(4, personIn(s, wrong, other, personContent("Gone"), 1));
  s.wire.put(4, personIn(s, home, other, personContent("Theirs"), 2));
  const fx = r.connect();
  assert.deepEqual(personShown(fx), ["Theirs", null], "the profile placed after it stands");
  assert.deepEqual(
    lastWrite(fx),
    { current: true, behind: false, base: true, pending: null },
    "current: it holds nothing",
  );
  assert.equal(typeof r.link.setProfile({ name: "Ada" }, 12), "object");
});

test("person profile 4.1: the profile-write effect tells current, behind, base and the pending entry when any differs, and nothing when none does", () => {
  const { s, r, home, other } = sectionsRig();
  const first = r.connect();
  assert.deepEqual(
    writesOf(first),
    [
      { current: false, behind: false, base: false, pending: null },
      { current: true, behind: false, base: false, pending: null },
    ],
    "told at the link's first view, then at the first rest: no profile yet",
  );
  const theirs = pushTree(s, r, personIn(s, home, other, personContent("Theirs", JPEG64), 1), 12);
  assert.deepEqual(lastWrite(theirs), {
    current: true,
    behind: false,
    base: true,
    pending: null,
  });
  const quiet = pushTree(s, r, treeIn(s, home, other, treeOf([[SECTION(1), "T", []]]), 2), 13);
  assert.deepEqual(writesOf(quiet), [], "a message that changes nothing tells nothing");
  const mine = savedBy(r, { name: "Mine" }, 14);
  assert.deepEqual(
    lastWrite(mine.effects)?.pending,
    { name: "Mine", icon: JPEG64 },
    "the picture carried",
  );
  assert.equal(writesOf(mine.effects).length, 1, "one effect for the call");
  const dropped = r.drop(20);
  assert.deepEqual(
    lastWrite(dropped),
    {
      current: false,
      behind: false,
      base: true,
      pending: { name: "Mine", icon: JPEG64 },
    },
    "a drop clears current alone",
  );
});

test("person profile 4.1: a stored entry is told once after a load, a setup name only while no profile stands, and base counts a pending setup name", () => {
  const { s, r, home, other } = sectionsRig({ typedName: "Ada", ownName: "Mac one" });
  r.hold(true);
  r.connect();
  r.hold(false);
  const stored = r.outWrites.at(-1) as AppOutbox;
  assert.equal(
    stored.names?.filter((n) => n.row === "person").length,
    1,
    "the setup name is stored",
  );
  const load = rig(s, { outbox: stored }, s.alice.first);
  const loaded = load.connect();
  assert.deepEqual(
    writesOf(loaded).at(0),
    {
      current: false,
      behind: false,
      base: true,
      pending: { name: "Ada", icon: null },
    },
    "told at the load, before any read: base counts the setup name",
  );
  // A profile placed by another device stands: the setup name is no longer shown as pending.
  const placed = pushTree(s, load, personIn(s, home, other, personContent("Elsewhere"), 1), 20);
  assert.deepEqual(lastWrite(placed)?.pending, null);
  assert.equal(lastWrite(placed)?.base, true);
});

test("person profile 4.1: a new link with nothing pending tells profile-write once at its first view, and nothing at the next view with no change", () => {
  const { r } = sectionsRig();
  const first = r.settle(r.link.start(0), 0);
  assert.deepEqual(
    writesOf(first),
    [{ current: false, behind: false, base: false, pending: null }],
    "told once after the link is made, before any read",
  );
  assert.deepEqual(writesOf(r.settle(r.link.tick(1), 1)), [], "the next view changes nothing");
});

test("person profile 3: a Save goes over the profile the device shows: the standing one, or the entry it replaces; a signed entry stays beside the next", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  pushTree(s, r, personIn(s, home, other, personContent("Theirs", JPEG64), 1), 11);
  r.hold(true);
  const e1 = r.link.setProfile({ name: "One" }, 12);
  assert.ok(typeof e1 === "object");
  r.settle(e1.effects, 12); // stored, not built: its write is held
  const e2 = r.link.setProfile({ icon: PNG64 }, 13);
  assert.ok(typeof e2 === "object");
  r.settle(e2.effects, 13);
  r.answer(true, 13); // E1's write is answered, E2's follows
  const [only2] = pendingProfiles(r);
  assert.equal(pendingProfiles(r).length, 1, "E1 is replaced");
  assert.deepEqual(
    [only2?.name, only2?.icon],
    ["One", PNG64],
    "E2 carries E1's name and its own picture",
  );
  r.hold(false);
  r.answer(true, 14);
  // E2's item is built now: it is signed, so a third Save stays beside it.
  const e3 = savedBy(r, { name: "Three" }, 15);
  const [a, b] = pendingProfiles(r);
  assert.deepEqual([a?.entry, b?.entry], [e2.name, e3.name], "both pending, in the order made");
  assert.deepEqual([b?.name, b?.icon], ["Three", PNG64]);
});

test("person profile 3: a Save while the setup name is pending replaces it and keeps its name; a picture alone keeps that name", () => {
  const { r } = spaceRig({ typedName: "Ada" });
  r.hold(true);
  r.connect();
  const pic = r.link.setProfile({ icon: PNG64 }, 10);
  assert.ok(typeof pic === "object", "base is true, so a picture alone goes");
  r.settle(pic.effects, 10);
  r.answer(true, 10); // the setup name's write is answered, the Save's follows
  const [one] = pendingProfiles(r);
  assert.equal(pendingProfiles(r).length, 1, "the setup entry is replaced");
  assert.deepEqual([one?.setup, one?.icon], [false, PNG64]);
  assert.equal(one?.name, "Ada", "it carries the setup name");
});

test("person profile 3: a Save over a pending setup name, after a rename was read, goes over the rename and stands", () => {
  const { s, r, home, other } = sectionsRig({ typedName: "Ada" });
  r.hold(true);
  r.connect();
  r.hold(false);
  const stored = r.outWrites.at(-1) as AppOutbox;
  // Another app's rename is placed first; this device reads it, then saves a picture.
  s.wire.put(4, personIn(s, home, other, personContent("Renamed"), 1));
  const t = rig(s, { outbox: { ...stored, channels: [] }, typedName: "Ada" }, s.alice.first);
  t.connect();
  const saved = savedBy(t, { icon: PNG64 }, 20);
  const [mine] = pendingProfiles(t);
  assert.deepEqual([mine?.entry, mine?.name, mine?.icon], [saved.name, "Renamed", PNG64]);
});

test("person profile 3: a rename keeps the picture and a field this version does not know, `__proto__` too", () => {
  const { s, r, home, other } = sectionsRig();
  const content = `{"name":"Theirs","icon":"${Buffer.from(PNG64).toString("base64")}","later":{"a":[1]},"__proto__":{"x":1}}`;
  s.wire.put(4, personIn(s, home, other, content, 1));
  r.connect();
  savedBy(r, { name: "Renamed" }, 12);
  const [mine] = pendingProfiles(r);
  assert.deepEqual([mine?.name, mine?.icon], ["Renamed", PNG64]);
  assert.deepEqual(Object.keys(mine ?? {}), [
    "entry",
    "setup",
    "name",
    "icon",
    "later",
    "__proto__",
  ]);
});

test("person profile 3.2: a Save placed after another device's profile stands, though it was made before that one was read", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const mine = savedBy(r, { name: "Mine" }, 11);
  const theirs = pushTree(s, r, personIn(s, home, other, personContent("Theirs"), 1), 12); // placed before ours
  assert.equal(personShown(theirs)?.[0], "Theirs", "the names effect tells the profile read");
  assert.equal(lastWrite(mine.effects)?.pending?.name, "Mine", "and the pane the pending one");
  assert.deepEqual(writesOf(theirs), [], "the entry shown is the same: nothing to tell");
  const placed = drive(s, r, mine.effects, 13);
  assert.equal(personShown(placed)?.[0], "Mine", "placed last");
  assert.deepEqual(pendingProfiles(r), []);
});

test("person profile 3.2: of two profiles in the space the one placed last stands, an own one of an earlier run included, and another device's placed after a Save", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, personIn(s, home, other, personContent("Theirs"), 1));
  s.wire.put(4, personIn(s, home, s.alice.first, personContent("Later"), 2));
  assert.equal(personShown(r.connect())?.[0], "Later");
  const mine = savedBy(r, { name: "Mine" }, 11);
  drive(s, r, mine.effects, 12);
  const after = pushTree(s, r, personIn(s, home, other, personContent("After"), 3), 30);
  assert.equal(personShown(after)?.[0], "After");
});

test("person profile 3.2: Saves queued before another device's profile is read are not dropped: the last of them stands", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const e1 = savedBy(r, { name: "A" }, 11);
  const e2 = savedBy(r, { name: "B" }, 12); // its item waits behind E1's
  pushTree(s, r, personIn(s, home, other, personContent("Theirs"), 1), 13);
  drive(s, r, [...e1.effects, ...e2.effects], 14);
  assert.deepEqual(storedNames(r), [], "both read back: nothing pending");
  const fresh = rig(s, {}, s.alice.first);
  assert.equal(personShown(fresh.connect())?.[0], "B");
});

test("person profile 3.2: a stored entry is sent after a restart though another device's profile was placed meanwhile, and stands", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  savedBy(r, { name: "A" }, 11);
  const stored = r.outWrites.at(-1) as AppOutbox;
  s.wire.put(4, personIn(s, home, other, personContent("Theirs"), 1));
  const t = rig(s, { outbox: { ...stored, channels: [] } }, s.alice.first);
  drive(s, t, t.connect(), 20);
  assert.deepEqual(storedNames(t), [], "sent and read back");
  const fresh = rig(s, {}, s.alice.first);
  assert.equal(personShown(fresh.connect())?.[0], "A");
});

test("person profile 3.2: entries go out in the order they were made, across a reconnection", () => {
  const { s, r } = sectionsRig();
  r.connect();
  const e1 = savedBy(r, { name: "A" }, 11); // signed and in flight
  const e2 = savedBy(r, { name: "B" }, 12);
  const names = (fx: AppEffect[]) =>
    only(fx, "submit").flatMap((f) => {
      const m = decodeMessage(f.signed);
      return m.ok && rowOf(m.value.header) === "person" ? [toHex(m.value.header.name)] : [];
    });
  assert.deepEqual(names(e1.effects), [toHex(e1.name)]);
  assert.deepEqual(names(e2.effects), [], "E2 waits behind E1's answer");
  r.drop(13);
  const again = r.connect(2000);
  assert.deepEqual(names(again), [toHex(e1.name)], "after a drop E1 goes first again");
  assert.deepEqual(
    pendingProfiles(r).map((p) => p.entry),
    [e1.name, e2.name],
  );
  const all = drive(s, r, again, 2010);
  assert.deepEqual(names(all), [toHex(e1.name), toHex(e2.name)], "E2 follows E1, both stand");
  assert.deepEqual(pendingProfiles(r), []);
  assert.equal(personShown(all)?.[0], "B");
});

test("person profile 3.2: after a Save the relay refused, the next one goes at once and stands", () => {
  const { s, r } = sectionsRig();
  r.connect();
  const e1 = savedBy(r, { name: "A" }, 11);
  r.give(results(e1.effects, 1), 12);
  assert.deepEqual(pendingProfiles(r), [], "not saved");
  const e2 = savedBy(r, { name: "B" }, 13);
  const fx = drive(s, r, e2.effects, 20);
  assert.equal(personShown(fx)?.[0], "B");
  assert.deepEqual(pendingProfiles(r), []);
});

test("person profile 4.1: after a new incarnation whose sequence holds no profile, the app tells no name and no picture at the next rest, and not before", () => {
  const { s, r, other } = sectionsRig();
  lateGap(s, (late) => s.wire.put(4, personIn(s, late, other, personContent("Theirs", PNG64), 1)));
  assert.ok(r.link.holdRecovery(recoveryOf(s), 0).ok);
  assert.deepEqual(personShown(r.connect()), ["Theirs", PNG64]);
  platform.deleteKey(receivingOf(s.alice.recovery)); // no longer there to open with: the key is gone
  s.wire.incarnation = fill(9, 16);
  const none = r.give([s.wire.served(), ...s.wire.read(0)], 30);
  assert.deepEqual(
    fxOf(none, "names").flatMap((e) => e.names.filter((n) => n.row === "person")),
    [{ row: "person", target: s.alice.id, name: null, icon: null }],
    "no name and no picture, told once, at the rest",
  );
  assert.deepEqual(
    writesOf(none).map((e) => [e.current, e.behind]),
    [
      [false, false],
      [false, true],
    ],
    "the pass: current off, and behind at its rest",
  );
});

test("person profile 4.1: a picture change is told with the name, and the same profile read again after a rewind tells nothing", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, personIn(s, home, other, personContent("Ada", JPEG64), 1));
  assert.deepEqual(personShown(r.connect()), ["Ada", JPEG64]);
  s.wire.incarnation = fill(8, 16);
  assert.equal(
    personShown(r.give([s.wire.served(), ...s.wire.read(0)], 20)),
    undefined,
    "a rewind that reads the same profile tells nothing",
  );
  const over = personContent("Ada", PNG64);
  assert.deepEqual(
    personShown(pushTree(s, r, personIn(s, home, other, over, 2), 30)),
    ["Ada", PNG64],
    "the picture alone changed",
  );
  const same = personContent("Ada", PNG64);
  assert.equal(
    personShown(pushTree(s, r, personIn(s, home, other, same, 3), 31)),
    undefined,
    "the same name and picture tell nothing",
  );
});

test("person profile 3.2: a later copy of a message with another body never shows", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, personIn(s, home, other, personContent("Early"), 1));
  const copy = sentBy(
    other,
    sealMessage(
      platform,
      home.key,
      {
        channel: s.channel,
        counter: 9,
        epoch: home.id,
        sender: other.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("person"),
        name: fill(141, 16), // the first message's name
      },
      { files: [], content: personContent("Late") },
    ),
  );
  s.wire.put(4, copy);
  assert.equal(personShown(r.connect())?.[0], "Early");
});

test("names 4.2, person profile 3.2: a setup name already on its way that is placed after a rename stands, as the last one (messages design 4)", () => {
  const { s, r, home, other } = sectionsRig({ typedName: "Ada" });
  r.hold(true);
  r.connect();
  const [setup] = pendingProfiles(r);
  assert.deepEqual([setup?.setup, setup?.name, setup?.icon], [true, "Ada", null]);
  const stored = r.outWrites.at(-1) as AppOutbox;
  const content = `{"name":"Ada","icon":null}`;
  assert.equal(stored.names?.find((n) => n.row === "person")?.content, content);
  // Another app's rename is placed first, with the setup name's message after it.
  const t = rig(s, {}, s.alice.first);
  s.wire.put(4, personIn(s, home, other, personContent("Renamed"), 1));
  assert.equal(personShown(t.connect())?.[0], "Renamed");
  const late = sentBy(
    s.alice.first,
    sealMessage(
      platform,
      home.key,
      {
        channel: s.channel,
        counter: 5,
        epoch: home.id,
        sender: s.alice.first.id,
        run: fill(4, 16),
        incarnation: s.wire.incarnation,
        time: 1_700_000_000_000,
        ...head("person"),
        name: setup?.entry ?? fill(1, 16),
      },
      { files: [], content },
    ),
  );
  const from = s.wire.items.length;
  s.wire.put(4, late);
  assert.equal(personShown(t.give(s.wire.push(from), 20))?.[0], "Ada");
});

test("person profile 3: setName refuses `person`, with or without the old setup option; the profile is setProfile's and the setup name is pushed at rest", () => {
  const { r } = spaceRig();
  r.connect();
  const refuse = (text: string, options?: object) =>
    (r.link.setName as (...a: unknown[]) => unknown)(15, undefined, text, 10, options);
  assert.equal(refuse("Ada"), "bad-input", "a rename is setProfile's");
  assert.equal(refuse("Ada", { setup: true }), "bad-input", "no setup option opens it");
  assert.equal(refuse("Ada", { setup: false }), "bad-input");
  assert.deepEqual(storedNames(r), [], "nothing is stored");
});

test("person profile 2.3: a pending `person` stored with its old name-only content is dropped at load, and one that reads is kept", () => {
  const { s, r } = spaceRig();
  r.connect();
  const mine = savedBy(r, { name: "Ada" }, 10);
  const stored = r.outWrites.at(-1) as AppOutbox;
  const [kept] = stored.names ?? [];
  assert.ok(kept);
  const old = { ...kept, name: fill(70, 16), content: JSON.stringify({ name: "Old" }) };
  const t = rig(s, { outbox: { ...stored, channels: [], names: [old, kept] } }, s.alice.first);
  const sent = drive(s, t, t.connect(), 11);
  const names = only(sent, "submit").flatMap((f) => {
    const m = decodeMessage(f.signed);
    return m.ok && rowOf(m.value.header) === "person" ? [toHex(m.value.header.name)] : [];
  });
  assert.deepEqual(names, [toHex(mine.name)], "only the entry that reads goes out");
});

test("person profile 3: a Save replaces every entry with no signed item by one, carrying the last one's fields", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  pushTree(s, r, personIn(s, home, other, personContent("Theirs"), 1), 10);
  savedBy(r, { name: "A" }, 11); // in flight and signed
  savedBy(r, { name: "B" }, 11);
  savedBy(r, { icon: PNG64 }, 13);
  assert.deepEqual(
    pendingProfiles(r).map((p) => [p.name, p.icon]),
    [
      ["A", null],
      ["B", PNG64],
    ],
    "B's entry is replaced",
  );
});

test("paged-history design 4.8: a rewind's pass that reads an older usage before the newer one tells no value older than the one shown", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(10), 1));
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(20), 2));
  const r = rig(s);
  assert.equal(usages(r.connect()).at(-1), 20, "20 is shown");
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  // The pass reads the older usage in one give and the newer in a later one.
  const older = s.wire.items.length - 1;
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(30), 3)); // written meanwhile
  const first = r.connect(60_000, 0, (frames) =>
    frames.filter((f) => f.type !== "head" && (f.type !== "item" || f.position < older)),
  );
  const inc = first.find((e) => e.do === "deliver" && e.out.do === "incarnation");
  assert.ok(inc?.do === "deliver" && inc.out.do === "incarnation" && inc.out.changed);
  const second = r.give(s.wire.push(older), 60_001);
  assert.deepEqual(
    [...usages(first), ...usages(second)],
    [30],
    "the older values are not told on the way, the value the pass ends on is, once",
  );
});

test("design 4.2: after a rewind whose pass can no longer open a shown profile or usage, each is told as none at the rest", () => {
  const s = scene({ space: true });
  lateGap(s, (late) => {
    s.wire.put(4, botItem(s, s.channel, late, "usage", usageAt(10), 1));
    const profile = encodeProfile({ name: "mini" });
    s.wire.put(4, botItem(s, s.channel, late, "profile", profile, 2));
  });
  const r = rig(s, {}, s.alice.first);
  assert.ok(r.link.holdRecovery(recoveryOf(s), 0).ok);
  const told = r.connect();
  assert.deepEqual(usages(told), [10]);
  assert.equal(told.filter((e) => e.do === "profile").length, 1);
  platform.deleteKey(receivingOf(s.alice.recovery)); // no longer there to open with: the key is gone
  s.wire.incarnation = fill(9, 16);
  const after = r.give([s.wire.served(), ...s.wire.read(0)], 30);
  assert.deepEqual(usages(after), [null]);
  assert.deepEqual(
    after.flatMap((e) => (e.do === "profile" ? [e.profile] : [])),
    [null],
  );
});

// Paged history U3, fix round 1, row 1: a message the screens held that the relay erased after a deletion, then a relay restart (the new pass
// reads its tombstone, so there is no stub to ask again): the link reaches `loaded` and the outbox still sends.
test("paged history U3 row 1: a relay restart after a deletion erased a held message leaves the outbox able to send", () => {
  const { s, app, r } = deleting();
  const from = s.wire.items.length;
  const target = s.wire.items.findIndex((i) => {
    if (i.kind !== 4) return false;
    const m = decodeMessage(i.signed);
    return m.ok && bytesEqual(m.value.header.name, fill(23, 16));
  });
  putDeletion(s, 60, [refOf(app, 23)]);
  r.give(s.wire.push(from), 40);
  r.drop(41);
  s.wire.incarnation = fill(8, 16);
  const erased = (frames: Frame[]): Frame[] =>
    frames.map((f) => {
      if (f.type !== "item" || f.position !== target || f.kind !== 4) return f;
      const m = decodeMessage(f.signed);
      assert.ok(m.ok);
      const h = m.value.header;
      return {
        type: "item",
        position: f.position,
        kind: 5,
        tombstone: {
          id: signedId(platform, f.signed),
          kind: 4,
          channel: s.channel,
          header: { sender: h.sender, name: h.name, re: h.re, thread: h.thread },
        },
      };
    });
  r.connect(60_000, 0, erased);
  assert.equal(r.link.loaded, true, "the start set is answered");
  const sent = post(r, s.channel, draftTo(s, "after"), 61_000);
  const later = r.settle(r.link.tick(70_000), 70_000);
  assert.equal(
    only([...sent.effects, ...later], "submit").length,
    1,
    "the message the owner sends after the restart goes out",
  );
});

test("bot lights: the app's link asks which bots are connected at its first rest, again with a probe after a network change, and tells each set the relay sends as a view", () => {
  const s = scene();
  s.epoch();
  const r = rig(s);
  const connected = r.connect(0);
  assert.equal(only(connected, "watch").length, 1, "one watch, at the first rest");
  assert.deepEqual(
    only(r.link.networkUp(5), "watch"),
    [{ type: "watch" }],
    "and again with the probe that follows a network change",
  );
  const bots = [fill(0x31), fill(0x32)];
  const told = r.give([{ type: "present", bots }], 6);
  assert.deepEqual(
    told.filter((e) => e.do === "deliver"),
    [{ do: "deliver", out: { do: "present", bots } }],
  );
});

// What the app link keeps in order, and over a rewind (issue 703): each test holds one line that moving the code could reorder or drop.

test("ORDER accepted: what the relay accepted stays `sent` while another incarnation is read", () => {
  const s = scene();
  s.epoch();
  talk(s, s.epoch())(s.alice.first, 21, { ...head("prompt"), to: s.bot.id });
  const r = appRig(s);
  r.connect();
  const a = post(r, s.channel, draftTo(s, "a"));
  const said = [
    fxOf(r.give(results(a.effects, 0), 11), "outbox")
      .at(-1)
      ?.items.map((i) => i.state),
  ];
  s.wire.incarnation = fill(8, 16);
  r.answering(false);
  r.give([s.wire.served(), ...r.stubs(s.wire.read(0))], 12);
  assert.equal(r.link.loaded, false, "control: the start set is not answered");
  const b = post(r, s.channel, draftTo(s, "b"), 13);
  said.push(
    fxOf(b.effects, "outbox")
      .at(-1)
      ?.items.map((i) => i.state),
  );
  assert.deepEqual(said, [["sent"], ["sent", "waiting"]]);
});

test("ORDER storing: a rest's write that fails is not asked again before the next rest", () => {
  const { s, app, r } = deleting();
  r.hold(false);
  post(r, s.channel, {
    ...head("prompt"),
    to: s.bot.id,
    thread: refOf(app, 23),
    content: JSON.stringify({ text: "more" }),
  });
  let asked = 0;
  r.failWrites(() => ++asked > 0);
  const from = s.wire.items.length;
  putDeletion(s, 60, [refOf(app, 23)]);
  r.chunk(s.wire.push(from), 40);
  assert.equal(asked, 1);
});

test("ORDER age: no age ends an epoch, across a rewind", () => {
  const s = scene();
  s.epoch();
  const r = rig(s);
  assert.equal(epochSubmits(r.connect()).length, 0);
  r.drop(1);
  s.wire.incarnation = fill(8, 16);
  assert.equal(epochSubmits(r.connect(20 * DAY)).length, 0);
  r.drop(20 * DAY + 1);
  assert.equal(epochSubmits(r.connect(400 * DAY)).length, 0);
});

test("ORDER spaceAsked: a space answered 2 is made again under another incarnation that lacks it", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  const fx = r.connect();
  assert.equal(entryZeros(fx).length, 1);
  r.give(results(fx, 2), 5);
  r.drop(6);
  assert.equal(entryZeros(r.connect(2000)).length, 0, "not again in this incarnation");
  r.drop(2001);
  s.wire.incarnation = fill(8, 16);
  assert.equal(entryZeros(r.connect(60_000)).length, 1);
});

test("ORDER swept: a sweep the relay refused is not asked again after a rewind", () => {
  const gone = fill(70, 16);
  const { s, app, say, r } = deleting(gone);
  const kinds6 = (fx: AppEffect[]) => only(fx, "submit").filter((f) => f.kind === 6);
  const from = s.wire.items.length;
  say(app, 24, { ...head("prompt"), to: s.bot.id, thread: { device: s.bot.id, name: gone } });
  putDeletion(s, 60, [refOf(app, 23)]);
  const fx = r.give(s.wire.push(from), 40);
  assert.equal(kinds6(fx).length, 1, "control: a sweep is sent");
  r.give(results(fx, 2), 41);
  r.drop(42);
  s.wire.incarnation = fill(8, 16);
  assert.equal(kinds6(r.connect(60_000)).length, 0);
});

test("ORDER told: a profile, a usage and a name of one chunk are told in this order", () => {
  const s = scene({ space: true });
  const home = s.epoch();
  const r = rig(s);
  r.connect();
  const from = s.wire.items.length;
  s.wire.put(4, nameIn(s, s.channel, home, "device", encodeName("device", "Mac one"), 3));
  s.wire.put(4, botItem(s, s.channel, home, "usage", usageAt(10), 1));
  s.wire.put(4, profileIn(s, s.channel, home, "mini", 2));
  const fx = r.chunk(s.wire.push(from), 5);
  assert.deepEqual(
    fx.map((e) => e.do).filter((d) => ["profile", "usage", "names"].includes(d)),
    ["profile", "usage", "names"],
  );
});

test("ORDER starting: an epoch start unanswered under the old incarnation does not hold back the new one's", () => {
  const s = scene();
  const r = rig(s);
  assert.equal(epochSubmits(r.connect()).length, 1, "control: a start is sent, and not answered");
  s.wire.incarnation = fill(8, 16);
  // On the same connection: a connection that ends answers its requests itself.
  const again = r.give([s.wire.served(), ...r.stubs(s.wire.read(0))], 10);
  assert.equal(epochSubmits(again).length, 1);
});

test("ORDER spare: a spare's items leave at the rest with its outbox not told again", () => {
  const { spare, r } = spared();
  const fx = r.connect();
  assert.deepEqual(itemsOf(r.outWrites.at(-1), spare.id), [], "control: they leave");
  assert.deepEqual(
    fxOf(fx, "outbox")
      .filter((o) => bytesEqual(o.channel, spare.id))
      .map((o) => o.items.length),
    [1],
    "the start's telling alone",
  );
});

test("ORDER reput: a message put again after a 7 asks for no write", () => {
  const s = scene();
  s.epoch();
  const r = appRig(s);
  r.connect();
  const sent = sentWithFiles(r, s);
  const writes = r.outWrites.length;
  const missing = r.give(results(sent.effects, 7), 13);
  assert.equal(putsOf(missing).length, 1, "control: put again");
  assert.equal(r.outWrites.length, writes);
});

test("ORDER named: entry 0 of the space goes once the write that holds the device's name is answered", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, { ownName: "Mac one" }, s.alice.first);
  r.hold(true);
  r.connect();
  assert.ok(r.outWrites.at(-1)?.space, "control: the space's creation is written first");
  const named = r.answer(true, 1);
  assert.deepEqual(
    r.outWrites.at(-1)?.names?.map((n) => n.row),
    ["device"],
    "control: the name's write is not answered",
  );
  assert.deepEqual(entryZeros(named), []);
  assert.equal(entryZeros(r.answer(true, 2)).length, 1);
});

test("ORDER space: at one rest the channel being created is sent before the space", () => {
  const s = scene();
  s.epoch();
  const r = rig(s, {}, s.alice.first);
  assert.equal(entryZeros(r.connect()).length, 1, "control: the space is sent, and not answered");
  create(r, s);
  r.drop(11);
  const home = spaceNonce(platform, s.alice.id);
  assert.deepEqual(
    entryZeros(r.connect(2000)).map((e) => (bytesEqual(e.nonce, home) ? "space" : "channel")),
    ["channel", "space"],
  );
});

// The notification toggles every device shares (push design 6), told beside the sections.
test("notify: the effect tells the toggles the arrangement holds, none while it holds none, and this device's change at once", () => {
  const { r } = sectionsRig();
  assert.equal(r.link.arrange({ type: "notify", done: false }, 5), "not-ready");
  const first = r.connect();
  assert.equal(lastArrangement(first)?.notify, undefined);
  const work = queuedBy(r, NEW("Work"));
  assert.ok(lastArrangement(work.effects) && !("notify" in lastArrangement(work.effects)!));
  const off = queuedBy(r, { type: "notify", done: false, on: false });
  assert.deepEqual(lastArrangement(off.effects)?.notify, { on: false, done: false });
  assert.deepEqual(pendingTrees(r).at(-1)?.tree?.notify, { on: false, done: false });
  const on = queuedBy(r, { type: "notify", on: true });
  assert.deepEqual(lastArrangement(on.effects)?.notify, { on: true, done: false });
});

test("notify: what another device wrote is told when nothing of this device's is on its way, else this device's own", () => {
  const { s, r, home, other } = sectionsRig();
  const theirs = (notify: object, n: number) => treeIn(s, home, other, treeOf([], { notify }), n);
  s.wire.put(4, theirs({ done: false }, 1));
  assert.deepEqual(lastArrangement(r.connect())?.notify, { done: false });
  r.drop(13);
  s.wire.put(4, theirs({ waiting: false }, 2));
  assert.deepEqual(arrangementsOf(r.connect(60_000)).at(-1)?.notify, { waiting: false });
  queuedBy(r, NEW("Work"), 60_010);
  r.drop(60_011);
  s.wire.put(4, theirs({ checks: false }, 3));
  const again = arrangementsOf(r.connect(120_000)).at(-1);
  assert.deepEqual(again?.notify, { waiting: false }, "the pending tree, made before the other's");
});

// The write a Mac makes by itself of what it holds off (push design 6): it fills what the link's tree lacks, and no person sees it.
const OFF: Act = { type: "notify", done: false, onlyAbsent: true };
const noted = (done: boolean) => treeOf([], { notify: { done } });

test("notify: a write for the absent alone leaves what the link's tree holds, and then stores nothing", () => {
  const { s, r, home, other } = sectionsRig();
  s.wire.put(4, treeIn(s, home, other, noted(true), 1)); // a Yes chosen on another Mac, which the page had not heard
  r.connect();
  assert.equal(r.link.arrange(OFF, 11), "nothing");
  const both = queuedBy(r, { type: "notify", done: false, waiting: false, onlyAbsent: true }, 12);
  assert.deepEqual(lastArrangement(both.effects)?.notify, { waiting: false, done: true });
});

// A Mac writes by itself what it holds off and the tree lacks. Its write is a whole tree like any other: placed after another
// device's, it replaces it (messages design 4 and its case 12).
test("notify: a write for the absent alone placed after another device's tree replaces it; one placed before does not", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  const own = queuedBy(r, OFF, 11);
  pushTree(s, r, treeIn(s, home, other, noted(true), 1), 12); // placed before the own write
  drive(s, r, own.effects, 13);
  assert.deepEqual(storedNames(r), [], "read back, never dropped");
  const fresh = rig(s, {}, s.alice.first);
  assert.deepEqual(lastArrangement(fresh.connect())?.notify, { done: false });
  pushTree(s, r, treeIn(s, home, other, noted(true), 2), 14); // placed after it
  assert.deepEqual(lastArrangement(rig(s, {}, s.alice.first).connect())?.notify, { done: true });
});

test("notify: a change made while this device's own write is on its way is made over it, whatever was placed meanwhile", () => {
  const { s, r, home, other } = sectionsRig();
  r.connect();
  queuedBy(r, OFF, 11);
  pushTree(s, r, treeIn(s, home, other, noted(true), 1), 12);
  const chosen = queuedBy(r, { type: "notify", waiting: false }, 13);
  assert.deepEqual(lastArrangement(chosen.effects)?.notify, { waiting: false, done: false });
});

// Messages design 10: what a held deletion covers is neither sent nor shown, so a refusal of it says nothing by itself.
test("a message the relay refuses while a held deletion covers it is told only if that deletion is refused too", () => {
  for (const code of [0, 1] as const) {
    const { s, app, r } = deleting();
    const sent = post(
      r,
      s.channel,
      { ...head("prompt"), to: s.bot.id, ...threadOfRoot(app, 23) },
      12,
    );
    deleted(r, s, [refOf(app, 23)], 13);
    const refusal = r.give(results(sent.effects, 1), 14);
    const told = (fx: AppEffect[]) =>
      refusedOf(fx).filter((i) => bytesEqual(i.name, sent.name)).length;
    assert.equal(told(refusal), 0);
    const answered = r.give(results(refusal, code), 15);
    assert.equal(told(answered), code, `the deletion answered ${code}`);
  }
});

test("a rename the relay refuses while a held channel deletion covers it says nothing", () => {
  const { s, r } = deleting();
  const set = r.link.setName("channel-name", s.channel, "new-name", 12);
  assert.ok(typeof set === "object");
  const sent = r.settle(set.effects, 12);
  const gone = r.link.deleteChannel(s.channel, 13);
  assert.ok(typeof gone === "object");
  r.settle(gone.effects, 13);
  assert.deepEqual(refusedOf(r.give(results(sent, 1), 14)), []);
});

test("a get answered under a held deletion is asked again when the deletion is refused before the get ends", () => {
  const s = scene();
  const epoch = s.epoch();
  const say = talk(s, epoch);
  const app = s.alice.first;
  say(app, 21);
  const at = s.wire.items.length - 1;
  say(app, 22);
  const first = appRig(s);
  first.connect();
  const stored = outboxes(deleted(first, s, [refOf(app, 21)]).effects).at(-1) as AppOutbox;
  const r = appRig(s, { outbox: stored });
  r.answering(false);
  const served = r.serve(r.connect());
  const page = r.link.page(s.channel, 10);
  assert.ok(typeof page === "object", String(page));
  const [get] = getsOf(r.settle(page.effects, 10));
  assert.ok(get);
  assert.ok(get.positions.some((p) => p.position === at));
  const gots = get.positions.map((p) => s.wire.got(get.request, p.position));
  const all = [...served, ...r.serve(r.give(gots, 11))];
  all.push(...r.serve(r.give(results(served, 1), 12)));
  all.push(...r.serve(r.give([{ type: "result", request: get.request, code: 0 }], 13)));
  const shown = messages(all).filter((m) => bytesEqual(m.channel, s.channel));
  assert.ok(shown.some((m) => m.name[0] === 21));
});
