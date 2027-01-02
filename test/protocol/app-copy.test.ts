/**
 * The copy a device keeps (`app-copy.ts`, local copy design 4, 5, 6 and 9), on a real reading and real bytes, over a folder
 * that can stop after any write. A test named after one of the model's ends with ` [model copy rule N]`; the model is
 * `actions/scripts/2026-12-31-local-copy-model`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppCopy, FETCHED_EVERY, KEEP, SAVE_EVERY } from "../../src/protocol/app-copy.ts";
import { RECEIVE } from "../../src/protocol/app-link-types.ts";
import { concat, toHex } from "../../src/protocol/bytes.ts";
import {
  COPY_KEY,
  openCopy,
  openCopyKey,
  openState,
  sealCopy,
} from "../../src/protocol/copy-box.ts";
import { decodeState } from "../../src/protocol/copy-format.ts";
import type { CopyItem } from "../../src/protocol/copy-port.ts";
import { ITEM } from "../../src/protocol/kinds.ts";
import { openMessage } from "../../src/protocol/messages.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import { newKept, type Out, type Reading } from "../../src/protocol/reading.ts";
import { fail } from "../../src/protocol/result.ts";
import { keyOf, recordKey } from "../../src/protocol/thread-records.ts";
import { platform } from "../relay/support.ts";
import { fill } from "../relay/world.ts";
import { Disk, faultOf, type Rig, rig } from "./copy-rig.ts";
import { play } from "./reading-world.ts";

// The device's own receiving key, under the name the app's key store holds it.
assert.ok(platform.makeKeyPair(RECEIVE, "receive").ok);

/** alice's app with its copy on `disk`: what its reading gives goes into the copy, as the link takes it there. */
function device(t: Rig, disk = new Disk(), from?: Reading, of: Platform = platform) {
  const reading = from
    ? t.reading(newKept({ head: from.kept.head }), { incarnation: fill(7, 16) })
    : t.reading();
  const done = new Set<string>();
  const owed = new Set<string>();
  const copy = new AppCopy({
    platform: of,
    disk,
    reading,
    device: t.alice.id,
    relay: t.s.wire.key.id,
    done: (key) => done.has(key),
    owed: (name) => owed.has(toHex(name)),
    needs: (stub) => owed.has(toHex(stub.h.name)),
  });
  const itemOf = (out: Extract<Out, { do: "message" }>): CopyItem | undefined => {
    const stub = reading.pointStub(out.position);
    const { channel, epoch } = out.message.header;
    const key = reading.key(channel, epoch);
    const body = key && openMessage(platform, key, out.message);
    return stub && body?.ok ? { ...stub, body: body.value } : undefined;
  };
  const apply = (outs: Out[]) => {
    assert.deepEqual(faultOf(outs), []);
    for (const out of outs) {
      if (out.do === "deletion") copy.scrub(out.channel);
      const item = out.do === "message" ? itemOf(out) : undefined;
      if (item) copy.took(keyOf(item.h), [item]);
    }
    return outs;
  };
  /** Asks all the reading still wants, the threads to be asked whole first. */
  const give = () => {
    for (const key of reading.point({ has: (p) => reading.passed(p) })?.toFetchWhole ?? [])
      apply(t.fetch(reading, key));
    const wanted = reading.point({ has: (p) => reading.passed(p) })?.toFetch ?? [];
    apply(
      t.answer(
        reading,
        wanted.filter((p) => reading.listed([p])),
      ),
    );
  };
  const sync = () => {
    apply(t.read(reading));
    give();
  };
  const follow = () => {
    apply(t.follow(reading));
    give();
  };
  const launch = () => {
    const launched = copy.launch();
    if (launched) apply(reading.restore(launched.point, launched.held));
    return launched;
  };
  const save = (now = 0) => copy.save(now, true);
  return { disk, reading, copy, done, owed, apply, give, sync, follow, launch, save };
}
type Device = ReturnType<typeof device>;

/** A copy of `d`'s folder read by a new run of the app: what it holds, and the device that goes on from it. */
function relaunch(t: Rig, d: Device) {
  const next = device(t, d.disk.clone(), d.reading);
  const launched = next.launch();
  assert.ok(launched, "a copy");
  return { ...next, ...launched };
}

const texts = (held: CopyItem[] = []): string[] => held.map((x) => x.body?.content ?? "").sort();
const held = (t: Rig, d: Device) => texts(relaunch(t, d).held);

const step = (n: number, over: object = {}) =>
  JSON.stringify({ at: 0, title: `step ${n}`, status: "done", details: "long", ...over });

/** The thread of alice's prompt `n`: the bot's start, a step and its end, a piece, and unless `open` the closing message. */
function talk(t: Rig, n: number, open = false) {
  t.put(t.alice, "prompt", n, { to: t.bot.id }, `prompt ${n}`);
  t.put(t.bot, "started", n + 1, { re: t.ref(t.alice, n) }, `started ${n}`);
  t.part("line", n + 2, n + 1, n, step(n));
  t.change("line-change", n + 3, n + 2, n, true);
  t.part("piece", n + 4, n + 1, n, `piece ${n}`);
  if (!open) t.part("closing", n + 5, n + 1, n, `closing ${n}`);
}

const kept = (n: number) => JSON.stringify({ at: 0, title: `step ${n}`, status: "done" });
/** What the copy keeps of `talk(t, n)`. */
const talked = (n: number) => [`closing ${n}`, `prompt ${n}`, `started ${n}`, kept(n)];
const name = (t: Rig, n: number, text = `name ${n}`) => t.put(t.alice, "channel-name", n, {}, text);
const reply = (t: Rig, n: number, root: number, text: string) =>
  t.put(t.alice, "text", n, { thread: t.ref(t.alice, root) }, text);

