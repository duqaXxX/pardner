/**
 * The arrangement message (`sidebar`, sidebar sections design 2): the vectors of arrangement.json,
 * written apart from the package by a generator of their own, on Node, and the checks only Node
 * can make. The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { type ArrangeAct, applyAct } from "../../src/protocol/arrangement-act.ts";
import { head, readItem, writeItem } from "../../src/protocol/items.ts";
import { notifyToggles } from "../../src/protocol/notify-toggles.ts";
import { type Arrangement, Names } from "../../src/protocol/profile.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const file = JSON.parse(
  readFileSync(join(import.meta.dirname, "vectors", "arrangement.json"), "utf8"),
);
const empty = `{"sections":[]}`;
/** A sidebar's content as an app reads it, or `undefined`; and the content one is written as. */
const arrangementOf = (content: string): Arrangement | undefined => {
  const r = readItem("sidebar", content, "app");
  return r.is === "read" ? r.value : undefined;
};
const written = (value: Arrangement) => writeItem("sidebar", value);

test("the vectors of arrangement.json pass, and a changed expectation is named", () => {
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  for (const op of [
    "arrangement-read",
    "arrangement-encode",
    "arrangement-shown",
    "arrangement-act",
  ])
    assert.ok(
      file.cases.some((c: { op: string }) => c.op === op),
      `a case of ${op}`,
    );
  const changed = structuredClone(file);
  const encode = changed.cases.findIndex((c: { op: string }) => c.op === "arrangement-encode");
  changed.cases[0].output = "{}";
  changed.cases[encode].output = "other";
  assert.deepEqual(runVectors(platform, changed), [
    changed.cases[0].name,
    changed.cases[encode].name,
  ]);
});

test("the largest content within the limits, every section nested, is 97,294 bytes, under the cap of 131,072", () => {
  const largest = file.cases.find((c: { name: string }) =>
    c.name.startsWith("the largest content"),
  );
  assert.equal(Buffer.byteLength(largest.text), 97_294);
  assert.ok(arrangementOf(largest.text));
});

test("a carried field named __proto__ is an own field, and is written back", () => {
  const content = `{"sections":[],"__proto__":{"x":1}}`;
  const read = arrangementOf(content);
  assert.ok(read);
  assert.deepEqual(Object.keys(read), ["sections", "__proto__"]);
  assert.equal(written(read), content);
});

test("a read that reaches a stack or other limit of the engine is a refusal, never a throw", () => {
  for (const depth of [33, 65_000, 100_000]) {
    const content = `{"sections":[],"d":${"[".repeat(depth)}${"]".repeat(depth)}}`;
    assert.equal(arrangementOf(content), undefined, `${depth} levels`);
  }
  assert.equal(arrangementOf(undefined as unknown as string), undefined);
});

test("a sidebar is written with the bytes it is read back from", () => {
  const read = arrangementOf(empty);
  assert.ok(read);
  assert.equal(written(read), empty);
});

// Which sidebar stands (messages design 4): the last one of the space wins.
const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const SPACE = fill(0x21);
const ADA = fill(0xa1);
const BO = fill(0xb1);
const msg = (n: number) => ({
  ...head("sidebar"),
  channel: SPACE,
  sender: ADA,
  name: fill(n, 16),
  blobs: [],
});
const tree = (label: string) =>
  `{"sections":[{"id":"${"1".repeat(32)}","name":"${label}","channels":[]}]}`;
const stateOf = (names: Names) => {
  const { waiting, value } = names.arrangement(SPACE);
  return { waiting, standing: value?.sections[0]?.name };
};

test("of the sidebars of the space the one placed last stands, whoever wrote it and in any loading order", () => {
  const names = new Names();
  names.take(1, msg(1), tree("First"));
  names.take(2, { ...msg(2), sender: BO }, tree("Second"));
  assert.deepEqual(stateOf(names), { waiting: false, standing: "Second" });
  names.take(4, msg(4), tree("Fourth"));
  names.take(3, msg(3), tree("Third"));
  assert.deepEqual(stateOf(names), { waiting: false, standing: "Fourth" });
});

