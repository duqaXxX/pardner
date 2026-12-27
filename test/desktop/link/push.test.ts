/**
 * The iPhone's notifications on the link's side (iPhone push design 5, 6 and 11): the key, `entry.json` and
 * `push.json`, the registration judged at each rest, and `push:register` and `push:leave`.
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { decode, encode } from "../../../app/codec.ts";
import type { RelayEvent } from "../../../app/link/connection.ts";
import type { PushEntry } from "../../../app/push/entry.ts";
import { doneNoteId, requestNoteId } from "../../../src/notification/note-id.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import type { PushRegistration, PushState } from "../../../src/protocol/index.ts";
import { type PushNote, sealPush } from "../../../src/protocol/push.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { fill } from "./driver-rig.ts";
import { hexOf, launched, type Rig, type RigOptions, rest, stored } from "./pairing-rig.ts";

const SELF = hexOf(9);
const TOKEN = fill(5);
const WANTED = { token: TOKEN, environment: "sandbox", topic: "io.example.app" } as const;
const PENDING_NAME = fill(1, 16);

const point = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return new Uint8Array(ecdh.getPublicKey());
};

const read = (more: Partial<PushState> = {}): PushState => ({
  registration: undefined,
  pending: undefined,
  refused: false,
  bots: [{ id: fill(1), signing: fill(2, 65), device: "alpha", profile: undefined }],
  channels: [{ id: fill(3), name: "general" }],
  ...more,
});

/** `History.advance` saying that the start set is answered. */
const loaded: RelayEvent = { do: "loaded", heads: new Map(), passed: new Map() };

const paired = (o: RigOptions = {}) =>
  launched({ keys: true, state: stored("paired", { device: fill(9) }), push: true, ...o });

const folder = (r: Rig) => join(r.pushFolder, SELF);
const entry = (r: Rig) => decode(readFileSync(join(folder(r), "entry.json"), "utf8")) as PushEntry;

/** A rest of the link that reads `state`, judged. */
async function atRest(r: Rig, state: PushState = read()) {
  r.link().push = state;
  r.link().emit(rest());
  await r.handled();
}

/** What the app says; `null` for a phone that refused notifications. */
const register = async (r: Rig, registration: typeof WANTED | null = WANTED) => {
  await r.table["push:register"]({ registration: registration ?? undefined }, 0);
  await r.handled();
};

/** The registration the link set last, which holds its key. */
function set(r: Rig): PushRegistration {
  const last = r.link().pushes.at(-1);
  assert.ok(last, "no registration was set");
  return last;
}

/** A paired phone that holds its registration, read back. */
async function held(o: RigOptions = {}) {
  const r = await paired(o);
  await atRest(r);
  await register(r);
  const registration = set(r);
  await atRest(r, read({ registration }));
  r.link().pushes.length = 0;
  return { r, registration };
}

test("until the app says a registration none is judged, and the names are written all the same", async () => {
  const r = await paired();
  await atRest(r, read({ registration: { ...WANTED, key: point() } }));
  assert.deepEqual(r.link().pushes, []);
  assert.equal(entry(r).version, 1);
  assert.deepEqual(readdirSync(folder(r)), ["entry.json"], "no key before one is wanted");
  r.stop();
});

test("a registration is set with a key of its own, written beside the names before it goes", async () => {
  const excluded: string[] = [];
  const r = await paired({ addon: fakeAddon({ excluded }) });
  await atRest(r);
  let onDisk: string[] = [];
  r.link().onPush = () => {
    onDisk = readdirSync(folder(r)).sort();
  };
  await register(r);
  assert.deepEqual(onDisk, ["entry.json", "push.receive"]);
  assert.equal(r.link().pushes.length, 1);
  const { key, ...rest_ } = set(r);
  assert.deepEqual(rest_, WANTED);
  assert.equal(key.length, 65);
  assert.ok(excluded.includes(folder(r)), "the folder is excluded from backup");
  assert.deepEqual(JSON.parse(readFileSync(join(r.data, "push.json"), "utf8")), {
    version: 1,
    device: SELF,
  });
  assert.deepEqual(readdirSync(r.pushFolder), [SELF], "no file outside the device's folder");
  r.stop();
});

