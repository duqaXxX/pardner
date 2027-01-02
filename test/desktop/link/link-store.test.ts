/**
 * The link's store (P1 design 2.3): what a write leaves, what a load gives back, and the cases where
 * it starts again or refuses. No relay: the writes are the shapes `AppLink` hands over.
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
  type LinkIdentity,
  LinkStore,
  LinkStoreMismatch,
  type LinkStoreNote,
  StoreClaimed,
} from "../../../app/link/link-store.ts";
import { StoreBusy, StoreError } from "../../../app/link/store-disk.ts";
import { RenamedOnly } from "../../../src/platform-js/key-files.ts";
import { Boxes } from "../../../src/protocol/app-outbox.ts";
import { concat } from "../../../src/protocol/bytes.ts";
import type { AppOutbox, AppPersist } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import { testHost } from "../../support/link-host.ts";

const bytes = (n: number, length: number) => new Uint8Array(length).fill(n);
const id = (n: number) => bytes(n, 32);
const identity: LinkIdentity = {
  signing: bytes(1, 65),
  receiving: bytes(2, 65),
  relay: bytes(3, 65),
};
const other: LinkIdentity = { ...identity, relay: bytes(7, 65) };

const roots: string[] = [];
const stores: LinkStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    try {
      chmodSync(join(root, "link"), 0o700);
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-link-store-"));
  roots.push(root);
  return join(root, "link");
}
function open(place: string, who = identity, notes: LinkStoreNote[] = []): LinkStore {
  const store = new LinkStore(
    testHost(),
    place,
    who,
    () => {},
    (note) => notes.push(note),
  );
  stores.push(store);
  return store;
}
/** The state a new process loads from `place`. */
function reload(place: string, who = identity) {
  for (const store of stores.splice(0)) store.close();
  return open(place, who).load();
}
function reloadOutbox(place: string, who = identity) {
  for (const store of stores.splice(0)) store.close();
  return open(place, who).loadOutbox();
}

const kept = (n?: number, more: Partial<AppPersist["kept"]> = {}): AppPersist["kept"] => ({
  head: n === undefined ? undefined : { n, chain: bytes(9, 32), mark: bytes(8, 32) },
  putBack: false,
  // As a write of a link that has none: no list is sent, and the stored one stays.
  fed: undefined as unknown as AppPersist["kept"]["fed"],
  ...more,
});
const write = (store: LinkStore, k: AppPersist["kept"], more: Omit<AppPersist, "kept"> = {}) =>
  store.write({ kept: k, ...more });
const mismatch = (body: () => void, what = "") => assert.throws(body, LinkStoreMismatch, what);
const path = (place: string, name: string) => join(place, name);
const json = (place: string, name: string) =>
  JSON.parse(readFileSync(path(place, name), "utf8")) as Record<string, unknown>;
const edit = (place: string, name: string, change: (o: Record<string, unknown>) => void) => {
  const o = json(place, name);
  change(o);
  writeFileSync(path(place, name), JSON.stringify(o));
};
/** The link's files in `place`, the lock's apart. */
const files = (place: string) =>
  readdirSync(place).filter((name) => /^(link|outbox)[-.]/.test(name));
const mode = (file: string) => statSync(file).mode & 0o777;

/** `body` with every `fsync` of a folder failing, as the flush after a rename can. */
function withoutFolderSync(body: () => void) {
  const real = fs.fsyncSync;
  const failing = mock.method(fs, "fsyncSync", (fd: number) => {
    if (fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error("EIO"), { code: "EIO" });
    real(fd);
  });
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    failing.mock.restore();
    syncBuiltinESMExports();
  }
}

/** What an app that kept an index of every item wrote in `place`: its count in `link.json`, and its two files. */
function indexed(place: string) {
  edit(place, "link.json", (o) => Object.assign(o, { count: 2, items: 1 }));
  writeFileSync(path(place, "link-ids"), concat([id(1), id(2)]));
  writeFileSync(path(place, "link-items"), bytes(4, 65));
}

test("the store of an app that kept an index is read without it, and its two files go at the load", () => {
  const place = folder();
  write(open(place), kept(2, { putBack: true, fed: [fed(1, 1)] }), { incarnation: bytes(5, 16) });
  indexed(place);
  assert.deepEqual(reload(place), {
    head: { n: 2, chain: bytes(9, 32), mark: bytes(8, 32) },
    putBack: true,
    fault: false,
    fed: [fed(1, 1)],
    incarnation: bytes(5, 16),
  });
  assert.deepEqual(files(place), ["link.json"]);
  write(stores[0] as LinkStore, kept(3));
  assert.deepEqual(files(place), ["link.json"]);
  assert.deepEqual(
    ["count", "items"].filter((name) => name in json(place, "link.json")),
    [],
  );
  assert.equal(reload(place)?.head?.n, 3);
});

