/**
 * The link's store (P1 design 2.3): what a write leaves, what a load gives back, and the cases where
 * it starts again or refuses, two crash
 * cases among them. No relay: the writes are the shapes `AppLink` hands over.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, mock, test } from "node:test";
import { pathToFileURL } from "node:url";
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
import { testHost } from "../../support/link-host.ts";
import { idList, itemList, itemRecords } from "../../support/records.ts";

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
  const loaded = open(place, who).load();
  return (
    loaded && {
      ...loaded,
      ids: idList(loaded.ids),
      items: itemList(loaded.items ?? itemRecords([])),
    }
  );
}
function reloadOutbox(place: string, who = identity) {
  for (const store of stores.splice(0)) store.close();
  return open(place, who).loadOutbox();
}

const kept = (
  from: number,
  ids: Uint8Array[],
  n?: number,
  more: Partial<AppPersist["kept"]> = {},
): AppPersist["kept"] => ({
  from,
  ids: concat(ids),
  head: n === undefined ? undefined : { n, chain: bytes(9, 32), sig: bytes(8, 64) },
  putBack: false,
  // As a write of a link that has none: no list is sent, and the stored one stays.
  fed: undefined as unknown as AppPersist["kept"]["fed"],
  itemsFrom: 0,
  items: undefined as unknown as AppPersist["kept"]["items"],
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

test("the bytes of link-ids and link-items are fixed: an app reads the files another version wrote", () => {
  const place = folder();
  const items = itemRecords([{ kind: 4, channel: id(6), header: id(7) }, { kind: 1 }]).since(0);
  write(open(place), kept(0, [id(1), id(2)], undefined, { items }));
  assert.deepEqual(
    new Uint8Array(readFileSync(path(place, "link-ids"))),
    concat([bytes(1, 32), bytes(2, 32)]),
  );
  assert.deepEqual(
    new Uint8Array(readFileSync(path(place, "link-items"))),
    concat([bytes(4, 1), bytes(6, 32), bytes(7, 32), bytes(1, 1), bytes(0, 64)]),
    "the kind, the channel, the header's digest, zeros for what is absent",
  );
});

test("no store is a fresh device", () => {
  assert.equal(open(folder()).load(), undefined);
});

test("what is written is given back", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, []), { incarnation: bytes(5, 16) });
  write(store, kept(0, [id(1), id(2), id(3)], 3));
  write(store, kept(3, [id(4)], 4));
  assert.deepEqual(reload(place), {
    ids: [id(1), id(2), id(3), id(4)],
    items: [],
    head: { n: 4, chain: bytes(9, 32), sig: bytes(8, 64) },
    putBack: false,
    fault: false,
    fed: [],
    incarnation: bytes(5, 16),
  });
  for (const name of ["link.json", "link-ids"]) assert.equal(mode(path(place, name)), 0o600, name);
});

const item = (kind: number, channel?: number, header?: number) => ({
  kind,
  ...(channel !== undefined && { channel: id(channel) }),
  ...(header !== undefined && { header: id(header) }),
});
const items = (itemsFrom: number, list: ReturnType<typeof item>[]) => ({
  itemsFrom,
  items: itemRecords(list).since(0),
});

test("what was read at each position is given back, appended as the ids are", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, [id(1), id(2)], 2, items(0, [item(1), item(4, 5, 6)])));
  write(store, kept(2, [id(3)], 3, items(2, [item(3, 5)])));
  write(store, kept(3, [], 3)); // a write with no items leaves the stored ones
  assert.deepEqual(reload(place)?.items, [item(1), item(4, 5, 6), item(3, 5)]);
  assert.equal(statSync(path(place, "link-items")).size, 3 * 65);
  assert.equal(mode(path(place, "link-items")), 0o600);
});

test("a store written before the items loads with none, and its next write gives them all from 0", () => {
  const place = folder();
  write(open(place), kept(0, [id(1), id(2)], 2));
  edit(place, "link.json", (o) => {
    delete o.items; // as an app before them wrote it
  });
  const loaded = reload(place);
  assert.deepEqual(loaded?.ids, [id(1), id(2)]);
  assert.deepEqual(loaded?.items, []);
  const store = stores[0] as LinkStore;
  mismatch(
    () => write(store, kept(2, [], 2, items(1, [item(1)]))),
    "items from past the stored count",
  );
  write(store, kept(2, [], 2, items(0, [item(1), item(4, 5, 6)])));
  assert.deepEqual(reload(place)?.items, [item(1), item(4, 5, 6)]);
});

test("an item of another shape is a mismatch, and a short items file gives the whole records it holds", () => {
  const place = folder();
  const store = open(place);
  const good = items(0, [item(1), item(4, 5, 6)]).items;
  for (const [what, bad] of [
    ["a kind of 0", items(0, [item(1), { kind: 0 }]).items],
    ["half an item", good.subarray(0, 65 + 10)],
    ["values", [item(1)]],
  ] as const)
    mismatch(
      () => write(store, kept(0, [id(1)], 1, { itemsFrom: 0, items: bad as Uint8Array })),
      what,
    );
  write(store, kept(0, [id(1), id(2)], 2, items(0, [item(1), item(4, 5, 6)])));
  truncateSync(path(place, "link-items"), 65 + 10);
  const loaded = reload(place);
  assert.deepEqual(loaded?.items, [item(1)]);
  assert.deepEqual(loaded?.ids, [id(1), id(2)], "the ids stay");
  write(stores[0] as LinkStore, kept(2, [], 2, items(1, [item(4, 5, 6)])));
  assert.deepEqual(reload(place)?.items, [item(1), item(4, 5, 6)]);
});

const fed = (channel: number, name: number) => ({
  channel: id(channel),
  device: id(7),
  name: bytes(name, 16),
});

test("the names covered outside the sequence are kept whole", () => {
  const place = folder();
  let store = open(place);
  write(store, kept(0, [id(1)], 1, { fed: [fed(1, 1), fed(2, 2)] }));
  write(store, kept(1, [], 1)); // a write with no list leaves the stored one
  assert.deepEqual(reload(place)?.fed, [fed(1, 1), fed(2, 2)]);
  store = stores[0] as LinkStore;
  write(store, kept(1, [], 1, { fed: [fed(2, 2)] })); // a channel's deletion shortened it
  assert.deepEqual(reload(place)?.fed, [fed(2, 2)]);
  write(stores[0] as LinkStore, kept(1, [], 1, { fed: [] }));
  assert.deepEqual(reload(place)?.fed, []);
});

test("a fed name of another shape is a mismatch, and a stored one that does not read is a fresh device", () => {
  const place = folder();
  const store = open(place);
  mismatch(() => write(store, kept(0, [id(1)], 1, { fed: [{ ...fed(1, 1), name: bytes(1, 5) }] })));
  mismatch(() => write(store, kept(0, [id(1)], 1, { fed: "x" as never })));
  write(store, kept(0, [id(1)], 1, { fed: [fed(1, 1)] }));
  edit(place, "link.json", (o) => {
    o.fed = [{ channel: "zz" }];
  });
  assert.equal(reload(place), undefined);
});

test("a put-back and a fault are kept", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, [id(1)], 1, { putBack: true }));
  write(store, kept(1, [], 1), { fault: true });
  const loaded = reload(place);
  assert.equal(loaded?.putBack, true, "a put-back is never taken back by a later write");
  assert.equal(loaded?.fault, true);
});

test("another pairing's store is not read", () => {
  const place = folder();
  write(open(place), kept(0, [id(1)], 1));
  assert.equal(reload(place, other), undefined);
  for (const field of ["signing", "receiving"] as const) {
    assert.equal(reload(place, { ...identity, [field]: bytes(7, 65) }), undefined, field);
  }
  assert.deepEqual(reload(place)?.ids, [id(1)], "and its own is still read");
});

test("bytes a crash left past the count are ignored, then written over", () => {
  const place = folder();
  write(open(place), kept(0, [id(1), id(2)], 2));
  appendFileSync(path(place, "link-ids"), bytes(0xee, 40)); // a write whose link.json never came
  assert.equal(reload(place)?.ids.length, 2);
  write(stores[0] as LinkStore, kept(2, [id(3)], 3));
  assert.deepEqual(reload(place)?.ids, [id(1), id(2), id(3)]);
  assert.equal(statSync(path(place, "link-ids")).size, 3 * 32);
});

test("a short ids file gives the ids it holds and keeps the rest", () => {
  const place = folder();
  write(open(place), kept(0, [id(1), id(2), id(3)], 3, { putBack: true }));
  truncateSync(path(place, "link-ids"), 32 + 10); // one whole id and part of the next
  for (const store of stores.splice(0)) store.close();
  const notes: LinkStoreNote[] = [];
  const store = open(place, identity, notes);
  const loaded = store.load();
  assert.ok(loaded);
  assert.deepEqual(idList(loaded.ids), [id(1)]);
  assert.equal(loaded.putBack, true);
  assert.deepEqual(notes, ["link-ids-short"]);
  // The link writes from the count it was given: one.
  write(store, kept(1, [id(2)], 2));
  mismatch(() => write(store, kept(3, [], 3)), "a write from past the stored count");
});

test("an ids file that is gone gives no id and keeps the rest", () => {
  const place = folder();
  write(open(place), kept(0, [id(1)], 1));
  rmSync(path(place, "link-ids"));
  const loaded = reload(place);
  assert.deepEqual(loaded?.ids, []);
  assert.equal(loaded?.head?.n, 1);
});

test("a cut past the file's end is refused", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, [id(1), id(2)], 2));
  truncateSync(path(place, "link-ids"), 32); // shortened under the running store
  assert.throws(() => write(store, kept(2, [id(3)], 3)), StoreError, "zeros would read as ids");
  assert.equal(statSync(path(place, "link-ids")).size, 32, "nothing written");
});

test("a failed write leaves the last one written", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, [id(1)], 1));
  chmodSync(place, 0o500);
  assert.throws(() => write(store, kept(1, [id(2)], 2), { fault: true }), StoreError);
  chmodSync(place, 0o700);
  const loaded = reload(place);
  assert.equal(loaded?.fault, false);
  assert.equal(loaded?.head?.n, 1);
  assert.deepEqual(loaded?.ids, [id(1)]);
});

test("a store that does not read is a fresh device, which is noted and written over", () => {
  const place = folder();
  write(open(place), kept(0, [id(1)], 1));
  for (const store of stores.splice(0)) store.close();
  const good = readFileSync(path(place, "link.json"), "utf8");
  const damaged: [string, (o: Record<string, unknown>) => void][] = [
    ["another version", (o) => Object.assign(o, { version: 2 })],
    ["a count that is no number", (o) => Object.assign(o, { count: "1" })],
    ["a negative count", (o) => Object.assign(o, { count: -1 })],
    ["a count with a fraction", (o) => Object.assign(o, { count: 0.5 })],
    ["an items count past what the file could hold", (o) => Object.assign(o, { items: 2 ** 47 })],
    ["a flag that is no boolean", (o) => Object.assign(o, { putBack: 0 })],
    ["no incarnation field", (o) => delete o.incarnation],
    ["a short incarnation", (o) => Object.assign(o, { incarnation: "00" })],
    ["no head field", (o) => delete o.head],
    ["a head with no chain", (o) => Object.assign(o, { head: { n: 1 } })],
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
  write(store, kept(0, [id(2)], 1));
  assert.deepEqual(reload(place)?.ids, [id(2)]);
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

test("a count no file can hold is a store that does not read", () => {
  const place = folder();
  write(open(place), kept(0, [id(1)], 1));
  // Past a whole number itself, and past one times the 32 bytes of an id.
  for (const count of [2 ** 58, 2 ** 52]) {
    edit(place, "link.json", (o) => {
      o.count = count;
    });
    assert.equal(reload(place), undefined, String(count));
  }
});

test("a write of another shape is a mismatch, and nothing is written", () => {
  const place = folder();
  const store = open(place);
  const wrong: unknown[] = [
    undefined,
    null,
    { incarnation: bytes(1, 16) },
    { kept: { ...kept(0, []), ids: "x" } },
    { kept: { ...kept(0, []), ids: [id(1)] } },
    { kept: { ...kept(0, []), putBack: 1 } },
    { kept: { ...kept(0, []), head: { n: 1, chain: bytes(9, 31), sig: bytes(8, 64) } } },
    { kept: { ...kept(0, []), head: { n: -1, chain: bytes(9, 32), sig: bytes(8, 64) } } },
    { kept: kept(0, [bytes(1, 31)]) },
    { kept: kept(0, []), incarnation: bytes(1, 15) },
  ];
  for (const what of wrong) {
    mismatch(() => store.write(what as AppPersist), JSON.stringify(what));
  }
  assert.deepEqual(readdirSync(place), []);
});

test("a write of ids that fails leaves the ids already stored", () => {
  const place = folder();
  const store = open(place);
  const all = Array.from({ length: 12 }, (_, i) => id(i + 1));
  write(store, kept(0, all, 12));
  const real = fs.writeSync;
  const full = mock.method(fs, "writeSync", () => {
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  });
  syncBuiltinESMExports();
  try {
    // The writer's own ids from 10 on, as a replay writes them again.
    assert.throws(() => write(store, kept(10, [id(90), id(91)], 12)), StoreError);
  } finally {
    full.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(fs.writeSync, real);
  assert.deepEqual(reload(place)?.ids, all);
});

test("an ids file that cannot be read now throws and cuts nothing", () => {
  const place = folder();
  write(open(place), kept(0, [id(1), id(2)], 2));
  chmodSync(path(place, "link-ids"), 0o000);
  try {
    // Started again, the next write would cut both ids.
    assert.throws(() => reload(place), StoreError);
  } finally {
    chmodSync(path(place, "link-ids"), 0o600);
  }
});

test("a link.json that is a symbolic link is not followed, and no error names a path", () => {
  const place = folder();
  write(open(place), kept(0, [id(1)], 1));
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

test("a count that is no whole number is a mismatch", () => {
  const store = open(folder());
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 2.5, -1, 1e300]) {
    mismatch(() => write(store, kept(bad, [])), String(bad));
  }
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
    () => write(store, kept(0, [id(1)], 1)),
    () => store.writeOutbox(outbox()),
  ]) {
    assert.throws(call, StoreError);
  }
});

// The app outbox (new channel design 4).

/** A creation, and a channel with a built item that answers a message and a plain text (kinds 10 and 1). */
function outbox(): AppOutbox {
  const full = {
    name: bytes(1, 16),
    kind: 10,
    to: id(9),
    re: { device: id(8), name: bytes(7, 16) },
    thread: { device: id(8), name: bytes(13, 16) },
    content: '{"text":"/bind /work"}',
    files: [],
    incarnation: bytes(6, 16),
    built: { signed: bytes(4, 90), signature: bytes(5, 64) },
  };
  const plain = { name: bytes(2, 16), kind: 1, content: "hello", files: [] };
  return {
    pending: { signed: bytes(3, 70), sig: bytes(3, 64) },
    space: { signed: bytes(8, 70), sig: bytes(8, 64) },
    channels: [{ channel: id(5), items: [full, plain] }],
    faults: [id(6)],
    // Names the person set that are not read back: a channel's with its channel, and the setup name.
    names: [
      { kind: 14, channel: id(5), name: bytes(11, 16), content: '{"name":"docs"}', setup: false },
      { kind: 15, name: bytes(12, 16), content: '{"name":"Ada"}', setup: true },
    ],
  };
}
const empty = (): AppOutbox => ({ pending: null, channels: [], faults: [] });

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
  const snapshot = new Boxes(outbox()).snapshot();
  assert.equal(snapshot.channels[0]?.items.length, 2, "the reader kept both items");
  open(place).writeOutbox(snapshot);
  const loaded = reloadOutbox(place);
  assert.deepEqual(new Boxes(loaded).snapshot(), snapshot);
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
    faults: string[];
  };
  assert.equal(file.version, 1);
  assert.equal(file.pending.signed, Buffer.from(bytes(3, 70)).toString("base64"));
  assert.deepEqual(Object.keys(file.channels[0]?.items[1] ?? {}).sort(), [
    "content",
    "files",
    "kind",
    "name",
  ]);
  assert.deepEqual(file.faults, [Buffer.from(id(6)).toString("base64")]);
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
    wrong({ version: 2 }),
    wrong({ pending: { signed: "@@", sig: "AA==" } }),
    wrong({ pending: { signed: "AAA", sig: "AA==" } }),
    wrong({ pending: { signed: "@@@@", sig: "AA==" } }),
    wrong({ pending: { signed: "AA-_", sig: "AA==" } }),
    wrong({ pending: 1 }),
    wrong({ space: [] }),
    wrong({ channels: 3 }),
    wrong({ faults: "x" }),
    wrong({ faults: [1] }),
    wrong({ faults: ["@@"] }),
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
    { channel: id(5), items: [{ name: bytes(2, 16), kind: 1, content, files: [] }] },
  ];
  open(place).writeOutbox(what);
  assert.equal(reloadOutbox(place)?.channels[0]?.items[0]?.content, content);
});