test("a sidebar not opened yet is waited for, and wins once it opens only if it was placed last", () => {
  const earlier = new Names();
  earlier.see(1, msg(1));
  earlier.take(2, msg(2), tree("Second"));
  assert.deepEqual(stateOf(earlier), { waiting: true, standing: "Second" });
  earlier.take(1, msg(1), tree("First"));
  assert.deepEqual(stateOf(earlier), { waiting: false, standing: "Second" });
  const later = new Names();
  later.take(1, msg(1), tree("First"));
  later.see(2, msg(2));
  assert.deepEqual(stateOf(later), { waiting: true, standing: "First" });
  later.take(2, msg(2), tree("Second"));
  assert.deepEqual(stateOf(later), { waiting: false, standing: "Second" });
});

test("a body with files, or one that does not read, takes no part; `sidebar` elsewhere is not counted", () => {
  const names = new Names();
  names.take(1, { ...msg(1), blobs: [fill(1)] }, tree("Files"));
  names.take(2, msg(2), "{");
  names.take(3, { ...msg(3), channel: fill(0x22) }, tree("Spare"));
  assert.deepEqual(stateOf(names), { waiting: false, standing: undefined });
});

test("only the first copy's body counts for `sidebar`, in any loading order", () => {
  const h = msg(1);
  const run = (...steps: Array<(n: Names) => void>) => {
    const names = new Names();
    for (const step of steps) step(names);
    return stateOf(names).standing;
  };
  const early = (n: Names) => n.take(1, h, tree("Early"));
  const late = (n: Names) => n.take(5, h, tree("Late"));
  assert.equal(run(early, late), "Early");
  assert.equal(run(late, early), "Early");
  assert.equal(
    run((n) => n.see(1, h), late),
    undefined,
    "first copy unopened",
  );
});

test("a `sidebar` item body that did not open under a held key takes no part, and a later copy does not stand in", () => {
  const names = new Names();
  names.take(1, msg(1), undefined);
  names.take(2, { ...msg(2), sender: BO }, tree("Second"));
  names.take(3, msg(1), tree("Late"));
  assert.deepEqual(stateOf(names), { waiting: false, standing: "Second" });
});

test("a channel's and a device's names keep the earliest opened copy rule", () => {
  for (const row of ["channel-name", "device"] as const) {
    const names = new Names();
    const h = { ...msg(1), ...head(row), channel: row === "channel-name" ? fill(0x11) : SPACE };
    names.see(1, h);
    names.take(5, h, '{"name":"docs"}');
    const shown = row === "channel-name" ? names.channel(fill(0x11)) : names.device(SPACE, ADA);
    assert.equal(shown, "docs", row);
  }
});

// Nested sections design 2 and 3: `parent`.
const sid = (n: number) => n.toString(16).padStart(32, "0");
const cid = (n: number) => n.toString(16).padStart(64, "0");
const sec = (n: number, extra: Record<string, unknown> = {}) => ({
  id: sid(n),
  name: `S${n}`,
  channels: [] as string[],
  ...extra,
});
const doc = (sections: unknown[], carried: Record<string, unknown> = {}) =>
  JSON.stringify({ sections, ...carried });
const parentsOf = (content: string) => {
  const read = arrangementOf(content);
  assert.ok(read, "the content reads");
  return read.sections.map((s) => s.parent ?? null);
};
const bytes = (s: string) => Buffer.byteLength(s);
const readable = (content: string) => arrangementOf(content) !== undefined;
/** The longest filler the carried bound of 8,192 bytes takes beside `carried`, the carried objects of the content with the filler empty. */
const room = (...carried: object[]) =>
  carried.reduce<number>((left, c) => left - bytes(JSON.stringify(c)), 8_192);