test("the index's files go with a store that is not read, one of them alone too, and one that cannot be removed stops nothing", () => {
  const place = folder();
  write(open(place), kept(1));
  indexed(place);
  rmSync(path(place, "link-ids"));
  assert.equal(reload(place, other), undefined);
  assert.deepEqual(files(place), ["link.json"]);
  mkdirSync(path(place, "link-items")); // no file, which `remove` refuses
  assert.equal(reload(place)?.head?.n, 1);
});

test("erase removes the files of an index no load has removed", () => {
  const place = folder();
  write(open(place), kept(1));
  indexed(place);
  for (const store of stores.splice(0)) store.close();
  LinkStore.erase(testHost(), place, () => {});
  assert.deepEqual(readdirSync(place), []);
});

test("no store is a fresh device", () => {
  assert.equal(open(folder()).load(), undefined);
});

test("what is written is given back", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(), { incarnation: bytes(5, 16) });
  write(store, kept(3));
  write(store, kept(4));
  assert.deepEqual(reload(place), {
    head: { n: 4, chain: bytes(9, 32), mark: bytes(8, 32) },
    putBack: false,
    fault: false,
    fed: [],
    incarnation: bytes(5, 16),
  });
  assert.equal(mode(path(place, "link.json")), 0o600);
});

const fed = (channel: number, name: number) => ({
  channel: id(channel),
  device: id(7),
  name: bytes(name, 16),
});

test("the names covered outside the sequence are kept whole", () => {
  const place = folder();
  let store = open(place);
  write(store, kept(1, { fed: [fed(1, 1), fed(2, 2)] }));
  write(store, kept(1)); // a write with no list leaves the stored one
  assert.deepEqual(reload(place)?.fed, [fed(1, 1), fed(2, 2)]);
  store = stores[0] as LinkStore;
  write(store, kept(1, { fed: [fed(2, 2)] })); // a channel's deletion shortened it
  assert.deepEqual(reload(place)?.fed, [fed(2, 2)]);
  write(stores[0] as LinkStore, kept(1, { fed: [] }));
  assert.deepEqual(reload(place)?.fed, []);
});

test("a fed name of another shape is a mismatch, and a stored one that does not read is a fresh device", () => {
  const place = folder();
  const store = open(place);
  mismatch(() => write(store, kept(1, { fed: [{ ...fed(1, 1), name: bytes(1, 5) }] })));
  mismatch(() => write(store, kept(1, { fed: "x" as never })));
  write(store, kept(1, { fed: [fed(1, 1)] }));
  edit(place, "link.json", (o) => {
    o.fed = [{ channel: "zz" }];
  });
  assert.equal(reload(place), undefined);
});

test("a put-back and a fault are kept", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(1, { putBack: true }));
  write(store, kept(1), { fault: true });
  const loaded = reload(place);
  assert.equal(loaded?.putBack, true, "a put-back is never taken back by a later write");
  assert.equal(loaded?.fault, true);
});

test("another pairing's store is not read", () => {
  const place = folder();
  write(open(place), kept(1));
  assert.equal(reload(place, other), undefined);
  for (const field of ["signing", "receiving"] as const) {
    assert.equal(reload(place, { ...identity, [field]: bytes(7, 65) }), undefined, field);
  }
  assert.equal(reload(place)?.head?.n, 1, "and its own is still read");
});

test("a failed write leaves the last one written", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(1));
  chmodSync(place, 0o500);
  assert.throws(() => write(store, kept(2), { fault: true }), StoreError);
  chmodSync(place, 0o700);
  const loaded = reload(place);
  assert.equal(loaded?.fault, false);
  assert.equal(loaded?.head?.n, 1);
});

