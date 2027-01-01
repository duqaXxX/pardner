/**
 * The check of a received message (design 6.4, security design 5.6) on real bytes and signatures.
 * A test named after one of the model's ends with ` [model]`; the others hold a sentence of 5.6 or
 * a row of the table of 6.4.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkDeviceEntry,
  type DeviceKeys,
  encodeDeviceEntry,
  generationOf,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import type { LoggedEpoch } from "../../src/protocol/epochs.ts";
import { recoveryKeyId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import {
  encodeMessage,
  type MessageHeader,
  messageChecker,
  refusedAsOwn,
  relayChecker,
  sealMessage,
} from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { type Row, type RowName, TABLE } from "../../src/protocol/table.ts";
import { runVectors } from "../../src/protocol/vectors.ts";
import { platform } from "../relay/support.ts";
import { genesisLog, keyed, person } from "../relay/world.ts";
import { makeProof } from "./proof.ts";

const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
const epochKey = fill(7);
const empty = { files: [], content: "{}" };
const base: Omit<MessageHeader, "blobs"> = {
  channel: fill(1),
  counter: 1,
  epoch: fill(2),
  sender: fill(3),
  run: fill(4, 16),
  incarnation: fill(5, 16),
  time: 1_700_000_000_000,
  ...head("text"),
  name: fill(6, 16),
};
const header = (over: Partial<MessageHeader> = {}): MessageHeader => ({
  ...base,
  blobs: [],
  ...over,
});

const hexOf = (b: Bytes) => Buffer.from(b).toString("hex");
/** The platform's name of each signing key made here, by the key in hex: whoever holds a key can prove it. */
const holders = new Map<string, string>();
/** The proof of possession of `device` for `person`, signed with the device's own key (design 6.1). */
function proofOf(person: Bytes, device: DeviceKeys) {
  const name = holders.get(hexOf(device.signing));
  assert.ok(
    name,
    "a device named in a log of this test is made by `device()`, so that its key is held",
  );
  return makeProof(platform, name, person, device);
}
/** A device whose log names it (and, for `kind` "bot", as a bot), with its keys held by the platform. */
function device(kind: "app" | "bot" = "app", recovery = keyed()) {
  const k = keyed(kind);
  const owner = person(k, recovery);
  holders.set(hexOf(k.keys.signing), k.sign);
  return {
    id: k.id,
    keys: k.device,
    sign: k.sign,
    messageSign: k.messageSign,
    owner,
    log: genesisLog(owner),
  };
}
type Device = ReturnType<typeof device>;

/**
 * Extends `of`'s log with an entry its device signs; the check must pass. An add carries the proof of
 * the device it names, made with that device's own key: here its holder is a party to the entry, as
 * a stolen key or a copied key file would be.
 */
function step(of: Device, body: Record<string, unknown>) {
  const made =
    body.kind === "add"
      ? { ...body, proof: proofOf(of.owner.id, body.device as DeviceKeys) }
      : body;
  const entry = of.owner.entry(of.log, made);
  const verdict = checkDeviceEntry(platform, of.log, entry.signed, entry.sig);
  assert.ok(verdict.ok);
  of.log.push(verdict.value);
}

/** A second device of `owner`'s person, added and then removed in the owner's log, and which signs for itself. */
function removedDevice(owner: Device) {
  const second = device("app");
  step(owner, { kind: "add", device: second.keys });
  const at = owner.log.length;
  step(owner, { kind: "remove", device: second.id });
  return Object.assign(second, { at });
}

/** A seal of an epoch key to `of`'s generation as its log stands; the check reads who it names, never the sealed bytes. */
function sealTo(of: Device) {
  const current = generationOf(of.log);
  assert.ok(current);
  return { person: of.owner.id, generation: current.id, enc: fill(0), sealed: fill(0) };
}
/** The one epoch of these tests, sealed to the generations of `persons`. */
const epochOf = (persons: Device[]) =>
  [
    {
      id: fill(2),
      entry: { channel: fill(1), seals: persons.map(sealTo) },
    },
  ] as unknown as LoggedEpoch[];