test("a save writes the key, one file for each thread and `state`, and a launch gives them back [model copy rule 1]", () => {
  const t = rig();
  name(t, 1, "naïve 🎈");
  talk(t, 10);
  talk(t, 20);
  const d = device(t);
  d.sync();
  d.save();
  assert.deepEqual(d.disk.changes[0], `write ${COPY_KEY}`, "the key first");
  assert.equal(d.disk.changes.at(-1), "write state", "`state` after the files it names");
  assert.equal(d.disk.threads().length, 2);
  for (const file of d.disk.threads()) assert.match(file, /^[0-9a-f]{64}$/);

  const next = relaunch(t, d);
  assert.deepEqual(texts(next.held), [...talked(10), ...talked(20), "naïve 🎈"].sort());
  assert.equal(next.point.position, t.s.wire.items.length);
  assert.deepEqual(next.point.toFetch, []);
  assert.deepEqual(texts(next.copy.thread(t.keyOf(10))), talked(10).sort());
  next.sync();
  assert.equal(next.reading.state, "rest");
  assert.deepEqual(t.pointOf(next.reading).toFetch, [], "nothing of it is asked again");
});

test("with no copy a launch gives none, and a folder with a key alone keeps it", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  assert.equal(d.launch(), undefined);
  assert.deepEqual(d.disk.changes, []);
  d.sync();
  d.save();
  const key = d.disk.files.get(COPY_KEY) as Bytes;
  d.disk.files = new Map([[COPY_KEY, key]]);
  d.disk.files.set("state.tmp", fill(1));
  const next = device(t, d.disk);
  assert.equal(next.launch(), undefined);
  assert.deepEqual([...d.disk.files], [[COPY_KEY, key]], "what no `state` names is gone");
});

test("of a line the copy keeps what draws and searches it, and the output of the daemon's own steps alone [model copy rule 1]", () => {
  const t = rig();
  t.put(t.alice, "prompt", 10, { to: t.bot.id }, "p");
  t.put(t.bot, "started", 11, { re: t.ref(t.alice, 10) }, "s");
  const full = {
    at: 3,
    title: "read",
    status: "done",
    of: "ab".repeat(16),
    scheduledAt: 5,
    details: "d",
    output: "o",
    needed: ["title"],
  };
  t.part("line", 12, 11, 10, JSON.stringify(full));
  t.part("line", 13, 11, 10, JSON.stringify({ ...full, step: true }));
  t.part("line", 14, 11, 10, "not json");
  const d = device(t);
  d.sync();
  d.save();
  const { details: _, output, ...drawn } = full;
  assert.deepEqual(
    texts(relaunch(t, d).held).filter((x) => x !== "p" && x !== "s"),
    [
      JSON.stringify(drawn),
      JSON.stringify({ ...drawn, output, step: true }, [
        ...Object.keys(full).slice(0, 5),
        "output",
        "needed",
        "step",
      ]),
      "not json",
    ].sort(),
  );
});

test("a piece stays in the copy while no closing message holds it [model copy rule 1]", () => {
  const t = rig();
  talk(t, 10, true);
  const d = device(t);
  d.sync();
  d.save();
  assert.equal(held(t, d).includes("piece 10"), true);
  t.part("closing", 15, 11, 10, "closing 10");
  d.follow();
  d.save();
  assert.deepEqual(held(t, d), talked(10).sort());
});

test("the copy holds of a channel the newest items the reading keeps, in `state` [model copy rule 1]", () => {
  const t = rig();
  name(t, 1);
  name(t, 2);
  const d = device(t);
  d.sync();
  d.save();
  name(t, 3);
  d.follow();
  d.save();
  assert.deepEqual(held(t, d), ["name 2", "name 3"]);
  assert.deepEqual(d.disk.threads(), []);
});

test(`a save is made at a rest ${SAVE_EVERY} items after the last, or when forced`, () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.copy.save(0);
  assert.deepEqual(d.disk.changes, [], "few items");
  let n = 100;
  const more = (count: number) => {
    for (let i = 0; i < count; i++) name(t, n++);
    d.apply(t.follow(d.reading));
  };
  more(SAVE_EVERY - t.s.wire.items.length);
  d.copy.save(0);
  assert.notDeepEqual(d.disk.changes, []);
  d.disk.changes = [];
  more(SAVE_EVERY - 1);
  d.copy.save(0);
  assert.deepEqual(d.disk.changes, []);
  more(1);
  d.reading.dropped();
  d.copy.save(0);
  assert.deepEqual(d.disk.changes, [], "not at a rest");
  d.save();
  assert.notDeepEqual(d.disk.changes, [], "forced");
});

test("with no copy at the launch, the rest after the first fill saves once, however few the items", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.copy.save(0);
  assert.deepEqual(d.disk.changes, [], "few items");
  d.copy.filled();
  d.copy.save(0);
  assert.notDeepEqual(d.disk.changes, []);
  d.disk.changes = [];
  name(t, 100);
  d.apply(t.follow(d.reading));
  d.copy.filled();
  d.copy.save(0);
  assert.deepEqual(d.disk.changes, [], "one is saved: what follows waits as before");
  const next = device(t, d.disk.clone(), d.reading);
  assert.ok(next.launch());
  next.disk.changes = [];
  next.copy.filled();
  next.copy.save(0);
  assert.deepEqual(next.disk.changes, [], "a launch from a copy owes none");
});