/** Both sides of that bound. */
const atBound = (build: (n: number) => string, edge: number, what: string) => {
  assert.equal(readable(build(edge)), true, `${what}: ${edge} fits`);
  assert.equal(readable(build(edge + 1)), false, `${what}: ${edge + 1} does not`);
};

test("parent: a wrong form, a dangling id and a self parent read as absent, and the content reads", () => {
  const forms = [5, null, true, "X".repeat(32), "A".repeat(32), "", [], {}, { a: [1] }, 1.5];
  for (const parent of [...forms, sid(9), sid(1), sid(2).slice(1), `${sid(2)}0`]) {
    const content = doc([sec(1, { parent }), sec(2)]);
    assert.deepEqual(parentsOf(content), [null, null], JSON.stringify(parent));
  }
  assert.deepEqual(parentsOf(doc([sec(1, { parent: sid(2) }), sec(2)])), [sid(2), null]);
  // Step 1 makes a self parent absent, so its child reaches the top and keeps it; a reader that left the self
  // parent to step 2 would read the child as leading into a cycle (the model's review, round 1, finding 1).
  const selfChild = doc([sec(1, { parent: sid(1) }), sec(2, { parent: sid(1) })]);
  assert.deepEqual(parentsOf(selfChild), [null, sid(1)]);
});

test("parent: a cycle, and a section leading into one, read as top level; one that reaches the top keeps its parent", () => {
  // 1 and 2 are a cycle, 3 leads into it, 4 is a root and 5 is under 4 (and 6 under 5).
  const cycle = [
    sec(1, { parent: sid(2) }),
    sec(2, { parent: sid(1) }),
    sec(3, { parent: sid(1) }),
    sec(4),
    sec(5, { parent: sid(4) }),
    sec(6, { parent: sid(5) }),
  ];
  const want = [null, null, null, null, sid(4), sid(5)];
  assert.deepEqual(parentsOf(doc(cycle)), want);
});

test("parent: step 2 is judged on step 1's parents, so a cycle reads the same in every array order", () => {
  const perms = <T>(xs: T[]): T[][] =>
    xs.length <= 1
      ? [xs]
      : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
  const members = [
    sec(1, { parent: sid(2) }),
    sec(2, { parent: sid(1) }),
    sec(3, { parent: sid(1) }),
    sec(4),
    sec(5, { parent: sid(4) }),
  ];
  for (const order of perms(members)) {
    const read = arrangementOf(doc(order));
    assert.ok(read);
    const byId = Object.fromEntries(read.sections.map((s) => [s.id, s.parent ?? null]));
    assert.deepEqual(byId, {
      [sid(1)]: null,
      [sid(2)]: null,
      [sid(3)]: null,
      [sid(4)]: null,
      [sid(5)]: sid(4),
    });
  }
});

test("parent: a cycle of 64 sections, and a self-cycle among valid ones, read as top level; a chain of 64 reads whole", () => {
  const ring = Array.from({ length: 64 }, (_, i) => sec(i, { parent: sid((i + 1) % 64) }));
  assert.deepEqual(parentsOf(doc(ring)), new Array(64).fill(null));
  const chain = Array.from({ length: 64 }, (_, i) => sec(i, i ? { parent: sid(i - 1) } : {}));
  assert.deepEqual(
    parentsOf(doc(chain)),
    chain.map((_, i) => (i ? sid(i - 1) : null)),
  );
  // The deepest first: the chain stands whatever the array order says.
  assert.deepEqual(
    parentsOf(doc([...chain].reverse())),
    [...chain].reverse().map((s) => ("parent" in s ? s.parent : null)),
  );
});

test("parent: a child whose entry comes before its parent's reads under it", () => {
  assert.deepEqual(parentsOf(doc([sec(1, { parent: sid(2) }), sec(2)])), [sid(2), null]);
});

