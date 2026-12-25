/**
 * The files the bot's store appends to: what a write costs at any size, a process that dies at each call
 * to the disk, a disk that fails, files that are short, and a store of version 1 (bot 0.23.0).
 */
import assert from "node:assert/strict";
import fs, {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  type Appending,
  type Identity,
  resetStore,
  type Saved,
  Store,
} from "../../../src/chat/relay/store.ts";
import { ConfigError } from "../../../src/core/port.ts";
import { WriteAtFailed, writeAt } from "../../../src/platform-node/write-at.ts";
import type { AppPersist } from "../../../src/protocol/app-link-types.ts";
import type { Decision } from "../../../src/protocol/bot-reader.ts";
import { isBytes } from "../../../src/protocol/bytes.ts";
import { idKey } from "../../../src/protocol/device-log.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { KeptItem } from "../../../src/protocol/records.ts";
import { errorCode } from "../../../src/values.ts";
import { random } from "../../support/random.ts";
import { idList, idRecords, itemList, itemRecords } from "../../support/records.ts";
import { tempDirSync } from "../../support/temp.ts";

const bytes = (n: number, length = 32) => {
  const out = new Uint8Array(length).fill(n % 251);
  new DataView(out.buffer).setUint32(0, n);
  return out;
};
const who: Identity = { device: bytes(1), relay: new Uint8Array(65).fill(7) };
const otherRelay: Identity = { ...who, relay: new Uint8Array(65).fill(8) };
/** A prompt's `refKey`, bytes above 127 among them. */
const ref = (n: number) => idKey(bytes(n)) + idKey(bytes(n + 200, 16));
const channel = "ab".repeat(32);
const folder = () => tempDirSync("pardner-test-store-files-");
const FILES = ["store-ids", "store-items", "store-decided"] as const;
const SIZES = { "store-ids": 32, "store-items": 65, "store-decided": 49 };

const item = (n: number): KeptItem =>
  n % 3 === 0
    ? { kind: 1 }
    : n % 3 === 1
      ? { kind: 3, channel: bytes(5) }
      : { kind: 4, channel: bytes(5), header: bytes(n) };

/** What the reading gives the store for the positions from `from` to `to`. */
const reading = (from: number, to: number): AppPersist["kept"] => {
  const at = Array.from({ length: to - from }, (_, i) => from + i);
  return {
    from,
    ids: idRecords(at.map((n) => bytes(n + 1))).since(0),
    itemsFrom: from,
    items: itemRecords(at.map(item)).since(0),
    head: { n: to, chain: bytes(to), sig: bytes(to, 64) },
    putBack: false,
    fed: [],
  };
};
const message = (n: number) => ({ name: bytes(n, 16), kind: 3, content: `answer ${n}`, files: [] });

/** What a start finds in the files, as values. */
const state = (dir: string, of = who) => {
  const { saved, lists } = Store.open(dir, of);
  const { kept, incarnation, ...rest } = structuredClone(saved);
  return {
    ...rest,
    incarnation,
    kept: { head: kept.head, putBack: kept.putBack, fed: kept.fed },
    ids: idList(lists.ids),
    items: itemList(lists.items),
    decided: Object.fromEntries(lists.decided),
  };
};

const CHANGING = [
  "openSync",
  "writeSync",
  "fsyncSync",
  "ftruncateSync",
  "renameSync",
  "rmSync",
] as const;

/**
 * `body` with the calls that change the disk counted, and the `at`-th one stopped: every later one too when the
 * process `dies` there, and that one alone when the disk fails. A write that is stopped has written half.
 */