test("with no copy at the launch nothing is written before the start set is answered, even when forced", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.copy.save(0, true, false);
  assert.deepEqual(d.disk.changes, []);
  d.copy.save(0, true, true);
  assert.notDeepEqual(d.disk.changes, []);
  const next = device(t, d.disk.clone(), d.reading);
  assert.ok(next.launch());
  next.sync();
  next.disk.changes = [];
  next.copy.save(0, true, false);
  assert.notDeepEqual(next.disk.changes, [], "a launch from a copy has its list");
});

test(`the first reading saves once ${FETCHED_EVERY} of its messages came, though it reads no new item`, () => {
  for (const short of [1, 0]) {
    const t = rig();
    talk(t, 10);
    const replies = FETCHED_EVERY - talked(10).length - short;
    for (let i = 0; i < replies; i++) reply(t, 100 + i, 10, `more ${i}`);
    const d = device(t);
    d.apply(t.read(d.reading));
    d.copy.save(0);
    assert.equal(relaunch(t, d).held.length, 0);
    d.give();
    d.copy.save(0);
    assert.equal(held(t, d).length, short ? 0 : FETCHED_EVERY);
  }
});

test("nothing is saved before the relay's end, nor with a tombstone not judged [model copy rule 6]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.save();
  assert.deepEqual(d.disk.changes, []);
  d.sync();
  d.save();
  const changes = d.disk.changes.length;
  const first = t.record(d.reading, 10)?.positions[0] as number;
  assert.equal(d.reading.ask(999, [first]).ok, true);
  play(d.reading, [t.tombOf(999, first)]);
  assert.equal(d.reading.point({ has: () => true }), undefined);
  d.save();
  assert.equal(d.disk.changes.length, changes);
});

test("a thread that did not change keeps its file; one that did goes to a new name and the old one goes [model copy rule 6]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  const [first] = d.disk.threads() as [string];
  talk(t, 20);
  d.follow();
  d.save();
  assert.equal(d.disk.threads().includes(first), true, "not written again");
  reply(t, 30, 10, "more");
  d.follow();
  d.disk.changes = [];
  d.save();
  assert.equal(d.disk.threads().includes(first), false);
  assert.equal(d.disk.threads().length, 2);
  assert.equal(d.disk.changes.filter((c) => c.startsWith("write")).length, 2, "a file and `state`");
  assert.equal(d.disk.changes.at(-1), `remove ${first}`);
});

test("a message already in a file, given again, writes no file [model copy rule 6]", () => {
  const t = rig();
  name(t, 1);
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  const files = d.disk.threads();
  d.apply(t.fetch(d.reading, 10));
  d.save();
  assert.deepEqual(d.disk.threads(), files);
});

for (const first of [true, false])
  test(`a stop after any write of ${first ? "the first save" : "a save"} loses nothing, shows nothing twice and leaves no file that \`state\` does not name [model copy rule 6]`, () => {
    const build = () => {
      const t = rig();
      name(t, 1);
      talk(t, 10, true);
      const d = device(t);
      d.sync();
      if (!first) {
        d.save();
        reply(t, 30, 10, "more");
        talk(t, 20);
        name(t, 2);
        d.follow();
      }
      return { t, d };
    };
    const after = (k: number) => {
      const { t, d } = build();
      d.disk.changes = [];
      d.disk.left = k;
      d.save();
      d.disk.left = Number.POSITIVE_INFINITY;
      const next = device(t, d.disk.clone(), d.reading);
      const launched = next.launch();
      return { t, d, next, shown: texts(launched?.held), writes: d.disk.changes.length };
    };
    const [older, newer] = [after(0), after(Number.POSITIVE_INFINITY)];
    assert.notDeepEqual(older.shown, newer.shown);
    assert.equal(newer.writes >= 3, true, "a key or a second file, and `state`");
    for (let k = 0; k <= newer.writes; k++) {
      const { t, next, shown } = after(k);
      assert.equal(
        [older.shown, newer.shown].some((v) => JSON.stringify(v) === JSON.stringify(shown)),
        true,
        `after ${k}: neither the older copy nor the newer`,
      );
      assert.equal(new Set(shown).size, shown.length, `after ${k}: shown twice`);
      const state = stateOf(t, next.disk);
      assert.deepEqual(
        next.disk.threads(),
        (state?.threads.flatMap(([, f]) => (f ? [toHex(f)] : [])) ?? []).sort(),
        `after ${k}: the files`,
      );
      next.sync();
      next.save();
      assert.deepEqual(held(t, next), newer.shown, `after ${k}: something left unasked`);
    }
  });

/** What the folder's `state` holds. */
function stateOf(t: Rig, disk: Disk) {
  const [sealed, state] = [disk.files.get(COPY_KEY), disk.files.get("state")];
  if (!sealed || !state) return undefined;
  const key = openCopyKey(platform, sealed, t.alice.id, t.s.wire.key.id);
  assert.ok(key.ok);
  const plain = openState(platform, key.value, state);
  assert.ok(plain.ok);
  const decoded = decodeState(plain.value);
  assert.ok(decoded.ok);
  return decoded.value;
}