test("the registration read back is held: no other write, and the key stays", async () => {
  const { r, registration } = await held();
  await atRest(r, read({ registration }));
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  r.stop();
});

const differs: [string, (now: PushRegistration) => PushRegistration | undefined][] = [
  ["a token that differs", (now) => ({ ...now, token: fill(6) })],
  ["an environment that differs", (now) => ({ ...now, environment: "production" })],
  ["a topic that differs", (now) => ({ ...now, topic: "io.example.other" })],
  ["a key that differs, as after a store gone back", (now) => ({ ...now, key: point() })],
  ["none read back", () => undefined],
];

for (const [what, change] of differs) {
  test(`${what} is set again`, async () => {
    const { r, registration } = await held();
    await atRest(r, read({ registration: change(registration) }));
    assert.deepEqual(r.link().pushes, [registration]);
    r.stop();
  });
}

test("a pending entry that holds what is wanted is left to go; another is replaced", async () => {
  const { r, registration } = await held();
  const pending = (value: PushRegistration | undefined) =>
    read({ pending: { name: PENDING_NAME, registration: value } });
  await atRest(r, pending(registration));
  assert.deepEqual(r.link().pushes, []);
  // The pending one is compared, not the one read back before it.
  await atRest(r, { ...pending({ ...registration, token: fill(6) }), registration });
  assert.deepEqual(r.link().pushes, [registration]);
  r.stop();
});

test("a refused permission takes the registration back with a name that holds none", async () => {
  const { r, registration } = await held();
  r.link().push = read({ registration });
  await register(r, null);
  assert.deepEqual(r.link().pushes, [undefined]);
  // And nothing is written again once none is read back.
  await atRest(r, read());
  assert.equal(r.link().pushes.length, 1);
  r.stop();
});

test("a refused name waits for a connection that does not say so", async () => {
  const r = await paired();
  await atRest(r, read({ refused: true }));
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  await atRest(r, read());
  assert.equal(r.link().pushes.length, 1);
  r.stop();
});

test("a registration that arrives while the link is not at rest waits for the rest", async () => {
  const r = await paired();
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  await atRest(r);
  assert.equal(r.link().pushes.length, 1);
  r.stop();
});

test("a registration told before the link is loaded is judged when it is, with no rest after", async () => {
  const r = await paired();
  // The first rest of a start comes before `loaded`: until then the link reads no push state.
  r.link().emit(rest());
  await r.handled();
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  r.link().push = read();
  r.link().emit(loaded);
  await r.handled();
  assert.equal(r.link().pushes.length, 1);
  assert.equal(entry(r).channels[0]?.name, "#general");
  r.stop();
});

test("with no name yet the registration stays wanted", async () => {
  const r = await paired();
  await atRest(r);
  r.link().pushAnswer = { is: "refused", why: "not-ready" };
  await register(r);
  r.link().pushAnswer = { is: "queued", name: PENDING_NAME };
  await atRest(r);
  assert.equal(r.link().pushes.length, 2);
  assert.deepEqual(r.link().pushes[1], r.link().pushes[0]);
  r.stop();
});

test("a lost key is made again and registered", async () => {
  const { r, registration } = await held();
  rmSync(join(folder(r), "push.receive"));
  await atRest(r, read({ registration }));
  assert.equal(r.link().pushes.length, 1);
  assert.notDeepEqual(set(r).key, registration.key);
  assert.ok(existsSync(join(folder(r), "push.receive")));
  r.stop();
});