test("a store that does not read is a fresh device, which is noted and written over", () => {
  const place = folder();
  write(open(place), kept(1));
  for (const store of stores.splice(0)) store.close();
  const good = readFileSync(path(place, "link.json"), "utf8");
  const damaged: [string, (o: Record<string, unknown>) => void][] = [
    ["another version", (o) => Object.assign(o, { version: 2 })],
    ["a flag that is no boolean", (o) => Object.assign(o, { putBack: 0 })],
    ["no incarnation field", (o) => delete o.incarnation],
    ["a short incarnation", (o) => Object.assign(o, { incarnation: "00" })],
    ["no head field", (o) => delete o.head],
    ["a head with no chain", (o) => Object.assign(o, { head: { n: 1 } })],
    ["a head at no whole number", (o) => Object.assign(o.head as object, { n: 0.5 })],
    ["a fed that is no list", (o) => Object.assign(o, { fed: {} })],
    ["a key in upper case", (o) => Object.assign(o, { signing: "0A".repeat(65) })],
  ];
  const texts = damaged.map(([what, change]) => {
    const o = JSON.parse(good) as Record<string, unknown>;
    change(o);
    return [what, JSON.stringify(o)];
  });
  for (const [what, text] of [...texts, ["empty", ""], ["a list", "[]"], ["null", "null"]]) {
    writeFileSync(path(place, "link.json"), text as string);
    const notes: LinkStoreNote[] = [];
    const store = open(place, identity, notes);
    assert.equal(store.load(), undefined, what);
    assert.deepEqual(notes, ["link-store-restarted"], what);
    store.close();
  }
  const store = open(place);
  assert.equal(store.load(), undefined);
  write(store, kept(1));
  assert.equal(reload(place)?.head?.n, 1);
});

test("a second store on the same folder is busy, and the lock goes with the store", () => {
  const place = folder();
  const first = open(place);
  assert.throws(() => open(place), StoreBusy);
  first.close();
  first.close(); // a second call does nothing
  open(place);
});

test("the folder is the owner's alone, its parent made too", () => {
  const place = join(folder(), "deeper", "link");
  open(place);
  assert.equal(mode(place), 0o700);
});

test("a folder open to others is refused", () => {
  const place = folder();
  mkdirSync(place);
  chmodSync(place, 0o755);
  assert.throws(() => open(place), StoreError);
});

test("the folder is excluded from backup before its first file, and a failed exclusion refuses the setup", () => {
  const place = folder();
  const seen: string[][] = [];
  const store = new LinkStore(testHost(), place, identity, (at) => {
    assert.equal(at, place);
    seen.push(readdirSync(at));
  });
  stores.push(store);
  assert.deepEqual(seen, [[]]);
  store.close();
  const refused = folder();
  const fail = () => {
    throw new Error("no");
  };
  assert.throws(() => new LinkStore(testHost(), refused, identity, fail), StoreError);
  assert.deepEqual(readdirSync(refused), []);
  assert.throws(() => LinkStore.erase(testHost(), refused, fail), StoreError);
  open(refused); // the refusal held no lock
});

test("a write of another shape is a mismatch, and nothing is written", () => {
  const place = folder();
  const store = open(place);
  const wrong: unknown[] = [
    undefined,
    null,
    { incarnation: bytes(1, 16) },
    { kept: { ...kept(), putBack: 1 } },
    { kept: { ...kept(), head: { n: 1, chain: bytes(9, 31), mark: bytes(8, 32) } } },
    { kept: { ...kept(), head: { n: -1, chain: bytes(9, 32), mark: bytes(8, 32) } } },
    { kept: kept(), incarnation: bytes(1, 15) },
  ];
  for (const what of wrong) {
    mismatch(() => store.write(what as AppPersist), JSON.stringify(what));
  }
  assert.deepEqual(readdirSync(place), []);
});

test("a link.json that is a symbolic link is not followed, and no error names a path", () => {
  const place = folder();
  write(open(place), kept(1));
  for (const store of stores.splice(0)) store.close();
  const elsewhere = join(place, "..", "elsewhere.json");
  writeFileSync(elsewhere, readFileSync(path(place, "link.json")));
  rmSync(path(place, "link.json"));
  symlinkSync(elsewhere, path(place, "link.json"));
  assert.throws(
    () => open(place).load(),
    (error: Error) => error instanceof StoreError && !error.message.includes(place),
  );
});

test("one connection at a time claims the store", () => {
  const store = open(folder());
  store.claim();
  assert.throws(() => store.claim(), StoreClaimed);
  store.release();
  store.claim();
});

test("a closed store takes no claim, and no load or write", () => {
  const store = open(folder());
  store.claim();
  store.release();
  store.close();
  assert.throws(() => store.claim(), StoreClaimed);
  for (const call of [
    () => store.load(),
    () => store.loadOutbox(),
    () => write(store, kept(1)),
    () => store.writeOutbox(outbox()),
  ]) {
    assert.throws(call, StoreError);
  }
});

// The app outbox (new channel design 4).

