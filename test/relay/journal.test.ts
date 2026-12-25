import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  appendFileSync,
  closeSync,
  fstatSync,
  ftruncateSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { bytesEqual, Writer } from "../../src/protocol/bytes.ts";
import { type Tombstone, writeTombstone } from "../../src/protocol/deletion.ts";
import { signedId } from "../../src/protocol/ids.ts";
import { runningHash } from "../../src/protocol/proofs.ts";
import { changed } from "../../src/relay/directory.ts";
import {
  DirectoryChanged,
  fileHeader,
  Journal,
  NotWhole,
  replaceFile,
} from "../../src/relay/journal.ts";
import type { Placed } from "../../src/relay/placed.ts";
import { tempDirSync } from "../support/temp.ts";
import {
  entries,
  fakeSeam,
  item,
  makeJournalDir,
  openAppending,
  platform,
  tick,
} from "./support.ts";

function setup() {
  const dir = tempDirSync("pardner-test-relay-");
  const relay = makeJournalDir(dir);
  const path = join(dir, "journal");
  return { dir, relay, path, ...fakeSeam() };
}

async function open(path: string, s: ReturnType<typeof setup>, relay = s.relay) {
  const fd = openAppending(path);
  return { fd, ...(await Journal.open(platform, s.rounds, fd, relay)) };
}

test("a new journal holds no record, and what is appended is read back at start", async () => {
  const s = setup();
  const first = await open(s.path, s);
  assert.equal(first.dropped, 0);
  assert.equal(first.journal.placed.length, 0);
  const items = [0, 1, 2].map(item);
  for (const it of items) first.journal.append(it);
  closeSync(first.fd);

  const again = await open(s.path, s);
  assert.equal(again.dropped, 0);
  assert.equal(again.journal.placed.length, 3);
  assert.deepEqual(
    entries(again.journal).map((p) => p.position),
    [0, 1, 2],
  );
  assert.deepEqual(
    entries(again.journal).map((p) => p.kind),
    items.map((i) => i.kind),
  );
  for (let i = 0; i < 3; i++) {
    const read = again.journal.read(i);
    assert.deepEqual(read, items[i]);
  }
});

test("the chain is the package's running hash over the ids", async () => {
  const s = setup();
  const { journal } = await open(s.path, s);
  const items = [0, 1, 2, 3].map(item);
  for (const it of items) journal.append(it);
  const ids = items.map((i) => signedId(platform, i.signed));
  assert.ok(bytesEqual(journal.chain, runningHash(platform, ids)));
  assert.ok(bytesEqual(journal.placed.at(3)?.chain as Uint8Array, runningHash(platform, ids)));
  assert.ok(bytesEqual(journal.placed.at(1)?.id as Uint8Array, ids[1] as Uint8Array));
});

test("offsets and length follow the file", async () => {
  const s = setup();
  const { journal, fd } = await open(s.path, s);
  const header = fileHeader("journal", s.relay).length;
  assert.equal(journal.length, header);
  const a = journal.append(item(0)).placed;
  assert.equal(a.offset, header);
  const b = journal.append(item(1)).placed;
  assert.equal(b.offset, a.offset + a.length);
  assert.equal(journal.length, fstatSync(fd).size);
  assert.equal(journal.length, b.offset + b.length);
});

test("the tail is the last 64 bytes of the file, the header's when it holds no record", async () => {
  const s = setup();
  const { journal } = await open(s.path, s);
  const header = fileHeader("journal", s.relay);
  assert.deepEqual(Array.from(journal.tail), Array.from(header.subarray(-64)));
  journal.append(item(0));
  const file = readFileSync(s.path);
  assert.deepEqual(Array.from(journal.tail), Array.from(file.subarray(-64)));
});

test("a torn tail is dropped, counted and truncated, and the records before it stay", async () => {
  const s = setup();
  const first = await open(s.path, s);
  for (const i of [0, 1, 2]) first.journal.append(item(i));
  const good = first.journal.length;
  closeSync(first.fd);
  appendFileSync(s.path, readFileSync(s.path).subarray(good - 40, good - 5));
  const again = await open(s.path, s);
  assert.equal(again.dropped, 35);
  assert.equal(again.journal.placed.length, 3);
  assert.equal(fstatSync(again.fd).size, good);
  assert.equal(again.journal.length, good);
  assert.equal(s.stops.length, 0);
  assert.ok(s.syncs.length > 0, "the truncation is synced");
});

test("a damaged record ends the journal: it and everything after it go", async () => {
  const s = setup();
  const first = await open(s.path, s);
  for (const i of [0, 1, 2, 3]) first.journal.append(item(i));
  const second = first.journal.placed.at(1) as { offset: number; length: number };
  const total = first.journal.length;
  closeSync(first.fd);
  const file = readFileSync(s.path);
  file[second.offset + 20] = (file[second.offset + 20] as number) ^ 1;
  writeFileSync(s.path, file);
  const again = await open(s.path, s);
  assert.equal(again.journal.placed.length, 1);
  assert.equal(again.dropped, total - second.offset);
  assert.equal(fstatSync(again.fd).size, second.offset);
});