test("a rest takes the device's folder once and asks the enclave for no key it has read", async () => {
  const fake = fakeAddon();
  let asked = 0;
  const publicKey: typeof fake.publicKey = (blob, use) => {
    asked++;
    return fake.publicKey(blob, use);
  };
  const { r, registration } = await held({ addon: { publicKey } });
  const { disk } = r.core.env.host;
  const take = disk.takeFolder;
  const taken: string[] = [];
  disk.takeFolder = (path) => {
    taken.push(path);
    return take.call(disk, path);
  };
  asked = 0;
  await atRest(r, read({ registration }));
  assert.deepEqual(taken, [folder(r)]);
  assert.equal(asked, 0);
  assert.deepEqual(r.link().pushes, [], "the key is the one registered");
  // A blob that is gone is looked for all the same.
  rmSync(join(folder(r), "push.receive"));
  await atRest(r, read({ registration }));
  assert.equal(asked, 1, "the new key's public half");
  assert.notDeepEqual(set(r).key, registration.key);
  r.stop();
});

test("nothing is registered when the key or the names cannot be written", async () => {
  const r = await paired();
  // The push folder is a file: no folder can be made under it.
  mkdirSync(dirname(r.pushFolder), { recursive: true });
  writeFileSync(r.pushFolder, "");
  await atRest(r);
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  r.stop();
});

test("a removal goes even when the files cannot be written", async () => {
  const { r, registration } = await held();
  rmSync(r.pushFolder, { recursive: true });
  writeFileSync(r.pushFolder, "");
  r.link().push = read({ registration });
  await register(r, null);
  assert.deepEqual(r.link().pushes, [undefined]);
  r.stop();
});

test("the folder of an earlier device id goes when the link has another", async () => {
  const r = await paired();
  const earlier = join(r.pushFolder, hexOf(8));
  mkdirSync(earlier, { recursive: true });
  writeFileSync(join(earlier, "entry.json"), "old");
  writeFileSync(join(r.data, "push.json"), JSON.stringify({ version: 1, device: hexOf(8) }));
  await atRest(r);
  assert.deepEqual(readdirSync(r.pushFolder), [SELF]);
  r.stop();
});

test("erasing the pairing removes the group folder of its device and push.json", async () => {
  const { r } = await held();
  await r.core.eraseAll();
  assert.ok(!existsSync(folder(r)));
  assert.ok(!existsSync(join(r.data, "push.json")));
  r.stop();
});

test("an erase that cannot remove the folder fails and keeps push.json, which still names it", async () => {
  const { r } = await held();
  chmodSync(r.pushFolder, 0o500);
  try {
    await assert.rejects(r.core.eraseAll(), /cannot be removed/);
    assert.ok(existsSync(join(r.data, "push.json")));
  } finally {
    chmodSync(r.pushFolder, 0o700);
  }
  r.stop();
});

test("a push.json that does not read is removed by the erase and nothing else is touched", async () => {
  const { r } = await held();
  writeFileSync(join(r.data, "push.json"), JSON.stringify({ version: 1, device: "../.." }));
  await r.core.eraseAll();
  assert.ok(existsSync(folder(r)));
  assert.ok(!existsSync(join(r.data, "push.json")));
  r.stop();
});

test("the Mac, which has no push folder, registers nothing and writes nothing", async () => {
  const r = await launched({ keys: true, state: stored("paired", { device: fill(9) }) });
  await atRest(r);
  await register(r);
  assert.deepEqual(r.link().pushes, []);
  assert.ok(!existsSync(join(r.data, "push.json")));
  assert.ok(!existsSync(r.pushFolder));
  r.stop();
});

test("leaving answers `taken` once the relay accepts the removal, and `left` when it cannot go", async () => {
  const { r } = await held();
  r.link().withdrawn = true;
  assert.equal(await r.table["push:leave"]({ leaving: true }, 0), "taken");
  r.link().withdrawn = false;
  assert.equal(await r.table["push:leave"]({ leaving: true }, 0), "left");
  assert.equal(r.link().withdrawals, 2);
  await r.pairing.stop();
  assert.equal(await r.table["push:leave"]({ leaving: true }, 0), "left", "no connection");
});