async function stoppedAt(at: number, how: "dies" | "fails", body: () => unknown) {
  let calls = 0;
  let written = 0;
  const mocks = CHANGING.map((name) => {
    const real = fs[name] as (...args: unknown[]) => unknown;
    return mock.method(fs, name, (...args: unknown[]) => {
      if (name === "openSync" && (args[1] === "r" || args[1] === undefined)) return real(...args); // a read, or a folder's flush
      calls += 1;
      const stops = how === "dies" ? calls >= at : calls === at;
      if (name === "writeSync") {
        const [fd, data, from, length, position] = args as [number, Bytes, number, number, number];
        if (!stops) written += length;
        else if (calls === at && length > 1) real(fd, data, from, Math.floor(length / 2), position);
      }
      if (stops) throw Object.assign(new Error("stopped"), { code: "EIO" });
      return name === "fsyncSync" ? undefined : real(...args); // no test reads what a power loss leaves
    });
  });
  syncBuiltinESMExports();
  try {
    await body();
    return { calls, written, failed: false };
  } catch (error) {
    if (!(error as Error).message.match(/stopped|cannot be written/)) throw error;
    return { calls, written, failed: true };
  } finally {
    for (const m of mocks) m.mock.restore();
    syncBuiltinESMExports();
  }
}
const NEVER = Number.POSITIVE_INFINITY;

/** Writes a store as bot 0.23.0 did: one file, of version 1. */
function writeFirst(dir: string, o: Record<string, unknown>) {
  const text = JSON.stringify(
    { ...o, version: 1 },
    function (this: Record<string, unknown>, key, value) {
      const raw = this[key];
      if (isBytes(raw)) return { $hex: Buffer.from(raw).toString("hex") };
      if (raw instanceof Map) return { $map: [...raw] };
      if (raw instanceof Set) return { $set: [...raw] };
      return value;
    },
  );
  writeFileSync(join(dir, "store.json"), text, { mode: 0o600 });
}
const firstStore = (n = 5) => ({
  ...who,
  decided: new Map<string, Decision>([
    [ref(1), "done"],
    [ref(2), "started"],
    [ref(3), "removed"],
  ]),
  kept: {
    ids: Array.from({ length: n }, (_, i) => bytes(i + 1)),
    items: Array.from({ length: n }, (_, i) => item(i)),
    head: { head: { relay: bytes(9), n, chain: bytes(n) }, sig: bytes(n, 64) },
    putBack: false,
    fed: [{ channel: bytes(5), device: bytes(6), name: bytes(7, 16) }],
  },
  incarnation: bytes(4, 16),
  fault: false,
  outboxes: new Map([[channel, [message(1)]]]),
  faults: new Set([channel]),
  clocks: new Map([[channel, { epoch: bytes(3), since: 12 }]]),
});
const firstState = (n = 5) => {
  const { decided, kept, ...rest } = firstStore(n);
  const { ids, items, head, putBack, fed } = kept;
  return {
    ...rest,
    decided: Object.fromEntries(decided),
    ids,
    items,
    kept: { head: { n: head.head.n, chain: head.head.chain, sig: head.sig }, putBack, fed },
  };
};

test("a write holds what changed and no more: the same bytes at 1,000 messages and at 100,000", async () => {
  const costs = [];
  for (const n of [1_000, 100_000]) {
    const dir = folder();
    const store = Store.open(dir, who);
    await store.change((_, lists) => {
      lists.append(reading(0, n));
      lists.decide(new Map(Array.from({ length: n / 10 }, (_, i) => [ref(i), "done" as const])));
    });
    const rest = await stoppedAt(NEVER, "dies", () =>
      store.change((_, lists) => lists.append(reading(n, n + 1))),
    );
    const answer = await stoppedAt(NEVER, "dies", () =>
      store.change((s, lists) => {
        s.outboxes.set(channel, [message(1)]);
        lists.decide(new Map([[ref(n), "done"]]));
      }),
    );
    costs.push([rest.written, rest.calls, answer.written, answer.calls]);
    assert.ok(rest.written < 2_000, `${rest.written} bytes`);
  }
  const [small, large] = costs as [number[], number[]];
  assert.deepEqual([small[1], small[3]], [large[1], large[3]], "the same calls");
  // The counts in `store.json` have more digits, and nothing else grows.
  for (const i of [0, 2]) assert.ok((large[i] as number) - (small[i] as number) < 30, `${costs}`);
});

