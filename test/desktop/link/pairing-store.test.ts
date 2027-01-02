/**
 * The pairing store (P1 design 2.3): every stage round-trips, a file that does not read is a fault,
 * a stop between the temporary file and the rename leaves the old file, and the avatars are kept one
 * file a bot. There is no version ladder (the file is
 * new, at version 1) and no test of concurrent calls (the calls here are synchronous, on
 * one thread).
 */
import assert from "node:assert/strict";
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, mock, test } from "node:test";
import {
  decodePairing,
  encodePairing,
  PairingFault,
  type PairingState,
  PairingStateRefused,
  PairingStore,
} from "../../../app/link/pairing-store.ts";
import { StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import { RenamedOnly } from "../../../src/platform-js/key-files.ts";
import { nodePrimitives } from "../../../src/platform-node/primitives.ts";
import { testHost } from "../../support/link-host.ts";

const bytes = (n: number, length: number) => new Uint8Array(length).fill(n);
const hex = (n: number, length: number) => Buffer.from(bytes(n, length)).toString("hex");
const relay = { host: "relay.example", port: 8443, key: bytes(3, 32) };
const person = bytes(7, 32);
const entry = (n: number) => ({ signed: bytes(n, 120), sig: bytes(n, 64), id: bytes(n, 32) });
const state = (stage: PairingState["stage"], more: Partial<PairingState> = {}): PairingState => ({
  stage,
  relay: { ...relay },
  labels: {},
  seen: {},
  bots: {},
  ...more,
});

const reset = {
  key: bytes(4, 32),
  keepOthers: true,
  active: [bytes(8, 32), bytes(9, 32)],
  replacement: { signing: bytes(6, 1952), receiving: bytes(5, 1249) },
  previous: [bytes(4, 32)],
};

/** What a device keeps of its knock while it enters. */
const kept = () => ({
  token: bytes(1, 32),
  box: bytes(2, 600),
  code: bytes(31, 13),
  pasted: true,
  shown: false,
  asking: false,
});

/** Every stage with the fields it holds, and the extras of the paired one. */
function states() {
  const genesis = entry(1);
  const recovering = () =>
    state("recovering", {
      person,
      proof: bytes(5, 3309),
      recovery: { made: [bytes(2, 32)], reset },
    });
  const { proof: _, ...recovered } = recovering();
  return {
    enrol: state("keys-made", { intent: "enrol" }),
    join: state("keys-made", { intent: "join", person }),
    enrolling: state("enrolling", { person: genesis.id, genesis }), // the person is entry 0's id
    joining: state("joining", { person, name: "Carol's Mac mini", entry: kept() }),
    paired: state("paired", {
      person,
      pending: entry(2),
      labels: { [hex(8, 32)]: "Studio", [hex(9, 32)]: "Laptop" },
      seen: { [hex(8, 32)]: 1_790_000_000.5 },
      removal: { devices: [bytes(8, 32), bytes(9, 32)], length: 6, left: [bytes(7, 32)] },
    }),
    plain: state("paired", { person }),
    started: state("keys-made", {
      intent: "recover",
      person,
      recovery: { made: [bytes(2, 32), bytes(3, 32)] },
    }),
    recovering: recovering(),
    recovered: { ...recovered, stage: "recovered" } as PairingState,
    // The answer `Yes`: this device alone.
    alone: {
      ...recovering(),
      recovery: {
        made: [bytes(2, 32)],
        reset: { key: reset.key, keepOthers: false, active: [], previous: [] },
      },
    } as PairingState,
  };
}
const all = () => Object.values(states());

const roots: string[] = [];
const stores: PairingStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    try {
      chmodSync(join(root, "pairing"), 0o700);
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});
function folder(): string {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-pairing-"));
  roots.push(root);
  return join(root, "pairing");
}
function open(place = folder()): PairingStore {
  const store = new PairingStore(testHost(), place, () => {});
  stores.push(store);
  return store;
}
const file = (place: string) => join(place, "pairing.json");
const mode = (path: string) => statSync(path).mode & 0o777;