test("a link that is leaving takes no registration and writes nothing, until told it stays", async () => {
  const { r, registration } = await held();
  await r.table["push:leave"]({ leaving: true }, 0);
  rmSync(r.pushFolder, { recursive: true });
  await register(r);
  await atRest(r, read());
  assert.deepEqual(r.link().pushes, []);
  assert.ok(!existsSync(r.pushFolder), "what the removal of the person removed stays removed");
  // The removal of the person did not happen: the last value before it is wanted again, set at once,
  // since a quiet link tells no rest to judge it at.
  await r.table["push:leave"]({ leaving: false }, 0);
  assert.equal(r.link().pushes.length, 1);
  assert.deepEqual(set(r).token, registration.token);
  r.stop();
});

test("leaving twice keeps the value from before the first", async () => {
  const { r } = await held();
  await r.table["push:leave"]({ leaving: true }, 0);
  await r.table["push:leave"]({ leaving: true }, 0);
  await r.table["push:leave"]({ leaving: false }, 0);
  await atRest(r, read());
  assert.equal(r.link().pushes.length, 1);
  r.stop();
});

test("being told it stays while it was not leaving changes nothing", async () => {
  const { r, registration } = await held();
  await r.table["push:leave"]({ leaving: false }, 0);
  await atRest(r, read({ registration }));
  assert.deepEqual(r.link().pushes, []);
  r.stop();
});

test("the names are the ones the screens draw, the bots and channels in the order of their ids", async () => {
  const r = await launched({
    keys: true,
    push: true,
    state: stored("paired", {
      device: fill(9),
      labels: { [hexOf(4)]: "from the string", [hexOf(1)]: "not used" },
      bots: { [hexOf(2)]: { name: "my note" } },
    }),
  });
  const profile = (name: string, card?: object) => ({ name, ...(card && { card }) }) as never;
  await atRest(
    r,
    read({
      bots: [
        // Out of order: the entry is sorted by id.
        { id: fill(5), signing: fill(2, 65), device: undefined, profile: undefined },
        { id: fill(4), signing: fill(2, 65), device: undefined, profile: undefined },
        {
          id: fill(3),
          signing: fill(2, 65),
          device: "told",
          profile: profile("handle", { name: "Card" }),
        },
        { id: fill(2), signing: fill(2, 65), device: "told", profile: profile("handle") },
        { id: fill(1), signing: fill(7, 65), device: "told", profile: profile("handle", {}) },
      ],
      channels: [
        { id: fill(8), name: undefined },
        { id: fill(6), name: "général .d" },
      ],
    }),
  );
  const { bots, channels } = entry(r);
  assert.deepEqual(
    bots.map((b) => b.name),
    ["handle", "my note", "Card", "\u201cfrom the string\u201d", "05050505"],
  );
  assert.deepEqual(bots[0], { id: fill(1), signing: fill(7, 65), name: "handle" });
  assert.deepEqual(channels, [
    { id: fill(6), name: "#général .d" },
    { id: fill(8), name: "#08080808" },
  ]);
  r.stop();
});

test("a rename is written, and the same names are not written again", async () => {
  const r = await paired();
  const named = (channel: string, bot: string) =>
    read({
      bots: [{ id: fill(1), signing: fill(2, 65), device: bot, profile: undefined }],
      channels: [{ id: fill(3), name: channel }],
    });
  const names = () => [entry(r).channels[0]?.name, entry(r).bots[0]?.name];
  await atRest(r, named("one", "alpha"));
  assert.deepEqual(names(), ["#one", "alpha"]);
  const written = statSync(join(folder(r), "entry.json")).ino;
  await atRest(r, named("one", "alpha"));
  assert.equal(
    statSync(join(folder(r), "entry.json")).ino,
    written,
    "the same is not written again",
  );
  await atRest(r, named("two", "beta"));
  assert.deepEqual(names(), ["#two", "beta"]);
  r.stop();
});

