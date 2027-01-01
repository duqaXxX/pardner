/**
 * The journal and the start in duty 7 of the deletion design (3.5): a start erases what a deletion on the
 * journal covers when the relay stopped before its rewrite, and rebuilds each deletion's closure from the
 * tombstones. X9 of section 6 is the test that names it, and says which line of the code fails it when removed.
 */
import assert from "node:assert/strict";
import fs, { cpSync, existsSync, fstatSync, fsync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { head } from "../../src/protocol/items.ts";
import { changed } from "../../src/relay/directory.ts";
import { fileHeader } from "../../src/relay/journal.ts";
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
  type Signed,
  started,
  world,
} from "./deletion-world.ts";
import { settle } from "./session.ts";
import { entries, fakeSeam, platform, track } from "./support.ts";
import { keyed, message } from "./world.ts";

/**
 * A directory the relay stopped in, with the deletion of channel one on its journal and nothing erased: the
 * two channels' messages are all in the file.
 */
async function stopped() {
  const w = await world();
  const o = await w.other();
  const blob = Buffer.alloc(100, 7);
  assert.equal(await w.put(blob), 0);
  const [mine, theirs] = [w.make.text(1, {}, [platform.sha256(blob)]), o.text(2)];
  await w.sent(mine, theirs);
  // Placed through the sequence alone: the erasing is the request handler's, which did not run.
  assert.equal(w.send(w.a, DELETION, w.deletion(10, [])).code, 0);
  await w.flush();
  return { w, mine, theirs, blob: join(w.dir, "blobs", hex(platform.sha256(blob))) };
}

test(
  "X9 restart: a relay stopped before the journal rename erases at the start",
  DARWIN,
  async () => {
    const { w, mine, theirs, blob } = await stopped();
    const journal = join(w.dir, "journal");
    assert.equal(has(journal, mine), true, "the image holds what the deletion covers");
    assert.equal(existsSync(blob), true);
    const relay = await started(w.dir);
    assert.equal(has(journal, mine), false, "the journal is written again");
    assert.equal(
      existsSync(blob),
      false,
      "the blob no message wants goes before anything is served",
    );
    assert.equal(has(journal, theirs), true);
    assert.equal(entries(relay.journal).filter((p) => p.kind === 5).length, 2);
    assert.equal(changed(w.dir, relay.lock, relay.journal), null);
  },
);

test(
  "a deletion syncs and renames its files in the one order that survives a stop, and a start from the folder at each step erases the same",
  DARWIN,
  async () => {
    const w = await world();
    const o = await w.other();
    const [mine, theirs, late] = [w.make.text(1), o.text(2), o.text(3)];
    await w.sent(mine, theirs);

    /** What the relay is about to do to its files, and its folder as a stop would leave it there. */
    const steps: { step: string; image: string; placed: number }[] = [];
    const at = (step: string) => {
      const image = tempDirSync("pardner-test-relay-");
      cpSync(w.dir, image, { recursive: true });
      steps.push({ step, image, placed: w.journal.placed.length });
    };
    const named = (fd: number) => {
      const { ino } = fstatSync(fd);
      const files = ["journal", "journal.tmp", "."].map((f) => join(w.dir, f));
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
      assert.equal(has(join(image, "journal"), mine), false, `${step}: the erased message is gone`);
      assert.equal(has(join(image, "journal"), theirs), true, step);
      assert.equal(has(join(image, "journal"), late), placed === steps.at(-1)?.placed, step);
      assert.equal(held.filter((k) => k === 5).length, 2, `${step}: the message and its epoch`);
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
  "a copy a stopped rewrite left (journal.tmp) is removed at the start, with nothing to erase",
  DARWIN,
  async () => {
    const w = await world();
    await w.sent(w.make.text(1));
    writeFileSync(join(w.dir, "journal.tmp"), fileHeader(w.relay));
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
    assert.equal(existsSync(join(w.dir, "journal.tmp")), false);
    assert.deepEqual(
      s.lines.filter((l) => l.includes("unknown file")),
      [],
      "and no warning of an unknown file",
    );
  },
);

test(
  "a start rebuilds the closure of each deletion from the tombstones: what names an erased message is refused 12 [model]",
  DARWIN,
  async () => {
    const w = await world();
    const [prompt, part] = [
      w.make.prompt(1),
      w.make.bot(3, "piece", w.own(2), { thread: w.ref(1) }),
    ];
    await w.sent(prompt, part, w.make.text(2));
    assert.equal(await w.code(DELETION, w.deletion(10, [w.ref(1)])), 0);
    const relay = await started(w.dir);
    const submit = (e: Signed, by = w.a) => relay.seq.submit(by, MESSAGE, e.signed, e.sig).code;
    const asBot = w.alice.conn(w.bot);
    const edit = w.make.bot(4, "change", w.own(3), { thread: w.ref(1) });
    assert.equal(submit(edit, asBot), DELETED, "a change of the erased piece");
    const late = w.make.bot(5, "piece", w.own(2), { thread: w.ref(1) });
    assert.equal(submit(late, asBot), DELETED, "a piece of the turn");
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
      ...head("change"),
      name: name(7),
      re: { device: later.id, name: name(5) },
    });
    assert.equal(await w.code(MESSAGE, edit, conn), 12, "nor its edit");
    // Its message naming the turn's start, never placed, is not one of the person's at the deletion's
    // place: placed, and kept by a start, which judges the closure at that place (row 5).
    const part = message(later, w.channel, next, { counter: 4, name: name(8), re: w.own(2) });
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
  "a failed barrier after the redo stops the start with the storage failure, not with a descriptor closed twice",
  DARWIN,
  async () => {
    const { w } = await stopped();
    // The journal as read, the rewrite's copy, then the barrier's blobs and directory: the fourth fails.
    const s = realSeam(4);
    await assert.rejects(begin(w.dir, s), StorageFailed);
    assert.equal(s.seen.at(-1)?.ino, statSync(w.dir).ino, "the failed sync is the barrier's last");
    assert.deepEqual(s.stops, [75]);
  },
);
