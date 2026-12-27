/**
 * The register of a thread as `state.json` holds it, and its cap: the newest commits, those no
 * branch holds dropped first, with the count of all.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addFound, renewed } from "../../../src/core/work/items.ts";
import {
  COMMITS_KEPT,
  capped,
  dumpRegister,
  ITEMS_KEPT,
  parseRegister,
  type RecordedCommit,
  type RecordedItem,
  type Register,
} from "../../../src/core/work/register.ts";
import { PlainHost } from "../../support/plain-host.ts";

const hash = (n: number) => n.toString(16).padStart(40, "0");

function commit(n: number, held = true): RecordedCommit {
  return { hash: hash(n), branch: "feat", time: 1000 + n, pushed: false, held };
}

const one = (commits: readonly RecordedCommit[], total = commits.length): Register => ({
  total,
  itemsTotal: 0,
  repositories: [{ folder: "/srv/a", place: null, commits, items: [] }],
});

test("what is written is read back, and only what differs from the usual is written", () => {
  const register: Register = {
    total: 3,
    itemsTotal: 0,
    repositories: [
      {
        items: [],
        folder: "/srv/a",
        place: { host: "plain.example", path: "group/sub/project" },
        commits: [
          { hash: hash(1), branch: "main", time: 5, pushed: true, held: true },
          { hash: hash(2), branch: null, time: 6, pushed: false, held: false },
        ],
      },
      { folder: "/srv/b", place: null, commits: [commit(3)], items: [] },
    ],
  };
  const written = dumpRegister(register);
  assert.deepEqual(written, {
    repositories: [
      {
        folder: "/srv/a",
        place: { host: "plain.example", path: "group/sub/project" },
        commits: [
          { hash: hash(1), branch: "main", time: 5, pushed: true },
          { hash: hash(2), branch: null, time: 6, pushed: false, held: false },
        ],
      },
      { folder: "/srv/b", commits: [{ hash: hash(3), branch: "feat", time: 1003, pushed: false }] },
    ],
  });
  assert.deepEqual(parseRegister(JSON.parse(JSON.stringify(written))), register);
});

test("what is not a register reads as none, and a part that is not whole is left out", () => {
  for (const value of [undefined, null, "x", [], {}, { repositories: "x" }, { repositories: [] }]) {
    assert.equal(parseRegister(value), null, JSON.stringify(value));
  }
  const whole = { hash: hash(1), branch: "main", time: 1, pushed: false };
  const read = parseRegister({
    total: "many",
    later: true,
    repositories: [
      {
        folder: "/srv/a",
        place: { host: 1 },
        later: [],
        commits: [
          whole,
          { ...whole, hash: "--help" },
          { ...whole, hash: hash(2), time: "1" },
          { ...whole, hash: hash(3), branch: 7 },
          "x",
        ],
      },
      { folder: 7, commits: [whole] },
      { folder: "/srv/b", commits: [] },
    ],
  });
  assert.deepEqual(read, {
    total: 1,
    itemsTotal: 0,
    repositories: [
      { folder: "/srv/a", place: null, commits: [{ ...whole, held: true }], items: [] },
    ],
  });
});

test("the newest commits are kept up to the limit, with the count of all", () => {
  const at = one(Array.from({ length: COMMITS_KEPT }, (_, n) => commit(n)));
  assert.deepEqual(capped(at), at);
  assert.equal("total" in dumpRegister(at), false);
  const past = capped(one(Array.from({ length: COMMITS_KEPT + 1 }, (_, n) => commit(n))));
  const kept = past.repositories[0]?.commits ?? [];
  assert.equal(kept.length, COMMITS_KEPT);
  assert.equal(kept[0]?.hash, hash(1), "the oldest went");
  assert.equal(past.total, COMMITS_KEPT + 1);
  assert.equal(dumpRegister(past).total, COMMITS_KEPT + 1);
  // The count goes on from what was counted, whatever was dropped since.
  assert.equal(parseRegister(dumpRegister(past))?.total, COMMITS_KEPT + 1);
});

test("a commit no branch holds is dropped before an older one a branch holds", () => {
  const commits = Array.from({ length: COMMITS_KEPT + 2 }, (_, n) =>
    commit(n, n !== COMMITS_KEPT && n !== COMMITS_KEPT + 1),
  );
  const kept = capped(one(commits)).repositories[0]?.commits ?? [];
  assert.deepEqual(
    kept.map((c) => c.hash),
    commits.slice(0, COMMITS_KEPT).map((c) => c.hash),
  );
});

test("the limit is the thread's, over all its repositories, and an emptied one goes", () => {
  const register: Register = {
    total: COMMITS_KEPT + 1,
    itemsTotal: 0,
    repositories: [
      { folder: "/srv/old", place: null, commits: [commit(0)], items: [] },
      {
        items: [],
        folder: "/srv/new",
        place: null,
        commits: Array.from({ length: COMMITS_KEPT }, (_, n) => commit(n + 1)),
      },
    ],
  };
  assert.deepEqual(
    capped(register).repositories.map((r) => r.folder),
    ["/srv/new"],
  );
});

test("of commits of one second, the later ones are kept", () => {
  const commits = Array.from({ length: COMMITS_KEPT + 1 }, (_, n) => ({ ...commit(n), time: 9 }));
  assert.equal(capped(one(commits)).repositories[0]?.commits[0]?.hash, hash(1));
});

const item = (number: number, more: Partial<RecordedItem> = {}): RecordedItem => ({
  kind: "change",
  number,
  did: ["opened"],
  open: true,
  touched: 1000 + number,
  ...more,
});

const PLACE = { host: "plain.example", path: "group/sub/project" };

test("items, links and a stale time round trip, and nothing else of them is written", () => {
  const register: Register = {
    total: 1,
    itemsTotal: 2,
    repositories: [
      {
        folder: "/srv/a",
        place: PLACE,
        commits: [{ ...commit(1), change: 7 }],
        items: [item(7, { merged: true, open: false, eventAt: 40 })],
        stale: null,
      },
      // Known only by what a command named: no folder and no commit.
      {
        folder: null,
        place: { host: "plain.example", path: "group/sub/other" },
        commits: [],
        items: [item(3, { kind: "issue", did: [], unchecked: ["closed"] })],
        stale: 12,
      },
    ],
  };
  const written = dumpRegister(register);
  assert.deepEqual(written.repositories, [
    {
      folder: "/srv/a",
      place: PLACE,
      commits: [{ hash: hash(1), branch: "feat", time: 1001, pushed: false, change: 7 }],
      items: [
        {
          kind: "change",
          number: 7,
          did: ["opened"],
          open: false,
          merged: true,
          touched: 1007,
          event_at: 40,
        },
      ],
      stale: null,
    },
    {
      place: { host: "plain.example", path: "group/sub/other" },
      items: [
        { kind: "issue", number: 3, did: [], open: true, unchecked: ["closed"], touched: 1003 },
      ],
      stale: 12,
    },
  ]);
  assert.deepEqual(parseRegister(JSON.parse(JSON.stringify(written))), register);
});

test("an item that is not whole is left out, and its words are the known ones", () => {
  const whole = { kind: "issue", number: 4, did: ["closed", "--help", 3], open: true, touched: 5 };
  const read = parseRegister({
    repositories: [
      {
        folder: "/srv/a",
        place: PLACE,
        items: [
          whole,
          { ...whole, number: 0 },
          { ...whole, number: 1.5 },
          { ...whole, number: "6" },
          { ...whole, kind: "discussion" },
          { ...whole, touched: null },
        ],
      },
      // An item is asked of its place, and a commit is read in its folder.
      { folder: "/srv/b", items: [whole] },
      { place: PLACE, commits: [{ hash: hash(1), branch: "main", time: 1 }] },
    ],
  });
  assert.deepEqual(read, {
    total: 0,
    itemsTotal: 1,
    repositories: [
      {
        folder: "/srv/a",
        place: PLACE,
        commits: [],
        items: [{ kind: "issue", number: 4, did: ["closed"], open: true, touched: 5 }],
      },
    ],
  });
});

test("the items last touched are kept up to the limit, with the count of all", () => {
  const register: Register = {
    total: 0,
    itemsTotal: ITEMS_KEPT + 1,
    repositories: [
      { folder: null, place: PLACE, commits: [], items: [item(1)] },
      {
        folder: "/srv/a",
        place: PLACE,
        commits: [],
        items: Array.from({ length: ITEMS_KEPT }, (_, n) => item(n + 2)),
      },
    ],
  };
  const kept = capped(register);
  assert.deepEqual(
    kept.repositories.map((r) => r.items.length),
    [ITEMS_KEPT],
    "the oldest went, and its repository with it",
  );
  assert.equal(kept.itemsTotal, ITEMS_KEPT + 1);
  assert.equal(dumpRegister(kept).items_total, ITEMS_KEPT + 1);
});

test("a commit of a merged change request ranks as one a branch holds", () => {
  const commits = Array.from({ length: COMMITS_KEPT + 1 }, (_, n) =>
    n === 1 ? { ...commit(n, false), change: 7 } : commit(n),
  );
  const merged: Register = {
    total: commits.length,
    itemsTotal: 1,
    repositories: [{ folder: "/srv/a", place: PLACE, commits, items: [item(7, { merged: true })] }],
  };
  // The oldest goes, not the newer one no branch holds: its change request is merged.
  const kept = capped(merged).repositories[0]?.commits ?? [];
  assert.equal(kept.length, COMMITS_KEPT);
  assert.equal(kept[0]?.hash, hash(1));
});

test("a merged change request keeps its commits from another entry of its repository", () => {
  const commits = Array.from({ length: COMMITS_KEPT + 1 }, (_, n) =>
    n === 1 ? { ...commit(n, false), change: 7 } : commit(n),
  );
  const items = [item(7, { merged: true })];
  const split: Register = {
    total: commits.length,
    itemsTotal: 1,
    repositories: [
      { folder: "/srv/a", place: PLACE, commits, items: [] },
      { folder: null, place: { ...PLACE }, commits: [], items },
    ],
  };
  assert.equal(capped(split).repositories[0]?.commits[0]?.hash, hash(1));
  // Not the request of another repository with its number.
  const apart: Register = {
    ...split,
    repositories: [
      { folder: "/srv/a", place: PLACE, commits, items: [] },
      { folder: null, place: { ...PLACE, path: "group/sub/other" }, commits: [], items },
    ],
  };
  assert.equal(capped(apart).repositories[0]?.commits[0]?.hash, hash(0));
});

test("a request found at an earlier time keeps the later times it has", () => {
  const register: Register = {
    total: 0,
    itemsTotal: 1,
    repositories: [
      {
        folder: "/srv/a",
        place: PLACE,
        commits: [],
        items: [item(7, { touched: 90, eventAt: 80 })],
      },
    ],
  };
  const found = addFound(
    register,
    new PlainHost(),
    { place: PLACE, kind: "change", number: 7 },
    { folder: "/srv/a", place: PLACE },
    50,
  );
  const [kept] = found.repositories[0]?.items ?? [];
  assert.deepEqual([kept?.touched, kept?.eventAt], [90, 80]);
});

test("a push renews a request that holds one of the thread's commits, one no branch holds too", () => {
  const register: Register = {
    total: 1,
    itemsTotal: 1,
    repositories: [
      {
        folder: "/srv/a",
        place: PLACE,
        commits: [{ ...commit(1, false), change: 7 }],
        items: [item(7, { open: true, did: ["commented"], touched: 90 })],
      },
    ],
  };
  const [kept] = renewed(register, new PlainHost(), PLACE, 100).repositories[0]?.items ?? [];
  assert.deepEqual([kept?.touched, kept?.eventAt], [100, 100]);
});