function world() {
  const app = device("app");
  const bot = device("bot");
  const other = device("app");
  const stranger = device("app");
  // The epoch names the generations of here, and no seal for the stranger: the removal below makes a new one of the app's.
  const epochs = epochOf([app, bot, other]);
  const removed = removedDevice(app);
  return {
    app,
    bot,
    other,
    stranger,
    removed,
    recoveryId: app.owner.recovery.recoveryId,
    epochs,
    logs: [app.log, bot.log, other.log, stranger.log],
  };
}

function signedBy(sender: { id: Bytes; messageSign: string }, over: Partial<MessageHeader> = {}) {
  const bytes = sealMessage(platform, epochKey, { ...base, sender: sender.id, ...over }, empty);
  const signature = platform.sign(sender.messageSign, bytes);
  assert.ok(signature.ok);
  return { bytes, signature: signature.value };
}
const verdict = (
  w: ReturnType<typeof world>,
  m: { bytes: Bytes; signature: Bytes },
  space = false,
) => {
  const v = messageChecker(platform, w.epochs, w.logs, space)(m.bytes, m.signature);
  return v.ok ? "ok" : v.rule;
};

test("5.6 conditions 2 and 3: a message of a recipient with a signature that verifies is accepted", () => {
  const w = world();
  assert.equal(verdict(w, signedBy(w.app)), "ok");
  assert.equal(verdict(w, signedBy(w.bot, head("channel"))), "ok");
});

// The model's test holds two halves, conditions 2 and 4; the counter half is the reader's state (PR 8).
test("5.6 conditions 2 and 4: a device shows nothing from a sender that is not a recipient of the epoch, and no second message with a counter it accepted [model]", () => {
  const w = world();
  assert.equal(verdict(w, signedBy(w.stranger)), "sender");
});

// The model's test also says "never a device": that half is the device log's (device-log.test.ts).
test("section 4, 5.6 condition 2: a recovery key is never a device and never a sender [model]", () => {
  const w = world();
  const bytes = sealMessage(platform, epochKey, { ...base, sender: w.recoveryId }, empty);
  assert.equal(verdict(w, { bytes, signature: fill(1, 3309) }), "sender");
});

test("5.6 condition 2: a sender that no log names is refused, and a removed device's message stays readable", () => {
  const w = world();
  const bytes = sealMessage(platform, epochKey, { ...base, sender: fill(99) }, empty);
  assert.equal(verdict(w, { bytes, signature: fill(1, 3309) }), "sender");
  assert.equal(verdict(w, signedBy(w.removed)), "ok", "active at the epoch's heads, removed since");
});

test("5.6 condition 3: a signature that does not verify, of another length or over other bytes is refused", () => {
  const w = world();
  const ok = signedBy(w.app);
  assert.equal(verdict(w, { ...ok, signature: ok.signature.slice(0, 63) }), "signature");
  assert.equal(verdict(w, { ...ok, signature: fill(1, 64) }), "signature");
  const other = signedBy(w.app, { counter: 2 });
  assert.equal(verdict(w, { bytes: ok.bytes, signature: other.signature }), "signature");
  const forged = signedBy(w.stranger, { sender: w.app.id });
  assert.equal(verdict(w, forged), "signature", "a stranger's signature under an app's id");
});

test("a message of an epoch the log does not hold, or of another channel, is refused", () => {
  const w = world();
  assert.equal(verdict(w, signedBy(w.app, { epoch: fill(50) })), "epoch");
  assert.equal(verdict(w, signedBy(w.app, { channel: fill(51) })), "epoch");
  assert.equal(verdict({ ...w, epochs: [] }, signedBy(w.app)), "epoch");
});

test("the bytes that are not a message are refused as decode", () => {
  const w = world();
  assert.equal(verdict(w, { bytes: fill(1, 10), signature: fill(1, 64) }), "decode");
});