test("a decision that has not changed is not written again, and the files are the owner's alone", async () => {
  const dir = folder();
  const store = Store.open(dir, who);
  await store.change((_, lists) => {
    lists.append(reading(0, 2));
    lists.decide(new Map([[ref(1), "started"]]));
  });
  await store.change((_, lists) => lists.decide(new Map([[ref(1), "done"]])));
  await store.change((s) => s.faults.add(channel));
  for (const [name, records] of [
    ["store-ids", 2],
    ["store-items", 2],
    ["store-decided", 2],
  ] as const) {
    const info = statSync(join(dir, name));
    assert.equal(info.size, records * SIZES[name], name);
    assert.equal(info.mode & 0o777, 0o600, name);
  }
  assert.deepEqual(state(dir).decided, { [ref(1)]: "done" }, "the last record of a prompt counts");
  const key = Buffer.from(ref(1), "latin1");
  assert.deepEqual(
    readFileSync(join(dir, "store-decided")),
    Buffer.concat([Buffer.from([1]), key, Buffer.from([2]), key]),
    "the state, from 1, then the prompt's device and name",
  );
});

test("a start that cannot write names the file and the cause, and does not add the old bot's decisions once more each time", () => {
  const dir = folder();
  writeFirst(dir, firstStore());
  mkdirSync(join(dir, "store.json.tmp")); // `store.json` cannot be replaced
  for (let i = 0; i < 3; i++) {
    assert.throws(() => Store.open(dir, who), /store\.json cannot be written: ./);
    assert.equal(statSync(join(dir, "store-decided")).size, 3 * SIZES["store-decided"]);
  }
  rmSync(join(dir, "store-ids"));
  symlinkSync("elsewhere", join(dir, "store-ids"));
  assert.throws(() => Store.open(dir, who), /store-ids cannot be opened: E/);
  rmSync(join(dir, "store-ids"));
  rmSync(join(dir, "store.json.tmp"), { recursive: true });
  Store.open(dir, who);
  assert.deepEqual(state(dir), firstState());
});

test("a stored head that no relay gives is refused, naming the file", () => {
  const { kept, ...rest } = firstStore();
  const { head } = kept.head;
  for (const wrong of [
    { head: { ...head, n: -1 }, sig: kept.head.sig },
    { head: { ...head, chain: bytes(1, 31) }, sig: kept.head.sig },
    { head, sig: bytes(1, 63) },
  ]) {
    const dir = folder();
    writeFirst(dir, { ...rest, kept: { ...kept, head: wrong } });
    assert.throws(() => Store.open(dir, who), /store\.json does not parse/);
  }
});

test("a close that fails is a write that failed, with its cause", () => {
  const real = fs.closeSync;
  const closing = mock.method(fs, "closeSync", (fd: number) => {
    real(fd);
    throw Object.assign(new Error("EIO: close"), { code: "EIO" });
  });
  syncBuiltinESMExports();
  try {
    assert.throws(
      () => writeAt(join(folder(), "f"), 0, bytes(1)),
      (e) => e instanceof WriteAtFailed && e.step === "write" && errorCode(e.cause) === "EIO",
    );
  } finally {
    closing.mock.restore();
    syncBuiltinESMExports();
  }
});

type Edit = (s: Saved, lists: Appending) => void;
const EDITS: Record<string, () => Edit> = {
  "an answer with its decision": () => (s, lists) => {
    s.outboxes.set(channel, [message(2)]);
    lists.decide(new Map([[ref(1), "done"]]));
  },
  "a rest": () => (_, lists) => lists.append(reading(3, 6)),
  "all of it": () => (s, lists) => {
    s.incarnation = bytes(44, 16);
    lists.append(reading(3, 6));
    lists.decide(new Map([[ref(7), "cut"]]));
  },
};