// An earlier build of this entry held each name's one before the last rename: it no longer reads.
test("an entry with a field it does not know is read by nothing and written again by the next rest", async () => {
  const { r, key } = await reading();
  const envelope = envelopeFor(key);
  const path = join(folder(r), "entry.json");
  const now = decode(readFileSync(path, "utf8")) as PushEntry;
  writeFileSync(
    path,
    encode({ ...now, channels: now.channels.map((channel) => ({ ...channel, was: "#old" })) }),
  );
  assert.deepEqual(await r.table["push:read"]({ envelopes: [envelope] }, 0), [null]);
  await atRest(
    r,
    read({ bots: [{ id: BOT, signing: SIGNING, device: "alpha", profile: undefined }] }),
  );
  assert.deepEqual(decode(readFileSync(path, "utf8")), now);
  assert.notDeepEqual(await r.table["push:read"]({ envelopes: [envelope] }, 0), [null]);
  r.stop();
});

test("a names file that does not read is written again", async () => {
  const r = await paired();
  mkdirSync(folder(r), { recursive: true, mode: 0o700 });
  for (const text of [
    "",
    "not json",
    "{}",
    '{"version":1,"bots":7,"channels":[]}',
    '{"version":1,"bots":[null],"channels":[]}',
    '{"version":1,"bots":[],"channels":[{"name":"#x"}]}',
  ]) {
    writeFileSync(join(folder(r), "entry.json"), text);
    await atRest(r);
    assert.equal(entry(r).channels[0]?.name, "#general", JSON.stringify(text));
  }
  r.stop();
});

const platform = createNodePlatform();
/** A bot whose envelopes verify: the entry holds the public half of the key that signs them. */
const botKey = platform.makeKeyPair("bot", "sign");
assert.ok(botKey.ok);
const SIGNING = botKey.value;
const BOT = fill(1);
const PUSHED: PushNote = {
  channel: fill(3),
  thread: { device: fill(4), name: fill(5, 16) },
  request: fill(6, 16),
  title: "Fix the build",
  chip: "Approval",
  body: "Bash npm run build",
};

/** An envelope of the bot for the phone `phone`, sealed to `key`. */
function envelopeFor(key: Uint8Array, draft: PushNote = PUSHED, phone = fill(9)) {
  const made = sealPush(platform, { id: BOT, sign: "bot" }, { id: phone, key }, draft);
  assert.ok(made.ok);
  return made.value;
}

/** A paired phone whose entry holds the bot that signs, and its push key. */
async function reading() {
  const { r, registration } = await held();
  const bots = [{ id: BOT, signing: SIGNING, device: "alpha", profile: undefined }];
  await atRest(r, read({ registration, bots }));
  return { r, key: registration.key };
}

test("push:read says where each envelope's notification is, and nothing for one that does not open", async () => {
  const { r, key } = await reading();
  const request = envelopeFor(key);
  const done = envelopeFor(key, { ...PUSHED, request: undefined });
  const changed = request.slice();
  changed[changed.length - 1] = (changed[changed.length - 1] as number) ^ 1;
  const elsewhere = envelopeFor(key, PUSHED, fill(8));
  const answer = await r.table["push:read"]({ envelopes: [request, done, changed, elsewhere] }, 0);
  const place = { channel: hexOf(3), thread: `${hexOf(4)}${"05".repeat(16)}` };
  assert.deepEqual(answer, [
    { ...place, id: requestNoteId(place, `${hexOf(1)}${"06".repeat(16)}`) },
    { ...place, id: doneNoteId(place, "1") },
    null,
    null,
  ]);
  assert.deepEqual(await r.table["push:read"]({ envelopes: [] }, 0), []);
  r.stop();
});

test("push:read opens nothing once the pairing is erased, and on the Mac, and writes nothing", async () => {
  const { r, key } = await reading();
  const envelope = envelopeFor(key);
  await r.core.eraseAll();
  assert.deepEqual(await r.table["push:read"]({ envelopes: [envelope] }, 0), [null]);
  assert.ok(!existsSync(folder(r)), "no folder is made again");
  r.stop();
  const mac = await launched({ keys: true, state: stored("paired", { device: fill(9) }) });
  assert.deepEqual(await mac.table["push:read"]({ envelopes: [envelope] }, 0), [null]);
  assert.ok(!existsSync(mac.pushFolder));
  mac.stop();
});