for (const damage of ["missing", "altered", "moved"] as const)
  test(`a thread's file ${damage} comes from the relay, that thread alone [model copy rule 6]`, () => {
    const t = rig();
    talk(t, 10);
    const d = device(t);
    d.sync();
    d.save();
    const [file] = d.disk.threads() as [string];
    talk(t, 20);
    d.follow();
    d.save();
    const other = d.disk.threads().find((x) => x !== file) as string;
    const bytes = d.disk.files.get(file) as Bytes;
    if (damage === "missing") d.disk.files.delete(file);
    if (damage === "altered")
      d.disk.files.set(
        file,
        bytes.map((b, i) => (i === 0 ? b ^ 1 : b)),
      );
    if (damage === "moved") d.disk.files.set(file, d.disk.files.get(other) as Bytes);

    const next = relaunch(t, d);
    assert.deepEqual(texts(next.held), talked(20).sort());
    assert.deepEqual(next.point.toFetchWhole, [t.keyOf(10)]);
    assert.equal(next.copy.thread(t.keyOf(10)), undefined);
    // A stop before the thread came asks it again.
    next.apply(t.read(next.reading));
    next.save();
    assert.deepEqual(relaunch(t, next).point.toFetchWhole, [t.keyOf(10)]);
    next.give();
    next.save();
    assert.deepEqual(held(t, next), [...talked(10), ...talked(20)].sort());
  });

test("a thread's file found altered as its thread is read is asked of the relay and written again", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  const [file] = d.disk.threads() as [string];
  d.disk.files.set(file, fill(1, 80));
  assert.equal(d.copy.thread(t.keyOf(10)), undefined);
  d.apply(t.fetch(d.reading, 10));
  d.save();
  assert.deepEqual(held(t, d), talked(10).sort());
});

/** The name of the file `state` gives the thread of alice's prompt `n`. */
const fileOf = (t: Rig, disk: Disk, n: number) =>
  toHex(stateOf(t, disk)?.threads.find(([key]) => key === t.keyOf(n))?.[1] as Bytes);

for (const found of ["at a save", "as the thread is read"] as const)
  test(`a thread's file that does not read, found ${found}, goes and the thread is asked whole [model copy rule 6]`, () => {
    const { t, d } = closed();
    d.disk.files.set(fileOf(t, d.disk, 10), fill(1, 90));
    reply(t, 30, 10, "more");
    d.apply(t.follow(d.reading));
    if (found === "as the thread is read") assert.equal(d.copy.thread(t.keyOf(10)), undefined);
    d.save();
    assert.deepEqual(d.disk.threads(), [], "no file of what came since alone");
    const next = relaunch(t, d);
    assert.deepEqual([next.point.toFetchWhole, next.point.unfiled], [[t.keyOf(10)], [t.keyOf(10)]]);
    next.sync();
    next.save();
    assert.deepEqual(held(t, next), [...talked(10), "more"].sort());
  });

test("a thread's file that cannot be read now is neither dropped nor asked of the relay [model copy rule 6]", () => {
  const { t, d } = closed();
  reply(t, 30, 10, "more");
  d.apply(t.follow(d.reading));
  d.disk.broken = true;
  assert.equal(d.copy.thread(t.keyOf(10)), undefined);
  d.save();
  d.disk.broken = false;
  assert.deepEqual(t.pointOf(d.reading).unfiled, []);
  d.copy.save(0); // the save that failed is made at the next rest
  assert.deepEqual(held(t, d), [...talked(10), "more"].sort());
});

test("a scrub that finds a thread's file does not read has `state` ask the thread whole [model copy rule 5]", () => {
  const { t, d } = toDelete(30);
  d.disk.files.set(fileOf(t, d.disk, 10), fill(1, 90));
  readDeletion(t, d);
  const state = stateOf(t, d.disk);
  assert.deepEqual(
    [state?.point.toFetchWhole, state?.point.unfiled],
    [[t.keyOf(10)], [t.keyOf(10)]],
  );
  assert.deepEqual(
    state?.threads.map(([key]) => key),
    [t.keyOf(20)],
  );
  const next = relaunch(t, d);
  next.sync();
  next.save();
  assert.deepEqual(held(t, next), left(30));
});

test("a scrub keeps what a thread lost at the launch was given since, and `state` asks it until it is saved [model copy rule 5]", () => {
  const t = rig();
  talk(t, 10);
  talk(t, 20);
  reply(t, 30, 20, "take this back");
  const first = device(t);
  first.sync();
  first.save();
  first.disk.files.delete(fileOf(t, first.disk, 10));
  const d = relaunch(t, first);
  d.sync(); // the thread is given whole, and not saved yet
  t.del(900, [t.ref(t.alice, 30)]);
  readDeletion(t, d);
  assert.deepEqual(stateOf(t, d.disk)?.point.unfiled, [t.keyOf(10)]);
  d.apply(play(d.reading, [t.s.wire.head()]));
  d.save();
  assert.deepEqual(held(t, d), [...talked(10), ...talked(20)].sort());
});

test("the thread of a record is given with what is not saved yet, and none of a thread the copy does not hold", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  assert.deepEqual(texts(d.copy.thread(t.keyOf(10))), talked(10).sort(), "nothing saved");
  d.save();
  reply(t, 30, 10, "more");
  d.follow();
  assert.deepEqual(texts(d.copy.thread(t.keyOf(10))), [...talked(10), "more"].sort());
  assert.equal(d.copy.thread(t.keyOf(99)), undefined);
  const record = t.record(d.reading, 10);
  assert.ok(record);
  record.left = true;
  assert.equal(d.copy.thread(t.keyOf(10)), undefined, "it left");
});

test("a message given with no body, which this device could not open yet, is still to fetch [model copy rule 6]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  const more = reply(t, 30, 10, "more");
  play(d.reading, t.s.wire.push(d.reading.cursor));
  d.copy.took(t.keyOf(10), [d.reading.pointStub(more) as CopyItem]);
  d.save();
  assert.deepEqual(held(t, d), talked(10).sort());
  assert.deepEqual(relaunch(t, d).point.toFetch, [more]);
});