/** Dies at every call `edit` makes on the store `make` leaves, and checks that the next start finds the state before or the one after. */
async function atEveryCall(what: string, make: () => Promise<string>, edit: () => Edit) {
  const whole = await make();
  const before = state(whole);
  const opened = Store.open(whole, who);
  const { calls } = await stoppedAt(NEVER, "dies", () => opened.change(edit()));
  const after = state(whole);
  assert.notDeepEqual(after, before, what);
  assert.ok(calls >= 5, `${what}: ${calls} calls`);
  let kept = 0;
  for (let at = 1; at <= calls; at++) {
    const dir = await make();
    const store = Store.open(dir, who);
    await stoppedAt(at, "dies", () => store.change(edit()));
    const found = state(dir);
    const isAfter = isDeepStrictEqual(found, after);
    if (isAfter) kept += 1;
    else assert.deepEqual(found, before, `${what}: stopped at call ${at} of ${calls}`);
    // The store that starts from there takes the same edit whole, whatever bytes the stop left past the counts.
    if (!isAfter) await Store.open(dir, who).change(edit());
    assert.deepEqual(state(dir), after, `${what}: redone after a stop at call ${at}`);
  }
  assert.equal(kept, 1, `${what}: only the stop after the rename leaves the state after`);
}
for (const [what, edit] of Object.entries(EDITS))
  test(`a process that dies at any call of a write leaves the state before or the state after: ${what}`, () =>
    atEveryCall(
      what,
      async () => {
        const dir = folder();
        await Store.open(dir, who).change((s, lists) => {
          s.incarnation = bytes(4, 16);
          lists.append(reading(0, 3));
          lists.decide(new Map([[ref(1), "started"]]));
        });
        return dir;
      },
      edit,
    ));

test("a store of version 1 reads as it was, field by field, and the start makes it this version", async () => {
  const dir = folder();
  writeFirst(dir, firstStore());
  assert.deepEqual(state(dir), firstState());
  assert.deepEqual(state(dir), firstState(), "and as this version");
  const json = JSON.parse(readFileSync(join(dir, "store.json"), "utf8"));
  assert.deepEqual([json.version, json.count], [2, { ids: 5, items: 5, decided: 3 }]);
  await Store.open(dir, who).change((_, lists) => lists.append(reading(5, 7)));
  assert.equal(state(dir).ids.length, 7);
});

test("a store of version 1 written before the items and the fed names has none", () => {
  const dir = folder();
  const { kept, ...rest } = firstStore();
  writeFirst(dir, { ...rest, kept: { ids: kept.ids, putBack: true } });
  const { ids, items, kept: read } = state(dir);
  assert.equal(ids.length, 5);
  assert.deepEqual(items, []);
  assert.deepEqual(read, { head: undefined, putBack: true, fed: [] });
});

test("a process that dies at any call of the start that converts a version 1 leaves it whole, in one version or the other", async () => {
  const make = () => {
    const dir = folder();
    writeFirst(dir, firstStore(3));
    return dir;
  };
  const whole = make();
  const { calls } = await stoppedAt(NEVER, "dies", () => Store.open(whole, who));
  assert.ok(calls >= 12, `${calls} calls`);
  for (let at = 1; at <= calls; at++) {
    const dir = make();
    await stoppedAt(at, "dies", () => Store.open(dir, who));
    assert.deepEqual(state(dir), firstState(3), `stopped at call ${at} of ${calls}`);
  }
});

test("a first write cut half way in a folder that had no store leaves no decision without its answer", async () => {
  const dir = folder();
  const store = Store.open(dir, who); // a folder with no store: the start writes one
  await stoppedAt(5, "dies", () => store.change(EDITS["an answer with its decision"]?.() as Edit));
  assert.ok(existsSync(join(dir, "store-decided")), "the decision was appended");
  assert.deepEqual([state(dir).decided, state(dir).outboxes.size], [{}, 0]);
});

test("a bot put back to version 1 and then forward again keeps the decisions of both, the older bot's last", async () => {
  const dir = folder();
  await Store.open(dir, who).change((_, lists) => {
    lists.append(reading(0, 4));
    lists.decide(
      new Map([
        [ref(1), "started"],
        [ref(8), "done"],
      ]),
    );
  });
  writeFirst(dir, firstStore()); // the older bot's own store, in the place of the one it refused
  const expected = {
    [ref(1)]: "done",
    [ref(8)]: "done",
    [ref(2)]: "started",
    [ref(3)]: "removed",
  };
  assert.deepEqual(state(dir).decided, expected);
  await Store.open(dir, who).change(() => {});
  assert.deepEqual(state(dir), { ...firstState(), decided: expected });
});