// biome-ignore lint/suspicious/noExplicitAny: a parsed file a test edits at any depth
type Json = Record<string, any>;
/** The file of `from` with `change` made to its JSON. */
function edited(from: PairingState, change: (o: Json) => void): Buffer {
  const o = JSON.parse(encodePairing(from)) as Json;
  change(o);
  return Buffer.from(JSON.stringify(o));
}
/** `text` as the file is a fault of the store, never an older or newer store it could repair. */
function fault(text: string | Buffer, what = String(text), newer = false) {
  const place = folder();
  const store = open(place);
  writeFileSync(file(place), text);
  assert.throws(
    () => store.load(),
    (error) => error instanceof PairingFault && error.newer === newer,
    what,
  );
  assert.deepEqual(readFileSync(file(place)), Buffer.from(text), "nothing was erased");
}
const faultFrom = (from: PairingState, what: string) => fault(encodePairing(from), what);
const without = (from: PairingState, ...fields: (keyof PairingState)[]) => {
  const copy = { ...from };
  for (const field of fields) delete copy[field];
  return copy;
};

test("no file is no pairing", () => {
  assert.equal(open().load(), undefined);
});

test("every stage round-trips", () => {
  const place = folder();
  for (const [what, written] of Object.entries(states())) {
    const store = open(place);
    store.write(written);
    store.close(); // releases the lock, as the end of the process does
    assert.deepEqual(open(place).load(), written, what);
    stores.at(-1)?.close();
  }
  assert.equal(mode(file(place)), 0o600);
});

test("the file is version 1 and holds the fields of the stage alone", () => {
  const o = JSON.parse(encodePairing(states().enrol)) as Json;
  assert.deepEqual(Object.keys(o).sort(), [
    "intent",
    "labels",
    "relay",
    "seen",
    "stage",
    "version",
  ]);
  assert.equal(o.version, 1);
  assert.equal(o.relay.key, hex(3, 32));
});

test("bytes held as a Buffer are written in hex as any others", () => {
  const store = open();
  const proof = Buffer.from(bytes(5, 3309));
  store.write({ ...states().recovering, proof });
  assert.deepEqual(store.load(), states().recovering);
});

test("a write replaces the whole file, and erase removes it", () => {
  const store = open();
  store.write(states().paired);
  store.write(states().enrol);
  assert.deepEqual(store.load(), states().enrol);
  store.erase();
  assert.equal(store.load(), undefined);
  store.erase(); // nothing to remove is not a failure
});

test("a stop between the temporary file and the rename leaves the old file", () => {
  const place = folder();
  const store = open(place);
  store.write(states().enrolling);
  // What a crash leaves: a temporary file, half written, beside the file.
  writeFileSync(`${file(place)}.tmp`, '{"version":1,"sta');
  assert.deepEqual(store.load(), states().enrolling, "the old file is the pairing");
  store.write(states().paired);
  assert.deepEqual(store.load(), states().paired, "the next write goes over the leftover");
  assert.equal(existsSync(`${file(place)}.tmp`), false);
});

