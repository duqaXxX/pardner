/**
 * The seals file and the start in duty 7 of the deletion design (3.5): a channel's deletion writes the seals
 * file again without its seals, renamed before the journal, and a start erases both files again when the
 * relay stopped between the two renames or before both. X9 of section 6 is the test that names it, and says
 * which line of the code fails it when removed.
 */
import assert from "node:assert/strict";
import fs, {
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  fsync,
  openSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { decodeHistorySeal, encodeHistorySeal } from "../../src/protocol/epochs.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { changed } from "../../src/relay/directory.ts";
import { fileHeader } from "../../src/relay/journal.ts";
import { createLog } from "../../src/relay/log.ts";
import { StorageFailed } from "../../src/relay/round.ts";
import { start } from "../../src/relay/start.ts";
import { tempDirSync } from "../support/temp.ts";
import {
  DARWIN,
  DELETED,
  DELETION,
  has,
  hex,
  MESSAGE,
  name,
  read,
  results,
  type Signed,
  started,
  type World,
  world,
} from "./deletion-world.ts";
import { hold, settle } from "./session.ts";
import { entries, fakeSeam, platform, track } from "./support.ts";
import { fill, type Keyed, keyed, message, signedBy } from "./world.ts";

let request = 5000;
/** A history seal of alice's first device for the bot, for the epoch of a channel, given over the app's connection; returns it and the answer's code. */
async function give(w: World, channel: Uint8Array, epoch: Uint8Array, to: Keyed = w.bot) {
  const seal = signedBy(
    w.alice.first,
    encodeHistorySeal({
      channel,
      epoch,
      recipient: to.id,
      enc: to.keys.receiving,
      sealed: fill(7, 48),
      maker: w.alice.first.id,
    }),
  );
  const decoded = decodeHistorySeal(seal.signed);
  assert.ok(decoded.ok);
  const id = ++request;
  w.me.frame({ type: "give-seal", request: id, seal: decoded.value, sig: seal.sig });
  await settle();
  return { seal: seal as Signed, code: results(w.me).find((r) => r.request === id)?.code };
}

test("a deletion of a channel writes the seals file again without its seals, serves the other channel's alone, and refuses a new one [model]", async () => {
  const w = await world();
  const o = await w.other();
  const [s1, s2] = [await give(w, w.channel, w.epoch.id), await give(w, o.channel, o.epoch.id)];
  assert.deepEqual([s1.code, s2.code], [0, 0]);
  const sealsFile = join(w.dir, "seals");
  assert.equal(has(sealsFile, s1.seal) && has(sealsFile, s2.seal), true);
  assert.equal(await w.code(DELETION, w.deletion(10, [])), 0);
  assert.equal(has(sealsFile, s1.seal), false, "its seals are written again without it");
  assert.equal(has(sealsFile, s2.seal), true);
  const fresh = await w.connect().prove(w.alice.first, w.alice);
  await read(fresh);
  const given = fresh.sent.find((f) => f.type === "seals");
  assert.equal(given?.type === "seals" ? given.items.length : -1, 1, "only the other channel's");
  assert.equal((await give(w, w.channel, w.epoch.id)).code, 1, "a seal of its epoch");
});

/**
 * A directory the relay stopped in, with the deletion of channel one on its journal and nothing erased: the
 * two channels' messages and seals are all in the files. `sealsRenamed` is the stop between the two renames:
 * the seals file is already written again without channel one's.
 */
async function stopped(sealsRenamed: boolean) {
  const w = await world();
  const o = await w.other();
  const blob = Buffer.alloc(100, 7);
  assert.equal(await w.put(blob), 0);
  const [mine, theirs] = [w.make.text(1, {}, [platform.sha256(blob)]), o.text(2)];
  await w.sent(mine, theirs);
  const [s1, s2] = [await give(w, w.channel, w.epoch.id), await give(w, o.channel, o.epoch.id)];
  // Placed through the sequence alone: the erasing is the request handler's, which did not run.
  assert.equal(w.send(w.a, DELETION, w.deletion(10, [])).code, 0);
  await w.flush();
  if (sealsRenamed) w.seals.drop(w.dir, track(openSync(w.dir, "r")), [w.channel]);
  return { w, mine, theirs, s1, s2, blob: join(w.dir, "blobs", hex(platform.sha256(blob))) };
}

for (const sealsRenamed of [false, true]) {
  test(
    `X9 restart: a relay stopped ${sealsRenamed ? "after the seals rename and before the journal rename" : "before both renames"} erases both files again at the start`,
    DARWIN,
    async () => {
      const { w, mine, theirs, s1, s2, blob } = await stopped(sealsRenamed);
      const [journal, seals] = [join(w.dir, "journal"), join(w.dir, "seals")];
      assert.equal(has(journal, mine), true, "the image holds what the deletion covers");
      assert.equal(existsSync(blob), true);
      assert.equal(has(seals, s1.seal), !sealsRenamed);
      const relay = await started(w.dir);
      assert.equal(has(journal, mine), false, "the journal is written again");
      assert.equal(
        existsSync(blob),
        false,
        "the blob no message wants goes before anything is served",
      );
      assert.equal(has(journal, theirs), true);
      assert.equal(has(seals, s1.seal), false, "and the seals file");
      assert.equal(has(seals, s2.seal), true);
      assert.equal(entries(relay.journal).filter((p) => p.kind === 5).length, 2);
      assert.equal(relay.seals.list(w.a).length, 1);
      assert.equal(changed(w.dir, relay.lock, relay.journal), null);
    },
  );
}

test(
  "a deletion syncs and renames its files in the one order that survives a stop, and a start from the folder at each step erases the same",
  DARWIN,
  async () => {
    const w = await world();
    const o = await w.other();
    const [mine, theirs, late] = [w.make.text(1), o.text(2), o.text(3)];
    await w.sent(mine, theirs);
    await give(w, w.channel, w.epoch.id);
    const stays = await give(w, o.channel, o.epoch.id);

    /** What the relay is about to do to its files, and its folder as a stop would leave it there. */
    const steps: { step: string; image: string; placed: number }[] = [];
    const at = (step: string) => {
      const image = tempDirSync("pardner-test-relay-");
      cpSync(w.dir, image, { recursive: true });
      steps.push({ step, image, placed: w.journal.placed.length });
    };
    const named = (fd: number) => {
      const { ino } = fstatSync(fd);
      const files = ["journal", "journal.tmp", "seals.tmp", "."].map((f) => join(w.dir, f));
      const file = files.find((f) => existsSync(f) && statSync(f).ino === ino);
      return file === undefined ? "another file" : file.slice(w.dir.length + 1) || "folder";
    };
    const { sync } = w.s.seam;
    let placing = true;
    w.s.seam.sync = async (fd) => {
      if (named(fd) === "journal.tmp") {
        at("sync journal.tmp");
        if (placing) w.submit(w.me, MESSAGE, late); // while the journal is copied
        placing = false;
      }
      await sync(fd);
    };
    const { fsyncSync, renameSync } = fs;
    const mocked = [
      mock.method(fs, "fsyncSync", (fd: number) => {
        at(`sync ${named(fd)}`);
        fsyncSync(fd);
      }),
      mock.method(fs, "renameSync", (from: string, to: string) => {
        at(`rename ${from.slice(w.dir.length + 1)}`);
        renameSync(from, to);
      }),
    ];
    syncBuiltinESMExports();
    try {
      assert.equal(await w.code(DELETION, w.deletion(10, [])), 0);
      await settle();
    } finally {
      for (const m of mocked) m.mock.restore();
      syncBuiltinESMExports();
    }
    at("the end");
    assert.deepEqual(
      steps.map((s) => s.step),
      [
        "sync journal", // the deletion, before what it erases goes
        "sync seals.tmp",
        "rename seals.tmp",
        "sync folder",
        "sync journal.tmp", // its one piece
        "sync journal.tmp",
        "rename journal.tmp",
        "sync folder",
        "the end",
      ],
    );
    for (const { step, image, placed } of steps) {
      const relay = await started(image);
      const held = entries(relay.journal).map((p) => p.kind);
      assert.equal(held.length, placed, `${step}: every record placed until then`);
      const files = ["journal", "seals"].map((f) => join(image, f));
      assert.ok(!files.some((f) => has(f, mine)), `${step}: the erased message is gone`);
      assert.equal(has(join(image, "journal"), theirs), true, step);
      assert.equal(has(join(image, "journal"), late), placed === steps.at(-1)?.placed, step);
      assert.equal(held.filter((k) => k === 5).length, 2, `${step}: the message and its epoch`);
      const seals = relay.seals.list(w.a).map((g) => hex(g.sig));
      assert.deepEqual(seals, [hex(stays.seal.sig)], `${step}: the other channel's seal alone`);
    }
  },
);

test(
  "X9 restart: the redo erases a message placed after the deletion, the journal's last record, and rule 11 reads the new tail (case 22)",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.text(1));
    assert.equal(w.send(w.a, DELETION, w.deletion(10, [w.ref(1)])).code, 0);
    // The closure is built by the erasing, which did not run: the copy is placed.
    const late = w.make.text(1);
    assert.equal(w.send(w.a, MESSAGE, late).code, 0);
    await w.flush();
    const relay = await started(w.dir);
    assert.equal(entries(relay.journal).at(-1)?.kind, 5);
    assert.equal(has(join(w.dir, "journal"), late), false);
    assert.equal(changed(w.dir, relay.lock, relay.journal), null, "the tail it last wrote");
  },
);