test("parent is a known field of a section, apart from what it carries", () => {
  const read = arrangementOf(doc([sec(1, { parent: sid(2), later: 1 }), sec(2)]));
  assert.ok(read);
  assert.deepEqual(Object.keys(read.sections[0] ?? {}), [
    "id",
    "name",
    "channels",
    "parent",
    "later",
  ]);
  assert.equal(read.sections[0]?.parent, sid(2));
});

test("a sidebar with no nesting is written byte for byte, and a nested one writes parent after channels", () => {
  const flat = doc([sec(1, { color: "red" }), sec(2)]);
  const read = arrangementOf(flat);
  assert.ok(read);
  assert.equal(written(read), flat);
  assert.ok(!written(read).includes("parent"));
  const nested = doc([sec(1), sec(2, { parent: sid(1) })]);
  const under = arrangementOf(nested);
  assert.ok(under);
  assert.equal(written(under), nested);
  // A bad parent read as absent is not written back.
  const bad = arrangementOf(doc([sec(1, { parent: 5 }), sec(2, { parent: sid(9) })]));
  assert.ok(bad);
  assert.equal(written(bad), doc([sec(1), sec(2)]));
});

// The carried bound with nesting. 63 sections under the first one: 63 x 45 bytes of `parent`.
const chain63 = Array.from({ length: 64 }, (_, i) => sec(i, i ? { parent: sid(i - 1) } : {}));
const withFill = (n: number, sections: unknown[] = chain63) =>
  doc(sections, { later: "x".repeat(n) });

test("carried fields at the bound with nesting: each parent counts 45 bytes", () => {
  const parents = chain63.slice(1).map((_, i) => ({ parent: sid(i) }));
  const edge = room({ later: "" }, ...parents);
  assert.equal(edge, 8_192 - 12 - 63 * 45);
  atBound(withFill, edge, "63 parents");
  // Without them the same content takes their bytes as filler.
  const flat = chain63.map((s) => ({ id: s.id, name: s.name, channels: s.channels }));
  atBound((n) => withFill(n, flat), edge + 63 * 45, "no parent");
});

test("an escaped parent at the bound counts on the parsed value", () => {
  const build = (n: number) =>
    `{"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":"\\u0041\\u0042","z":"${"x".repeat(n)}"}]}`;
  atBound(build, room({ parent: "AB", z: "" }), "escaped parent");
  // A valid parent written with escapes is read as the id it holds.
  const escaped = `{"sections":[{"id":"${sid(1)}","name":"a","channels":[]},{"id":"${sid(2)}","name":"b","channels":[],"parent":"\\u0030${sid(1).slice(1)}"}]}`;
  assert.deepEqual(parentsOf(escaped), [null, sid(1)]);
});

test("a carried __proto__ beside parent is counted", () => {
  const build = (n: number) =>
    `{"sections":[{"id":"${sid(1)}","name":"a","channels":[],"__proto__":"${"x".repeat(n)}","parent":"${sid(2)}"},{"id":"${sid(2)}","name":"b","channels":[]}]}`;
  atBound(build, room({ ["__proto__"]: "", parent: sid(2) }), "__proto__ beside parent");
});

test("a parent of any form counts inside the carried bound, key order and neighbours as they come", () => {
  const forms: [(n: number) => string, object][] = [
    [
      (n) =>
        `{"sections":[{"parent":"${sid(2)}","z":"${"x".repeat(n)}","id":"${sid(1)}","name":"a","channels":[],"1":0},{"id":"${sid(2)}","name":"b","channels":[]}]}`,
      { 1: 0, parent: sid(2), z: "" },
    ],
    [
      (n) =>
        `{"sections":[{"id":"${sid(1)}","z":"${"x".repeat(n)}","name":"a","parent":1.50e0,"channels":[]}]}`,
      { parent: 1.5, z: "" },
    ],
    [
      (n) =>
        `{"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":{"a":[1,"yy"]},"z":"${"x".repeat(n)}"}]}`,
      { parent: { a: [1, "yy"] }, z: "" },
    ],
    [
      (n) =>
        `{"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":null,"z":"${"x".repeat(n)}"}]}`,
      { parent: null, z: "" },
    ],
  ];
  for (const [build, carried] of forms) atBound(build, room(carried), JSON.stringify(carried));
});

