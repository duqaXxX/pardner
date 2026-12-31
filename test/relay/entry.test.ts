/**
 * The relay's list of open texts (entry design 4), with connections that are plain values. The rules are those of the model of
 * step 2, `Relay.invite`, `knock`, `tellAdded` and `firstProof`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { openEntryBox } from "../../src/protocol/entry-box.ts";
import { Knock, newEntry } from "../../src/protocol/entry-knock.ts";
import {
  ENTRY_HOUR,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "../../src/protocol/entry-text.ts";
import { deviceId } from "../../src/protocol/ids.ts";
import { Entries, type EntryEffect } from "../../src/relay/entry.ts";

const platform = createNodePlatform();
const fill = (byte: number, length = 32) => new Uint8Array(length).fill(byte);
const app = fill(1);
const other = fill(2);
const newcomer = fill(3);
const token = fill(4);
const hashed = entryTokenHash(platform, token);
const box = fill(5, 100);

function relay() {
  const clock = { now: 1_000 };
  const apps = new Set([toHex(app), toHex(other)]);
  const disk = new Set([toHex(app), toHex(other)]);
  const entries = new Entries<string>(
    platform,
    { app: (d) => apps.has(toHex(d)), onDisk: (d) => disk.has(toHex(d)) },
    () => clock.now,
  );
  return { entries, clock, apps, disk };
}
const answer = (conn: string, state: "waiting" | "added" | "closed"): EntryEffect<string> => ({
  do: "answer",
  conn,
  frame: { type: "knock-is", state },
});
const asked = (device: Uint8Array, b = box, h = hashed): EntryEffect<string> => ({
  do: "tell",
  device,
  frame: { type: "invite-is", hashed: h, box: b },
});
const connected = (device: Uint8Array): EntryEffect<string> => ({
  do: "tell",
  device,
  frame: { type: "invite-is", hashed, box: undefined },
});
const close = (conn: string): EntryEffect<string> => ({ do: "close", conn });
const closed = (conn: string) => [answer(conn, "closed")];
const waiting = (conn: string) => [asked(app), answer(conn, "waiting")];

test("a knock on an open text waits and is told to the app; the same invite again gives back the box", () => {
  const { entries } = relay();
  assert.deepEqual(entries.invite(app, hashed), []);
  assert.deepEqual(entries.knock("a", token, newcomer, box), waiting("a"));
  assert.deepEqual(entries.invite(app, hashed), [asked(app)]);
});

test("only an app that is in opens a text", () => {
  const { entries, apps } = relay();
  assert.equal(entries.invite(newcomer, hashed), "refused", "in no log, or a bot");
  apps.delete(toHex(app));
  assert.equal(entries.invite(app, hashed), "refused", "removed");
  assert.deepEqual(entries.knock("a", token, newcomer, box), closed("a"), "nothing was opened");
});

test("a knock on a token nobody opened is closed, and its connection ends", () => {
  const { entries } = relay();
  entries.invite(app, hashed);
  assert.deepEqual(entries.knock("a", fill(9), newcomer, box), closed("a"));
  assert.deepEqual(entries.knock("b", hashed, newcomer, box), closed("b"), "the hash is no token");
});

test("one text lets one box in: another box is closed, the same box again takes the earlier connection's place", () => {
  const { entries } = relay();
  entries.invite(app, hashed);
  entries.knock("a", token, newcomer, box);
  assert.deepEqual(entries.knock("stranger", token, fill(8), fill(6, 100)), closed("stranger"));
  assert.deepEqual(entries.knock("b", token, newcomer, box), [close("a"), ...waiting("b")]);
  assert.deepEqual(entries.knock("b", token, newcomer, box), waiting("b"), "twice on one");
  entries.gone("a"); // the replaced one's end changes nothing
  assert.deepEqual(entries.tellAdded(), []);
  assert.deepEqual(entries.invite(app, hashed), [asked(app)], "the first box is the one held");
});

test("one record for each inviting device: a new text replaces the one before and ends its waiting connection", () => {
  const { entries } = relay();
  entries.invite(app, hashed);
  entries.knock("a", token, newcomer, box);
  assert.deepEqual(entries.invite(app, entryTokenHash(platform, fill(7))), [close("a")]);
  assert.deepEqual(entries.knock("b", token, newcomer, box), closed("b"));
  assert.deepEqual(entries.invite(other, hashed), [], "another device's is its own");
  assert.deepEqual(entries.knock("c", token, newcomer, box), [
    asked(other),
    answer("c", "waiting"),
  ]);
  assert.deepEqual(entries.knock("d", fill(7), fill(8), box), [
    asked(app, box, entryTokenHash(platform, fill(7))),
    answer("d", "waiting"),
  ]);
});

test("a record ends one hour after its last invite, and its waiting connection with it", () => {
  const { entries, clock } = relay();
  assert.equal(entries.next(), undefined);
  entries.invite(app, hashed);
  assert.equal(entries.next(), clock.now + ENTRY_HOUR);
  clock.now += ENTRY_HOUR - 1;
  assert.deepEqual(entries.knock("a", token, newcomer, box), waiting("a"));
  assert.deepEqual(entries.invite(app, hashed), [asked(app)]);
  clock.now += ENTRY_HOUR - 1;
  assert.deepEqual(entries.sweep(), [], "the last invite moved its end");
  clock.now += 1;
  assert.deepEqual(entries.sweep(), [close("a")]);
  assert.equal(entries.next(), undefined);
  assert.deepEqual(entries.knock("b", token, newcomer, box), closed("b"));
  assert.deepEqual(entries.invite(app, hashed), [], "a new record, with no box");
});

test("a knock an hour late is closed with no sweep before it", () => {
  const { entries, clock } = relay();
  entries.invite(app, hashed);
  clock.now += ENTRY_HOUR;
  assert.deepEqual(entries.knock("a", token, newcomer, box), closed("a"));
});

test("`added` is said only for an entry on disk, once, and to a knock of a device already in", () => {
  const { entries, disk } = relay();
  entries.invite(app, hashed);
  entries.knock("a", token, newcomer, box);
  assert.deepEqual(entries.tellAdded(), [], "not on disk");
  disk.add(toHex(newcomer));
  assert.deepEqual(entries.tellAdded(), [answer("a", "added")]);
  assert.deepEqual(entries.tellAdded(), [], "once");
  assert.deepEqual(entries.knock("b", token, newcomer, box), [answer("b", "added")]);
  assert.deepEqual(
    entries.knock("c", fill(9), newcomer, fill(6, 100)),
    [answer("c", "added")],
    "before the record is looked for",
  );
});

test("a waiting connection that ended is told nothing, and its next knock reads `added`", () => {
  const { entries, disk } = relay();
  entries.invite(app, hashed);
  entries.knock("a", token, newcomer, box);
  entries.gone("a");
  disk.add(toHex(newcomer));
  assert.deepEqual(entries.tellAdded(), []);
  assert.deepEqual(entries.knock("b", token, newcomer, box), [answer("b", "added")]);
});

test("at the new device's first proof the app is told `connected` and the record goes", () => {
  const { entries, disk } = relay();
  entries.invite(app, hashed);
  assert.deepEqual(entries.connected(newcomer), [], "nobody knocked");
  entries.knock("a", token, newcomer, box);
  assert.deepEqual(entries.connected(other), [], "another device's proof");
  disk.add(toHex(newcomer));
  entries.tellAdded();
  assert.deepEqual(entries.connected(newcomer), [connected(app), close("a")]);
  assert.deepEqual(entries.connected(newcomer), []);
  assert.equal(entries.next(), undefined);
});

test("a record ends with the device that made it", () => {
  const { entries, apps, disk } = relay();
  entries.invite(app, hashed);
  entries.knock("a", token, newcomer, box);
  apps.delete(toHex(app));
  disk.delete(toHex(app));
  assert.deepEqual(entries.tellAdded(), [close("a")]);
  assert.deepEqual(entries.knock("b", token, newcomer, box), closed("b"));
});

test("after a restart the app invites again and the new device knocks again with the box it kept", () => {
  const { entries } = relay(); // the list of the relay that restarted: empty
  assert.deepEqual(entries.knock("a", token, newcomer, box), closed("a"));
  entries.invite(app, hashed);
  assert.deepEqual(entries.knock("b", token, newcomer, box), waiting("b"));
});

test("end to end: the app opens the box the relay passes on, reads the code the new device shows, and the new device is told", () => {
  const { entries, disk } = relay();
  const text = { address: "relay:4433", relay: fill(6), person: fill(7), secret: fill(8) };
  entries.invite(app, entryTokenHash(platform, entryToken(platform, text.secret)));
  const keys = { kind: "app" as const, signing: fill(1, 1952), receiving: fill(2, 1249) };
  const newcomer = deviceId(platform, keys);
  const record = newEntry(platform, text, false, () => ({
    device: keys,
    proof: fill(3, 3309),
    name: "mac-mini",
  }));
  const knock = new Knock(record);
  const [dial] = knock.start(0);
  assert.equal(dial?.do, "dial");
  const conn = dial?.do === "dial" ? dial.conn : 0;
  const send = knock.proven(conn, 0).find((e) => e.do === "send");
  assert.ok(send?.do === "send" && send.frame.type === "knock");
  const effects = entries.knock("a", send.frame.token, send.frame.device, send.frame.box);
  for (const e of effects) if (e.do === "answer") knock.frame(conn, e.frame, 0);
  const tell = effects.find((e) => e.do === "tell");
  assert.ok(tell?.do === "tell" && tell.frame.type === "invite-is" && tell.frame.box);
  const opened = openEntryBox(
    platform,
    entrySealingKey(platform, text.secret),
    entryTextHash(platform, text),
    tell.frame.box,
  );
  assert.ok(opened.ok);
  assert.deepEqual(opened.value.code, knock.view().code);
  disk.add(toHex(newcomer));
  const did = entries
    .tellAdded()
    .flatMap((e) => (e.do === "answer" ? knock.frame(conn, e.frame, 0) : []));
  assert.deepEqual(
    did.map((e) => e.do),
    ["close", "enter"],
  );
});