test("a `to` that is not a bot among the recipients is refused, after the signature", () => {
  const w = world();
  assert.equal(verdict(w, signedBy(w.app, { ...head("prompt"), to: w.bot.id })), "ok");
  assert.equal(
    verdict(w, signedBy(w.app, { ...head("prompt"), to: w.app.id })),
    "to",
    "an app is no bot",
  );
  assert.equal(
    verdict(w, signedBy(w.app, { ...head("prompt"), to: w.stranger.id })),
    "to",
    "not a recipient",
  );
  assert.equal(
    verdict(w, signedBy(w.app, { ...head("prompt"), to: w.recoveryId })),
    "to",
    "a recovery key is no bot",
  );
  const unsigned = signedBy(w.app, { ...head("prompt"), to: w.app.id });
  assert.equal(verdict(w, { ...unsigned, signature: fill(1, 3309) }), "signature");
});

test("the id is the hash of the signed bytes: two signatures of one message give one id, a change gives another", () => {
  const w = world();
  const first = signedBy(w.app);
  const again = platform.sign(w.app.sign, first.bytes);
  assert.ok(again.ok);
  assert.notDeepEqual(again.value, first.signature, "each signature is randomized");
  const id = (signature: Bytes) => {
    const v = messageChecker(platform, w.epochs, w.logs, false)(first.bytes, signature);
    assert.ok(v.ok);
    return v.value.id;
  };
  assert.deepEqual(id(first.signature), id(again.value));
  assert.deepEqual(id(first.signature), platform.sha256(first.bytes));
  const second = signedBy(w.app, { counter: 2 });
  const next = messageChecker(platform, w.epochs, w.logs, false)(second.bytes, second.signature);
  assert.ok(next.ok);
  assert.notDeepEqual(next.value.id, id(first.signature));
});

test("R1-1: a device is read from the log where it is active under the epoch's generation", () => {
  const w = world();
  const within = removedDevice(w.other); // added and removed within the generation the epoch names
  assert.equal(verdict(w, signedBy(within)), "ok");
  step(w.other, { kind: "renew" });
  const later = device("app");
  step(w.other, { kind: "add", device: later.keys }); // added under a generation the epoch does not name
  assert.equal(verdict(w, signedBy(later)), "sender");
  assert.equal(verdict(w, signedBy(w.bot)), "ok", "one active at that generation's end");
});

test("keys design 5: a device added after the epoch, within its generation, writes in it; at a place before its add it does not", () => {
  const w = world();
  const before = w.other.log.length;
  const later = device("app");
  step(w.other, { kind: "add", device: later.keys });
  assert.equal(verdict(w, signedBy(later)), "ok");
  const m = signedBy(later);
  const at = messageChecker(platform, w.epochs, w.logs, false)(m.bytes, m.signature, before);
  assert.equal(at.ok ? "ok" : at.rule, "sender");
});

test("C1-1: a member cannot name another member's device, under either kind: the add is refused with `proof` [cross-log]", () => {
  const w = world();
  const mallory = device("app");
  const person = (mallory.log[0] as LoggedEntry).id;
  // The proof the owner's log holds for its own second device: made for the owner's person.
  const copied = ((w.app.log[1] as LoggedEntry).entry as { proof: Bytes }).proof;
  for (const kind of ["app", "bot"] as const) {
    for (const keys of [w.bot.keys, w.removed.keys]) {
      const { signing, receiving } = keys;
      const message = w.bot.keys.message as Bytes;
      const named = { kind, signing, receiving, ...(kind === "bot" && { message }) };
      // Mallory's own key signs a proof for her person, or she copies the owner's.
      const made = makeProof(platform, mallory.sign, person, named);
      for (const proof of [made, copied]) {
        const bytes = encodeDeviceEntry({
          person,
          seq: 1,
          prev: mallory.log[0]?.id,
          kind: "add",
          device: named,
          proof,
          seal: { enc: fill(0, 1153), sealed: fill(0, 48) },
          signer: mallory.id,
        });
        const signature = platform.sign(mallory.sign, bytes);
        assert.ok(signature.ok);
        assert.deepEqual(checkDeviceEntry(platform, mallory.log, bytes, signature.value), {
          ok: false,
          rule: "proof",
        });
      }
    }
  }
});

const NAMES = Object.keys(TABLE) as RowName[];