// The acts.
const held = new Set([cid(1), cid(2)]);
const NEWID = sid(0x99);
const read = (content: string): Arrangement => {
  const value = arrangementOf(content);
  assert.ok(value);
  return value;
};
const run = (shown: string, act: Record<string, unknown>) =>
  applyAct(read(shown), act as unknown as ArrangeAct, held, () => NEWID);
const layout = (a: ReturnType<typeof applyAct>) => {
  assert.ok(typeof a === "object", `an arrangement, not ${a}`);
  return a.sections.map(
    (s) => `${s.id.replace(/^0+/, "") || "0"}<${s.parent?.replace(/^0+/, "") ?? ""}`,
  );
};
// "1" under nothing, "2" under 1, "3" under 1, "4" under nothing, "5" under 2.
const tree5 = doc([
  sec(1),
  sec(2, { parent: sid(1) }),
  sec(3, { parent: sid(1) }),
  sec(4),
  sec(5, { parent: sid(2) }),
]);

test("section-new takes a parent, an id the arrangement holds or null, and lands last among its siblings", () => {
  const made = run(tree5, { type: "section-new", name: "N", parent: sid(1) });
  assert.deepEqual(layout(made), ["1<", "2<1", "3<1", "4<", "5<2", "99<1"]);
  assert.deepEqual(
    layout(run(tree5, { type: "section-new", name: "N", parent: null })).at(-1),
    "99<",
  );
  assert.deepEqual(
    layout(run(tree5, { type: "section-new", name: "N" })).at(-1),
    "99<",
    "absent is top level",
  );
  assert.equal(run(tree5, { type: "section-new", name: "N", parent: sid(8) }), "bad-input");
  assert.equal(run(tree5, { type: "section-new", name: "N", parent: 5 }), "bad-input");
  assert.equal(run(tree5, { type: "section-new", name: "N", parent: "A".repeat(32) }), "bad-input");
});

test("section-move requires parent, refuses itself and its descendants, and a before outside the new parent", () => {
  const move = (section: number, extra: Record<string, unknown>) =>
    run(tree5, { type: "section-move", section: sid(section), ...extra });
  assert.equal(move(4, { before: null }), "bad-input", "parent is required");
  assert.equal(move(4, { before: null, parent: undefined }), "bad-input");
  assert.equal(move(4, { before: null, parent: 7 }), "bad-input");
  assert.equal(move(1, { before: null, parent: sid(1) }), "bad-input", "itself");
  assert.equal(move(1, { before: null, parent: sid(2) }), "bad-input", "a child");
  assert.equal(move(1, { before: null, parent: sid(5) }), "bad-input", "a grandchild");
  assert.equal(move(4, { before: null, parent: sid(8) }), "bad-input", "a parent not held");
  assert.equal(
    move(4, { before: sid(2), parent: null }),
    "bad-input",
    "before is a child of another parent",
  );
  assert.equal(
    move(4, { before: sid(1), parent: sid(1) }),
    "bad-input",
    "before is not a child of the parent",
  );
  assert.equal(move(4, { before: sid(8), parent: null }), "bad-input", "before not held");
  assert.equal(move(4, { before: sid(4), parent: null }), "bad-input", "before itself");
});