test("a record with a good check but a wrong position or chain is dropped too", async () => {
  const forge = async (mutate: (record: Buffer) => void) => {
    const s = setup();
    const first = await open(s.path, s);
    for (const i of [0, 1]) first.journal.append(item(i));
    const second = first.journal.placed.at(1) as { offset: number; length: number };
    closeSync(first.fd);
    const file = readFileSync(s.path);
    const record = file.subarray(second.offset, second.offset + second.length);
    mutate(record);
    // a writer that can recompute `check` is no attacker of the design, only a copy gone wrong
    const sum = platform.sha256(record.subarray(0, record.length - 32));
    record.set(sum, record.length - 32);
    writeFileSync(s.path, file);
    return (await open(s.path, s)).journal.placed.length;
  };
  assert.equal(await forge((r) => (r[11] = 9)), 1, "position");
  assert.equal(
    await forge((r) => (r[r.length - 40] = (r[r.length - 40] as number) ^ 1)),
    1,
    "chain",
  );
});

test("a length that runs past the end is a torn tail", async () => {
  const s = setup();
  const first = await open(s.path, s);
  first.journal.append(item(0));
  closeSync(first.fd);
  appendFileSync(s.path, Buffer.from([0x7f, 0xff, 0xff, 0xff, 1, 2, 3]));
  const again = await open(s.path, s);
  assert.equal(again.journal.placed.length, 1);
  assert.equal(again.dropped, 7);
});

test("a journal under another relay's id, or with no header, is not whole", async () => {
  const s = setup();
  await assert.rejects(open(s.path, s, new Uint8Array(32).fill(9)), NotWhole);
  writeFileSync(s.path, new Uint8Array(10));
  await assert.rejects(open(s.path, s), NotWhole);
});

test("a record counts as durable once the round that covers it has synced", async () => {
  const s = setup();
  let release: () => void = () => {};
  let calls = 0;
  const held = fakeSeam({
    sync: () => {
      calls++;
      return calls === 1 ? Promise.resolve() : new Promise<void>((resolve) => (release = resolve));
    },
  });
  const fd = openAppending(s.path);
  const { journal } = await Journal.open(platform, held.rounds, fd, s.relay);
  assert.equal(journal.durable, 0);
  const { ticket } = journal.append(item(0));
  journal.append(item(1));
  assert.equal(journal.durable, 0);
  await tick();
  assert.equal(journal.durable, 0, "the round has not finished");
  release();
  await held.rounds.wait(ticket);
  assert.equal(journal.durable, 2);
});

test("a short write throws, stops with 75, indexes nothing, and the next start drops it", async () => {
  const s = setup();
  let short = false;
  const faulty = fakeSeam({
    write: (fd, bytes) => writeSync(fd, short ? bytes.subarray(0, bytes.length - 9) : bytes),
  });
  const fd = openAppending(s.path);
  const { journal } = await Journal.open(platform, faulty.rounds, fd, s.relay);
  journal.append(item(0));
  const good = journal.length;
  short = true;
  assert.throws(() => journal.append(item(1)));
  assert.deepEqual(faulty.stops, [75]);
  assert.equal(journal.placed.length, 1);
  assert.equal(journal.length, good);
  assert.ok(fstatSync(fd).size > good);
  closeSync(fd);
  const again = await open(s.path, s);
  assert.equal(again.journal.placed.length, 1);
  assert.ok(again.dropped > 0);
});

test("a write that throws ENOSPC stops with 75 and leaves the journal as it was", async () => {
  const s = setup();
  const faulty = fakeSeam({
    write: () => {
      throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC", syscall: "write" });
    },
  });
  const fd = openAppending(s.path);
  const { journal } = await Journal.open(platform, faulty.rounds, fd, s.relay);
  assert.throws(() => journal.append(item(0)));
  assert.deepEqual(faulty.stops, [75]);
  assert.equal(journal.placed.length, 0);
});

test("an item read back that differs from its id is a directory changed", async () => {
  const s = setup();
  const { journal, fd } = await open(s.path, s);
  const placed = journal.append(item(0)).placed;
  journal.append(item(1));
  // the same length, other bytes, written over the running journal
  const file = readFileSync(s.path);
  file[placed.offset + 20] = (file[placed.offset + 20] as number) ^ 1;
  writeFileSync(s.path, file);
  assert.throws(() => journal.read(0), DirectoryChanged);
  assert.deepEqual(journal.read(1), item(1));
  void fd;
});

test("a bad check in the third record keeps two (1b-C2)", async () => {
  const s = setup();
  const first = await open(s.path, s);
  for (const i of [0, 1, 2, 3]) first.journal.append(item(i));
  const third = first.journal.placed.at(2) as { offset: number; length: number };
  closeSync(first.fd);
  const file = readFileSync(s.path);
  // A signature byte: nothing else of the record changes, so only `check` can tell.
  const at = third.offset + third.length - 32 - 32 - 1;
  file[at] = (file[at] as number) ^ 1;
  writeFileSync(s.path, file);
  const again = await open(s.path, s);
  assert.equal(again.journal.placed.length, 2);
});