test("an outbox write of another shape is a mismatch", () => {
  const store = open(folder());
  const wrong: unknown[] = [
    null,
    { pending: null, channels: "x", faults: [] },
    { pending: null },
    { pending: {}, channels: [], faults: [] },
    { pending: null, space: {}, channels: [], faults: [] },
    { pending: null, channels: [{ n: Number.NaN }], faults: [] },
    { pending: null, channels: [{ n: 1n }], faults: [] },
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
  write(store, kept(0, [id(1)], 1));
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

// Two crash cases (P1 design reference, L2).

test("a process killed between the append of link-ids and the rename of link.json: cut at the stored count", () => {
  const place = folder();
  write(open(place), kept(0, [id(1), id(2)], 2));
  for (const store of stores.splice(0)) store.close();
  const moduleOf = (...path: string[]) =>
    JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "..", "..", ...path)).href);
  // The child dies where `link.json` would be renamed: after the append, with nothing cleaned up.
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const { LinkStore } = await import(${moduleOf("app", "link", "link-store.ts")});
    const { nodeServices } = await import(${moduleOf("desktop", "link-node", "host.ts")});
    const b = (n, length) => new Uint8Array(length).fill(n);
    const identity = { signing: b(1, 65), receiving: b(2, 65), relay: b(3, 65) };
    const store = new LinkStore(nodeServices(), process.argv[1], identity, () => {});
    store.load();
    fs.renameSync = () => process.kill(process.pid, "SIGKILL");
    syncBuiltinESMExports();
    store.write({ kept: { from: 2, ids: b(3, 32), putBack: false } });
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, place], {
    timeout: 300_000,
    encoding: "utf8",
  });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(statSync(path(place, "link-ids")).size, 3 * 32, "the id was appended");
  assert.equal(json(place, "link.json").count, 2, "and link.json never renamed");
  assert.deepEqual(reload(place)?.ids, [id(1), id(2)]);
  write(stores[0] as LinkStore, kept(2, [id(4)], 3));
  assert.deepEqual(reload(place)?.ids, [id(1), id(2), id(4)]);
  assert.equal(statSync(path(place, "link-ids")).size, 3 * 32);
});

test("a write that throws RenamedOnly took effect: the next one starts from it", () => {
  const place = folder();
  const store = open(place);
  write(store, kept(0, [id(1)], 1));
  withoutFolderSync(() => {
    assert.throws(() => write(store, kept(1, [id(2)], 2), { fault: true }), RenamedOnly);
  });
  // From 2: a mismatch if the store still held the count of 1.
  write(store, kept(2, [id(3)]));
  const loaded = reload(place);
  assert.deepEqual(loaded?.ids, [id(1), id(2), id(3)]);
  assert.equal(loaded?.head?.n, 2, "the renamed write's head stays");
  assert.equal(loaded?.fault, true);
  withoutFolderSync(() => {
    assert.throws(() => (stores[0] as LinkStore).writeOutbox(outbox()), RenamedOnly);
  });
  assert.deepEqual(reloadOutbox(place), outbox());
});