/** A creation, and a channel with a built item that answers a message (a decision) and a plain text. */
function outbox(): AppOutbox {
  const full = {
    name: bytes(1, 16),
    ...head("decision"),
    to: id(9),
    re: { device: id(9), name: bytes(7, 16) },
    thread: { device: id(8), name: bytes(13, 16) },
    content: '{"text":"/bind /work"}',
    files: [],
    incarnation: bytes(6, 16),
    built: { signed: bytes(4, 90), signature: bytes(5, 64) },
  };
  const plain = { name: bytes(2, 16), ...head("text"), content: "hello", files: [] };
  return {
    pending: { signed: bytes(3, 70), sig: bytes(3, 64) },
    space: { signed: bytes(8, 70), sig: bytes(8, 64) },
    channels: [{ channel: id(5), items: [full, plain] }],
    // Names the person set that are not read back: a channel's with its channel, and the setup name.
    names: [
      {
        row: "channel-name",
        channel: id(5),
        name: bytes(11, 16),
        content: '{"name":"docs"}',
        setup: false,
      },
      { row: "person", name: bytes(12, 16), content: '{"name":"Ada"}', setup: true },
    ],
  };
}
const empty = (): AppOutbox => ({ pending: null, channels: [] });

test("no outbox file is no outbox", () => {
  assert.equal(open(folder()).loadOutbox(), undefined);
});

test("an outbox is given back", () => {
  const place = folder();
  open(place).writeOutbox(outbox());
  assert.deepEqual(reloadOutbox(place), outbox());
});

test("what is given back is what the protocol's own reader takes", () => {
  const place = folder();
  const self = id(4); // the app whose store it is
  const snapshot = new Boxes(outbox(), self).snapshot();
  assert.equal(snapshot.channels[0]?.items.length, 2, "the reader kept both items");
  open(place).writeOutbox(snapshot);
  const loaded = reloadOutbox(place);
  assert.deepEqual(new Boxes(loaded, self).snapshot(), snapshot);
});

test("an unreadable names field drops the names alone", () => {
  for (const names of ["not a list", [{ name: "@@" }]]) {
    const place = folder();
    open(place).writeOutbox(outbox());
    edit(place, "outbox.json", (o) => {
      o.names = names;
    });
    const loaded = reloadOutbox(place);
    assert.ok(loaded, "the rest of the outbox is kept");
    assert.equal("names" in loaded, false);
    assert.deepEqual(loaded.pending, outbox().pending);
    assert.deepEqual(loaded.channels, outbox().channels);
  }
});

test("an outbox with no space field is read", () => {
  const place = folder();
  open(place).writeOutbox(outbox());
  assert.ok("space" in json(place, "outbox.json"), "the space's creation has its own field");
  edit(place, "outbox.json", (o) => {
    delete o.space;
  });
  const loaded = reloadOutbox(place);
  assert.equal(loaded && "space" in loaded, false);
  assert.deepEqual(loaded?.pending, outbox().pending);
});

test("an empty outbox is given back with its creation null", () => {
  const place = folder();
  open(place).writeOutbox(empty());
  assert.deepEqual(reloadOutbox(place), empty());
});

test("the file holds base64 and omits what is absent", () => {
  const place = folder();
  const what = outbox();
  const [first] = what.channels;
  // As the link gives an item: its absent fields are there and `undefined`.
  Object.assign(first?.items[1] as object, { to: undefined, re: undefined, built: undefined });
  open(place).writeOutbox(what);
  const file = json(place, "outbox.json") as {
    version: number;
    pending: { signed: string };
    channels: { items: Record<string, unknown>[] }[];
  };
  assert.equal(file.version, 2);
  assert.equal(file.pending.signed, Buffer.from(bytes(3, 70)).toString("base64"));
  assert.deepEqual(Object.keys(file.channels[0]?.items[1] ?? {}).sort(), [
    "closes",
    "content",
    "files",
    "name",
    "topic",
    "type",
  ]);
});

test("an outbox is written whole under a temporary name with none left", () => {
  const place = folder();
  const store = open(place);
  store.writeOutbox(outbox());
  store.writeOutbox(empty());
  assert.equal(existsSync(path(place, "outbox.json.tmp")), false);
  assert.deepEqual(store.loadOutbox()?.channels, [], "the second write replaced the first whole");
  assert.equal(mode(path(place, "outbox.json")), 0o600);
});