/** An item the row `name` allows, from a device of the kind it names (an app for `any`), and its channel's class. */
function allowed(w: ReturnType<typeof world>, name: RowName, over: Partial<MessageHeader> = {}) {
  const row: Row = TABLE[name];
  const sender = row.by === "bot" ? w.bot : w.app;
  const re = (device: Bytes) => ({ device, name: fill(9, 16) });
  const named =
    row.re === "own"
      ? re(sender.id)
      : row.re === "to"
        ? re(w.bot.id)
        : row.re === "named"
          ? re(w.app.id)
          : undefined;
  return {
    sender,
    space: row.place === "space",
    header: {
      ...head(name),
      ...(row.to && { to: w.bot.id }),
      ...(named && { re: named }),
      ...(row.thread === "must" && { thread: re(w.app.id) }),
      ...over,
    } as Partial<MessageHeader>,
  };
}

/** The verdict on the row's allowed item, changed by `over`, from `by` (the row's own writer when not given), in `space` (the row's class). */
function rowVerdict(
  w: ReturnType<typeof world>,
  name: RowName,
  over: Partial<MessageHeader> = {},
  { by, space }: { by?: Device; space?: boolean } = {},
) {
  const a = allowed(w, name, over);
  return verdict(w, signedBy(by ?? a.sender, a.header), space ?? a.space);
}

test("design 8: every row of the table takes its own item, from the writer and in the class it names", () => {
  const w = world();
  for (const name of NAMES) assert.equal(rowVerdict(w, name), "ok", name);
  assert.equal(rowVerdict(w, "text", {}, { by: w.bot }), "ok", "a bot's text");
});

test("design 8: a row's writer and class are checked by every reader", () => {
  const w = world();
  for (const name of NAMES) {
    const row: Row = TABLE[name];
    assert.equal(rowVerdict(w, name, {}, { space: row.place !== "space" }), "class", name);
    if (row.by === "any") continue;
    const other = row.by === "app" ? w.bot : w.app;
    const own = row.re === "own" ? { re: { device: other.id, name: fill(9, 16) } } : {};
    assert.equal(rowVerdict(w, name, own, { by: other }), "writer", name);
  }
});

// The rows of topic 0 read their row from `to` and `closes`, so a change of those gives another row.
test("design 8: `to`, `closes` and `thread` are checked against the row", () => {
  const w = world();
  const ref = { device: w.app.id, name: fill(8, 16) };
  for (const name of NAMES) {
    const row: Row = TABLE[name];
    if (row.topic !== 0 || row.type !== 1) {
      assert.equal(rowVerdict(w, name, { to: row.to ? undefined : w.bot.id }), "to", name);
      if (row.closes !== "may")
        assert.equal(rowVerdict(w, name, { closes: !row.closes }), "closes", name);
    }
    if (row.thread === "no") assert.equal(rowVerdict(w, name, { thread: ref }), "thread", name);
    if (row.thread === "must")
      assert.equal(rowVerdict(w, name, { thread: undefined }), "thread", name);
  }
  assert.equal(rowVerdict(w, "line-change", { closes: true }), "ok", "a line change may close");
});

test("design 8: what `re` names is checked against the row", () => {
  const w = world();
  const of = (device: Bytes) => ({ re: { device, name: fill(9, 16) } });
  for (const name of NAMES) {
    const row: Row = TABLE[name];
    const sender = row.by === "bot" ? w.bot : w.app;
    const other = row.by === "bot" ? w.app : w.bot;
    if (row.re === "none") assert.equal(rowVerdict(w, name, of(sender.id)), "re", name);
    if (row.re === "own") assert.equal(rowVerdict(w, name, of(other.id)), "re", name);
    if (row.re === "to") assert.equal(rowVerdict(w, name, of(w.app.id)), "re", name);
    if (row.re === "own" || row.re === "to" || row.re === "named")
      assert.equal(rowVerdict(w, name, { re: undefined }), "re", name);
  }
  assert.equal(rowVerdict(w, "started"), "ok", "a start names none");
  assert.equal(rowVerdict(w, "started", of(w.app.id)), "ok", "a start names any");
  // A text's `re` is the turn's start, which only the bot that writes it in a turn has.
  assert.equal(rowVerdict(w, "text", of(w.bot.id), { by: w.bot }), "ok");
  assert.equal(rowVerdict(w, "text", of(w.app.id), { by: w.bot }), "re");
  assert.equal(rowVerdict(w, "text", of(w.app.id)), "re", "an app's text names none");
});