test("section-move sets the parent and puts the entry before `before`'s, or last; descendants keep entries and parents", () => {
  const move = (section: number, extra: Record<string, unknown>) =>
    layout(run(tree5, { type: "section-move", section: sid(section), ...extra }));
  assert.deepEqual(move(4, { before: sid(3), parent: sid(1) }), ["1<", "2<1", "4<1", "3<1", "5<2"]);
  assert.deepEqual(move(4, { before: null, parent: sid(2) }), ["1<", "2<1", "3<1", "5<2", "4<2"]);
  // Moving 2, which holds 5, under 4: its descendant 5 keeps its entry and parent.
  assert.deepEqual(move(2, { before: null, parent: sid(4) }), ["1<", "3<1", "4<", "5<2", "2<4"]);
  // To the top level, before a top-level section.
  assert.deepEqual(move(2, { before: sid(4), parent: null }), ["1<", "3<1", "2<", "4<", "5<2"]);
  // Under the parent it already has, last among its siblings.
  assert.deepEqual(move(2, { before: null, parent: sid(1) }), ["1<", "3<1", "4<", "5<2", "2<1"]);
});

test("section-remove puts the direct subsections in the removed entry's place, in array order, under its parent", () => {
  const remove = (shown: string, section: number) =>
    layout(run(shown, { type: "section-remove", section: sid(section) }));
  // A child whose entry comes before the removed one and another after; siblings around.
  const spread = doc([
    sec(7, { parent: sid(1) }),
    sec(9),
    sec(1),
    sec(8, { parent: sid(7) }),
    sec(2),
    sec(6, { parent: sid(1) }),
  ]);
  assert.deepEqual(remove(spread, 1), ["9<", "7<", "6<", "8<7", "2<"]);
  // Their own subsections keep entries and parents; the removed one's parent is inherited.
  assert.deepEqual(remove(tree5, 2), ["1<", "5<1", "3<1", "4<"]);
  assert.deepEqual(remove(tree5, 1), ["2<", "3<", "4<", "5<2"]);
  assert.deepEqual(remove(tree5, 5), ["1<", "2<1", "3<1", "4<"]);
  // Its channels go to Channels as today: no section holds them.
  const holder = doc([
    sec(1, { channels: [cid(1)] }),
    sec(2, { parent: sid(1), channels: [cid(2)] }),
  ]);
  const made = run(holder, { type: "section-remove", section: sid(1) });
  assert.ok(typeof made === "object");
  assert.deepEqual(
    made.sections.map((s) => s.channels),
    [[cid(2)]],
  );
});

test("section-rename and channel-move take a section at any depth", () => {
  const renamed = run(tree5, { type: "section-rename", section: sid(5), name: "Deep" });
  assert.ok(typeof renamed === "object");
  assert.equal(renamed.sections[4]?.name, "Deep");
  assert.equal(renamed.sections[4]?.parent, sid(2));
  const moved = run(tree5, {
    type: "channel-move",
    channel: cid(1),
    section: sid(5),
    before: null,
  });
  assert.ok(typeof moved === "object");
  assert.deepEqual(moved.sections[4]?.channels, [cid(1)]);
});

test("an act whose result passes the carried bound with parent counted answers too-many", () => {
  // 40 sections, 39 of them nested (45 bytes each), and a carried field filling the bound exactly.
  const sections = Array.from({ length: 40 }, (_, i) => sec(i, i ? { parent: sid(i - 1) } : {}));
  const edge = room({ later: "" }, ...sections.slice(1).map((_, i) => ({ parent: sid(i) })));
  atBound((n) => withFill(n, sections), edge, "39 parents");
  const full = withFill(edge, sections);
  // The top-level sections stay top level at no cost; one parent more costs 45 bytes.
  const flat = doc([...sections, sec(60)], { later: "x".repeat(edge) });
  assert.equal(readable(flat), true, "a top-level section of no carried field costs nothing");
  assert.equal(
    run(flat, { type: "section-move", section: sid(60), before: null, parent: sid(0) }),
    "too-many",
  );
  assert.equal(run(flat, { type: "section-new", name: "N", parent: sid(0) }), "too-many");
  const top = run(flat, { type: "section-new", name: "N", parent: null });
  assert.ok(typeof top === "object", "a top-level section still fits");
  // What the act accepts, the encoder writes and the reader reads.
  written(top);
  // A rename at the bound stays within it.
  assert.ok(typeof run(full, { type: "section-rename", section: sid(3), name: "R" }) === "object");
  // Moving to the top level frees the bytes of its parent.
  const freed = run(full, { type: "section-move", section: sid(39), before: null, parent: null });
  assert.ok(typeof freed === "object");
  written(freed);
});