test(
  "a copy a stopped rewrite left (journal.tmp, seals.tmp) is removed at the start, with nothing to erase",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.text(1));
    for (const file of ["journal", "seals"] as const)
      writeFileSync(join(w.dir, `${file}.tmp`), fileHeader(file, w.relay));
    const s = fakeSeam();
    const found = await start(w.dir, {
      seam: s.seam,
      log: s.log,
      exec: () => {},
      platform,
      os: "darwin",
    });
    assert.equal(found.state, "serving");
    track(found.state === "serving" ? found.lock : -1);
    assert.deepEqual(
      ["journal.tmp", "seals.tmp"].map((f) => existsSync(join(w.dir, f))),
      [false, false],
    );
    assert.deepEqual(
      s.lines.filter((l) => l.includes("unknown file")),
      [],
      "and no warning of an unknown file",
    );
  },
);

test("a follower that was given a seal is given the ones that moved up when a channel's seals go", async () => {
  const w = await world();
  const o = await w.other();
  await give(w, w.channel, w.epoch.id);
  const watcher = await w.connect().prove(w.alice.first, w.alice);
  await read(watcher);
  const seen = watcher.sent.length;
  const release = hold(w);
  const second = await give(w, o.channel, o.epoch.id); // placed after the follower's count of one
  w.submit(w.me, DELETION, w.deletion(10, []));
  await release();
  const given = watcher.sent.slice(seen).flatMap((f) => (f.type === "seals" ? f.items : []));
  assert.deepEqual(
    given.map((g) => hex(g.sig)),
    [hex(second.seal.sig)],
  );
});