test("an outbox that does not read is empty, noted and written over", () => {
  const place = folder();
  const notes: LinkStoreNote[] = [];
  const store = open(place, identity, notes);
  store.writeOutbox(empty());
  const own = json(place, "outbox.json"); // this pairing's: the field under test alone is wrong
  const wrong = (change: Record<string, unknown>) => JSON.stringify({ ...own, ...change });
  const garbage = [
    "not json",
    "[]",
    wrong({ version: 1 }), // an app before the message header changed: nothing of it is read
    wrong({ version: 3 }),
    wrong({ pending: { signed: "@@", sig: "AA==" } }),
    wrong({ pending: { signed: "AAA", sig: "AA==" } }),
    wrong({ pending: { signed: "@@@@", sig: "AA==" } }),
    wrong({ pending: { signed: "AA-_", sig: "AA==" } }),
    wrong({ pending: 1 }),
    wrong({ space: [] }),
    wrong({ channels: 3 }),
  ];
  for (const text of garbage) {
    writeFileSync(path(place, "outbox.json"), text);
    notes.length = 0;
    assert.equal(store.loadOutbox(), undefined, text);
    assert.deepEqual(notes, ["outbox-restarted"], text);
    store.writeOutbox(outbox());
    assert.deepEqual(store.loadOutbox(), outbox());
  }
});

test("an outbox that cannot be read now throws", () => {
  const place = folder();
  const store = open(place);
  store.writeOutbox(outbox());
  chmodSync(path(place, "outbox.json"), 0o000);
  try {
    assert.throws(() => store.loadOutbox(), StoreError);
  } finally {
    chmodSync(path(place, "outbox.json"), 0o600);
  }
});

test("a text with characters outside ASCII is given back", () => {
  const place = folder();
  const what = empty();
  const content = "perché \u{1f642}  end";
  what.channels = [
    { channel: id(5), items: [{ name: bytes(2, 16), ...head("text"), content, files: [] }] },
  ];
  open(place).writeOutbox(what);
  assert.equal(reloadOutbox(place)?.channels[0]?.items[0]?.content, content);
});

test("an outbox write of another shape is a mismatch", () => {
  const store = open(folder());
  const wrong: unknown[] = [
    null,
    { pending: null, channels: "x" },
    { pending: null },
    { pending: {}, channels: [] },
    { pending: null, space: {}, channels: [] },
    { pending: null, channels: [{ n: Number.NaN }] },
    { pending: null, channels: [{ n: 1n }] },
  ];
  for (const what of wrong) mismatch(() => store.writeOutbox(what as AppOutbox));
});

test("a failed outbox write leaves the last one written", () => {
  const place = folder();
  const store = open(place);
  store.writeOutbox(outbox());
  chmodSync(place, 0o500);
  assert.throws(() => store.writeOutbox(empty()), StoreError);
  chmodSync(place, 0o700);
  assert.deepEqual(reloadOutbox(place), outbox());
});

test("erase removes the outbox with the link, and keeps the folder", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(1));
  store.writeOutbox(outbox());
  assert.throws(
    () => LinkStore.erase(testHost(), place, () => {}),
    StoreBusy,
    "a store holds the folder",
  );
  store.close();
  LinkStore.erase(testHost(), place, () => {});
  assert.deepEqual(readdirSync(place), []);
  assert.equal(reloadOutbox(place), undefined);
});

test("an outbox of another pairing is not loaded", () => {
  const place = folder();
  open(place).writeOutbox(outbox());
  assert.equal(reloadOutbox(place, other), undefined, "its prompts are not this pairing's");
  assert.deepEqual(reloadOutbox(place), outbox(), "and its own is still read");
});

test("erase leaves no temporary file, and a folder that is absent is no failure", () => {
  const place = folder();
  LinkStore.erase(testHost(), place, () => {});
  for (const name of ["link.json.tmp", "outbox.json.tmp"]) writeFileSync(path(place, name), "x");
  LinkStore.erase(testHost(), place, () => {});
  assert.deepEqual(readdirSync(place), []);
});

test("a write that throws RenamedOnly took effect: the next one starts from it", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(1));
  withoutFolderSync(() => {
    assert.throws(() => write(store, kept(2), { fault: true }), RenamedOnly);
  });
  // With no head of its own: it keeps the last one written.
  write(store, kept());
  const loaded = reload(place);
  assert.equal(loaded?.head?.n, 2, "the renamed write's head stays");
  assert.equal(loaded?.fault, true);
  withoutFolderSync(() => {
    assert.throws(() => (stores[0] as LinkStore).writeOutbox(outbox()), RenamedOnly);
  });
  assert.deepEqual(reloadOutbox(place), outbox());
});