test("a parent beside another carried field counts 44 bytes in an act's result, as the reader counts it", () => {
  // Section 2 carries a field of its own: its `parent` adds 44 bytes, not 45.
  const build = (n: number, parent: boolean) =>
    doc([sec(1), sec(2, { color: "red", ...(parent ? { parent: sid(1) } : {}) }), sec(3)], {
      later: "x".repeat(n),
    });
  const edge = room({ later: "" }, { color: "red", parent: sid(1) });
  atBound((n) => build(n, true), edge, "a parent beside a carried field");
  const shown = build(edge, true);
  // Section 3 has no field of its own: under section 1 it adds 45 bytes to a content that fills the bound.
  assert.equal(
    run(shown, { type: "section-move", section: sid(3), before: null, parent: sid(1) }),
    "too-many",
  );
  // Section 2 under another parent keeps its 44 bytes: the act accepts the content the reader reads.
  const kept = run(shown, { type: "section-move", section: sid(2), before: null, parent: sid(3) });
  assert.ok(typeof kept === "object");
  assert.ok(readable(written(kept)));
  // Taking its parent away frees 44 bytes, and putting it back costs the same.
  const freed = run(shown, { type: "section-move", section: sid(2), before: null, parent: null });
  assert.ok(typeof freed === "object");
  const again = applyAct(
    freed,
    { type: "section-move", section: sid(2), before: null, parent: sid(1) } as ArrangeAct,
    held,
    () => NEWID,
  );
  assert.ok(typeof again === "object", "putting it back is the content it was");
  assert.ok(readable(written(again)));
});

test("a read arrangement with parents, put through any act the design allows, encodes", () => {
  const r = read(tree5);
  const moved = applyAct(
    r,
    { type: "section-move", section: sid(2), before: null, parent: sid(4) },
    held,
    () => NEWID,
  );
  assert.ok(typeof moved === "object");
  const again = read(written(moved));
  assert.deepEqual(
    again.sections.map((s) => s.parent),
    moved.sections.map((s) => s.parent),
  );
});

// The notification settings every device shares (push design 6): the carried `notify`.
const acted = (from: string, act: Record<string, unknown>): string => {
  const made = run(from, act);
  return typeof made === "string" ? made : written(made);
};
const notified = (notify: unknown) => JSON.stringify({ sections: [], notify });

test("notify: a toggle is read only when it is a boolean; anything else leaves it absent, which is on", () => {
  assert.deepEqual(notifyToggles(read(empty).notify), {});
  assert.deepEqual(
    notifyToggles(
      read(notified({ on: false, waiting: true, done: false, checks: false, later: 1 })).notify,
    ),
    {
      on: false,
      waiting: true,
      done: false,
      checks: false,
    },
  );
  for (const odd of [null, 0, "no", [], [false], {}, { on: 0, waiting: "false", done: null }])
    assert.deepEqual(notifyToggles(read(notified(odd)).notify), {}, JSON.stringify(odd));
});