test("an own message the outbox waits for is saved as still to fetch [model copy rule 6]", () => {
  const t = rig();
  talk(t, 10);
  const control = t.put(t.alice, "control", 30, { to: t.bot.id }, "c");
  const d = device(t);
  d.sync();
  d.owed.add(toHex((d.reading.pointStub(control) as CopyItem).h.name));
  d.save();
  assert.deepEqual(relaunch(t, d).point.toFetch, [control]);
  d.owed.clear();
  d.save();
  assert.deepEqual(relaunch(t, d).point.toFetch, []);
});

for (const [what, damage] of [
  ["a key that does not open", (disk: Disk) => disk.files.set(COPY_KEY, fill(1, 1201))],
  ["a `state` that does not open", (disk: Disk) => disk.files.set("state", fill(1, 200))],
  ["a `state` whose key is gone", (disk: Disk) => disk.files.delete(COPY_KEY)],
  ["a `state` of no bytes", (disk: Disk) => disk.files.set("state", new Uint8Array())],
] as const)
  test(`${what} erases the folder, and the copy is made again [model copy rule 6]`, () => {
    const t = rig();
    talk(t, 10);
    const d = device(t);
    d.sync();
    d.save();
    d.disk.files.set("key.tmp", fill(1));
    damage(d.disk);
    const next = device(t, d.disk);
    assert.equal(next.launch(), undefined);
    assert.deepEqual([...d.disk.files], []);
    next.sync();
    next.save();
    assert.deepEqual(held(t, next), talked(10).sort());
  });

test("a `state` of another form erases the folder", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  const key = openCopyKey(
    platform,
    d.disk.files.get(COPY_KEY) as Bytes,
    t.alice.id,
    t.s.wire.key.id,
  );
  assert.ok(key.ok);
  const state = d.disk.files.get("state") as Bytes;
  const plain = openState(platform, key.value, state);
  assert.ok(plain.ok);
  plain.value[0] = 2;
  const { salt, box } = sealCopy(platform, key.value, plain.value);
  d.disk.files.set("state", concat([salt, box]));
  assert.equal(device(t, d.disk).launch(), undefined);
  assert.deepEqual([...d.disk.files], []);
});

for (const [what, make] of [
  [
    "a folder",
    (t: Rig, disk: Disk) => {
      disk.broken = true;
      return device(t, disk);
    },
  ],
  [
    "a key store",
    (t: Rig, disk: Disk) =>
      device(t, disk, undefined, { ...platform, hpkeOpen: () => fail("no-such-key") }),
  ],
] as const)
  test(`${what} that cannot be read now erases nothing, and nothing is written or removed in that run [model copy rule 6]`, () => {
    const t = rig();
    talk(t, 10);
    const d = device(t);
    d.sync();
    d.save();
    d.disk.files.set("state.tmp", fill(1));
    const before = [...d.disk.files];
    d.disk.changes = [];
    const next = make(t, d.disk);
    assert.equal(next.launch(), undefined);
    d.disk.broken = false;
    next.sync();
    next.save();
    next.copy.scrub(t.s.channel);
    assert.equal(next.copy.thread(t.keyOf(10)), undefined);
    assert.deepEqual([...d.disk.files], before);
    assert.deepEqual(d.disk.changes, []);
  });

test("a write that fails leaves the older copy, and a later save writes what the failed one had [model copy rule 6]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  reply(t, 30, 10, "more");
  d.follow();
  d.disk.left = 0;
  d.save();
  assert.deepEqual(held(t, d), talked(10).sort());
  d.disk.left = Number.POSITIVE_INFINITY;
  d.copy.save(0); // at a rest, however little came since
  assert.deepEqual(held(t, d), [...talked(10), "more"].sort());
});

/** Reads the deletion just put while nothing can be saved: under a new start of the relay, before its head. */
function readDeletion(t: Rig, d: Device) {
  d.reading.dropped();
  t.s.wire.incarnation = fill(8, 16);
  const position = t.s.wire.items.length - 1;
  d.apply(
    play(d.reading, [
      t.s.wire.served(),
      { type: "position", from: position, incarnation: t.s.wire.incarnation },
      { type: "item", position, ...t.s.wire.items[position] },
    ] as Parameters<typeof play>[1]),
  );
  assert.equal(d.reading.point({ has: () => true }), undefined, "nothing to save now");
}

/** A thread with a reply to take back, saved; the deletion of `target` is put on the wire. */
function toDelete(target: 10 | 30) {
  const t = rig();
  name(t, 1);
  talk(t, 10);
  reply(t, 30, 10, "take this back");
  talk(t, 20);
  const d = device(t);
  d.sync();
  d.save();
  t.del(900, [t.ref(t.alice, target)]);
  return { t, d };
}
const left = (target: 10 | 30) =>
  [...(target === 30 ? talked(10) : []), ...talked(20), "name 1"].sort();

for (const target of [30, 10] as const)
  test(`a deletion of ${target === 30 ? "a message" : "a whole thread"} leaves its file as soon as it is read [model copy rule 5]`, () => {
    const { t, d } = toDelete(target);
    const files = d.disk.threads();
    readDeletion(t, d);
    assert.equal(
      d.disk.threads().filter((file) => files.includes(file)).length,
      1,
      "the other thread's file is not written again",
    );
    const next = relaunch(t, d);
    assert.deepEqual(texts(next.held), left(target));
    assert.equal(next.disk.threads().length, target === 30 ? 2 : 1, "with nothing left, no file");
    next.sync();
    assert.equal(next.reading.state, "rest");
    next.save();
    assert.deepEqual(held(t, next), left(target));
  });