test("design 11: a type or a topic the table does not hold is taken, from any device and in either class", () => {
  const w = world();
  const unknown = [
    { type: 9, topic: 0, closes: false },
    { type: 3, topic: 200, closes: true },
    { type: 1, topic: 7, closes: false },
  ];
  const re = { device: w.app.id, name: fill(9, 16) };
  for (const h of unknown)
    for (const by of [w.app, w.bot])
      for (const space of [false, true])
        assert.equal(verdict(w, signedBy(by, { ...h, re }), space), "ok", `${h.type}.${h.topic}`);
});

test("design 8: the relay's check reads neither type nor topic, and keeps what it did read", () => {
  const w = world();
  const relay = (m: { bytes: Bytes; signature: Bytes }) => {
    const v = relayChecker(platform, w.epochs, w.logs)(m.bytes, m.signature);
    return v.ok ? "ok" : v.rule;
  };
  assert.equal(relay(signedBy(w.app, head("started"))), "ok", "a row only a bot writes");
  assert.equal(relay(signedBy(w.bot, { ...head("title") })), "ok", "a title with no thread");
  assert.equal(relay(signedBy(w.app, head("usage"))), "ok", "the space's row in a conversation");
  assert.equal(relay(signedBy(w.app, { to: w.app.id })), "to");
  assert.equal(relay(signedBy(w.stranger)), "sender");
});

test("SD 4, I3: a refusal by the row is the writer's own", () => {
  const w = world();
  const own = (m: { bytes: Bytes; signature: Bytes }, space = false) =>
    refusedAsOwn(messageChecker(platform, w.epochs, w.logs, space)(m.bytes, m.signature));
  assert.equal(own(signedBy(w.app, head("started"))), true, "writer");
  assert.equal(own(signedBy(w.app, head("control"))), true, "to");
  assert.equal(own(signedBy(w.bot, head("title"))), true, "thread");
  assert.equal(own(signedBy(w.stranger)), false, "not the writer's own");
});

test("R1-5: a counter past 100,000 is not sealed and not accepted", () => {
  const w = world();
  assert.doesNotThrow(() => sealMessage(platform, epochKey, { ...base, counter: 100_000 }, empty));
  assert.throws(
    () => sealMessage(platform, epochKey, { ...base, counter: 100_001 }, empty),
    RangeError,
  );
  assert.throws(() => sealMessage(platform, epochKey, { ...base, counter: 2 ** 32 }, empty));
  const bytes = encodeMessage({
    header: header({ sender: w.app.id, counter: 100_001 }),
    ciphertext: fill(0, 16),
  });
  const signature = platform.sign(w.app.sign, bytes);
  assert.ok(signature.ok);
  assert.equal(verdict(w, { bytes, signature: signature.value }), "counter");
});

test("5.6 condition 2: a recovery key that was replaced is not a sender either [model]", () => {
  const old = keyed();
  const app = device("app", old);
  const next = keyed();
  const body = { kind: "reset", set: [app.id], recovery: next.keys };
  const reset = app.owner.entry(app.log, body, old);
  const done = checkDeviceEntry(platform, app.log, reset.signed, reset.sig);
  assert.ok(done.ok);
  app.log.push(done.value);
  const oldId = recoveryKeyId(platform, old.keys);
  const bytes = sealMessage(platform, epochKey, { ...base, sender: oldId }, empty);
  const signed = platform.sign(old.sign, bytes);
  assert.ok(signed.ok);
  const check = messageChecker(platform, epochOf([app]), [app.log], false);
  assert.equal(check(bytes, signed.value).ok, false);
});

// The reviewer's scratch tests A, B and C.
test("A: an edit whose re names another device's message is refused", () => {
  const app = device("app");
  const bot = device("bot");
  const forged = signedBy(bot, { ...head("change"), re: { device: app.id, name: fill(9, 16) } });
  const v = messageChecker(
    platform,
    epochOf([app, bot]),
    [app.log, bot.log],
    false,
  )(forged.bytes, forged.signature);
  assert.equal(v.ok, false);
});