test("at start every record read counts as durable (1b-C3)", async () => {
  const s = setup();
  const first = await open(s.path, s);
  for (const i of [0, 1, 2]) first.journal.append(item(i));
  closeSync(first.fd);
  const again = await open(s.path, s);
  assert.equal(again.journal.durable, 3);
});

test("read checks the record's kind and signature against memory, not its id alone (1b-CR6)", async () => {
  for (const where of ["kind", "sig"] as const) {
    const s = setup();
    const { journal } = await open(s.path, s);
    const placed = journal.append(item(0)).placed;
    const file = readFileSync(s.path);
    const at = where === "kind" ? placed.offset + 12 : placed.offset + placed.length - 64 - 1;
    file[at] = (file[at] as number) ^ 1;
    writeFileSync(s.path, file);
    assert.throws(() => journal.read(0), DirectoryChanged, where);
  }
});

test("the tail follows many small appends and one large (1b-CR9)", async () => {
  const s = setup();
  const { journal } = await open(s.path, s);
  for (const i of [0, 1]) {
    journal.append(item(i));
    assert.deepEqual(Array.from(journal.tail), Array.from(readFileSync(s.path).subarray(-64)));
  }
  journal.append({ kind: 1, signed: new Uint8Array(500).fill(3), sig: new Uint8Array(64) });
  assert.deepEqual(Array.from(journal.tail), Array.from(readFileSync(s.path).subarray(-64)));
});

test("read refuses a record replaced by another whole one that chains to the same first record (N2)", async () => {
  const a = setup();
  const b = setup();
  const first = await open(a.path, a);
  const other = await open(b.path, b);
  for (const j of [first.journal, other.journal]) j.append(item(0));
  first.journal.append(item(1));
  other.journal.append(item(4)); // the same length as item(1): the file keeps its size
  const at = first.journal.placed.at(1) as { offset: number };
  const forked = Buffer.concat([
    readFileSync(a.path).subarray(0, at.offset),
    readFileSync(b.path).subarray(at.offset),
  ]);
  assert.equal(forked.length, first.journal.length);
  writeFileSync(a.path, forked);
  assert.throws(() => first.journal.read(1), DirectoryChanged);
  assert.deepEqual(first.journal.read(0), item(0));
});

test("a start hands each whole record to the caller as it reads it, and none of the dropped tail", async () => {
  const s = setup();
  const first = await open(s.path, s);
  const items = [0, 1, 2].map(item);
  for (const it of items) first.journal.append(it);
  closeSync(first.fd);
  appendFileSync(s.path, Buffer.from([0, 0, 0, 9, 1]));
  const seen: [number, number][] = [];
  const fd = openAppending(s.path);
  const again = await Journal.open(platform, s.rounds, fd, s.relay, (placed, read) => {
    assert.deepEqual(read, items[placed.position]);
    seen.push([placed.position, placed.kind]);
  });
  assert.deepEqual(seen, [
    [0, 1],
    [1, 2],
    [2, 3],
  ]);
  assert.equal(again.dropped, 5);
});

test("largestRead is the largest read since the start, the start's own included, and a read of a record feeds it", async () => {
  const s = setup();
  const first = await open(s.path, s);
  const big = { kind: 1, signed: new Uint8Array(3000).fill(7), sig: new Uint8Array(64) };
  for (const it of [item(0), big, item(1)]) first.journal.append(it);
  const longest = Math.max(...entries(first.journal).map((p) => p.length));
  closeSync(first.fd);
  const again = await open(s.path, s);
  assert.equal(again.journal.largestRead, longest, "the start read the longest record whole");
  const small = await open(s.path, s);
  small.journal.append(item(2));
  assert.equal(small.journal.largestRead, longest, "an append reads nothing");
  const empty = setup();
  const fresh = await open(empty.path, empty);
  assert.equal(fresh.journal.largestRead, fileHeader("journal", empty.relay).length);
  const added = fresh.journal.append(big).placed;
  assert.equal(fresh.journal.largestRead, fileHeader("journal", empty.relay).length);
  fresh.journal.read(0);
  assert.equal(fresh.journal.largestRead, added.length, "read(i) reads the record by its length");
});

// The journal in bounded pieces (finding F13): no call depends on the size of the file.

const FILL = (n: number, size = 32) => new Uint8Array(size).fill(n);
/** Kinds 3 and 4 are what a deletion erases; the others stand beside them. First, middle and last are erasable. */
const KINDS = [3, 4, 1, 3, 4, 2, 4, 3, 1, 4, 3, 3, 4];
const SIZES = [5, 40, 300, 2000, 17, 6000, 63, 1, 900, 130, 5000, 33, 250];

/** A journal of records of mixed sizes and kinds, opened afresh from its file. */
async function mixed(s: ReturnType<typeof setup>) {
  const first = await open(s.path, s);
  KINDS.forEach((kind, i) => {
    first.journal.append({
      kind,
      signed: FILL(i + 1, SIZES[i]),
      sig: FILL(i + 1, 64),
    });
  });
  closeSync(first.fd);
  const dir = s.dir;
  const lock = openSync(dir, "r");
  return { ...(await open(s.path, s)), lock };
}