test("a deletion of a message still to fetch keeps of it in `state` only what a tombstone keeps [model copy rule 5]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.apply(t.read(d.reading));
  d.save();
  const prompt = t.record(d.reading, 10)?.positions[0] as number;
  assert.equal(stateOf(t, d.disk)?.point.toFetch.includes(prompt), true);
  t.del(900, [t.ref(t.alice, 10)]);
  readDeletion(t, d);
  const point = stateOf(t, d.disk)?.point;
  assert.deepEqual(point?.toFetch, []);
  assert.deepEqual(point?.stubs, []);
  assert.equal(
    point?.tombstones.some((x) => x.position === prompt),
    true,
  );
});

test("a stop after any write of a deletion's leaves every file `state` names, and no text of it once connected [model copy rule 5]", () => {
  const after = (k: number) => {
    const { t, d } = toDelete(30);
    d.disk.changes = [];
    d.disk.left = k;
    readDeletion(t, d);
    d.disk.left = Number.POSITIVE_INFINITY;
    return { t, d, writes: d.disk.changes.length };
  };
  const { writes } = after(Number.POSITIVE_INFINITY);
  assert.equal(writes, 3, "a new file, `state` and the old file");
  for (let k = 0; k <= writes; k++) {
    const { t, d } = after(k);
    const next = relaunch(t, d);
    for (const [, file] of stateOf(t, next.disk)?.threads ?? [])
      assert.equal(file && next.disk.files.has(toHex(file)), true, `after ${k}: a file named`);
    assert.deepEqual(
      texts(next.held).filter((x) => x !== "take this back"),
      left(30),
      `after ${k}: the rest is there`,
    );
    next.sync();
    assert.deepEqual(next.copy.thread(t.keyOf(10))?.length, talked(10).length);
    next.save();
    assert.deepEqual(held(t, next), left(30), `after ${k}: the text stays`);
  }
});

/** What any thread's file in the folder holds, named by `state` or not, as the copy's key opens it. */
function onDisk(t: Rig, disk: Disk): string {
  const key = openCopyKey(platform, disk.files.get(COPY_KEY) as Bytes, t.alice.id, t.s.wire.key.id);
  assert.ok(key.ok);
  return disk
    .threads()
    .map((file) => {
      const salt = Uint8Array.from(Buffer.from(file, "hex"));
      const plain = openCopy(platform, key.value, salt, disk.files.get(file) as Bytes);
      return plain.ok ? Buffer.from(plain.value).toString() : "";
    })
    .join();
}

for (const [what, writes, alter] of [
  ["whose write failed", 0, false],
  ["whose removal failed", 2, false],
  ["that found a `state` that does not open", Number.POSITIVE_INFINITY, true],
] as const)
  test(`a scrub ${what} is made again at the next rest, however little came [model copy rule 5]`, () => {
    const { t, d } = toDelete(30);
    if (alter) d.disk.files.set("state", fill(1, 90));
    d.disk.left = writes;
    d.follow();
    d.disk.left = Number.POSITIVE_INFINITY;
    name(t, 2);
    d.follow();
    d.copy.save(0);
    assert.equal(onDisk(t, d.disk).includes("take this back"), false);
  });

// A follow-up prompt and the start of its turn, known by their stubs alone, and a request of that turn read whole and
// saved. The follow-up is then deleted: its thread is to be asked whole, which is what shows the request hangs on it.
// `erased` is what an honest relay takes with the prompt.
function stubTurn() {
  const t = rig();
  t.put(t.alice, "prompt", 10, { to: t.bot.id }, "root");
  const thread = t.ref(t.alice, 10);
  const prompt = t.put(t.alice, "prompt", 20, { to: t.bot.id, thread }, "follow-up");
  const turn = t.put(t.bot, "started", 11, { re: t.ref(t.alice, 20), thread });
  const d = device(t);
  d.apply(t.read(d.reading));
  const request = t.part("request", 14, 11, 10, "take this back");
  d.apply(t.follow(d.reading));
  d.save();
  t.del(900, [t.ref(t.alice, 20)]);
  d.apply(t.follow(d.reading));
  return { t, d, request, erased: [prompt, turn, request] };
}

for (const [how, erasedByRelay] of [
  ["with the tombstones of a relay that erased", true],
  ["whole, by a relay that has not erased yet", false],
] as const)
  test(`what a thread given ${how} shows to be deleted leaves its file at the next rest, however little came`, () => {
    const { t, d, request, erased } = stubTurn();
    d.copy.save(0); // a rest that finds nothing erased: the next one looks again
    assert.equal(onDisk(t, d.disk).includes("take this back"), true);
    d.apply(
      t.fetch(d.reading, 10, (asked, p) =>
        erasedByRelay && erased.includes(p) ? t.tombOf(asked, p) : t.got(asked, p),
      ),
    );
    d.apply(t.follow(d.reading)); // the relay's end, where its tombstones are judged
    assert.equal(d.reading.state, "rest");
    assert.equal(d.reading.copies(request), false);
    assert.equal(onDisk(t, d.disk).includes("take this back"), true);
    d.copy.save(0);
    assert.equal(onDisk(t, d.disk).includes("take this back"), false);
  });

