/**
 * The push of a notification to a phone (push design 4 and 5): the registration in a kind 16, and the
 * envelope a bot seals to it and signs. The vectors of push.json are written apart from the package
 * by a generator of their own, on Node; the joined script runs the same file (joined.test.ts). The
 * cases here seal and open with real keys, and hold what a vector cannot say: a throw and a text made
 * by a rule.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { toHex, utf8Length } from "../../src/protocol/bytes.ts";
import { KIND_CHANNEL_NAME, KIND_DEVICE_NAME, KIND_PERSON_NAME } from "../../src/protocol/kinds.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { encodeName, Names, readName, readPush } from "../../src/protocol/profile.ts";
import {
  decodePushNote,
  encodePushNote,
  fitPushNote,
  openPush,
  PUSH_ENVELOPE_MAX,
  PUSH_NOTE_MAX,
  type PushNote,
  type PushRegistration,
  pushAddress,
  sealPush,
} from "../../src/protocol/push.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const platform = createNodePlatform();
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
const made = (name: string, use: "sign" | "receive"): Bytes => {
  const key = platform.makeKeyPair(name, use);
  assert.ok(key.ok);
  return key.value;
};

const bot = { id: fill(1), sign: "bot-sign" };
const botKey = made(bot.sign, "sign");
const phone = { id: fill(2), key: made("phone-push", "receive") };

const draft: PushNote = {
  channel: fill(3),
  thread: { device: fill(4), name: fill(5, 16) },
  request: fill(6, 16),
  title: "Fix the build",
  chip: "Approval",
  body: "Bash npm run build",
};

const registration: PushRegistration = {
  token: fill(0xab, 32),
  environment: "sandbox",
  topic: "com.example.phone.dev",
  key: phone.key,
};

test("the vectors of push.json pass, and a changed expectation is named", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "push.json"), "utf8"));
  assert.deepEqual(runVectors(platform, file, platform.importKey), []);
  for (const op of [
    "push-read",
    "push-encode",
    "push-shown",
    "push-note",
    "push-fit",
    "push-envelope",
  ])
    assert.ok(
      file.cases.some((c: { op: string }) => c.op === op),
      `a case of ${op}`,
    );
  const changed = structuredClone(file);
  changed.cases[0].output = "other";
  assert.deepEqual(runVectors(platform, changed, platform.importKey), [changed.cases[0].name]);
});

test("an envelope sealed to a phone opens on it with the bot's key, and names whom it is for and from", () => {
  const envelope = sealPush(platform, bot, phone, draft);
  assert.ok(envelope.ok);
  assert.deepEqual(pushAddress(envelope.value), {
    ok: true,
    value: { phone: phone.id, bot: bot.id },
  });
  const opened = openPush(
    platform,
    "phone-push",
    phone.id,
    { id: bot.id, signing: botKey },
    envelope.value,
  );
  assert.deepEqual(opened, { ok: true, value: draft });
  assert.ok(
    !Buffer.from(envelope.value).includes(Buffer.from("npm run build")),
    "the body is not read without the phone's key",
  );
});

test("an envelope with any byte changed, or cut short, or with a byte more, opens nothing", () => {
  const envelope = sealPush(platform, bot, phone, draft);
  assert.ok(envelope.ok);
  const open = (bytes: Bytes) =>
    openPush(platform, "phone-push", phone.id, { id: bot.id, signing: botKey }, bytes);
  for (let i = 0; i < envelope.value.length; i++) {
    const changed = envelope.value.slice();
    changed[i] = (changed[i] as number) ^ 1;
    assert.equal(open(changed).ok, false, `byte ${i}`);
  }
  assert.equal(open(envelope.value.slice(0, -1)).ok, false, "cut short");
  assert.equal(open(Uint8Array.of(...envelope.value, 0)).ok, false, "a byte more");
  assert.equal(open(new Uint8Array()).ok, false, "empty");
  assert.equal(pushAddress(new Uint8Array(10)).ok, false, "no envelope has no address");
});

test("an envelope opens for its own phone and its own bot alone, whoever signed it", () => {
  const envelope = sealPush(platform, bot, phone, draft);
  assert.ok(envelope.ok);
  const listed = { id: bot.id, signing: botKey };
  assert.equal(openPush(platform, "phone-push", fill(9), listed, envelope.value).ok, false);
  assert.equal(
    openPush(platform, "phone-push", phone.id, { ...listed, id: fill(9) }, envelope.value).ok,
    false,
  );
  made("other-sign", "sign");
  const forged = sealPush(platform, { id: bot.id, sign: "other-sign" }, phone, draft);
  assert.ok(forged.ok);
  assert.equal(openPush(platform, "phone-push", phone.id, listed, forged.value).ok, false);
});

test("a key that is no point of the curve seals nothing, and a bot with no signing key signs nothing", () => {
  const off = Uint8Array.of(4, ...fill(9, 64));
  assert.equal(sealPush(platform, bot, { ...phone, key: off }, draft).ok, false);
  assert.equal(sealPush(platform, { id: bot.id, sign: "nobody" }, phone, draft).ok, false);
});

// The bytes of a note with an empty body: what the body has room beside.
const fixed = encodePushNote(platform, fitPushNote(platform, { ...draft, body: "" })).length;
const room = PUSH_NOTE_MAX - fixed;

test("a body that fits to the last byte is whole; one byte more is cut", () => {
  const whole = fitPushNote(platform, { ...draft, body: "a".repeat(room) });
  assert.equal(whole.body.length, room);
  assert.equal(encodePushNote(platform, whole).length, PUSH_NOTE_MAX);
  const cut = fitPushNote(platform, { ...draft, body: "a".repeat(room + 1) });
  assert.equal(cut.body, "a".repeat(room));
  assert.equal(encodePushNote(platform, cut).length, PUSH_NOTE_MAX);
});

test("a body is cut at a whole code point, whatever its width in UTF-8", () => {
  for (const point of ["é", "€", "\u{1F600}"]) {
    const width = utf8Length(point);
    for (let lead = 0; lead < width; lead++) {
      const body = "a".repeat(lead) + point.repeat(Math.ceil(PUSH_NOTE_MAX / width));
      const cut = fitPushNote(platform, { ...draft, body });
      assert.notEqual(cut.body, body);
      assert.ok(body.startsWith(cut.body));
      assert.equal((utf8Length(cut.body) - lead) % width, 0, `${width}: a code point cut`);
      const length = encodePushNote(platform, cut).length;
      assert.ok(length <= PUSH_NOTE_MAX && length > PUSH_NOTE_MAX - width, `${width}: ${length}`);
    }
  }
});

test("a body with a lone surrogate is counted as the three bytes written for it", () => {
  const cut = fitPushNote(platform, { ...draft, body: "\ud800".repeat(PUSH_NOTE_MAX) });
  assert.equal(cut.body.length, Math.floor(room / 3));
  assert.ok(encodePushNote(platform, cut).length <= PUSH_NOTE_MAX);
});

test("a title is kept to 256 bytes and a chip to 64", () => {
  const note = fitPushNote(platform, { ...draft, title: "é".repeat(200), chip: "c".repeat(65) });
  assert.equal(note.title, "é".repeat(128));
  assert.equal(note.chip, "c".repeat(64));
  assert.deepEqual(decodePushNote(platform, encodePushNote(platform, note)), {
    ok: true,
    value: note,
  });
});

test("the largest note makes an envelope of the largest size", () => {
  const envelope = sealPush(platform, bot, phone, { ...draft, body: "a".repeat(100_000) });
  assert.ok(envelope.ok);
  assert.equal(envelope.value.length, PUSH_ENVELOPE_MAX);
  assert.ok((PUSH_ENVELOPE_MAX * 4) / 3 + 200 < 4096, "Apple's payload limit, with base64");
});

test("the writer of a note throws on what its reader refuses", () => {
  const note = fitPushNote(platform, draft);
  for (const [what, value] of [
    ["a body past the room", { ...note, body: "a".repeat(room + 1) }],
    ["a title of 257 bytes", { ...note, title: "a".repeat(257) }],
    ["a chip of 65 bytes", { ...note, chip: "a".repeat(65) }],
    ["a request of 32 bytes", { ...note, request: fill(1) }],
  ] as const)
    assert.throws(() => encodePushNote(platform, value), RangeError, what);
});

test("a name message holds the registration beside the name, and an app that reads the name alone reads it", () => {
  const content = encodeName(KIND_DEVICE_NAME, "Phone", registration);
  assert.deepEqual(readName(KIND_DEVICE_NAME, content), { ok: true, value: "Phone" });
  assert.deepEqual(readPush(content), registration);
  assert.equal(
    content,
    JSON.stringify({
      name: "Phone",
      push: {
        token: toHex(registration.token),
        environment: "sandbox",
        topic: "com.example.phone.dev",
        key: toHex(phone.key),
      },
    }),
  );
  assert.equal(encodeName(KIND_DEVICE_NAME, "Phone"), '{"name":"Phone"}');
  assert.equal(readPush(encodeName(KIND_DEVICE_NAME, "Phone")), undefined);
});

test("the builder of a name message throws on a registration it would not read back, and on a channel's name", () => {
  for (const [what, value] of [
    ["an empty token", { ...registration, token: new Uint8Array() }],
    ["a token of 257 bytes", { ...registration, token: fill(1, 257) }],
    ["no such environment", { ...registration, environment: "test" as "sandbox" }],
    ["a topic with a space", { ...registration, topic: "com.example phone" }],
    ["an empty topic", { ...registration, topic: "" }],
    ["a key of 64 bytes", { ...registration, key: fill(4, 64) }],
    ["a key that does not start with 0x04", { ...registration, key: fill(3, 65) }],
  ] as const)
    assert.throws(() => encodeName(KIND_DEVICE_NAME, "Phone", value), RangeError, what);
  assert.throws(() => encodeName(KIND_CHANNEL_NAME, "docs", registration), RangeError);
  assert.throws(() => encodeName(KIND_PERSON_NAME, "Alice", registration), RangeError);
});

test("a device's registration is what its latest name message holds: a newer one with none removes it", () => {
  const space = fill(7);
  const names = new Names();
  const header = (sender: Bytes, n: number, kind: number = KIND_DEVICE_NAME) => ({
    kind,
    channel: space,
    sender,
    name: fill(n, 16),
    blobs: [] as Bytes[],
  });
  const later = { ...registration, token: fill(0xcd, 32) };
  names.take(1, header(phone.id, 1), encodeName(KIND_DEVICE_NAME, "Phone", registration));
  assert.deepEqual(names.push(space, phone.id), registration);
  assert.equal(names.push(space, fill(9)), undefined, "another device");
  assert.equal(names.push(fill(9), phone.id), undefined, "another space");
  names.take(3, header(phone.id, 3), encodeName(KIND_DEVICE_NAME, "Phone", later));
  names.take(2, header(phone.id, 2), encodeName(KIND_DEVICE_NAME, "Phone", registration));
  assert.deepEqual(names.push(space, phone.id), later, "the latest place wins");
  names.see(4, header(phone.id, 4));
  assert.deepEqual(names.push(space, phone.id), later, "a newer one still waits for its key");
  names.take(5, header(phone.id, 5), '{"name":"Phone","push":{"token":"zz"}}');
  assert.equal(names.push(space, phone.id), undefined, "one that does not read is none");
  assert.equal(names.device(space, phone.id), "Phone", "and the name stands");
  names.take(6, header(phone.id, 6), encodeName(KIND_DEVICE_NAME, "Phone", later));
  names.take(
    7,
    { ...header(phone.id, 7), blobs: [fill(1)] },
    encodeName(KIND_DEVICE_NAME, "New", registration),
  );
  assert.deepEqual(names.push(space, phone.id), later, "a body with files is none");
  names.take(8, header(phone.id, 8), encodeName(KIND_DEVICE_NAME, "Phone"));
  assert.equal(names.push(space, phone.id), undefined, "removed");
});
