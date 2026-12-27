/**
 * What the iPhone's notification extension and its link do with a push envelope (`app/push/`, push
 * design 7): open it with the phone's key and entry and compose the notification. The enclave is the
 * Mac's over the fake addon (`fake-enclave.ts`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decode, encode } from "../../app/codec.ts";
import { SecureEnclaveKeyStore } from "../../app/link/key-store.ts";
import { PUSH_KEY } from "../../app/link/path.ts";
import { type PushEntry, pushEntry } from "../../app/push/entry.ts";
import { blobKey, opened, type PushHost, unsealed } from "../../app/push/open.ts";
import { device, notification } from "../../app/push/phone-script.ts";
import { nodeEnclave } from "../../desktop/link-node/enclave.ts";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { fromHex, toHex } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { type PushNote, sealPush } from "../../src/protocol/push.ts";
import { fakeAddon, fakeBlob } from "../support/fake-enclave.ts";
import { testHost } from "../support/link-host.ts";
import { tempDirSync } from "../support/temp.ts";

const platform = createNodePlatform();
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);

const host: PushHost = { crypto: nodePrimitives, enclave: nodeEnclave(() => fakeAddon()) };

/** The extension's key store: the one blob it read, of a private scalar. */
const keysOf = (blob: Bytes) => blobKey(host.enclave, blob);

const signed = (name: string): Bytes => {
  const key = platform.makeKeyPair(name, "sign");
  assert.ok(key.ok);
  return key.value;
};

const bot = { id: fill(1), sign: "bot" };
const botKey = signed(bot.sign);
const otherKey = signed("other");
const made = nodePrimitives.p256Make();
const phone = { id: fill(2), pk: made.pk, blob: fakeBlob("receive", made.sk) };

const draft: PushNote = {
  channel: fill(3),
  thread: { device: fill(4), name: fill(5, 16) },
  request: fill(6, 16),
  title: "Fix the build",
  chip: "Approval",
  body: "Bash npm run build",
};

const entry: PushEntry = {
  version: 1,
  bots: [{ id: bot.id, signing: botKey, name: "Ada" }],
  channels: [{ id: fill(3), name: "#build" }],
};

const seal = (
  changed: Partial<PushNote> = {},
  from = bot,
  to = { id: phone.id, key: phone.pk },
) => {
  const envelope = sealPush(platform, from, to, { ...draft, ...changed });
  assert.ok(envelope.ok);
  return envelope.value;
};

/** `opened` over the extension's store, with the phone's blob. */
const open = (envelope: Bytes, listed: PushEntry, blob: Bytes = phone.blob) =>
  opened(nodePrimitives, keysOf(blob), PUSH_KEY, envelope, listed);

const thread = `${toHex(phone.id)}/${toHex(fill(3))}/${toHex(fill(4))}${toHex(fill(5, 16))}`;

const composed = {
  title: "Fix the build",
  subtitle: "Approval · Ada · #build",
  body: "Bash npm run build",
  thread,
};

test("an envelope opens into the notification, with the entry's names and the phone's thread, and no button category", () => {
  assert.deepEqual(open(seal(), entry), composed);
});

test("a thread with no title is headed by the bot and the channel", () => {
  const note = open(seal({ title: "", chip: "", request: undefined }), entry);
  assert.deepEqual(note, {
    title: "Ada · #build",
    subtitle: "",
    body: "Bash npm run build",
    thread,
  });
});

test("a channel the entry does not list shows as its short id", () => {
  const note = open(seal(), { ...entry, channels: [] });
  assert.equal(note?.subtitle, "Approval · Ada · #03030303");
});

test("a body past the note's room opens cut to fit", () => {
  const note = open(seal({ body: "a".repeat(5000) }), entry);
  assert.ok(note && note.body.length < 5000);
});