test("a rest with nothing erased since the last one reads no filed position", () => {
  const t = rig();
  talk(t, 10);
  talk(t, 20);
  reply(t, 30, 10, "not filed");
  t.del(900, [t.ref(t.alice, 30)]);
  const first = device(t);
  first.sync();
  first.save();
  const d = relaunch(t, first);
  d.sync();
  let read = 0;
  const erased = d.reading.erased.bind(d.reading);
  d.reading.erased = (position) => {
    read += 1;
    return erased(position);
  };
  const rest = () => {
    read = 0;
    d.copy.save(0);
    return read;
  };
  assert.equal(d.reading.state, "rest");
  const filed = talked(10).length + talked(20).length;
  assert.equal(rest(), filed, "the first rest of a run looks");
  assert.equal(rest(), 0);
  reply(t, 31, 20, "a message");
  d.follow();
  assert.equal(rest(), 0, "nor does a new message bring a look");
  t.del(901, [t.ref(t.alice, 31)]);
  d.follow();
  assert.equal(rest(), filed, "a deletion read does");
  assert.equal(rest(), 0);
});

for (const first of [false, true])
  test(`${first ? "a first save" : "a save"} that fails at \`state\`, rest after rest, leaves no file that \`state\` does not name`, () => {
    const t = rig();
    talk(t, 10);
    const d = device(t);
    d.sync();
    if (!first) d.save();
    const before = d.disk.threads();
    const write = d.disk.write.bind(d.disk);
    d.disk.write = (file, bytes) => {
      if (file === "state") throw new Error("the disk is full");
      write(file, bytes);
    };
    reply(t, 30, 10, "more");
    d.follow();
    d.save();
    assert.deepEqual(d.disk.threads(), before);
    d.copy.save(0); // owed, so made again
    assert.deepEqual(d.disk.threads(), before);
  });

for (const first of [false, true])
  test(`a deletion takes the file that ${first ? "the first save" : "a save"} stopped before \`state\` left, with nothing to change in it [model copy rule 5]`, () => {
    const t = rig();
    talk(t, 10);
    const d = device(t);
    d.sync();
    if (!first) d.save();
    reply(t, 30, 10, "take this back");
    d.follow();
    d.disk.left = first ? 2 : 1; // the thread's new file, and not `state`
    d.save();
    d.disk.left = Number.POSITIVE_INFINITY;
    assert.equal(onDisk(t, d.disk).includes("take this back"), true);
    t.del(900, [t.ref(t.alice, 30)]);
    d.follow();
    assert.equal(onDisk(t, d.disk).includes("take this back"), false);
  });

test("a request a deletion takes is open in no saved record, also with a restart before the next save [model copy rule 1]", () => {
  const t = rig();
  // A thread with no step, so that the copy holds it whole and no launch asks it for one.
  t.put(t.alice, "prompt", 10, { to: t.bot.id });
  const thread = t.ref(t.alice, 10);
  t.put(t.bot, "started", 11, { re: thread });
  t.part("closing", 15, 11, 10);
  t.put(t.alice, "prompt", 20, { to: t.bot.id, thread });
  t.put(t.bot, "started", 21, { re: t.ref(t.alice, 20), thread });
  t.part("request", 22, 21, 10);
  const d = device(t);
  d.sync();
  d.save();
  assert.equal(t.open(d.reading, 10)?.length, 2, "the prompt and the request");
  // The turn alone: no name the record holds open is a target, so a launch could not tell the request from an open one.
  t.del(900, [t.ref(t.bot, 21)]);
  readDeletion(t, d);
  assert.deepEqual(t.open(d.reading, 10), [], "the prompt's turn started and is over");
  const next = relaunch(t, d);
  next.sync();
  assert.deepEqual(t.open(next.reading, 10), []);
});

test("a deleted channel leaves the copy at once, its epoch entries kept as tombstones [model copy rule 5]", () => {
  const t = rig();
  name(t, 1);
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  reply(t, 30, 10, "not saved");
  d.follow();
  t.del(900, []);
  readDeletion(t, d);
  assert.deepEqual(d.disk.threads(), []);
  const state = stateOf(t, d.disk);
  assert.ok(state);
  assert.deepEqual([state.threads, state.newest], [[], []]);
  const { point } = state;
  assert.deepEqual(
    [point.records, point.stubs, point.toFetch, point.toFetchWhole, point.newest],
    [[], [], [], [], []],
  );
  assert.equal(
    point.logs.some((x) => x.kind === ITEM.epoch),
    false,
  );
  assert.deepEqual(
    point.tombstones.map((x) => x.tombstone.kind),
    [ITEM.epoch],
  );
  const next = relaunch(t, d);
  assert.deepEqual(next.held, []);
  next.sync();
  assert.equal(next.reading.state, "rest");
  next.save();
  assert.deepEqual(next.disk.threads(), []);
});

test("a deleted channel takes the threads that no file holds out of `state` too [model copy rule 5]", () => {
  const t = rig();
  talk(t, 10);
  const first = device(t);
  first.sync();
  first.save();
  first.disk.files.delete(first.disk.threads()[0] as string);
  const d = relaunch(t, first);
  d.apply(t.read(d.reading));
  d.save();
  assert.deepEqual(stateOf(t, d.disk)?.point.unfiled, [t.keyOf(10)]);
  t.del(900, []);
  readDeletion(t, d);
  const point = stateOf(t, d.disk)?.point;
  assert.deepEqual([point?.toFetchWhole, point?.unfiled], [[], []]);
});

/** A closed thread, saved, and said to be `Done`; its last message is at the time 15. */
function closed() {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  d.done.add(t.keyOf(10));
  return { t, d };
}