/** The signatures of the seals a device was given from its `from`th frame on, in order. */
const sealSigs = (d: { sent: Frame[] }, from = 0) =>
  d.sent.slice(from).flatMap((f) => (f.type === "seals" ? f.items.map((g) => hex(g.sig)) : []));

test("a follower held after its position frame while a channel's seals go is given the seals that stay, and the one that comes later", async () => {
  const w = await world();
  const o = await w.other();
  const [gone, stays] = [
    await give(w, w.channel, w.epoch.id),
    await give(w, o.channel, o.epoch.id),
  ];
  const watcher = await w.connect().prove(w.alice.first, w.alice);
  watcher.blockAfter(1); // the position frame fills the socket: the pass waits before its seals
  await read(watcher);
  assert.deepEqual(watcher.types(-1), ["position"]);
  assert.equal(await w.code(DELETION, w.deletion(10, [])), 0);
  await watcher.flush();
  const later = await give(w, o.channel, o.epoch.id, w.alice.first);
  await settle();
  assert.deepEqual(sealSigs(watcher), [hex(stays.seal.sig), hex(later.seal.sig)]);
  assert.ok(!sealSigs(watcher).includes(hex(gone.seal.sig)), "none of the deleted channel's");
});

test("a follower held between two frames of seals while a channel's seals go is then given the seals that stay", async (t) => {
  const w = await world();
  const o = await w.other();
  await give(w, w.channel, w.epoch.id);
  const stays = await give(w, o.channel, o.epoch.id);
  const [gone] = w.seals.list(w.a);
  assert.ok(gone);
  const since = t.mock.method(w.seals, "since");
  since.mock.mockImplementationOnce(() => Array.from({ length: 300 }, () => gone));
  const watcher = await w.connect().prove(w.alice.first, w.alice);
  watcher.blockAfter(2); // the first frame of seals fills the socket
  await read(watcher);
  assert.deepEqual(watcher.types(-2), ["position", "seals"], "precondition: held between two");
  assert.equal(await w.code(DELETION, w.deletion(10, [])), 0);
  await watcher.flush();
  await settle();
  // The read goes on with the list it began with, then the seals are counted again.
  const frames = watcher.sent.flatMap((f) => (f.type === "seals" ? [f.items] : []));
  assert.deepEqual(
    frames.map((items) => items.length),
    [256, 44, 1],
  );
  assert.deepEqual(sealSigs(watcher), [
    ...Array.from({ length: 300 }, () => hex(gone.sig)),
    hex(stays.seal.sig),
  ]);
  assert.equal(watcher.sent.at(-1)?.type, "head", "and the read reaches its end");
});

