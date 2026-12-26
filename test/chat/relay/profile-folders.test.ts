/**
 * The folder list rides the bot's profile (session settings design 3.8, 3.9): the first decision
 * of a run waits for the scan, a list that changes is one write a minute, a scan that fails leaves
 * the carried list, and a list that does not fit is cut at the end of the sorted list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { profileFolders } from "../../../src/chat/relay/profile.ts";
import { KIND_PROFILE } from "../../../src/protocol/kinds.ts";
import { encodeProfile, readProfile } from "../../../src/protocol/profile.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, rig, settled, stepClock } from "./relay-rig.ts";

const INTERVAL = 60_000;
const FOLDERS = ["app", "app/api", "notes"];
const ROOT = "/work/projects";
const PANELS = [
  "files",
  "github",
  "issue-templates",
  "commit",
  "github-item",
  "updates",
  "usage",
  "agent",
];

async function profiles(r: Awaited<ReturnType<typeof rig>>) {
  const held = await r.held();
  return held.messages
    .filter((m) => m.kind === KIND_PROFILE)
    .map((m) => r.body(m) as unknown as { name: string; folders?: string[]; root?: string });
}

test("the list is cut at 500 entries and 256 KB, at the end of the sorted list, and an entry the codec refuses is dropped", () => {
  assert.deepEqual(profileFolders(["a", "b\u0000", "/abs", "c/../d", "e"]), ["a", "e"]);
  assert.equal(profileFolders(Array.from({ length: 600 }, (_, i) => `f${i}`)).length, 500);
  // 300 paths of 1,000 characters are 300 KB: the 256 KB that fit are a prefix.
  const long = Array.from(
    { length: 300 },
    (_, i) => `${String(i).padStart(3, "0")}${"x".repeat(997)}`,
  );
  const kept = profileFolders(long);
  assert.deepEqual(kept, long.slice(0, kept.length));
  assert.ok(kept.length > 250 && kept.length < 300, `kept ${kept.length}`);
  assert.ok(Buffer.byteLength(JSON.stringify(kept)) <= 262_144);
  assert.equal(readProfile(encodeProfile({ name: "mini", folders: kept })).ok, true);
  // Paths with multi-byte characters count their bytes: 500 of 1,024 four-byte code points do not fit.
  const wide = Array.from(
    { length: 500 },
    (_, i) => `${String(i).padStart(3, "0")}${"\u{1F600}".repeat(1021)}`,
  );
  const kept2 = profileFolders(wide);
  assert.ok(kept2.length < 500);
  assert.ok(Buffer.byteLength(JSON.stringify(kept2)) <= 262_144);
  assert.deepEqual(profileFolders([]), []);
});

test(
  "the first profile of a run waits for the scan; a change is written once a minute; the same list and a restart write none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
    try {
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 0, "the scan has not told yet: no decision");
      b.profile?.folders(FOLDERS, ROOT);
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual((await profiles(r))[0], {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        folders: FOLDERS,
        root: ROOT,
      });
      // A burst within one tick, and a change inside the minute: one write when it ends.
      b.profile?.folders(["a"], ROOT);
      b.profile?.folders(["a", "b"], ROOT);
      b.profile?.folders([...FOLDERS, "z"], ROOT);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1, "held for the minute");
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.folders, [...FOLDERS, "z"]);
      b.profile?.folders([...FOLDERS, "z"], ROOT); // a rescan with the same tree
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "an unchanged list is no write");
      b.profile?.folders([], ROOT); // the last folder gone: an empty list is a list
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual((await profiles(r))[2], {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        folders: [],
        root: ROOT,
      });
      await b.stop();

      b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
      b.connection.start();
      await b.rested();
      b.profile?.folders([], ROOT);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 3, "a restart with an unchanged tree writes none");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a scan that fails lets the first decision go without the list, carries the newest profile's list, and a later scan writes it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
    try {
      b.connection.start();
      await b.rested();
      b.profile?.folders(null, ROOT);
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual(
        (await profiles(r))[0],
        { name: "mini", panels: PANELS, start: true, card: true },
        "the list is unknown, not empty",
      );
      b.profile?.folders(FOLDERS, ROOT);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.folders, FOLDERS);
      b.profile?.folders(null, ROOT); // the root is unreadable now: the list in force stays
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2);
      await b.stop();

      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock, scansFolders: true });
      b.connection.start();
      b.profile?.folders(null, ROOT);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual(
        (await profiles(r))[2],
        { name: "studio", panels: PANELS, start: true, card: true, folders: FOLDERS, root: ROOT },
        "a changed configuration carries the list while this run's scan fails",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("after a stop a folder list holds no timer and writes nothing", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
  try {
    b.connection.start();
    b.profile?.folders(FOLDERS, ROOT);
    await b.until(async () => (await profiles(r)).length === 1);
    b.profile?.stop();
    b.profile?.folders(["other"], ROOT);
    assert.equal(time.waiting(), 0);
    time.advance(INTERVAL);
    await settled(r, b);
    assert.equal((await profiles(r)).length, 1);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "a scan that never answers holds the first profile for a minute only: it is then written with the carried list, or none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
    try {
      b.connection.start();
      await b.rested();
      await settled(r, b);
      time.advance(INTERVAL - 1);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 0, "still waiting for the scan");
      time.advance(1);
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual(
        (await profiles(r))[0],
        { name: "mini", panels: PANELS, start: true, card: true },
        "no list is known: none written",
      );
      b.profile?.folders(FOLDERS, ROOT); // the scan answers at last
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.folders, FOLDERS);
      await b.stop();

      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock, scansFolders: true });
      b.connection.start();
      await b.rested();
      await settled(r, b);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual(
        (await profiles(r))[2],
        { name: "studio", panels: PANELS, start: true, card: true, folders: FOLDERS, root: ROOT },
        "the newest profile's list is carried",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the wait for the first scan is dropped when the scan answers and when the writer stops",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
    try {
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal(time.waiting(), 1, "the wait for the scan");
      b.profile?.folders(FOLDERS, ROOT);
      await b.until(async () => (await profiles(r)).length === 1);
      assert.equal(time.waiting(), 0, "the scan came: no wait left");
    } finally {
      await b.stop();
      await r.stop();
    }
    const r2 = await rig({ space: true });
    const time2 = stepClock();
    const b2 = botOn(r2, {
      profile: { name: "mini" },
      profileClock: time2.clock,
      scansFolders: true,
    });
    try {
      b2.connection.start();
      await b2.rested();
      await settled(r2, b2);
      assert.equal(time2.waiting(), 1);
      b2.profile?.stop();
      assert.equal(time2.waiting(), 0, "a stop drops the wait");
    } finally {
      await b2.stop();
      await r2.stop();
    }
  },
);

test(
  "the root is written with its list as one pair: a changed root is a write, a failed scan carries both, an unreadable root is left out",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock, scansFolders: true });
    try {
      b.connection.start();
      await b.rested();
      b.profile?.folders(FOLDERS, ROOT);
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual((await profiles(r))[0], {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        folders: FOLDERS,
        root: ROOT,
      });
      // The same folder names under another root: the app would show other paths.
      b.profile?.folders(FOLDERS, "/other");
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1], {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        folders: FOLDERS,
        root: "/other",
      });
      await b.stop();

      // A restart whose scan fails (the new root cannot be read): the pair in force stays whole.
      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock, scansFolders: true });
      b.connection.start();
      b.profile?.folders(null, "/new");
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual(
        (await profiles(r))[2],
        {
          name: "studio",
          panels: PANELS,
          start: true,
          card: true,
          folders: FOLDERS,
          root: "/other",
        },
        "the carried folders keep the root they were listed under",
      );
      // A root the codec refuses is no root: the folders go as an older bot's.
      b.profile?.folders(["x"], "/wo\u0001rk");
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 4);
      assert.deepEqual((await profiles(r))[3], {
        name: "studio",
        panels: PANELS,
        start: true,
        card: true,
        folders: ["x"],
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);
