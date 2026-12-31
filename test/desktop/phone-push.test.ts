/**
 * What the iPhone's notification extension and its link do with a push envelope (`app/push/`, push
 * design 7, keys design 7): open it with the phone's note key and entry and compose the notification,
 * and keep the note keys sealed to the enclave key. The enclave is the Mac's over the fake addon
 * (`fake-enclave.ts`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decode, encode } from "../../app/codec.ts";
import { SecureEnclaveKeyStore } from "../../app/link/key-store.ts";
import { PUSH_KEY } from "../../app/link/path.ts";
import { type PushEntry, pushEntry } from "../../app/push/entry.ts";
import {
  blobKey,
  type NoteKeys,
  opened,
  openedNoteKeys,
  type PushHost,
  sealedNoteKeys,
  unsealed,
} from "../../app/push/open.ts";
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

const bot = fill(1);
const made = nodePrimitives.p256Make();
/** The phone: its id, the enclave key that seals its note keys, and the note key of the generation. */
const phone = { id: fill(2), pk: made.pk, blob: fakeBlob(made.sk), key: fill(8) };
const held: NoteKeys = { generation: fill(9), current: phone.key };
const file = sealedNoteKeys(platform, phone.pk, phone.id, held);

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
  bots: [{ id: bot, name: "Ada" }],
  channels: [{ id: fill(3), name: "#build" }],
};

const seal = (changed: Partial<PushNote> = {}, from = bot, to = { id: phone.id, key: phone.key }) =>
  sealPush(platform, from, to, { ...draft, ...changed });

/** `opened` under the phone's note key. */
const open = (envelope: Bytes, listed: PushEntry, key: Bytes = phone.key) =>
  opened(nodePrimitives, key, envelope, listed);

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

test("another note key, an unlisted bot and a changed byte open nothing", () => {
  assert.equal(open(seal(), entry, fill(7)), undefined);
  assert.equal(open(seal(), { ...entry, bots: [] }), undefined);
  assert.equal(open(seal({}, fill(9)), entry), undefined);
  assert.equal(open(seal({}, bot, { id: fill(7), key: fill(7) }), entry), undefined);
  const changed = seal();
  changed[changed.length - 1] = (changed.at(-1) as number) ^ 1;
  assert.equal(open(changed, entry), undefined);
  for (const bytes of [new Uint8Array(), new Uint8Array(10), new Uint8Array(100_000)])
    assert.equal(open(bytes, entry), undefined);
});

test("the note keys are tried in turn: the key before opens where it is given, as a tap asks", () => {
  const before = seal({}, bot, { id: phone.id, key: fill(7) });
  const got = (keys: Bytes[]) => unsealed(nodePrimitives, keys, before, entry)?.note.title;
  assert.equal(got([phone.key]), undefined);
  assert.equal(got([phone.key, fill(7)]), draft.title);
  assert.equal(got([]), undefined);
});

test("the note keys read back from their file, with and without the one before", () => {
  const read = (bytes: Bytes, id = phone.id) =>
    openedNoteKeys(nodePrimitives, keysOf(phone.blob), id, bytes);
  assert.deepEqual(read(file), held);
  const both = { ...held, previous: fill(7) };
  assert.deepEqual(read(sealedNoteKeys(platform, phone.pk, phone.id, both)), both);
  assert.ok(!Buffer.from(file).includes(Buffer.from(phone.key)), "not in the clear");
  assert.equal(read(file, fill(3)), undefined, "another phone's file");
  const other = nodePrimitives.p256Make();
  assert.equal(read(sealedNoteKeys(platform, other.pk, phone.id, held)), undefined);
  const changed = file.slice();
  changed[changed.length - 1] = (changed.at(-1) as number) ^ 1;
  for (const bytes of [changed, file.slice(0, 64), file.slice(0, 80), new Uint8Array()])
    assert.equal(read(bytes), undefined, `${bytes.length}`);
});