test("a thread `Done` leaves the copy once 90 days passed since its last message, and comes back whole with a new item [model copy rule 6]", () => {
  const { t, d } = closed();
  d.save(15 + KEEP);
  assert.equal(d.disk.threads().length, 1, "90 days old to the millisecond");
  d.save(15 + KEEP + 1);
  assert.deepEqual(d.disk.threads(), []);
  assert.equal(t.record(d.reading, 10)?.left, true);
  assert.equal(d.copy.thread(t.keyOf(10)), undefined);
  const next = relaunch(t, d);
  assert.deepEqual(next.held, []);
  assert.equal(next.point.records[0]?.left, true);
  next.sync();
  assert.deepEqual(t.pointOf(next.reading).toFetch, [], "nothing of it is wanted");
  reply(t, 200, 10, "again");
  next.follow();
  next.follow();
  next.save(200);
  assert.deepEqual(held(t, next), [...talked(10), "again"].sort());
});

test("a thread not `Done`, or with something open, or to be asked whole, does not leave the copy [model copy rule 1]", () => {
  const { t, d } = closed();
  d.done.delete(t.keyOf(10));
  talk(t, 20, true);
  d.follow();
  d.done.add(t.keyOf(20));
  d.save(15 + KEEP + 1000);
  assert.equal(d.disk.threads().length, 2, "one not `Done`, one open");
  assert.deepEqual(
    d.reading.records(t.s.channel).map((r) => r.left),
    [false, false],
  );
  const [file] = d.disk.threads() as [string];
  d.disk.files.delete(file);
  const next = device(t, d.disk, d.reading);
  assert.ok(next.launch());
  next.done.add(t.keyOf(10));
  next.done.add(t.keyOf(20));
  next.apply(t.read(next.reading));
  const whole = t.pointOf(next.reading).toFetchWhole;
  assert.equal(whole.length > 0, true);
  next.copy.leave(15 + KEEP + 1000);
  for (const record of next.reading.records(t.s.channel))
    assert.equal(record.left && whole.includes(recordKey(record)), false);
});

test("a thread no bot takes part in leaves the copy 90 days after its last item, `Done` or not; one with a bot stays until it is `Done` [model copy rule 1]", () => {
  const t = rig();
  talk(t, 10);
  t.put(t.alice, "text", 60, {}, "to no one");
  const d = device(t);
  d.sync();
  d.save(60 + KEEP);
  assert.equal(d.disk.threads().length, 2, "90 days old to the millisecond");
  d.save(60 + KEEP + 1);
  assert.equal(d.disk.threads().length, 1);
  assert.equal(t.record(d.reading, 60)?.left, true);
  assert.equal(t.record(d.reading, 10)?.left, false);
});

test("a thread being asked whole does not leave the copy until it is given [model copy rule 1]", () => {
  const { t, d } = closed();
  const key = t.keyOf(10);
  const positions = d.reading.fetchThread(key) ?? [];
  assert.equal(d.reading.ask(999, positions, [key]).ok, true); // asked, and not answered
  d.save(15 + KEEP + 1);
  assert.equal(t.record(d.reading, 10)?.left, false);
  assert.equal(d.disk.threads().length, 1);
});

test("a thread whose removal failed and that came back is in no file until it is given whole [model copy rule 6]", () => {
  const { t, d } = closed();
  d.disk.left = 0;
  d.save(15 + KEEP + 1); // it left, and its file stays
  d.disk.left = Number.POSITIVE_INFINITY;
  reply(t, 200, 10, "again");
  d.apply(t.follow(d.reading));
  d.save(200);
  assert.deepEqual(d.disk.threads(), []);
  const next = relaunch(t, d);
  assert.deepEqual([next.point.toFetchWhole, next.point.unfiled], [[t.keyOf(10)], [t.keyOf(10)]]);
  next.sync();
  next.save(200);
  assert.deepEqual(held(t, next), [...talked(10), "again"].sort());
});

test("a save builds the reading's point once", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  const point = d.reading.point.bind(d.reading);
  let made = 0;
  d.reading.point = (of) => {
    made += 1;
    return point(of);
  };
  d.save();
  assert.equal(made, 1);
});

test("at the first reading a thread `Done` and 90 days old is left before anything of it is asked [model copy rule 1]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.apply(t.read(d.reading));
  assert.notDeepEqual(t.pointOf(d.reading).toFetch, []);
  d.done.add(t.keyOf(10));
  assert.equal(d.copy.leave(15 + KEEP + 1), true);
  assert.deepEqual(t.pointOf(d.reading).toFetch, []);
});

test("an erasure is the disk's own, and the copy is made again under a new key [model copy rule 7]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  const key = d.disk.files.get(COPY_KEY);
  d.disk.changes = [];
  assert.equal(d.copy.reset(), true);
  assert.deepEqual(d.disk.changes, ["erase"]);
  assert.deepEqual([...d.disk.files], []);
  assert.equal(d.copy.thread(t.keyOf(10)), undefined);
  assert.equal(device(t, d.disk).launch(), undefined);
  talk(t, 20);
  d.follow();
  d.save();
  assert.notDeepEqual(d.disk.files.get(COPY_KEY), key);
});

test("an erasure that fails says so, and nothing more is written in that run [model copy rule 7]", () => {
  const t = rig();
  talk(t, 10);
  const d = device(t);
  d.sync();
  d.save();
  d.disk.left = 0;
  assert.equal(d.copy.reset(), false);
  d.disk.left = Number.POSITIVE_INFINITY;
  d.disk.changes = [];
  talk(t, 20);
  d.follow();
  d.save();
  assert.deepEqual(d.disk.changes, []);
  assert.equal(d.copy.reset(), true, "erased when asked again");
  assert.deepEqual([...d.disk.files], []);
});