test("a write that throws RenamedOnly took effect", () => {
  const store = open();
  store.write(states().enrolling);
  const real = fs.fsyncSync;
  const failing = mock.method(fs, "fsyncSync", (fd: number) => {
    if (fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error("EIO"), { code: "EIO" });
    real(fd);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.write(states().paired), RenamedOnly);
  } finally {
    failing.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(store.load(), states().paired);
});

test("a write the disk refuses leaves the old file and names no path", () => {
  const place = folder();
  const store = open(place);
  store.write(states().enrolling);
  chmodSync(place, 0o500);
  assert.throws(
    () => store.write(states().paired),
    (error: Error) => error instanceof StoreError && !error.message.includes(place),
  );
  chmodSync(place, 0o700);
  assert.deepEqual(store.load(), states().enrolling);
});

test("a file that does not read is a fault", () => {
  const paired = states().paired;
  fault("");
  fault("[]");
  fault('{"version":1');
  fault(Buffer.from([0x7b, 0xff, 0x7d]), "no UTF-8");
  const changes: [string, (o: Json) => void][] = [
    ["an unknown stage", (o) => Object.assign(o, { stage: "done" })],
    ["an unknown field", (o) => Object.assign(o, { extra: 1 })],
    ["a port out of range", (o) => Object.assign(o.relay, { port: 70000 })],
    ["port 0", (o) => Object.assign(o.relay, { port: 0 })],
    ["a port with a fraction", (o) => Object.assign(o.relay, { port: 1.5 })],
    ["an empty host", (o) => Object.assign(o.relay, { host: "" })],
    ["a short relay key", (o) => Object.assign(o.relay, { key: "03" })],
    ["a relay with another field", (o) => Object.assign(o.relay, { extra: 1 })],
    ["a person that is no hex", (o) => Object.assign(o, { person: "0G".repeat(32) })],
    ["a person in upper case", (o) => Object.assign(o, { person: "AB".repeat(32) })],
    ["an entry with another field", (o) => Object.assign(o.pending, { extra: 1 })],
    ["an entry with nothing signed", (o) => Object.assign(o.pending, { signed: "" })],
    ["no labels", (o) => delete o.labels],
    ["no seen", (o) => delete o.seen],
    ["labels that are a list", (o) => Object.assign(o, { labels: [] })],
    ["a label of no device", (o) => Object.assign(o, { labels: { "08": "x" } })],
    ["a removal with no device", (o) => Object.assign(o.removal, { devices: [] })],
    ["a removal with another field", (o) => Object.assign(o.removal, { extra: 1 })],
  ];
  for (const [what, change] of changes) fault(edited(paired, change), what);
});

test("a newer version is a fault of its own, and nothing is erased", () => {
  fault(
    edited(states().paired, (o) => Object.assign(o, { version: 2, more: "a field of its own" })),
    "version 2",
    true,
  );
  for (const version of [0, 1.5, "2", true, null, undefined]) {
    fault(
      edited(states().paired, (o) => Object.assign(o, { version })),
      `version ${String(version)}`,
    );
  }
});

test("a stage that lacks or holds the wrong fields is a fault", () => {
  const s = states();
  faultFrom({ ...s.enrol, person }, "enrol with a person");
  faultFrom(without(s.join, "person"), "join with no person");
  faultFrom(without(s.enrolling, "genesis"), "enrolling with no genesis");
  faultFrom(without(s.joining, "name"), "joining with no name");
  faultFrom(without(s.plain, "person"), "paired with no person");
  faultFrom(without(s.started, "recovery"), "a recovery's start with no ids");
  faultFrom(without(s.recovering, "proof"), "recovering with no proof");
  faultFrom({ ...s.recovered, recovery: { made: [] } }, "recovered with no reset");
  faultFrom({ ...s.enrol, pending: entry(1) }, "a device entry before the pairing");
  faultFrom({ ...s.plain, genesis: entry(1) }, "paired with a genesis");
  faultFrom({ ...s.join, name: "Mac" }, "a join's keys-made holds no name");
  // A recovery's ids belong to its stages alone, and a reset to `recovering` and `recovered`.
  for (const plain of [s.enrol, s.join, s.enrolling, s.joining, s.paired, s.plain]) {
    faultFrom({ ...plain, recovery: { made: [] } }, `${plain.stage} with a recovery`);
  }
  faultFrom({ ...s.started, recovery: { made: [], reset } }, "a reset at the start");
  faultFrom({ ...s.recovered, proof: bytes(5, 3309) }, "recovered with a proof");
  faultFrom({ ...s.enrolling, person }, "enrolling for a person that is not entry 0");
});

test("the setup stages and a paired Mac may hold the typed name", () => {
  const s = states();
  for (const from of [s.enrol, s.enrolling, s.plain]) {
    const named = { ...from, name: "Ada Lovelace" };
    assert.deepEqual(
      decodePairing(nodePrimitives, Buffer.from(encodePairing(named))),
      named,
      from.stage,
    );
  }
});

test("a device id belongs to a paired Mac, an earlier one to a recovery or to a paired Mac", () => {
  const s = states();
  const device = bytes(0x7d, 32);
  for (const kept of [
    { ...s.plain, device },
    { ...s.plain, earlier: device },
    { ...s.started, earlier: device },
    { ...s.recovering, earlier: device },
    { ...s.recovered, earlier: device },
  ]) {
    assert.deepEqual(
      decodePairing(nodePrimitives, Buffer.from(encodePairing(kept))),
      kept,
      kept.stage,
    );
  }
  faultFrom({ ...s.enrolling, device }, "a device id before the pairing");
  faultFrom({ ...s.enrolling, earlier: device }, "an earlier device while enrolling");
  faultFrom({ ...s.join, earlier: device }, "an earlier device while joining");
});

test("the mark of a copy still to be erased is true or absent, where the relay's log may hold the device", () => {
  const s = states();
  for (const kept of [s.plain, s.recovering, s.recovered, s.joining]) {
    const owed = { ...kept, copyOwed: true as const };
    const read = decodePairing(nodePrimitives, Buffer.from(encodePairing(owed)));
    assert.deepEqual(read, owed, kept.stage);
  }
  faultFrom({ ...s.enrolling, copyOwed: true }, "a mark while enrolling");
  faultFrom({ ...s.enrol, copyOwed: true }, "a mark with the keys alone");
  for (const copyOwed of [false, 1, "true", null])
    faultFrom({ ...s.plain, copyOwed } as never, JSON.stringify(copyOwed));
});

test("the device log this Mac last read belongs to a paired Mac and to a recovery, and reads back", () => {
  const s = states();
  const log = { length: 9, last: bytes(0x4c, 32) };
  for (const kept of [
    { ...s.plain, log },
    { ...s.started, log },
    { ...s.recovering, log },
    { ...s.recovered, log },
  ]) {
    assert.deepEqual(
      decodePairing(nodePrimitives, Buffer.from(encodePairing(kept))),
      kept,
      kept.stage,
    );
  }
  assert.equal(JSON.parse(encodePairing({ ...s.plain, log })).log.last, hex(0x4c, 32));
  faultFrom({ ...s.enrolling, log }, "a log while enrolling");
  faultFrom({ ...s.join, log }, "a log while a join starts");
  faultFrom({ ...s.joining, log }, "a log while joining");
  const changes: [string, unknown][] = [
    ["a length of 0", { length: 0, last: hex(1, 32) }],
    ["a negative length", { length: -1, last: hex(1, 32) }],
    ["a length that is no integer", { length: 1.5, last: hex(1, 32) }],
    ["a length that is a boolean", { length: true, last: hex(1, 32) }],
    ["a length past a safe integer", { length: 2 ** 53, last: hex(1, 32) }],
    ["a short id", { length: 2, last: hex(1, 31) }],
    ["no id", { length: 2 }],
    ["another field", { length: 2, last: hex(1, 32), extra: 1 }],
    ["no object", 2],
  ];
  for (const [what, value] of changes)
    fault(
      edited(s.plain, (o) => Object.assign(o, { log: value })),
      what,
    );
});

test("JSON booleans are not numbers", () => {
  const paired = states().paired;
  fault(
    edited(paired, (o) => Object.assign(o, { version: true })),
    "version",
  );
  fault(
    edited(paired, (o) => Object.assign(o.relay, { port: true })),
    "port",
  );
  fault(
    edited(paired, (o) => Object.assign(o.removal, { length: true })),
    "length",
  );
  fault(
    edited(paired, (o) => Object.assign(o.seen, { [hex(8, 32)]: true })),
    "time",
  );
});

test("an intent belongs to keys-made alone", () => {
  for (const from of all().filter((s) => s.stage !== "keys-made")) {
    for (const intent of ["enrol", 5, null]) {
      fault(
        edited(from, (o) => Object.assign(o, { intent })),
        `${from.stage} ${String(intent)}`,
      );
    }
  }
  fault(
    edited(states().enrol, (o) => delete o.intent),
    "keys-made with no intent",
  );
  fault(
    edited(states().enrol, (o) => Object.assign(o, { intent: "other" })),
    "unknown intent",
  );
});

test("a recovery that does not read is a fault", () => {
  const changes: [string, (o: Json) => void][] = [
    ["a short id", (o) => Object.assign(o.recovery, { made: ["02"] })],
    ["a flag that is no boolean", (o) => Object.assign(o.recovery.reset, { keepOthers: 1 })],
    ["an id twice", (o) => Object.assign(o.recovery, { made: [hex(2, 32), hex(2, 32)] })],
    ["a recovery with another field", (o) => Object.assign(o.recovery, { extra: 1 })],
    ["a reset with another field", (o) => Object.assign(o.recovery.reset, { extra: 1 })],
    ["a reset with no active list", (o) => delete o.recovery.reset.active],
    ["half a new key", (o) => delete o.recovery.reset.replacement.receiving],
  ];
  for (const [what, change] of changes) fault(edited(states().recovering, change), what);
});

test("a write of a state the file would not read throws and keeps the old file", () => {
  const store = open();
  const s = states();
  store.write(s.paired);
  const zero = new Uint8Array(32);
  const removal = (more: Partial<NonNullable<PairingState["removal"]>>) => ({
    ...s.plain,
    removal: { devices: [zero], length: 3, left: [], ...more },
  });
  const bad: [string, PairingState][] = [
    ["join without a person", without(s.join, "person")],
    ["enrol with a person", { ...s.enrol, person }],
    ["enrolling without a genesis", without(s.enrolling, "genesis")],
    ["enrolling for another person", { ...s.enrolling, person }],
    ["empty host", { ...s.plain, relay: { ...relay, host: "" } }],
    ["port 0", { ...s.plain, relay: { ...relay, port: 0 } }],
    ["a port that is not a number", { ...s.plain, relay: { ...relay, port: Number.NaN } }],
    ["short relay key", { ...s.plain, relay: { ...relay, key: new Uint8Array(31) } }],
    ["short person", { ...s.plain, person: new Uint8Array(31) }],
    ["empty name", { ...s.joining, name: "" }],
    ["short id", { ...s.plain, pending: { ...entry(1), id: new Uint8Array(31) } }],
    ["empty removal", removal({ devices: [] })],
    ["a removal that left twice", removal({ left: [bytes(1, 32), bytes(1, 32)] })],
    ["a device both in the act and left", removal({ left: [zero] })],
    ["a short device that left", removal({ left: [new Uint8Array(31)] })],
    ["removal length 0", removal({ length: 0 })],
    ["a time that is not a number", { ...s.plain, seen: { [hex(0, 32)]: Number.NaN } }],
    ["an infinite time", { ...s.plain, seen: { [hex(0, 32)]: Number.POSITIVE_INFINITY } }],
    ["a negative time", { ...s.plain, seen: { [hex(0, 32)]: -1 } }],
    ["an empty label", { ...s.plain, labels: { [hex(0, 32)]: "" } }],
    ["a field the file does not have", { ...s.plain, secret: "x" } as PairingState],
  ];
  for (const [what, refused] of bad) {
    assert.throws(() => store.write(refused), PairingStateRefused, what);
  }
  assert.deepEqual(store.load(), s.paired, "the old file stays");
});

const bot = hex(0x2b, 32);

test("the display names and descriptions of bots are kept, an entry with neither is not written", () => {
  const paired = {
    ...states().plain,
    bots: { [bot]: { name: "Mini", description: "In the study" } },
  };
  assert.deepEqual(decodePairing(nodePrimitives, Buffer.from(encodePairing(paired))), paired);
  assert.equal(encodePairing(states().plain).includes("bots"), false);
  assert.equal(encodePairing({ ...states().plain, bots: { [bot]: {} } }).includes("bots"), false);
  const half = { ...states().plain, bots: { [bot]: { description: "d" }, [hex(1, 32)]: {} } };
  assert.deepEqual(decodePairing(nodePrimitives, Buffer.from(encodePairing(half))).bots, {
    [bot]: { description: "d" },
  });
});

test("the decoder checks the shape of bots alone", () => {
  // A name the Edit rule would refuse today never makes the store unreadable.
  const paired = {
    ...states().plain,
    bots: { [bot]: { name: "Claude Code", description: "x".repeat(500) } },
  };
  open().write(paired);
  assert.deepEqual(decodePairing(nodePrimitives, Buffer.from(encodePairing(paired))), paired);
  const bad: unknown[] = [
    { ["2b".repeat(31)]: { name: "x" } },
    { [bot]: { name: "" } },
    { [bot]: { name: 7 } },
    { [bot]: { nick: "x" } },
    { [bot]: { description: "" } },
    { [bot]: "x" },
    { ["zz".repeat(32)]: { name: "x" } },
    [],
  ];
  for (const bots of bad) {
    fault(
      edited(paired, (o) => Object.assign(o, { bots })),
      JSON.stringify(bots),
    );
  }
});

test("the folder is excluded from backup before its first file, and a failed exclusion refuses the setup", () => {
  const place = folder();
  const seen: [string, string[]][] = [];
  const store = new PairingStore(testHost(), place, (at) => seen.push([at, readdirSync(at)]));
  stores.push(store);
  assert.deepEqual(seen, [[place, []]]);
  store.setAvatar(bot, bytes(1, 3));
  assert.deepEqual(seen[1], [join(place, "avatars"), []], "the avatars' folder too");
  const refused = folder();
  assert.throws(
    () =>
      new PairingStore(testHost(), refused, () => {
        throw new Error("no");
      }),
    StoreError,
  );
  assert.deepEqual(readdirSync(refused), []);
  open(refused); // the refusal held no lock
});

test("the folder is made private and held by one process", () => {
  const place = folder();
  open(place);
  assert.equal(mode(place), 0o700);
  assert.throws(() => open(place), StoreBusy);
});

test("a folder that is a link, has other permissions or is a file is refused", () => {
  const link = folder();
  const target = folder();
  mkdirSync(target, { mode: 0o700 });
  symlinkSync(target, link);
  assert.throws(() => open(link), StoreError, "a symbolic link");
  const wide = folder();
  mkdirSync(wide);
  chmodSync(wide, 0o755);
  assert.throws(() => open(wide), StoreError, "permissions other than 0700");
  const plain = folder();
  writeFileSync(plain, "");
  assert.throws(() => open(plain), StoreError, "a file");
});

test("a closed store does nothing more", () => {
  const store = open();
  store.close();
  store.close();
  for (const call of [
    () => store.load(),
    () => store.write(states().plain),
    () => store.erase(),
    () => store.avatars(),
    () => store.setAvatar(bot, bytes(1, 1)),
    () => store.eraseAvatars(),
  ]) {
    assert.throws(call, StoreError);
  }
});

// The avatars.

test("an avatar is kept by bot in a file a bot, and read back", () => {
  const place = folder();
  const store = open(place);
  assert.deepEqual(store.avatars(), {}, "no folder, no avatar");
  const other = hex(0x2c, 32);
  store.setAvatar(bot, new Uint8Array([1, 2, 3]));
  store.setAvatar(other, new Uint8Array([4, 5]));
  assert.deepEqual(store.avatars(), {
    [bot]: new Uint8Array([1, 2, 3]),
    [other]: new Uint8Array([4, 5]),
  });
  const kept = new Uint8Array([9]);
  store.setAvatar(bot, kept);
  assert.deepEqual(store.avatars()[bot], new Uint8Array([9]), "the second replaces the first");
  assert.deepEqual(kept, new Uint8Array([9]), "the caller's bytes are as they were");
  const avatars = join(place, "avatars");
  assert.equal(mode(avatars), 0o700);
  assert.equal(mode(join(avatars, bot)), 0o600);
  assert.deepEqual(readdirSync(avatars).sort(), [bot, other].sort(), "no temporary file stays");
});

test("an avatar is removed with undefined, and removing one that is not there is no failure", () => {
  const place = folder();
  const store = open(place);
  store.setAvatar(bot, undefined); // no folder at all
  assert.equal(existsSync(join(place, "avatars")), false);
  store.setAvatar(bot, bytes(1, 1));
  store.setAvatar(bot, undefined);
  assert.deepEqual(store.avatars(), {});
  store.setAvatar(bot, undefined);
});

test("the read skips what is no avatar of ours", () => {
  const place = folder();
  const store = open(place);
  store.setAvatar(bot, bytes(1, 1));
  const avatars = join(place, "avatars");
  const limit = 1 << 20;
  const exact = hex(0x31, 32);
  writeFileSync(join(avatars, exact), bytes(7, limit));
  writeFileSync(join(avatars, hex(0x32, 32)), bytes(8, limit + 1));
  for (const name of [
    `${bot}.png`,
    hex(0xab, 32).toUpperCase(),
    bot.slice(2),
    "notes",
    `${bot}.tmp`,
  ]) {
    writeFileSync(join(avatars, name), "x");
  }
  mkdirSync(join(avatars, hex(0x33, 32))); // a folder under a bot's name cannot be read
  symlinkSync(join(avatars, bot), join(avatars, hex(0x34, 32)));
  assert.deepEqual(
    store.avatars(),
    { [bot]: bytes(1, 1), [exact]: bytes(7, limit) },
    "1 MiB is read, 1 MiB and a byte is skipped, a stray name is skipped",
  );
});

test("an avatar the store could not read back is refused at the write", () => {
  const store = open();
  assert.throws(() => store.setAvatar(bot, bytes(1, (1 << 20) + 1)), StoreError);
  for (const name of [hex(1, 16), "../x", bot.toUpperCase()]) {
    assert.throws(() => store.setAvatar(name, bytes(1, 1)), StoreError, name);
    assert.throws(() => store.setAvatar(name, undefined), StoreError, name);
  }
  store.setAvatar(bot, bytes(1, 1 << 20));
  assert.equal(store.avatars()[bot]?.length, 1 << 20);
});

test("erasing the avatars removes the folder and leaves the pairing file", () => {
  const place = folder();
  const store = open(place);
  store.write(states().plain);
  store.eraseAvatars(); // none yet
  store.setAvatar(bot, bytes(1, 1));
  store.eraseAvatars();
  assert.equal(existsSync(join(place, "avatars")), false);
  assert.deepEqual(store.avatars(), {});
  assert.ok(store.load(), "the pairing file is the pairing's own");
  store.setAvatar(bot, bytes(2, 1));
  assert.deepEqual(store.avatars(), { [bot]: bytes(2, 1) }, "the folder is made again");
});

test("erasing an avatars folder that is a link removes the link and nothing behind it", () => {
  const place = folder();
  const store = open(place);
  const elsewhere = join(place, "..", "elsewhere");
  mkdirSync(elsewhere, { mode: 0o700 });
  writeFileSync(join(elsewhere, bot), "x");
  symlinkSync(elsewhere, join(place, "avatars"));
  assert.throws(() => store.setAvatar(bot, bytes(1, 1)), StoreError, "a link is not written into");
  store.eraseAvatars();
  assert.equal(existsSync(join(place, "avatars")), false);
  assert.deepEqual(readdirSync(elsewhere), [bot]);
});

test("an avatars folder that is no folder of ours refuses the write", () => {
  const place = folder();
  const store = open(place);
  const avatars = join(place, "avatars");
  writeFileSync(avatars, "x"); // a file where the folder goes
  assert.throws(() => store.setAvatar(bot, bytes(1, 1)), StoreError);
  assert.deepEqual(store.avatars(), {});
  rmSync(avatars);
  mkdirSync(avatars);
  chmodSync(avatars, 0o755);
  assert.throws(
    () => store.setAvatar(bot, bytes(1, 1)),
    StoreError,
    "a folder with other permissions is refused as the store's own is",
  );
});

test("erase and removing an avatar take the temporary file an interrupted write left", () => {
  const place = folder();
  const store = open(place);
  const other = hex(0x2c, 32);
  store.write(states().paired);
  writeFileSync(`${file(place)}.tmp`, '{"version":1,"sta');
  store.erase();
  assert.equal(existsSync(`${file(place)}.tmp`), false);
  writeFileSync(`${file(place)}.tmp`, "{"); // a first write interrupted: no file yet
  store.erase();
  assert.equal(existsSync(`${file(place)}.tmp`), false);

  const avatars = join(place, "avatars");
  store.setAvatar(bot, bytes(1, 1));
  store.setAvatar(other, bytes(2, 1));
  writeFileSync(join(avatars, `${bot}.tmp`), "x");
  writeFileSync(join(avatars, `${other}.tmp`), "y");
  store.setAvatar(bot, undefined);
  assert.deepEqual(readdirSync(avatars).sort(), [other, `${other}.tmp`], "the other bot's stay");
  writeFileSync(join(avatars, `${bot}.tmp`), "x"); // no avatar, the leftover alone
  store.setAvatar(bot, undefined);
  assert.equal(existsSync(join(avatars, `${bot}.tmp`)), false);
});

/**
 * Runs `work` and returns the folders it flushed, by path among `folders`. The first flush of
 * `failing` throws as a disk's would.
 */
function flushes(folders: string[], work: () => void, failing?: string): string[] {
  const seen: string[] = [];
  const real = fs.fsyncSync;
  let fail = failing !== undefined;
  const spy = mock.method(fs, "fsyncSync", (fd: number) => {
    const { ino } = fs.fstatSync(fd);
    const at = folders.find((path) => existsSync(path) && statSync(path).ino === ino);
    if (at === failing && fail) {
      fail = false;
      throw Object.assign(new Error("EIO"), { code: "EIO" });
    }
    if (at) seen.push(at);
    real(fd);
  });
  syncBuiltinESMExports();
  try {
    work();
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  return seen;
}

test("a retry after a flush that failed flushes the folder again", () => {
  const place = folder();
  const store = open(place);
  const avatars = join(place, "avatars");
  const both = [place, avatars];
  const retried = (act: () => void, failing: string) =>
    flushes(
      both,
      () => {
        assert.throws(act, StoreError);
        act();
      },
      failing,
    );

  const write = () => store.setAvatar(bot, bytes(1, 1));
  assert.ok(retried(write, place).includes(place), "the entry of avatars/, after a write");
  const remove = () => store.setAvatar(bot, undefined);
  assert.ok(retried(remove, avatars).includes(avatars), "the avatar's entry, after a removal");
  const eraseAll = () => store.eraseAvatars();
  assert.ok(retried(eraseAll, place).includes(place), "the folder's entry, after all are erased");
  assert.deepEqual(flushes(both, remove), [place], "a removal with no folder flushes it too");
});

test("an avatars folder that cannot be looked at is a StoreError that names no path", () => {
  const place = folder();
  const store = open(place);
  store.setAvatar(bot, bytes(1, 1));
  chmodSync(place, 0o000);
  try {
    for (const act of [
      () => store.setAvatar(bot, bytes(1, 1)),
      () => store.setAvatar(bot, undefined),
      () => store.eraseAvatars(),
    ]) {
      assert.throws(
        act,
        (error: Error) => error instanceof StoreError && !error.message.includes(place),
      );
    }
  } finally {
    chmodSync(place, 0o700);
  }
  assert.deepEqual(store.avatars(), { [bot]: bytes(1, 1) });
});

test("a joining state holds an entry, each field read, and no other stage holds one", () => {
  const s = states();
  const entering = s.joining;
  const store = open();
  store.write(entering);
  assert.deepEqual(store.load(), entering);
  faultFrom({ ...s.joining, proof: bytes(5, 3309) }, "a proof beside the entry");
  faultFrom(without(s.joining, "entry"), "no entry");
  for (const other of [s.enrol, s.join, s.enrolling, s.recovering, s.recovered, s.paired, s.plain])
    faultFrom({ ...other, entry: kept() }, `${other.stage} with an entry`);
  for (const [what, change] of [
    ["another field", { extra: 1 }],
    ["a secret", { secret: hex(1, 32) }],
    ["a short token", { token: hex(1, 31) }],
    ["a box that is no hex", { box: "zz" }],
    ["a short code", { code: hex(1, 12) }],
    ["a code value past the alphabet", { code: hex(32, 13) }],
    ["a flag that is no flag", { asking: 1 }],
  ] as const)
    fault(
      edited(entering, (o) => Object.assign(o.entry, change)),
      what,
    );
  fault(
    edited(entering, (o) => delete o.entry.shown),
    "no shown",
  );
});