test("the decisions outlive a store.json that is gone, and one that does not parse at a new pairing", async () => {
  const written = async () => {
    const dir = folder();
    await Store.open(dir, who).change((s, lists) => {
      s.faults.add(channel);
      lists.append(reading(0, 4));
      lists.decide(new Map([[ref(1), "done"]]));
    });
    return dir;
  };
  const gone = await written();
  rmSync(join(gone, "store.json"));
  const found = state(gone);
  assert.deepEqual(found.decided, { [ref(1)]: "done" });
  assert.deepEqual([found.ids.length, found.items.length, found.faults.size], [0, 0, 0]);
  // The next write covers what the files held of the sequence.
  await Store.open(gone, who).change((_, lists) => lists.append(reading(0, 1)));
  assert.equal(statSync(join(gone, "store-ids")).size, 32);
  assert.deepEqual(state(gone).ids, [bytes(1)]);

  const garbled = await written();
  writeFileSync(join(garbled, "store.json"), "garbage");
  assert.throws(() => Store.open(garbled, who), /store\.json does not parse/);
  resetStore(garbled, otherRelay);
  const again = state(garbled, otherRelay);
  assert.deepEqual(again.decided, { [ref(1)]: "done" });
  assert.equal(again.ids.length, 0);
});

test("a decision this bot does not know stops the start and names the file; a new pairing keeps nothing of it", async () => {
  const dir = folder();
  await Store.open(dir, who).change((_, lists) => lists.decide(new Map([[ref(1), "done"]])));
  const path = join(dir, "store-decided");
  const good = readFileSync(path);
  for (const state of [0, 6]) {
    good[0] = state;
    writeFileSync(path, good);
    assert.throws(
      () => Store.open(dir, who),
      (e) => e instanceof ConfigError && e.message.startsWith(`${path} does not parse: remove it`),
    );
  }
  resetStore(dir, otherRelay);
  assert.deepEqual(state(dir, otherRelay).decided, {});
});

test("a file shorter than its count gives its whole records with a line in the log, and the next start is silent", async () => {
  for (const name of FILES) {
    const dir = folder();
    await Store.open(dir, who).change((_, lists) => {
      lists.append(reading(0, 3));
      lists.decide(new Map([1, 2, 3].map((n) => [ref(n), "done" as const])));
    });
    const whole = state(dir);
    truncateSync(join(dir, name), SIZES[name] + 10); // one record and part of the next
    const lines: string[] = [];
    const store = Store.open(dir, who, (line) => lines.push(line));
    assert.equal(lines.length, 1, name);
    assert.match(lines[0] as string, new RegExp(`${name} holds 1 records of the 3 stored`));
    const expected = {
      ...whole,
      ...(name === "store-ids" && { ids: whole.ids.slice(0, 1) }),
      ...(name === "store-items" && { items: whole.items.slice(0, 1) }),
      ...(name === "store-decided" && { decided: { [ref(1)]: "done" } }),
    };
    assert.deepEqual(state(dir), expected, name);
    Store.open(dir, who, (line) => lines.push(line));
    assert.equal(lines.length, 1, "the count is the true one now");
    // A write stopped before `store.json` leaves that state, not the old count over new records.
    const from = store.lists.ids.length;
    await stoppedAt(8, "dies", () =>
      store.change((_, lists) => {
        lists.append({
          ...reading(from, 5),
          itemsFrom: store.lists.items.length,
          items: itemRecords([]).since(0),
        });
        lists.decide(new Map([7, 8, 9].map((n) => [ref(n), "cut" as const])));
      }),
    );
    assert.deepEqual(state(dir), expected, `${name}, after a write that was cut`);
  }
});