/** The tombstone that replaces the record `p`: a message's kind 4 has a header, so the two kinds change the length by different amounts. */
function tombstoneOf(p: Placed): Tombstone {
  return p.kind === 4
    ? {
        id: p.id,
        kind: 4,
        channel: FILL(9),
        header: { sender: FILL(7), name: FILL(8, 16), re: undefined, thread: undefined },
      }
    : { id: p.id, kind: 3, channel: FILL(9), header: undefined };
}

/** Erases the items at the tombstones' positions, and takes their bytes off the disk. */
function rewritten(
  journal: Journal,
  dir: string,
  lock: number,
  tombstones: ReadonlyMap<number, Tombstone>,
  piece?: number,
) {
  journal.erase(tombstones);
  return journal.rewrite(dir, lock, () => true, piece);
}

/** The old whole-buffer rewrite, copied: the oracle of the new file's bytes and offsets. */
function reference(old: Buffer, placed: Placed[], tombstones: ReadonlyMap<number, Tombstone>) {
  const start = placed[0]?.offset ?? old.length;
  const parts: Uint8Array[] = [old.subarray(0, start)];
  let offset = start;
  const moved = placed.map((p) => {
    const tombstone = tombstones.get(p.position);
    let bytes: Uint8Array = old.subarray(p.offset, p.offset + p.length);
    if (tombstone) {
      const body = new Writer()
        .u64(p.position)
        .u8(5)
        .raw(writeTombstone(new Writer(), tombstone).bytes())
        .b32(p.chain)
        .bytes();
      const head = new Writer()
        .u32(body.length + 32)
        .raw(body)
        .bytes();
      bytes = Buffer.concat([head, platform.sha256(head)]);
    }
    parts.push(bytes);
    offset += bytes.length;
    return { offset: offset - bytes.length, length: bytes.length };
  });
  return { bytes: Buffer.concat(parts), moved };
}

const SCENARIOS: [string, number[]][] = [
  ["the first", [0]],
  ["the middle", [6]],
  ["the last", [12]],
  ["two adjacent", [3, 4]],
  ["the first, two adjacent and the last", [0, 3, 4, 12]],
  ["every erasable one", KINDS.flatMap((k, i) => (k >= 3 ? [i] : []))],
];

test("a rewrite in pieces gives the bytes of the whole-buffer rewrite, and a journal that opens, reads and passes rule 11 as it did (F13)", async () => {
  for (const piece of [7, 64, 1000, undefined]) {
    for (const [what, positions] of SCENARIOS) {
      const label = `piece ${piece}, tombstones at ${what}`;
      const s = setup();
      const { journal, lock } = await mixed(s);
      assert.notEqual(
        (entries(journal).at(-1)?.length ?? 0) % 64,
        0,
        "the last record is no multiple of the piece",
      );
      const tombstones = new Map(
        positions.map((i) => [i, tombstoneOf(journal.placed.at(i) as Placed)]),
      );
      const want = reference(readFileSync(s.path), entries(journal), tombstones);
      const before = entries(journal).map((p) => ({ ...p }));
      await rewritten(journal, s.dir, lock, tombstones, piece);
      const file = readFileSync(s.path);
      assert.ok(file.equals(want.bytes), `${label}: the bytes`);
      assert.equal(journal.length, file.length, `${label}: length`);
      assert.deepEqual(Array.from(journal.tail), Array.from(file.subarray(-64)), `${label}: tail`);
      assert.equal(changed(s.dir, lock, journal), null, `${label}: rule 11`);
      entries(journal).forEach((p, i) => {
        const b = before[i] as Placed;
        const kind = tombstones.has(i) ? 5 : b.kind;
        assert.deepEqual(
          { position: p.position, kind, id: p.id, chain: p.chain, ...want.moved[i] },
          { ...p, kind: p.kind },
          `${label}: the index at ${i}`,
        );
        assert.equal(p.kind, kind);
      });
      // What a start finds in the new file, apart from the object that wrote it.
      const again = await Journal.open(platform, s.rounds, openAppending(s.path), s.relay);
      assert.equal(again.dropped, 0, label);
      assert.deepEqual(entries(again.journal), entries(journal), `${label}: reopened`);
      assert.equal(again.journal.length, journal.length);
      assert.deepEqual(Array.from(again.journal.tail), Array.from(journal.tail));
      for (let i = 0; i < journal.placed.length; i++) {
        const read = again.journal.read(i);
        assert.equal(read.kind, journal.placed.at(i)?.kind, `${label}: read(${i})`);
        assert.deepEqual(journal.read(i), read);
        if (tombstones.has(i)) assert.deepEqual(read.tombstone, tombstones.get(i));
      }
      assert.equal(changed(s.dir, lock, again.journal), null);
      // The new descriptor appends: the journal keeps growing after a rewrite.
      const added = journal.append(item(20));
      assert.equal(added.placed.offset, file.length);
      assert.equal(journal.length, fstatSync(journal.fd).size);
      assert.equal(changed(s.dir, lock, journal), null, `${label}: rule 11 after an append`);
    }
  }
});