test("a deletion that drops no seals does not give the followers their seals again", async () => {
  const w = await world();
  const o = await w.other();
  await give(w, o.channel, o.epoch.id);
  await w.sent(w.make.text(1));
  const watcher = await w.connect().prove(w.alice.first, w.alice);
  await read(watcher);
  assert.equal(sealSigs(watcher).length, 1);
  assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
  assert.equal(sealSigs(watcher).length, 1, "the seal it holds is not sent again");
});

test(
  "a start rebuilds the closure of each deletion from the tombstones: what names an erased message is refused 12 [model]",
  DARWIN,
  async () => {
    const w = await world();
    const [prompt, part] = [w.make.prompt(1), w.make.bot(3, 4, w.answer(1))];
    await w.sent(prompt, part, w.make.text(2));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const relay = await started(w.dir);
    const submit = (e: Signed, by = w.a) => relay.seq.submit(by, MESSAGE, e.signed, e.sig).code;
    const asBot = w.alice.conn(w.bot);
    const edit = w.make.bot(4, 11, { device: w.bot.id, name: name(3) });
    assert.equal(submit(edit, asBot), DELETED, "an edit of the erased part");
    assert.equal(submit(w.make.bot(5, 4, w.answer(1)), asBot), DELETED, "a part of the answer");
    assert.equal(submit(w.make.text(6, { re: w.ref(1) })), DELETED, "a reply");
    assert.equal(submit(w.make.text(7)), 0);
  },
);

test(
  "a restart, then a copy of an erased message under its name is refused 12: the deletion still covers it [model]",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.text(1));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const relay = await started(w.dir);
    const copy = w.make.text(1); // other bytes, the same sender and name
    assert.equal(relay.seq.submit(w.a, MESSAGE, copy.signed, copy.sig).code, DELETED);
  },
);