test("a signature of another key, an unlisted bot, another phone and a changed byte open nothing", () => {
  assert.equal(open(seal({}, { id: bot.id, sign: "other" }), entry), undefined);
  assert.equal(open(seal(), { ...entry, bots: [] }), undefined);
  assert.equal(open(seal({}, { id: fill(9), sign: "bot" }), entry), undefined);
  const another = nodePrimitives.p256Make();
  assert.equal(open(seal({}, bot, { id: fill(7), key: another.pk }), entry), undefined);
  const listed = { ...entry, bots: [{ id: bot.id, signing: otherKey, name: "Ada" }] };
  assert.equal(open(seal(), listed), undefined);
  const changed = seal();
  changed[changed.length - 1] = (changed.at(-1) as number) ^ 1;
  assert.equal(open(changed, entry), undefined);
  for (const bytes of [new Uint8Array(), new Uint8Array(10), new Uint8Array(100_000)])
    assert.equal(open(bytes, entry), undefined);
});

test("a key blob the enclave cannot use is a fault of the machine, not an envelope that does not open", () => {
  assert.throws(() => open(seal(), entry, fill(0, 3)), /fake blob/);
});

test("the envelope vectors of the protocol open on the phone they were sealed to, and no other", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "protocol", "vectors", "push.json"), "utf8"),
  ) as { cases: Record<string, string>[] };
  // A case that must not open says `fails` in place of an output.
  const cases = file.cases.filter((c) => c.op === "push-envelope");
  assert.ok(cases.length > 10);
  for (const c of cases) {
    const listed: PushEntry = {
      version: 1,
      bots: [{ id: fromHex(c.input as string), signing: fromHex(c.public as string), name: "b" }],
      channels: [],
    };
    const blob = fakeBlob("receive", fromHex(c.sk as string));
    const got = unsealed(
      nodePrimitives,
      keysOf(blob),
      PUSH_KEY,
      fromHex(c.bytes as string),
      listed,
    );
    // The caller's own check: the phone an envelope names is the one whose folder gave the key.
    const here = got && toHex(got.phone) === c.id ? got : undefined;
    assert.equal(here === undefined, c.fails !== undefined, c.name);
    if (here) assert.equal(here.note.body, JSON.parse(c.output as string).body, c.name);
  }
});

test("a key store of the link opens the envelope sealed to the key it made", () => {
  const keys = new SecureEnclaveKeyStore(testHost(), join(tempDirSync("pardner-test-push-"), "d"));
  const key = keys.make(PUSH_KEY, "receive");
  assert.ok(key.ok);
  const envelope = seal({}, bot, { id: phone.id, key: key.value });
  assert.deepEqual(opened(nodePrimitives, keys, PUSH_KEY, envelope, entry), composed);
  keys.close();
});

test("the shape of the entry holds what the link writes, and no other value", () => {
  assert.ok(pushEntry.is(decode(encode(entry))));
  for (const value of [
    { ...entry, version: 2 },
    { version: 1, bots: entry.bots },
    { ...entry, bots: [{ id: "01", signing: botKey, name: "Ada" }] },
    { ...entry, bots: [{ id: bot.id, name: "Ada" }] },
    { ...entry, channels: [{ id: fill(3), name: 7 }] },
    { ...entry, channels: [{ id: fill(3), name: "#build", was: "#old-build" }] },
    null,
    [],
  ])
    assert.equal(pushEntry.is(decode(encode(value))), false, encode(value));
});

test("the script names the phone of an envelope, and composes from the entry's text and no other", (t) => {
  t.after(() => Reflect.deleteProperty(globalThis, "pushHost"));
  Object.assign(globalThis, { pushHost: host });
  assert.equal(device(seal()), toHex(phone.id));
  assert.equal(device(new Uint8Array(10)), undefined);
  assert.deepEqual(notification(seal(), phone.blob, encode(entry)), composed);
  for (const text of ["", "{", "no", "{}", encode({ ...entry, version: 2 })])
    assert.equal(notification(seal(), phone.blob, text), undefined, text);
});