test("a rewrite writes the tombstones and the runs between them in joined chunks, not one write for each (M1)", async () => {
  const piece = 4096;
  for (const every of [1, 2, 5, 50]) {
    const s = setup();
    const first = await open(s.path, s);
    for (let i = 0; i < 1500; i++)
      first.journal.append({ kind: 3, signed: FILL(i % 200, 20), sig: FILL(1, 64) });
    closeSync(first.fd);
    const { journal } = await open(s.path, s);
    const lock = openSync(s.dir, "r");
    const tombstones = new Map(
      entries(journal)
        .filter((p) => p.position % every === 0)
        .map((p) => [p.position, tombstoneOf(p)]),
    );
    const want = reference(readFileSync(s.path), entries(journal), tombstones);
    // `replaceFile` guards its open, its two syncs and its rename, and each chunk's write.
    const calls = () => {
      let n = 0;
      const guard = s.rounds.guard.bind(s.rounds);
      s.rounds.guard = ((...args: Parameters<typeof guard>) => {
        n += 1;
        return guard(...args);
      }) as typeof guard;
      return { count: () => n, restore: () => (s.rounds.guard = guard) };
    };
    const base = calls();
    closeSync(replaceFile(s.rounds, s.dir, lock, "seals", []));
    const overhead = base.count();
    base.restore();
    const spy = calls();
    // A chunk of more than one piece is made by joining: the largest join is the largest such chunk.
    const concat = Buffer.concat;
    let largestJoin = 0;
    Buffer.concat = ((list: readonly Uint8Array[], total?: number) => {
      const joined = concat(list, total);
      largestJoin = Math.max(largestJoin, joined.length);
      return joined;
    }) as typeof Buffer.concat;
    // The old file is read through windows of a piece: a read for each run of kept records would show here.
    const readSync = fs.readSync;
    let reads = 0;
    fs.readSync = ((...args: Parameters<typeof readSync>) => {
      reads += 1;
      return readSync(...args);
    }) as typeof readSync;
    syncBuiltinESMExports();
    const oldLength = readFileSync(s.path).length;
    try {
      await rewritten(journal, s.dir, lock, tombstones, piece);
    } finally {
      Buffer.concat = concat;
      fs.readSync = readSync;
      syncBuiltinESMExports();
    }
    // Runs shorter than a piece share windows; a run longer than one starts a window of its own, so the sparse case may read one more for each run.
    const most =
      every <= 5
        ? Math.ceil((oldLength * 1.1) / piece) + 2
        : Math.ceil(oldLength / piece) + tombstones.size + 2;
    assert.ok(
      reads <= most,
      `every ${every}: ${reads} reads of a file of ${oldLength} bytes in pieces of ${piece}`,
    );
    const chunks = spy.count() - overhead;
    spy.restore();
    assert.ok(largestJoin <= piece, `every ${every}: a joined chunk of ${largestJoin} bytes`);
    assert.ok(readFileSync(s.path).equals(want.bytes), `every ${every}: the bytes`);
    assert.ok(
      chunks <= Math.ceil((want.bytes.length * 1.1) / piece) + 1,
      `every ${every}: ${chunks} writes for ${want.bytes.length} bytes in pieces of ${piece}`,
    );
    closeSync(lock);
  }
});