test(
  "a start judges a deletion's closure by the person's log at the deletion's place: a device named after it is not one of the person's messages [model]",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.prompt(1));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const later = keyed("bot");
    w.join(later);
    const next = w.open();
    await w.flush();
    const conn = await w.connect().prove(later, w.alice);
    // A message naming the deleted prompt is refused whoever sends it, a device named after the
    // deletion included (3.5, point 5; second code review of the fix round), at run time and after a start.
    const reply = message(later, w.channel, next, { counter: 1, name: name(5), re: w.ref(1) });
    assert.equal(await w.code(MESSAGE, reply, conn), 12, "refused when the deletion was placed");
    const edit = message(later, w.channel, next, {
      counter: 3,
      kind: 11,
      name: name(7),
      re: { device: later.id, name: name(5) },
    });
    assert.equal(await w.code(MESSAGE, edit, conn), 12, "nor its edit");
    // Its message naming the answer, never placed, is not one of the person's at the deletion's
    // place: placed, and kept by a start, which judges the closure at that place (row 5).
    const part = message(later, w.channel, next, { counter: 4, name: name(8), re: w.answer(1) });
    assert.equal(await w.code(MESSAGE, part, conn), 0);
    await w.flush();
    const relay = await started(w.dir);
    assert.equal(has(join(w.dir, "journal"), reply), false);
    assert.equal(has(join(w.dir, "journal"), part), true, "a start keeps it");
    const again = message(later, w.channel, next, { counter: 2, name: name(6), re: w.ref(1) });
    const as = { person: w.alice.id, device: later.id };
    assert.equal(
      relay.seq.submit(as, MESSAGE, again.signed, again.sig).code,
      DELETED,
      "and after a start",
    );
  },
);

/** A seam whose sync is the real fsync, recording the inode each synced descriptor names (a closed one: its error code). */
function realSeam(failAt?: number) {
  const s = fakeSeam();
  const seen: { fd: number; ino: number | string }[] = [];
  s.seam.sync = (fd) =>
    new Promise((resolve, reject) => {
      let ino: number | string;
      try {
        ino = fstatSync(fd).ino;
      } catch (error) {
        ino = (error as { code: string }).code;
      }
      seen.push({ fd, ino });
      if (seen.length === failAt) return reject(new Error("sync"));
      fsync(fd, (error) => (error ? reject(error) : resolve()));
    });
  return { ...s, seen };
}
const begin = (dir: string, s: ReturnType<typeof realSeam>, log = s.log) =>
  start(dir, { seam: s.seam, log, exec: () => {}, platform, os: "darwin" });

test(
  "the start's barrier syncs the seals file that the redo wrote, and the start serves",
  DARWIN,
  async () => {
    const { w } = await stopped(false);
    const s = realSeam();
    const found = await begin(w.dir, s);
    assert.equal(found.state, "serving");
    track(found.state === "serving" ? found.lock : -1);
    // The barrier's three syncs are the last three: seals, blobs, directory.
    assert.equal(s.seen.at(-3)?.ino, statSync(join(w.dir, "seals")).ino);
    assert.deepEqual(s.stops, []);
  },
);

test(
  "the redo's new descriptors take the numbers of ones the start opened and closed: the barrier still meets live files",
  DARWIN,
  async () => {
    const { w } = await stopped(false);
    const s = realSeam();
    // Two descriptors below the start's own, freed once the seals are read: the rewrites take their numbers.
    const holes = [openSync("/dev/null", "r"), openSync("/dev/null", "r")];
    const base = createLog((l) => s.lines.push(l), s.seam.now);
    const log = {
      ...base,
      info: (m: string) => {
        if (m.startsWith("seals:")) for (const h of holes.splice(0)) closeSync(h);
        base.info(m);
      },
    };
    const found = await begin(w.dir, s, log);
    assert.equal(found.state, "serving");
    track(found.state === "serving" ? found.lock : -1);
    assert.deepEqual(s.stops, []);
    assert.ok(
      s.seen.every((x) => typeof x.ino === "number"),
      "every synced descriptor is open",
    );
  },
);

test(
  "a failed barrier after the redo stops the start with the storage failure, not with a descriptor closed twice",
  DARWIN,
  async () => {
    const { w } = await stopped(false);
    // Journal, seals, then the barrier's seals, blobs and directory: the fifth fails.
    const s = realSeam(5);
    await assert.rejects(begin(w.dir, s), StorageFailed);
    assert.deepEqual(s.stops, [75]);
  },
);