test("records from past what the store has are refused, and those it has are not written twice", async () => {
  const dir = folder();
  const store = Store.open(dir, who);
  await assert.rejects(
    store.change((_, lists) => lists.append(reading(1, 2))),
    RangeError,
  );
  await store.change((_, lists) => lists.append(reading(0, 3)));
  await store.change((_, lists) => lists.append(reading(0, 5))); // as after a write the reading saw fail
  assert.equal(statSync(join(dir, "store-ids")).size, 5 * 32);
  assert.deepEqual(state(dir).ids, idList(reading(0, 5).ids));
});

test("a file cut under a running store fails its writes, and nothing is written past its end", async () => {
  const dir = folder();
  const store = Store.open(dir, who);
  await store.change((_, lists) => lists.append(reading(0, 3)));
  truncateSync(join(dir, "store-ids"), 32);
  await assert.rejects(
    store.change((_, lists) => lists.append(reading(3, 4))),
    /shorter than what was stored/,
  );
  assert.equal(statSync(join(dir, "store-ids")).size, 32, "zeros would read as ids");
});

test("random changes, disk failures, deaths, reopenings and new pairings give the state a plain copy of it gives", async () => {
  type Plain = ReturnType<typeof state>;
  const seen = { failed: 0, died: 0, paired: 0, refused: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const next = random(seed);
    const below = (n: number) => Math.floor(next() * n);
    const dir = folder();
    let me = who;
    if (seed % 3 === 0) writeFirst(dir, firstStore());
    let store = Store.open(dir, me);
    let memory: Plain = state(dir);
    let disk = structuredClone(memory);
    let stored = memory.ids.length; // what the reading knows to be on disk
    let read = stored;
    for (let step = 0; step < 40; step++) {
      const what = below(10);
      if (what === 0) {
        store = Store.open(dir, me);
        memory = structuredClone(disk);
        stored = read = memory.ids.length;
      } else if (what === 1 && step % 4 === 0) {
        me = me === who ? otherRelay : who;
        resetStore(dir, me);
        store = Store.open(dir, me);
        const { decided } = disk;
        memory = { ...state(dir, me), decided };
        assert.deepEqual([memory.ids, memory.outboxes.size], [[], 0]);
        disk = structuredClone(memory);
        stored = read = 0;
        seen.paired += 1;
      } else {
        const draft = structuredClone(memory);
        const changes = new Map<string, Decision>();
        for (let i = below(3); i > 0; i--)
          changes.set(
            ref(below(12)),
            (["started", "done", "cut", "unread"] as const)[below(4)] as Decision,
          );
        const more = below(2) ? below(4) : -1;
        const edit: Edit = (s, lists) => {
          if (more >= 0) {
            lists.append(reading(stored, read + more));
            const { ids, items } = reading(0, read + more);
            draft.ids = [...draft.ids, ...idList(ids).slice(draft.ids.length)];
            draft.items = [...draft.items, ...itemList(items).slice(draft.items.length)];
            const { head, putBack, fed } = reading(stored, read + more);
            draft.kept = { head, putBack, fed };
          }
          Object.assign(draft.decided, Object.fromEntries(changes));
          lists.decide(changes);
          if (what > 6) for (const o of [s, draft]) o.outboxes.set(channel, [message(step)]);
          if (what === 2) throw new RangeError("refused");
        };
        if (what === 2) {
          const size = changes.size;
          await assert.rejects(store.change(edit), /refused/);
          assert.equal(changes.size, size);
          seen.refused += 1;
          continue;
        }
        const how = below(5) === 0 ? "dies" : "fails";
        const at = below(3) === 0 ? 1 + below(14) : NEVER;
        const { failed } = await stoppedAt(at, how, () => store.change(edit));
        memory = draft;
        if (more >= 0) read += more;
        if (!failed) {
          disk = structuredClone(memory);
          if (more >= 0) stored = read;
        } else seen[how === "dies" ? "died" : "failed"] += 1;
        if (at !== NEVER && how === "dies") {
          store = Store.open(dir, me);
          memory = structuredClone(disk);
          stored = read = memory.ids.length;
        }
      }
      assert.deepEqual(state(dir, me), disk, `seed ${seed}, step ${step}`);
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 10, `${what}: ${times}`);
});
