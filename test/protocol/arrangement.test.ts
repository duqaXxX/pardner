/**
 * The arrangement message (kind 17, sidebar sections design 2): the vectors of arrangement.json,
 * written apart from the package by a generator of their own, on Node, and the checks only Node
 * can make. The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { type ArrangeAct, applyAct } from "../../src/protocol/arrangement-act.ts";
import { KIND_DEVICE_NAME } from "../../src/protocol/kinds.ts";
import { notifyToggles } from "../../src/protocol/notify-toggles.ts";
import {
  type Arrangement,
  encodeArrangement,
  Names,
  readArrangement,
  readName,
} from "../../src/protocol/profile.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const file = JSON.parse(
  readFileSync(join(import.meta.dirname, "vectors", "arrangement.json"), "utf8"),
);
const empty = `{"base":null,"sections":[]}`;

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

test("the largest content within the limits, every section nested, is 97,421 bytes, under the cap of 131,072", () => {
  const largest = file.cases.find((c: { name: string }) =>
    c.name.startsWith("the largest content"),
  );
  assert.equal(Buffer.byteLength(largest.text), 97_421);
  assert.ok(readArrangement(largest.text).ok);
});

test("a carried field named __proto__ is an own field of a prototype-less object", () => {
  const r = readArrangement(`{"base":null,"sections":[],"__proto__":{"x":1}}`);
  assert.ok(r.ok);
  assert.equal(Object.getPrototypeOf(r.value.carried), null);
  assert.deepEqual(Object.keys(r.value.carried), ["__proto__"]);
  assert.equal(encodeArrangement(r.value), `{"base":null,"sections":[],"__proto__":{"x":1}}`);
});

test("a read that reaches a stack or other limit of the engine is a refusal, never a throw", () => {
  for (const depth of [33, 65_000, 100_000]) {
    const r = readArrangement(
      `{"base":null,"sections":[],"d":${"[".repeat(depth)}${"]".repeat(depth)}}`,
    );
    assert.deepEqual(r, { ok: false, error: "bad-input" }, `${depth} levels`);
  }
  assert.deepEqual(readArrangement(undefined as unknown as string), {
    ok: false,
    error: "bad-input",
  });
});

test("encodeArrangement gives the bytes readArrangement reads back", () => {
  const r = readArrangement(empty);
  assert.ok(r.ok);
  assert.equal(encodeArrangement(r.value), empty);
});

// The reading rule (design 3.2): which arrangement stands.
const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const SPACE = fill(0x21);
const ADA = fill(0xa1);
const BO = fill(0xb1);
const msg = (n: number) => ({
  kind: 17,
  channel: SPACE,
  sender: ADA,
  name: fill(n, 16),
  blobs: [],
});
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const tree = (base: { sender: Uint8Array; name: Uint8Array } | null, label: string) =>
  `{"base":${base ? `{"sender":"${hex(base.sender)}","name":"${hex(base.name)}"}` : "null"},"sections":[{"id":"${"1".repeat(32)}","name":"${label}","channels":[]}]}`;
const stateOf = (names: Names) => {
  const w = names.arrangement(SPACE);
  return {
    steps: w.steps.map((s) => s.status),
    standing: w.standing?.value.sections[0]?.name,
  };
};

test("the walk: the first in place stands, one built over a tree that no longer stands takes no part", () => {
  const names = new Names();
  names.take(1, msg(1), tree(null, "First"));
  names.take(2, { ...msg(2), sender: BO }, tree(null, "Second"));
  names.take(3, msg(3), tree({ sender: ADA, name: fill(1, 16) }, "Third"));
  assert.deepEqual(stateOf(names), { steps: ["stands", "none", "stands"], standing: "Third" });
});

test("the walk passes over a message not opened yet, and runs again when it opens", () => {
  const names = new Names();
  names.see(1, msg(1));
  names.take(2, msg(2), tree(null, "Second"));
  assert.deepEqual(stateOf(names), { steps: ["passed", "stands"], standing: "Second" });
  names.take(1, msg(1), tree(null, "First"));
  assert.deepEqual(stateOf(names), { steps: ["stands", "none"], standing: "First" });
});

test("a body with files, or one that does not read, takes no part; kind 17 elsewhere is not walked", () => {
  const names = new Names();
  names.take(1, { ...msg(1), blobs: [fill(1)] }, tree(null, "Files"));
  names.take(2, msg(2), "{");
  names.take(3, { ...msg(3), channel: fill(0x22) }, tree(null, "Spare"));
  assert.deepEqual(stateOf(names), { steps: ["none", "none"], standing: undefined });
});

test("only the first copy's body counts for kind 17, in any loading order", () => {
  const h = msg(1);
  const run = (...steps: Array<(n: Names) => void>) => {
    const names = new Names();
    for (const step of steps) step(names);
    return stateOf(names).standing;
  };
  const early = (n: Names) => n.take(1, h, tree(null, "Early"));
  const late = (n: Names) => n.take(5, h, tree(null, "Late"));
  assert.equal(run(early, late), "Early");
  assert.equal(run(late, early), "Early");
  assert.equal(
    run((n) => n.see(1, h), late),
    undefined,
    "first copy unopened",
  );
});

test("a kind 17 body that did not open under a held key takes no part, and a later copy does not stand in", () => {
  const names = new Names();
  names.take(1, msg(1), undefined);
  names.take(2, { ...msg(2), sender: BO }, tree(null, "Second"));
  names.take(3, msg(1), tree(null, "Late"));
  assert.deepEqual(stateOf(names), { steps: ["none", "stands"], standing: "Second" });
});

test("kinds 14 and 16 keep the earliest opened copy rule", () => {
  for (const kind of [14, 16]) {
    const names = new Names();
    const h = { ...msg(1), kind, channel: kind === 14 ? fill(0x11) : SPACE };
    names.see(1, h);
    names.take(5, h, '{"name":"docs"}');
    const shown = kind === 14 ? names.channel(fill(0x11)) : names.device(SPACE, ADA);
    assert.equal(shown, "docs", `kind ${kind}`);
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
  JSON.stringify({ base: null, sections, ...carried });
const parentsOf = (content: string) => {
  const r = readArrangement(content);
  assert.ok(r.ok, "the content reads");
  return r.value.sections.map((s) => s.parent);
};
const bytes = (s: string) => Buffer.byteLength(s);

// Today's reader (main at 03e19e4d, `readArrangement` before `parent`), kept here as it was: what an app that does not know `parent`
// accepts. Only whether it accepts is compared. Written out apart from the package so that the equality is not true by construction.
const HEX_ID = /^[0-9a-f]{32}$/;
const HEX_CHANNEL = /^[0-9a-f]{64}$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const carryOf = (from: Record<string, unknown>, known: string[]) => {
  const out: Record<string, unknown> = Object.create(null);
  for (const k of Object.keys(from))
    if (!known.includes(k))
      Object.defineProperty(out, k, {
        value: from[k],
        enumerable: true,
        writable: true,
        configurable: true,
      });
  return out;
};
const sizeOf = (c: Record<string, unknown>) =>
  Object.keys(c).length === 0 ? 0 : bytes(JSON.stringify(c));
const deep = (root: unknown) => {
  const stack: [unknown, number][] = [[root, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [v, d] = top;
    if (typeof v !== "object" || v === null) continue;
    if (d > 32) return true;
    for (const c of Array.isArray(v) ? v : Object.values(v)) stack.push([c, d + 1]);
  }
  return false;
};
function todaysAccepts(content: string): boolean {
  try {
    if (bytes(content) > 131_072) return false;
    const json: unknown = JSON.parse(content);
    if (deep(json) || !isRecord(json) || !Array.isArray(json.sections)) return false;
    const b = json.base;
    if (
      !(
        b === null ||
        (isRecord(b) &&
          typeof b.sender === "string" &&
          HEX_CHANNEL.test(b.sender) &&
          typeof b.name === "string" &&
          HEX_ID.test(b.name))
      )
    )
      return false;
    if (json.sections.length > 64) return false;
    const ids = new Set<string>();
    const chans = new Set<string>();
    let size = 0;
    for (const raw of json.sections as unknown[]) {
      if (!isRecord(raw) || typeof raw.id !== "string" || !HEX_ID.test(raw.id)) return false;
      if (!Array.isArray(raw.channels)) return false;
      if (!readName(KIND_DEVICE_NAME, JSON.stringify({ name: raw.name })).ok || ids.has(raw.id))
        return false;
      ids.add(raw.id);
      for (const c of raw.channels as unknown[]) {
        if (typeof c !== "string" || !HEX_CHANNEL.test(c) || chans.has(c)) return false;
        chans.add(c);
      }
      if (chans.size > 1024) return false;
      size += sizeOf(carryOf(raw, ["id", "name", "channels"]));
    }
    size += sizeOf(carryOf(json, ["base", "sections"]));
    return size <= 8192;
  } catch {
    return false;
  }
}
const same = (content: string, what: string) =>
  assert.equal(
    readArrangement(content).ok,
    todaysAccepts(content),
    `today's reader and the new one agree: ${what}`,
  );

test("parent: a wrong form, a dangling id and a self parent read as absent, and the content reads", () => {
  const forms = [5, null, true, "X".repeat(32), "A".repeat(32), "", [], {}, { a: [1] }, 1.5];
  for (const parent of [...forms, sid(9), sid(1), sid(2).slice(1), `${sid(2)}0`]) {
    const content = doc([sec(1, { parent }), sec(2)]);
    assert.deepEqual(parentsOf(content), [null, null], JSON.stringify(parent));
    same(content, JSON.stringify(parent));
  }
  assert.deepEqual(parentsOf(doc([sec(1, { parent: sid(2) }), sec(2)])), [sid(2), null]);
  // Step 1 makes a self parent absent, so its child reaches the top and keeps it; a reader that left the self
  // parent to step 2 would read the child as leading into a cycle (the model's review, round 1, finding 1).
  const selfChild = doc([sec(1, { parent: sid(1) }), sec(2, { parent: sid(1) })]);
  assert.deepEqual(parentsOf(selfChild), [null, sid(1)]);
  same(selfChild, "a child of a self parent");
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
  same(doc(cycle), "cycle");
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
    const r = readArrangement(doc(order));
    assert.ok(r.ok);
    const byId = Object.fromEntries(r.value.sections.map((s) => [s.id, s.parent]));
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
  same(doc(ring), "a 64-cycle");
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
  same(doc(chain), "a 64-deep chain");
});

test("parent: a child whose entry comes before its parent's reads under it", () => {
  assert.deepEqual(parentsOf(doc([sec(1, { parent: sid(2) }), sec(2)])), [sid(2), null]);
});

test("parent is a known field: never carried, and a carried field of that name is refused by the encoder", () => {
  const r = readArrangement(doc([sec(1, { parent: sid(2), later: 1 }), sec(2)]));
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.value.sections[0]?.carried ?? {}), ["later"]);
  assert.equal(r.value.sections[0]?.parent, sid(2));
  const bad = { ...r.value, sections: r.value.sections.map((s) => ({ ...s })) };
  (bad.sections[1] as { carried: Record<string, unknown> }).carried = { parent: sid(1) };
  assert.throws(() => encodeArrangement(bad), RangeError);
});

test("a tree with no nesting encodes as today, byte for byte, and a nested one writes parent after channels", () => {
  const flat = doc([sec(1, { color: "red" }), sec(2)]);
  const r = readArrangement(flat);
  assert.ok(r.ok);
  assert.equal(encodeArrangement(r.value), flat);
  assert.ok(!encodeArrangement(r.value).includes("parent"));
  const nested = doc([sec(1), sec(2, { parent: sid(1) })]);
  const n = readArrangement(nested);
  assert.ok(n.ok);
  assert.equal(encodeArrangement(n.value), nested);
  // A bad parent read as absent is not written back.
  const bad = readArrangement(doc([sec(1, { parent: 5 }), sec(2, { parent: sid(9) })]));
  assert.ok(bad.ok);
  assert.equal(encodeArrangement(bad.value), doc([sec(1), sec(2)]));
});

test("today's reader and the new one accept the same contents: a cycle, a bad form, a dangling parent", () => {
  same(doc([sec(1, { parent: sid(2) }), sec(2, { parent: sid(1) })]), "cycle");
  same(doc([sec(1, { parent: sid(1) })]), "self");
  same(doc([sec(1, { parent: sid(7) })]), "dangling");
  same(doc([sec(1, { parent: "x" })]), "bad form");
});

// The carried bound with nesting. 63 sections under the first one: 63 x 45 bytes of `parent`.
const chain63 = Array.from({ length: 64 }, (_, i) => sec(i, i ? { parent: sid(i - 1) } : {}));
const withFill = (n: number, sections: unknown[] = chain63) =>
  doc(sections, { later: "x".repeat(n) });
// The largest fill the bound allows, found with today's reader.
const largestFill = (build: (n: number) => string) => {
  let n = 0;
  for (let step = 8192; step >= 1; step = Math.floor(step / 2))
    while (todaysAccepts(build(n + step))) n += step;
  return n;
};

test("carried fields at the bound with nesting: both sides of it, the same on both versions", () => {
  const edge = largestFill((n) => withFill(n));
  assert.ok(edge > 4000 && edge < 8192, `the edge is ${edge}`);
  for (const n of [edge - 1, edge, edge + 1, edge + 2]) {
    same(withFill(n), `fill ${n}`);
  }
  assert.ok(readArrangement(withFill(edge)).ok);
  assert.ok(!readArrangement(withFill(edge + 1)).ok);
  // The 63 parents are counted: without them the same fill would fit.
  assert.ok(
    readArrangement(
      withFill(
        edge + 63 * 45,
        chain63.map((s) => ({ id: s.id, name: s.name, channels: s.channels })),
      ),
    ).ok,
  );
});

test("an escaped parent at the bound counts as today's reader counts it, on the parsed value", () => {
  const build = (n: number) =>
    `{"base":null,"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":"\\u0041\\u0042","z":"${"x".repeat(n)}"}]}`;
  const edge = largestFill(build);
  assert.ok(edge > 8000);
  for (const n of [edge - 1, edge, edge + 1]) same(build(n), `escaped parent, fill ${n}`);
  assert.ok(readArrangement(build(edge)).ok);
  assert.ok(!readArrangement(build(edge + 1)).ok);
  // A valid parent written with escapes is read as the id it holds.
  const escaped = `{"base":null,"sections":[{"id":"${sid(1)}","name":"a","channels":[]},{"id":"${sid(2)}","name":"b","channels":[],"parent":"\\u0030${sid(1).slice(1)}"}]}`;
  assert.deepEqual(parentsOf(escaped), [null, sid(1)]);
});

test("a carried __proto__ beside parent is counted, as today's reader counts it", () => {
  const build = (n: number) =>
    `{"base":null,"sections":[{"id":"${sid(1)}","name":"a","channels":[],"__proto__":"${"x".repeat(n)}","parent":"${sid(2)}"},{"id":"${sid(2)}","name":"b","channels":[]}]}`;
  const edge = largestFill(build);
  assert.ok(edge > 8000);
  for (const n of [edge - 1, edge, edge + 1]) same(build(n), `__proto__ beside parent, fill ${n}`);
  assert.ok(readArrangement(build(edge)).ok);
  assert.ok(!readArrangement(build(edge + 1)).ok);
});

test("a parent of any form counts inside the carried bound, key order and neighbours as they come", () => {
  const forms = [
    (n: number) =>
      `{"base":null,"sections":[{"parent":"${sid(2)}","z":"${"x".repeat(n)}","id":"${sid(1)}","name":"a","channels":[],"1":0},{"id":"${sid(2)}","name":"b","channels":[]}]}`,
    (n: number) =>
      `{"base":null,"sections":[{"id":"${sid(1)}","z":"${"x".repeat(n)}","name":"a","parent":1.50e0,"channels":[]}]}`,
    (n: number) =>
      `{"base":null,"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":{"a":[1,"yy"]},"z":"${"x".repeat(n)}"}]}`,
    (n: number) =>
      `{"base":null,"sections":[{"id":"${sid(1)}","name":"a","channels":[],"parent":null,"z":"${"x".repeat(n)}"}]}`,
  ];
  for (const build of forms) {
    const edge = largestFill(build);
    for (let n = edge - 3; n <= edge + 3; n++) same(build(n), `fill ${n}`);
  }
});

test("a seeded run of mixed contents is accepted alike by today's reader and the new one", () => {
  let seed = 12345;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const parentForms = (ids: number[]): unknown[] => [
    sid(ids[rand(ids.length)] ?? 0),
    sid(rand(100)),
    null,
    rand(9),
    "A".repeat(32),
    { x: rand(3) },
  ];
  for (let i = 0; i < 300; i++) {
    const count = 1 + rand(20);
    const ids = Array.from({ length: count }, (_, k) => k);
    const sections = ids.map((k) => {
      const extra: Record<string, unknown> = {};
      if (rand(3) > 0) extra.parent = parentForms(ids)[rand(6)];
      if (rand(4) === 0) extra.later = "y".repeat(rand(400));
      return sec(k, extra);
    });
    const carried = rand(2) ? { pad: "z".repeat(rand(9000)) } : {};
    same(doc(sections, carried), `run ${i}`);
  }
});

// The acts.
const held = new Set([cid(1), cid(2)]);
const NEWID = sid(0x99);
const read = (content: string): Arrangement => {
  const r = readArrangement(content);
  assert.ok(r.ok);
  return r.value;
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
  const edge = largestFill((n) => withFill(n, sections));
  const full = withFill(edge, sections);
  assert.ok(readArrangement(full).ok && !readArrangement(withFill(edge + 1, sections)).ok);
  // The top-level sections stay top level at no cost; one parent more costs 45 bytes.
  const flat = doc([...sections, sec(60)], { later: "x".repeat(edge) });
  assert.equal(
    readArrangement(flat).ok,
    true,
    "a top-level section of no carried field costs nothing",
  );
  assert.equal(
    run(flat, { type: "section-move", section: sid(60), before: null, parent: sid(0) }),
    "too-many",
  );
  assert.equal(run(flat, { type: "section-new", name: "N", parent: sid(0) }), "too-many");
  const top = run(flat, { type: "section-new", name: "N", parent: null });
  assert.ok(typeof top === "object", "a top-level section still fits");
  // What the act accepts, the encoder writes and the reader reads.
  encodeArrangement(top);
  // A rename at the bound stays within it.
  assert.ok(typeof run(full, { type: "section-rename", section: sid(3), name: "R" }) === "object");
  // Moving to the top level frees the bytes of its parent.
  const freed = run(full, { type: "section-move", section: sid(39), before: null, parent: null });
  assert.ok(typeof freed === "object");
  encodeArrangement(freed);
});

test("a parent beside another carried field counts 44 bytes in an act's result, as the reader counts it", () => {
  // Section 2 carries a field of its own: its `parent` adds 44 bytes, not 45.
  const build = (n: number, parent: boolean) =>
    doc([sec(1), sec(2, { color: "red", ...(parent ? { parent: sid(1) } : {}) }), sec(3)], {
      later: "x".repeat(n),
    });
  const edge = largestFill((n) => build(n, true));
  const shown = build(edge, true);
  assert.ok(readArrangement(shown).ok && !readArrangement(build(edge + 1, true)).ok);
  // Section 3 has no field of its own: under section 1 it adds 45 bytes to a content that fills the bound.
  assert.equal(
    run(shown, { type: "section-move", section: sid(3), before: null, parent: sid(1) }),
    "too-many",
  );
  // Section 2 under another parent keeps its 44 bytes: the act accepts the content the reader reads.
  const kept = run(shown, { type: "section-move", section: sid(2), before: null, parent: sid(3) });
  assert.ok(typeof kept === "object");
  assert.ok(readArrangement(encodeArrangement(kept)).ok);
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
  assert.ok(readArrangement(encodeArrangement(again)).ok);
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
  const again = read(encodeArrangement(moved));
  assert.deepEqual(
    again.sections.map((s) => s.parent),
    moved.sections.map((s) => s.parent),
  );
});

// The notification settings every device shares (push design 6): the carried `notify`.
const acted = (from: string, act: Record<string, unknown>): string => {
  const made = run(from, act);
  return typeof made === "string" ? made : encodeArrangement(made);
};
const notified = (notify: unknown) => JSON.stringify({ base: null, sections: [], notify });

test("notify: a toggle is read only when it is a boolean; anything else leaves it absent, which is on", () => {
  assert.deepEqual(notifyToggles(read(empty).carried.notify), {});
  assert.deepEqual(
    notifyToggles(
      read(notified({ on: false, waiting: true, done: false, checks: false, later: 1 })).carried
        .notify,
    ),
    {
      on: false,
      waiting: true,
      done: false,
      checks: false,
    },
  );
  for (const odd of [null, 0, "no", [], [false], {}, { on: 0, waiting: "false", done: null }])
    assert.deepEqual(notifyToggles(read(notified(odd)).carried.notify), {}, JSON.stringify(odd));
});

test("notify: the act writes the toggles it names and keeps the others, what a later version added included", () => {
  const panels = "c".repeat(64);
  const from = `{"base":null,"sections":[],"panels":"${panels}","notify":{"done":false,"later":1}}`;
  const made = acted(from, { type: "notify", waiting: false });
  assert.equal(
    made,
    `{"base":null,"sections":[],"panels":"${panels}","notify":{"done":false,"later":1,"waiting":false}}`,
  );
  assert.equal(
    acted(made, { type: "notify", on: false, done: true }),
    `{"base":null,"sections":[],"panels":"${panels}","notify":{"done":true,"later":1,"waiting":false,"on":false}}`,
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
    `{"base":null,"sections":[],"notify":{"done":false},"askBeside":false}`,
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
    notified({ done: true, later: 1, on: false }),
  );
  assert.equal(acted(notified({ done: "no" }), own), notified({ done: false, on: false }));
  assert.equal(acted(notified({ done: true, on: true }), own), "nothing");
});

test("notify: the field counts inside the carried bound", () => {
  // `{"x":"<filler>"}` of 8,192 bytes: the bound, with no room for `notify`.
  const full = JSON.stringify({ base: null, sections: [], x: "a".repeat(8184) });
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