test("B: an app closes a turn, a bot sends a prompt: the writer column", () => {
  const app = device("app");
  const bot = device("bot");
  const bot2 = device("bot");
  const check = messageChecker(
    platform,
    epochOf([app, bot, bot2]),
    [app.log, bot.log, bot2.log],
    false,
  );
  const answer = signedBy(app, { ...head("closing"), re: { device: app.id, name: fill(9, 16) } });
  const prompt = signedBy(bot2, { ...head("prompt"), to: bot.id });
  assert.deepEqual(
    [check(answer.bytes, answer.signature).ok, check(prompt.bytes, prompt.signature).ok],
    [false, false],
  );
});

test("C: an id covers every key: the bot's keys named as an app are another device, so the order of the logs changes no verdict on `to`", () => {
  const a = device("app");
  const bot = device("bot");
  const b = device("app");
  const { signing, receiving } = bot.keys;
  const asApp = { kind: "app" as const, signing, receiving };
  holders.set(hexOf(signing), bot.sign);
  step(b, { kind: "add", device: asApp }); // B names A's bot's keys as an app
  const epochs = epochOf([a, bot, b]);
  const prompt = signedBy(a, { ...head("prompt"), to: bot.id });
  const verdicts = [
    [a.log, bot.log, b.log],
    [b.log, a.log, bot.log],
  ].map((logs) => {
    const v = messageChecker(platform, epochs, logs, false)(prompt.bytes, prompt.signature);
    return v.ok ? "ok" : v.rule;
  });
  assert.deepEqual(verdicts, ["ok", "ok"]);
});

test("C1-3: the log of a person the epoch has no seal for is not read", () => {
  const w = world();
  const outsider = device("app");
  assert.equal(verdict({ ...w, logs: [...w.logs, outsider.log] }, signedBy(outsider)), "sender");
});

test("CR-1: a log that does not hold the generation the epoch names gives the verdict `heads`", () => {
  const w = world();
  const ok = signedBy(w.app);
  const [seal] = (w.epochs[0] as LoggedEpoch).entry.seals as [
    LoggedEpoch["entry"]["seals"][number],
  ];
  const made = seal.generation;
  seal.generation = fill(77); // no entry of the log
  assert.equal(verdict(w, ok), "heads");
  seal.generation = w.app.log[1]?.id as Bytes; // an add, which makes no generation
  assert.equal(verdict(w, ok), "heads");
  seal.generation = made;
  assert.equal(
    verdict({ ...w, logs: [w.bot.log, w.other.log] }, ok),
    "heads",
    "a member with no log",
  );
});

test("C1-5: an empty log among the devices gives a verdict, not an exception", () => {
  const w = world();
  const ok = signedBy(w.app);
  assert.doesNotThrow(() => verdict({ ...w, logs: [...w.logs, []] }, ok));
  assert.equal(verdict({ ...w, logs: [...w.logs, []] }, ok), "ok");
  assert.equal(verdict({ ...w, logs: [[]] }, ok), "heads");
});

test("CR-4: a checker reads the logs at each call, so a caller keeps one while they grow", () => {
  const w = world();
  const check = messageChecker(platform, w.epochs, w.logs, false);
  const later = device("app");
  const message = signedBy(later);
  assert.equal(check(message.bytes, message.signature).ok, false);
  step(w.other, { kind: "add", device: later.keys });
  assert.equal(check(message.bytes, message.signature).ok, true);
});

test("every `message-check` case of message.json passes", () => {
  const vectors = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "message.json"), "utf8"),
  );
  const checks = vectors.cases.filter((c: { op: string }) => c.op === "message-check");
  assert.ok(checks.length >= 8);
  assert.deepEqual(runVectors(platform, { ...vectors, cases: checks }), []);
});

test("S5: the sender's kind is judged before the class, as the model orders them", () => {
  const w = world();
  assert.equal(verdict(w, signedBy(w.app, head("profile")), false), "writer");
  assert.equal(verdict(w, signedBy(w.app, head("profile")), true), "writer");
});