test("what is placed and erased while a rewrite runs is in the new file, and never more than a piece waits for its sync", async () => {
  const s = setup();
  const { journal, lock } = await mixed(s);
  const old = openSync(s.path, "r");
  const piece = 512;
  const all = new Map([[0, tombstoneOf(journal.placed.at(0) as Placed)]]);
  // The bytes of the copy that no sync covers yet.
  let waiting = 0;
  let most = 0;
  const { sync } = s.seam;
  s.seam.sync = async (fd) => {
    await sync(fd);
    if (fd !== journal.fd) waiting = 0;
  };
  const writing = mock.method(fs, "writeFileSync", ((fd: number, bytes: Uint8Array) => {
    waiting += bytes.length;
    most = Math.max(most, waiting);
    writeSync(fd, bytes);
  }) as typeof fs.writeFileSync);
  syncBuiltinESMExports();
  let asked = 0;
  const goesOn = () => {
    asked += 1;
    if (asked <= 30)
      for (let i = 0; i < 2; i++)
        journal.append({ kind: 4, signed: FILL(asked, 30 + i), sig: FILL(i, 64) });
    if (asked === 5) {
      const late = new Map([[4, tombstoneOf(journal.placed.at(4) as Placed)]]);
      journal.erase(late);
      all.set(4, late.get(4) as Tombstone);
      void journal.rewrite(s.dir, lock, goesOn, piece); // one runs: it is left the work
    }
    return true;
  };
  try {
    journal.erase(all);
    await journal.rewrite(s.dir, lock, goesOn, piece);
  } finally {
    writing.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(asked > 60, "two copies");
  // The old file with every record appended to it, in the layout it had: the first copy's file, which the second replaced.
  assert.equal(journal.placed.length, KINDS.length + 60);
  const longest = Math.max(...entries(journal).map((p) => p.length));
  assert.ok(most <= Math.max(piece, longest) + piece, `${most} bytes waited`);
  const now = entries(journal).map((p) => ({ ...p }));
  const file = readFileSync(s.path);
  assert.equal(journal.length, file.length);
  assert.ok(Buffer.from(journal.tail).equals(file.subarray(-64)));
  const again = await open(s.path, s);
  assert.equal(again.dropped, 0);
  assert.deepEqual(entries(again.journal), now, "a start reads the same index");
  assert.deepEqual(
    now.flatMap((p) => (p.kind === 5 ? [p.position] : [])),
    [0, 4],
  );
  for (const [position, tombstone] of all)
    assert.deepEqual(journal.read(position).tombstone, tombstone);
  assert.deepEqual(journal.read(KINDS.length + 59).signed, FILL(30, 31));
  closeSync(old);
});

test("a rewrite told to stop leaves the file as it is and the items erased, and the next one takes them", async () => {
  const s = setup();
  const { journal, lock } = await mixed(s);
  const file = readFileSync(s.path);
  const tombstone = tombstoneOf(journal.placed.at(3) as Placed);
  journal.erase(new Map([[3, tombstone]]));
  const open = readdirSync("/dev/fd").length;
  let left = 3;
  await journal.rewrite(s.dir, lock, () => left-- > 0, 64);
  assert.ok(readFileSync(s.path).equals(file));
  assert.equal(readdirSync("/dev/fd").length, open, "the copy's descriptor is closed");
  assert.deepEqual(journal.read(3).tombstone, tombstone);
  await journal.rewrite(s.dir, lock, () => true, 64);
  assert.ok(!readFileSync(s.path).equals(file));
  assert.deepEqual(journal.read(3).tombstone, tombstone);
});

test("no read of a scan or a rewrite is larger than a piece or a record (F13)", async () => {
  const s = setup();
  const { journal } = await mixed(s);
  const longest = Math.max(...entries(journal).map((p) => p.length));
  assert.ok(journal.length > longest + 64, "the journal is larger than any read");
  const all = KINDS.map((_, i) => i);
  assert.equal([...journal.scan(all, 64)].length, all.length);
  assert.equal(journal.largestRead, longest, "a scan in windows of 64");
  // Freshly opened: nothing read before can hide a copy that reads the whole file.
  const other = setup();
  const fresh = await mixed(other);
  const tombstones = new Map([[0, tombstoneOf(fresh.journal.placed.at(0) as Placed)]]);
  await rewritten(fresh.journal, other.dir, fresh.lock, tombstones, 64);
  assert.equal(fresh.journal.largestRead, longest, "a rewrite in pieces of 64");
  const wide = setup();
  const w = await mixed(wide);
  const piece = 2 * longest;
  assert.ok(w.journal.length > piece);
  assert.equal([...w.journal.scan(all, piece)].length, all.length);
  assert.ok(w.journal.largestRead > longest, "a window holds several records");
  assert.ok(w.journal.largestRead <= piece, "and is one piece at most");
});

test("scan gives the items at the positions asked, in order, and reads nothing but the windows they stand in", async () => {
  const s = setup();
  const { journal } = await mixed(s);
  const longest = Math.max(...entries(journal).map((p) => p.length));
  const last = KINDS.length - 1;
  for (const positions of [[], [0], [last], [3, 4], [0, 5, last], KINDS.map((_, i) => i)]) {
    const expected = positions.map((i) => ({
      placed: journal.placed.at(i),
      item: journal.read(i),
    }));
    for (const piece of [1, 64, 100, longest - 1, longest, 4096, undefined])
      assert.deepEqual([...journal.scan(positions, piece)], expected, `${positions}, ${piece}`);
  }
  const fresh = await open(s.path, s);
  const readSync = fs.readSync;
  let asked = 0;
  fs.readSync = ((...args: [number, Uint8Array, number, number, number]) => {
    asked += args[3];
    return readSync(...args);
  }) as typeof readSync;
  syncBuiltinESMExports();
  try {
    assert.equal([...fresh.journal.scan([4])].length, 1);
  } finally {
    fs.readSync = readSync;
    syncBuiltinESMExports();
  }
  assert.equal(asked, fresh.journal.placed.at(4)?.length, "the record asked and no more");
});

test("a file shorter than the journal believes is a directory changed, in a scan and in a rewrite, and nothing of the old file is lost", async () => {
  const s = setup();
  const { journal, lock, fd } = await mixed(s);
  const placed = entries(journal).map((p) => ({ ...p }));
  const short = journal.length - 50;
  ftruncateSync(fd, short);
  const file = readFileSync(s.path);
  const tombstones = new Map([[0, tombstoneOf(journal.placed.at(0) as Placed)]]);
  for (const piece of [64, undefined]) {
    assert.throws(
      () => [...journal.scan([0, KINDS.length - 1], piece)],
      DirectoryChanged,
      `scan, piece ${piece}`,
    );
    await assert.rejects(
      rewritten(journal, s.dir, lock, tombstones, piece),
      DirectoryChanged,
      `rewrite, piece ${piece}`,
    );
  }
  assert.ok(readFileSync(s.path).equals(file), "the old file stands, byte for byte");
  assert.deepEqual(
    entries(journal).map((p) => ({ ...p, kind: 0 })),
    placed.map((p) => ({ ...p, kind: 0 })),
    "the records are where they were",
  );
  assert.deepEqual(journal.read(0).tombstone, tombstones.get(0), "and what is erased stays so");
  assert.equal(journal.fd, fd);
  assert.deepEqual(s.stops, [], "no stop: the caller maps the error");
});

test("a chunk that cannot be made stops the call before the rename, as the error it is, with no descriptor left open", async () => {
  const s = setup();
  const { journal, lock } = await mixed(s);
  const old = readFileSync(s.path);
  const open = () => new Set(readdirSync("/dev/fd"));
  const before = open();
  function* broken() {
    yield Buffer.alloc(10, 1);
    throw new RangeError("a chunk cannot be made");
  }
  assert.throws(() => replaceFile(s.rounds, s.dir, lock, "journal", broken()), RangeError);
  assert.deepEqual(
    [...open()].filter((f) => !before.has(f)),
    [],
    "the tmp descriptor is closed",
  );
  assert.ok(readFileSync(s.path).equals(old), "the old journal stands");
  assert.equal(s.rounds.failed, false, "a generator's error is not the guard's");
  assert.deepEqual(s.stops, []);
  assert.deepEqual(s.lines, []);
  assert.equal(journal.length, old.length);
});

test("replaceFile writes every chunk whole and returns the new descriptor open for appending", async () => {
  const s = setup();
  const lock = openSync(s.dir, "r");
  const fd = replaceFile(s.rounds, s.dir, lock, "journal", [
    Buffer.from("ab"),
    Buffer.alloc(0),
    Buffer.from("cde"),
  ]);
  assert.equal(readFileSync(s.path).toString(), "abcde");
  writeSync(fd, Buffer.from("f"));
  assert.equal(readFileSync(s.path).toString(), "abcdef");
  closeSync(fd);
  closeSync(lock);
});

/**
 * A short write under a file size limit (`ulimit -f`, as a volume that fills up gives one): the child
 * rewrites a journal bigger than its limit and says what happened.
 */
function limited(dir: string, piece: number, positions: number[]) {
  const script = `
import { readdirSync, openSync } from "node:fs";
import { createNodePlatform } from ${JSON.stringify(new URL("../../src/platform-node/platform.ts", import.meta.url).href)};
import { Journal } from ${JSON.stringify(new URL("../../src/relay/journal.ts", import.meta.url).href)};
import { Rounds } from ${JSON.stringify(new URL("../../src/relay/round.ts", import.meta.url).href)};
const [dir, piece, positions] = [process.argv[1], Number(process.argv[2]), JSON.parse(process.argv[3])];
const stops = [];
const lines = [];
const seam = { sync: async () => {}, write: () => 0, free: () => 1e12, stop: (c) => stops.push(c), now: Date.now };
const rounds = new Rounds(seam, { info: (l) => lines.push(l), warning: (l) => lines.push(l), error: (l) => lines.push(l) });
const relay = new Uint8Array(32).fill(5);
const fd = openSync(dir + "/journal", "a+");
const { journal } = await Journal.open(createNodePlatform(), rounds, fd, relay);
const tombstones = new Map(positions.map((i) => [i, { id: journal.placed.at(i).id, kind: 3, channel: new Uint8Array(32) }]));
const lock = openSync(dir, "r");
const before = new Set(readdirSync("/dev/fd"));
let threw = null;
journal.erase(tombstones);
try { await journal.rewrite(dir, lock, () => true, piece); } catch (error) { threw = error.constructor.name; }
const leaked = readdirSync("/dev/fd").filter((f) => !before.has(f));
console.log(JSON.stringify({ threw, stops, failed: rounds.failed, leaked, same: journal.fd === fd }));
`;
  return spawnSync(
    "sh",
    [
      "-c",
      'ulimit -f 100; exec "$0" --input-type=module -e "$1" "$2" "$3" "$4"',
      process.execPath,
      script,
      dir,
      String(piece),
      JSON.stringify(positions),
    ],
    { encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" },
  );
}

test("a short or failed write of the copy stops the relay with 75 before the rename: the old journal stands, whole (RLIMIT_FSIZE)", async () => {
  for (const piece of [4 * 1024 * 1024, 65536, 4096]) {
    const s = setup();
    const first = await open(s.path, s);
    // 130 records of about 1000 bytes, one tombstone at the first: the last chunk is a run of records, and with a piece of 64 KiB or 4 MiB the short count falls on it.
    // above the 102,400 bytes the child may write (sh counts ulimit -f in KiB).
    for (let i = 0; i < 130; i++)
      first.journal.append({ kind: 3, signed: FILL(i, 900), sig: FILL(i, 64) });
    closeSync(first.fd);
    const original = readFileSync(s.path);
    assert.ok(original.length > 102_400 + 4096);
    const run = limited(s.dir, piece, [0]);
    const result = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "{}");
    const label = `piece ${piece}: ${JSON.stringify(result)} ${run.stderr}`;
    assert.equal(result.threw, "StorageFailed", label);
    assert.deepEqual(result.stops, [75], label);
    assert.equal(result.failed, true);
    assert.deepEqual(result.leaked, [], "the tmp descriptor is closed");
    assert.equal(result.same, true, "the journal is the file it was");
    assert.ok(readFileSync(s.path).equals(original), `${label}: the old journal stands`);
    const again = await open(s.path, s);
    assert.equal(again.dropped, 0);
    assert.equal(again.journal.placed.length, 130);
  }
});

/**
 * The bytes on disk, fixed: a relay reads at its start what an earlier version wrote, so they never
 * change. One record of each item kind, the tombstone's made by the rewrite, under a fixed relay id.
 */
const FIXED_JOURNAL = [
  // header
  "15626c696e642d72656c61792f31206a6f75726e616c05050505050505050505050505050505050505050505" +
    "05050505050505050505",
  // device
  "00000093000000000000000001000000066974656d20300a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a" +
    "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0acc" +
    "8866b9d0af85d9dd31c0dce3dc1d8d9294976d7a94e132f9656ae427ac502d652c55636f0b9d2809f458bc11" +
    "f1550c381fb7edc914c96589d38fbbaa3989e5",
  // member
  "00000093000000000000000102000000066974656d20310b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b" +
    "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b64" +
    "0326f645c7b2bb2759f2517aa8b7700194d50af74a608f99a7ac6660a49e7ca804e31b93230f03ad0c825dfa" +
    "4564ab3617b5356d3de86a757bc96753db4f25",
  // epoch
  "00000093000000000000000203000000066974656d20320c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c" +
    "0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c04" +
    "413fa3505a9e4510b3563e28552bb1e879d1bd7c7a1892d1c759364f7a106969f459005ad4e7d3d3de9c43c5" +
    "85d92d69a03e0b196715bcb63a4c88cc3ad61b",
  // message
  "00000093000000000000000304000000066974656d20330d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d" +
    "0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0df8" +
    "6d3fa44beeb321744b5586ea4be829f20fb4a5d988e3df27d11e259e37126ad13f22ffdfee08410bf8d4dae1" +
    "5e050de3303a7a5cca728892e2c5262a72b275",
  // deletion
  "00000093000000000000000406000000066974656d20340e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e" +
    "0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e1a" +
    "7f3cf24676e7b85c659d32e123e4df342e8120764b48be21b1b033c1068f049da56fe7088b16377bd5940ce1" +
    "f0f3643258f080c7b8e410aa1cfb8378992fa1",
  // tombstone
  "0000011d000000000000000505cc7ff3eb6fcf9cba8ca799bedffc224f4aaabdb0aa321c56e2e210ded3e4ad" +
    "6704070707070707070707070707070707070707070707070707070707070707070701010101010101010101" +
    "0101010101010101010101010101010101010101010101020202020202020202020202020202020103030303" +
    "0303030303030303030303030303030303030303030303030303030304040404040404040404040404040404" +
    "0105050505050505050505050505050505050505050505050505050505050505050606060606060606060606" +
    "060606060642487f6de51a71b0cf705feefa96b1a6e28747606e4008cdc468a7306be363b5faa0a30cb41d8a" +
    "ace830d76c6ec10699b5966035d0b88dd1e1656dfeef47c390",
].join("");

test("the bytes of a journal and of each kind of record are fixed, written and read", async () => {
  const s = setup();
  const { journal } = await open(s.path, s);
  const fixed = (kind: number, i: number) => ({
    kind,
    signed: new TextEncoder().encode(`item ${i}`),
    sig: FILL(10 + i, 64),
  });
  [1, 2, 3, 4, 6, 4].forEach((kind, i) => {
    journal.append(fixed(kind, i));
  });
  const lock = openSync(s.dir, "r");
  const tombstone: Tombstone = {
    id: (journal.placed.at(5) as Placed).id,
    kind: 4,
    channel: FILL(7),
    header: {
      sender: FILL(1),
      name: FILL(2, 16),
      re: { device: FILL(3), name: FILL(4, 16) },
      thread: { device: FILL(5), name: FILL(6, 16) },
    },
  };
  await rewritten(journal, s.dir, lock, new Map([[5, tombstone]]));
  closeSync(lock);
  assert.equal(readFileSync(s.path).toString("hex"), FIXED_JOURNAL);

  writeFileSync(s.path, Buffer.from(FIXED_JOURNAL, "hex"));
  const again = await open(s.path, s);
  assert.equal(again.dropped, 0);
  assert.deepEqual(
    entries(again.journal).map((p) => p.kind),
    [1, 2, 3, 4, 6, 5],
  );
  assert.deepEqual(again.journal.read(4), fixed(6, 4));
  assert.deepEqual(again.journal.read(5).tombstone, tombstone);
});