test("notify: the act writes the toggles it names and keeps the others, what a later version added included", () => {
  const panels = "c".repeat(64);
  const from = `{"sections":[],"panels":"${panels}","notify":{"done":false,"later":1}}`;
  const made = acted(from, { type: "notify", waiting: false });
  assert.equal(
    made,
    `{"sections":[],"panels":"${panels}","notify":{"waiting":false,"done":false,"later":1}}`,
  );
  assert.equal(
    acted(made, { type: "notify", on: false, done: true }),
    `{"sections":[],"panels":"${panels}","notify":{"on":false,"waiting":false,"done":true,"later":1}}`,
  );
  assert.equal(acted(empty, { type: "notify", on: false }), notified({ on: false }));
  assert.equal(acted(notified(7), { type: "notify", done: false }), notified({ done: false }));
  assert.equal(
    acted(notified({ done: false }), { type: "notify", checks: false }),
    notified({ done: false, checks: false }),
  );
  // An act on anything else leaves the field as it found it.
  assert.equal(
    acted(notified({ done: false }), { type: "ask-beside", ask: false }),
    `{"sections":[],"askBeside":false,"notify":{"done":false}}`,
  );
});

test("notify: an act that names no toggle, or one that is no boolean, is refused", () => {
  for (const act of [
    { type: "notify" },
    { type: "notify", later: true },
    { type: "notify", on: "false" },
    { type: "notify", on: false, done: 0 },
    { type: "notify", checks: "no" },
    { type: "notify", waiting: null },
    { type: "notify", onlyAbsent: true },
    { type: "notify", done: false, onlyAbsent: 1 },
  ])
    assert.equal(acted(empty, act), "bad-input", JSON.stringify(act));
});

test("notify: an act for the absent alone fills what the arrangement holds no boolean for, and is nothing when it holds each", () => {
  const own = { type: "notify", on: false, done: false, onlyAbsent: true };
  assert.equal(acted(empty, own), notified({ on: false, done: false }));
  assert.equal(
    acted(notified({ done: true, later: 1 }), own),
    notified({ on: false, done: true, later: 1 }),
  );
  assert.equal(acted(notified({ done: "no" }), own), notified({ on: false, done: false }));
  assert.equal(acted(notified({ done: true, on: true }), own), "nothing");
});

test("notify: the field counts inside the carried bound", () => {
  // `{"x":"<filler>"}` of 8,192 bytes: the bound, with no room for `notify`.
  const full = JSON.stringify({ sections: [], x: "a".repeat(8184) });
  assert.equal(acted(full, { type: "notify", on: false }), "too-many");
});

test("a bot rings for what the standing arrangement does not turn off, and for nothing while one waits for its key", () => {
  const holding = (notify?: unknown) => {
    const names = new Names();
    if (notify !== undefined) names.take(1, msg(1), notified(notify));
    return names;
  };
  const rings = (names: Names) => [names.rings(SPACE, "waiting"), names.rings(SPACE, "done")];
  assert.deepEqual(rings(holding()), [true, true], "no arrangement");
  assert.deepEqual(rings(holding({})), [true, true]);
  assert.deepEqual(rings(holding({ on: false })), [false, false]);
  assert.deepEqual(rings(holding({ on: false, waiting: true, done: true })), [false, false]);
  assert.deepEqual(rings(holding({ on: true, waiting: false })), [false, true]);
  assert.deepEqual(rings(holding({ done: false })), [true, false]);
  // `Checks done` is the Mac's alone to notify: it silences nothing a bot rings for.
  assert.deepEqual(rings(holding({ checks: false })), [true, true]);
  assert.deepEqual(rings(holding({ done: "false" })), [true, true]);
  // A newer one whose key has not arrived: what it holds is unknown.
  const names = holding({ done: false });
  names.see(2, msg(2));
  assert.deepEqual(rings(names), [false, false]);
  // One that did not open under a held key takes no part and is waited for by nobody.
  names.take(2, msg(2), undefined);
  assert.deepEqual(rings(names), [true, false]);
  // Another space's arrangement says nothing here.
  assert.equal(holding({ on: false }).rings(fill(0x22), "done"), true);
});