test("a key blob the enclave cannot use is a fault of the machine, not a file that does not open", () => {
  const read = () => openedNoteKeys(nodePrimitives, keysOf(fill(0, 3)), phone.id, file);
  assert.throws(read, /fake blob/);
});

test("the envelope vectors of the protocol open under their note key on their phone, and no other", () => {
  const vectors = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "protocol", "vectors", "push.json"), "utf8"),
  ) as { cases: Record<string, string>[] };
  // A case that must not open says `fails` in place of an output.
  const cases = vectors.cases.filter((c) => c.op === "push-envelope");
  assert.ok(cases.length > 10);
  for (const c of cases) {
    const listed: PushEntry = {
      version: 1,
      bots: [{ id: fromHex(c.input as string), name: "b" }],
      channels: [],
    };
    const key = fromHex(c.k as string);
    const got = unsealed(nodePrimitives, [key], fromHex(c.bytes as string), listed);
    // The caller's own check: the phone an envelope names is the one whose folder gave the key.
    const here = got && toHex(got.phone) === c.id ? got : undefined;
    assert.equal(here === undefined, c.fails !== undefined, c.name);
    if (here) assert.equal(here.note.body, JSON.parse(c.output as string).body, c.name);
  }
});

test("a key store of the link opens the file sealed to the enclave key it made", () => {
  const keys = new SecureEnclaveKeyStore(testHost(), join(tempDirSync("pardner-test-push-"), "d"));
  const key = keys.make(PUSH_KEY, "p256-receive");
  assert.ok(key.ok);
  const sealed = sealedNoteKeys(platform, key.value, phone.id, held);
  assert.deepEqual(openedNoteKeys(nodePrimitives, keys, phone.id, sealed), held);
  keys.close();
});

test("the shape of the entry holds what the link writes, and no other value", () => {
  assert.ok(pushEntry.is(decode(encode(entry))));
  for (const value of [
    { ...entry, version: 2 },
    { version: 1, bots: entry.bots },
    { ...entry, bots: [{ id: "01", name: "Ada" }] },
    { ...entry, bots: [{ id: bot, signing: fill(2, 65), name: "Ada" }] },
    { ...entry, channels: [{ id: fill(3), name: 7 }] },
    { ...entry, channels: [{ id: fill(3), name: "#build", was: "#old-build" }] },
    null,
    [],
  ])
    assert.equal(pushEntry.is(decode(encode(value))), false, encode(value));
});

test("the script names the phone of an envelope, and composes from the files' content and no other", (t) => {
  t.after(() => Reflect.deleteProperty(globalThis, "pushHost"));
  Object.assign(globalThis, { pushHost: host });
  assert.equal(device(seal()), toHex(phone.id));
  assert.equal(device(new Uint8Array(10)), undefined);
  assert.deepEqual(notification(seal(), phone.blob, file, encode(entry)), composed);
  for (const text of ["", "{", "no", "{}", encode({ ...entry, version: 2 })])
    assert.equal(notification(seal(), phone.blob, file, text), undefined, text);
  assert.equal(notification(seal(), phone.blob, new Uint8Array(), encode(entry)), undefined);
  assert.equal(notification(new Uint8Array(10), phone.blob, file, encode(entry)), undefined);
});

test("a new note under the key before the last change shows nothing", (t) => {
  t.after(() => Reflect.deleteProperty(globalThis, "pushHost"));
  Object.assign(globalThis, { pushHost: host });
  const renewed = sealedNoteKeys(platform, phone.pk, phone.id, {
    generation: fill(10),
    current: fill(11),
    previous: phone.key,
  });
  assert.equal(notification(seal(), phone.blob, renewed, encode(entry)), undefined);
  const now = seal({}, bot, { id: phone.id, key: fill(11) });
  assert.deepEqual(notification(now, phone.blob, renewed, encode(entry)), composed);
});
