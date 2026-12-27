/**
 * The bot's state (paged-history design 4.8): the codecs of kind 18 (usage) and kind 8 (a channel's
 * state), and the vectors of bot-state.json, written apart from the package by a generator of their own.
 * The joined script runs the same file (joined.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import {
  type ChannelState,
  defaultsOf,
  encodeState,
  encodeUsage,
  MAX_WORKING,
  readableWorking,
  readState,
  readUsage,
  startOf,
  wireDefaults,
} from "../../src/protocol/bot-state.ts";
import { KIND_STATE, KIND_USAGE } from "../../src/protocol/kinds.ts";
import { readableFolder } from "../../src/protocol/profile.ts";
import { Usages } from "../../src/protocol/usages.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const sender = (n: number) => n.toString(16).padStart(64, "0");
const name = (n: number) => n.toString(16).padStart(32, "0");
const STATE: ChannelState = {
  folder: "/work/docs",
  state: "usable",
  defaults: { model: "default", effort: "default", mode: "normal" },
  working: [],
};
const state = (over: Record<string, unknown> = {}) => JSON.stringify({ ...STATE, ...over });
const usage = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ at: 1_700_000_000_000, session: null, week: null, ...over });

test("the vectors of bot-state.json pass, and a changed expectation is named", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "bot-state.json"), "utf8"),
  );
  const platform = createNodePlatform();
  assert.deepEqual(runVectors(platform, file), []);
  for (const op of [
    "usage-read",
    "usage-encode",
    "usage-shown",
    "state-read",
    "state-encode",
    "state-working",
  ])
    assert.ok(
      file.cases.some((c: { op: string }) => c.op === op),
      `a case of ${op}`,
    );
  const changed = structuredClone(file);
  const shown = changed.cases.findIndex((c: { op: string }) => c.op === "usage-shown");
  changed.cases[0].output = "{}";
  changed.cases[shown].output = "99";
  assert.deepEqual(runVectors(platform, changed), [
    changed.cases[0].name,
    changed.cases[shown].name,
  ]);
});

test("a usage is the turn-end message's shape: at, session, week, and a cost when the account has no plan", () => {
  const full = usage({
    session: { percent: 12.5, resetsAt: 1_700_000_100_000 },
    week: { percent: 40, resetsAt: null },
    cost: 3.25,
  });
  const read = readUsage(full);
  assert.ok(read.ok);
  assert.deepEqual(read.value, {
    at: 1_700_000_000_000,
    session: { percent: 12.5, resetsAt: 1_700_000_100_000 },
    week: { percent: 40, resetsAt: null },
    cost: 3.25,
  });
  assert.equal(encodeUsage(read.value), full);
  const none = readUsage(usage());
  assert.ok(none.ok);
  assert.equal("cost" in none.value, false, "no cost key when the content has none");
});

test("a usage reader skips what it does not know and refuses a known field that does not read", () => {
  assert.ok(readUsage(usage({ later: { x: 1 } })).ok, "an unknown key is skipped");
  assert.ok(readUsage(usage({ session: { percent: 1, resetsAt: 2, later: 3 } })).ok);
  assert.ok(readUsage(usage({ session: undefined })).ok, "a missing limit is none");
  assert.deepEqual(readUsage(usage({ cost: 0 })).ok, true);
  const refused: Record<string, string> = {
    "not JSON": "{",
    "an array": "[]",
    "a number": "7",
    null: "null",
    "no at": JSON.stringify({ session: null, week: null }),
    "a negative at": usage({ at: -1 }),
    "a fractional at": usage({ at: 1.5 }),
    "an at past 2^53": usage({ at: 2 ** 53 }),
    "an at as text": usage({ at: "1" }),
    "a limit as text": usage({ session: "12" }),
    "a limit with no percent": usage({ session: { resetsAt: 1 } }),
    "a negative percent": usage({ session: { percent: -0.1, resetsAt: null } }),
    "a percent past 1000": usage({ week: { percent: 1_000.5, resetsAt: null } }),
    "a percent as text": usage({ week: { percent: "5", resetsAt: null } }),
    "a fractional resetsAt": usage({ session: { percent: 1, resetsAt: 1.5 } }),
    "a negative resetsAt": usage({ session: { percent: 1, resetsAt: -1 } }),
    "a negative cost": usage({ cost: -1 }),
    "a cost past a billion": usage({ cost: 1_000_000_001 }),
    "a cost as text": usage({ cost: "1" }),
    "a null cost": usage({ cost: null }),
  };
  for (const [what, content] of Object.entries(refused))
    assert.equal(readUsage(content).ok, false, what);
  assert.ok(readUsage(usage({ session: { percent: 1_000, resetsAt: null } })).ok, "the limit");
  assert.ok(readUsage(usage({ at: 0 })).ok);
  assert.ok(readUsage(usage({ at: 2 ** 53 - 1 })).ok);
  assert.throws(() => encodeUsage({ at: -1, session: null, week: null }), RangeError);
  assert.throws(
    () => encodeUsage({ at: 1, session: { percent: Number.NaN, resetsAt: null }, week: null }),
    RangeError,
  );
});

test("the usage shown for a bot is its newest kind 18 that reads, a copy of a name counts once, a copy with files reads as none", () => {
  const A = new Uint8Array(32).fill(1);
  const B = new Uint8Array(32).fill(2);
  const n = (i: number) => new Uint8Array(16).fill(i);
  const at = (value: number) => usage({ at: value });
  const usages = new Usages();
  const take = (position: number, from: Uint8Array, id: number, content: string, files = 0) =>
    usages.take(
      position,
      {
        kind: KIND_USAGE,
        sender: from,
        name: n(id),
        blobs: Array.from({ length: files }, (_, i) => new Uint8Array(32).fill(i)),
      },
      content,
    );
  take(3, A, 1, at(10));
  take(9, B, 2, at(20));
  assert.equal(usages.of(A)?.at, 10);
  assert.equal(usages.of(B)?.at, 20, "each bot its own");
  take(5, A, 3, at(30));
  assert.equal(usages.of(A)?.at, 30);
  take(7, A, 4, "{");
  assert.equal(usages.of(A)?.at, 30, "an unreadable newest leaves the one before");
  take(8, A, 5, at(50), 1);
  assert.equal(usages.of(A)?.at, 30, "a copy with files is no usage");
  take(9, A, 3, at(31));
  assert.equal(usages.of(A)?.at, 30, "a name's later copy is not a newer place");
  usages.take(11, { kind: KIND_STATE, sender: A, name: n(9), blobs: [] }, at(99));
  assert.equal(usages.of(A)?.at, 30, "another kind is no usage");
  assert.equal(usages.of(new Uint8Array(32).fill(3)), undefined, "a bot with none");
});

test("a channel's state holds the folder, the bind check's word, the defaults and the working roots", () => {
  const working = [
    { sender: sender(1), name: name(2) },
    { sender: sender(1), name: name(3) },
  ];
  const content = encodeState({ ...STATE, working });
  const read = readState(content);
  assert.ok(read.ok);
  assert.deepEqual(read.value, { ...STATE, working });
  assert.equal(encodeState(read.value), content);
  for (const word of ["usable", "untrusted", "missing", "unreadable"])
    assert.ok(readState(state({ state: word })).ok, word);
  for (const mode of ["normal", "plan", "bypass"])
    assert.ok(readState(state({ defaults: { ...STATE.defaults, mode } })).ok, mode);
});

test("a state reader skips what it does not know and refuses a known field that does not read, one bad entry included", () => {
  assert.ok(readState(state({ later: [1] })).ok, "an unknown key is skipped");
  assert.ok(
    readState(state({ defaults: { ...STATE.defaults, later: 1 } })).ok,
    "an unknown key of the defaults",
  );
  const bad = { sender: "xyz", name: name(1) };
  const refused: Record<string, string> = {
    "not JSON": "{",
    "an array": "[]",
    "no folder": state({ folder: undefined }),
    "an empty folder": state({ folder: "" }),
    "a folder with a newline": state({ folder: "/a\nb" }),
    "a folder of 1025 code points": state({ folder: "a".repeat(1_025) }),
    "a folder as a number": state({ folder: 1 }),
    "no state": state({ state: undefined }),
    "an unknown state word": state({ state: "busy" }),
    "an empty state word": state({ state: "" }),
    "no defaults": state({ defaults: undefined }),
    "defaults as text": state({ defaults: "default" }),
    "an empty model": state({ defaults: { ...STATE.defaults, model: "" } }),
    "a model of 129 code points": state({
      defaults: { ...STATE.defaults, model: "m".repeat(129) },
    }),
    "an effort of 33 code points": state({
      defaults: { ...STATE.defaults, effort: "e".repeat(33) },
    }),
    "an unknown mode": state({ defaults: { ...STATE.defaults, mode: "auto" } }),
    "no working": state({ working: undefined }),
    "working as an object": state({ working: {} }),
    "a root of another shape": state({ working: [7] }),
    "a root with a short sender": state({ working: [{ sender: "ab", name: name(1) }] }),
    "a root with an uppercase sender": state({
      working: [{ sender: sender(1).toUpperCase().replace(/^0+/, "A"), name: name(1) }],
    }),
    "a root with a long name": state({ working: [{ sender: sender(1), name: `${name(1)}00` }] }),
    "one bad root among good ones": state({ working: [{ sender: sender(1), name: name(1) }, bad] }),
    "65 roots": state({
      working: Array.from({ length: MAX_WORKING + 1 }, (_, i) => ({
        sender: sender(i),
        name: name(i),
      })),
    }),
  };
  for (const [what, content] of Object.entries(refused))
    assert.equal(readState(content).ok, false, what);
  assert.ok(readState(state({ folder: "a".repeat(1_024) })).ok, "1,024 code points");
  assert.ok(readState(state({ folder: "中".repeat(1_024) })).ok, "code points, not bytes");
  assert.ok(
    readState(
      state({
        working: Array.from({ length: MAX_WORKING }, (_, i) => ({
          sender: sender(i),
          name: name(i),
        })),
      }),
    ).ok,
    "64 roots",
  );
});

test("the defaults' advisor is optional: absent reads as off, a model name is kept and written back, a key of another type refuses the state (#420)", () => {
  const withAdvisor = { ...STATE.defaults, advisor: "opus" };
  const read = readState(state({ defaults: withAdvisor }));
  assert.ok(read.ok);
  assert.equal(read.value.defaults.advisor, "opus");
  assert.equal(encodeState(read.value), state({ defaults: withAdvisor }));
  const off = readState(state());
  assert.ok(off.ok);
  assert.equal("advisor" in off.value.defaults, false, "an absent key stays absent");
  assert.equal(encodeState({ ...STATE }), state(), "off writes no key");
  for (const advisor of [1, true, null, ["opus"], {}, "", "a".repeat(129)])
    assert.equal(
      readState(state({ defaults: { ...STATE.defaults, advisor } })).ok,
      false,
      JSON.stringify(advisor),
    );
  assert.ok(readState(state({ defaults: { ...STATE.defaults, advisor: "a".repeat(128) } })).ok);
  assert.throws(
    () => encodeState({ ...STATE, defaults: { ...STATE.defaults, advisor: "" } }),
    RangeError,
  );
});

test("a folder reads by the folder list's rule: an emoji's variation selector and joiner stand, a hidden code point does not", () => {
  for (const folder of ["/work/\u2B50\uFE0F side", "/work/\u{1F468}\u200D\u{1F4BB} work"]) {
    const read = readState(state({ folder }));
    assert.ok(read.ok, JSON.stringify(folder));
    assert.equal(read.value.folder, folder);
    assert.equal(encodeState({ ...STATE, folder }), state({ folder }));
    assert.equal(readableFolder(folder.slice(1)), true, "the folder list offers it too");
  }
  for (const hidden of ["\u0000", "\u2028", "\u0085", "\uD800"])
    assert.equal(readState(state({ folder: `/a${hidden}b` })).ok, false, JSON.stringify(hidden));
});

test("a state of a channel whose folder was removed carries unbound true; only a JSON boolean reads", () => {
  const read = readState(state({ unbound: true }));
  assert.ok(read.ok);
  assert.equal(read.value.unbound, true);
  assert.equal(encodeState(read.value), state({ unbound: true }));
  assert.equal(
    encodeState({ ...STATE, unbound: true }).endsWith(',"unbound":true}'),
    true,
    "written last",
  );
  for (const none of [{}, { unbound: false }]) {
    const bound = readState(state(none));
    assert.ok(bound.ok);
    assert.equal("unbound" in bound.value, false, JSON.stringify(none));
  }
  assert.equal(encodeState({ ...STATE, unbound: false }), state(), "false is not written");
  for (const flag of [1, 0, "true", null, {}, [true]])
    assert.equal(readState(state({ unbound: flag })).ok, false, JSON.stringify(flag));
});

test("a state of a folder with a GitHub remote carries github true; only a JSON boolean reads", () => {
  const read = readState(state({ github: true }));
  assert.ok(read.ok);
  assert.equal(read.value.github, true);
  assert.equal(encodeState(read.value), state({ github: true }));
  assert.equal(
    encodeState({ ...STATE, unbound: true, github: true }).endsWith(
      ',"unbound":true,"github":true}',
    ),
    true,
    "written last, after unbound",
  );
  for (const none of [{}, { github: false }]) {
    const plain = readState(state(none));
    assert.ok(plain.ok);
    assert.equal("github" in plain.value, false, JSON.stringify(none));
  }
  assert.equal(encodeState({ ...STATE, github: false }), state(), "false is not written");
  for (const flag of [1, 0, "true", null, {}, [true]])
    assert.equal(readState(state({ github: flag })).ok, false, JSON.stringify(flag));
});

test("a state of a folder whose repository has no module carries repository true, beside github; only a JSON boolean reads", () => {
  const read = readState(state({ repository: true }));
  assert.ok(read.ok);
  assert.equal(read.value.repository, true);
  assert.equal("github" in read.value, false, "github keeps its meaning");
  assert.equal(encodeState(read.value), state({ repository: true }));
  assert.ok(
    encodeState({ ...STATE, unbound: true, github: true, repository: true }).endsWith(
      ',"unbound":true,"github":true,"repository":true}',
    ),
  );
  for (const none of [{}, { repository: false }]) {
    const plain = readState(state(none));
    assert.ok(plain.ok);
    assert.equal("repository" in plain.value, false, JSON.stringify(none));
  }
  assert.equal(encodeState({ ...STATE, repository: false }), state(), "false is not written");
  for (const flag of [1, 0, "true", null, {}, [true]])
    assert.equal(readState(state({ repository: flag })).ok, false, JSON.stringify(flag));
});

test("readState gives the roots of working sorted and once, as encodeState writes them", () => {
  const a = { sender: sender(1), name: name(1) };
  const b = { sender: sender(2), name: name(1) };
  const read = readState(state({ working: [b, a, b] }));
  assert.ok(read.ok);
  assert.deepEqual(read.value.working, [a, b]);
});

test("encodeState writes the roots sorted and once, cut to the first 64, so one set is one string; a state it cannot write throws", () => {
  const a = { sender: sender(1), name: name(1) };
  const b = { sender: sender(2), name: name(1) };
  assert.equal(
    encodeState({ ...STATE, working: [b, a, b] }),
    encodeState({ ...STATE, working: [a, b] }),
  );
  const many = Array.from({ length: 70 }, (_, i) => ({ sender: sender(i), name: name(i) }));
  const cut = readState(encodeState({ ...STATE, working: many.reverse() }));
  assert.ok(cut.ok);
  assert.equal(cut.value.working.length, MAX_WORKING);
  assert.equal(cut.value.working[0]?.sender, sender(0));
  assert.deepEqual(
    readableWorking([{ sender: "no", name: "no" }, a]),
    [a],
    "an entry that does not read is left out, the rest goes",
  );
  assert.throws(() => encodeState({ ...STATE, folder: "" }), RangeError);
  assert.throws(() => encodeState({ ...STATE, folder: "a\u2028b" }), RangeError);
  assert.throws(() => encodeState({ ...STATE, state: "busy" as never }), RangeError);
  assert.throws(
    () => encodeState({ ...STATE, defaults: { ...STATE.defaults, model: "" } }),
    RangeError,
  );
});

test("wireDefaults writes plan with bypass as the mode bypass with plan, and every other pair as its mode alone", () => {
  const base = { model: "m", effort: "e" };
  assert.deepEqual(wireDefaults({ ...base, mode: "plan", bypass: true, advisor: "a" }), {
    ...base,
    mode: "bypass",
    plan: true,
    advisor: "a",
  });
  for (const mode of ["normal", "plan", "bypass"] as const)
    assert.deepEqual(wireDefaults({ ...base, mode }), { ...base, mode });
  // A bypass flag beside another mode than plan says nothing more than the mode.
  assert.deepEqual(wireDefaults({ ...base, mode: "normal", bypass: true }), {
    ...base,
    mode: "normal",
  });
  const both = readState(
    encodeState({ ...STATE, defaults: wireDefaults({ ...base, mode: "plan", bypass: true }) }),
  );
  assert.ok(both.ok);
  assert.deepEqual(both.value.defaults, { ...base, mode: "bypass", plan: true });
});

interface StartCase {
  name: string;
  content: { text: string; start?: unknown };
  start: unknown;
  refused?: true;
}
const startVectors = JSON.parse(
  readFileSync(join(import.meta.dirname, "content-vectors", "prompt-start-content.json"), "utf8"),
) as { cases: StartCase[] };

/** What the bot takes of a prompt's `start`, as `Inbound.#handOn` does: nothing, the core's start, or `refused`. */
const startRead = (content: { start?: unknown }) => {
  if (content.start === undefined) return null;
  const wire = defaultsOf(content.start);
  return wire ? startOf(wire) : "refused";
};

test("each content of prompt-start-content.json reads as its case says, and a start read is written back to the same JSON", () => {
  assert.ok(startVectors.cases.length >= 30);
  assert.ok(startVectors.cases.some((c) => c.refused));
  for (const c of startVectors.cases) {
    const read = startRead(c.content);
    assert.deepEqual(read, c.refused ? "refused" : c.start, c.name);
    if (c.refused || read === null || read === "refused") continue;
    // The case's own JSON is the canonical one except for a key the reader skips.
    const { later: _later, ...canonical } = c.content.start as Record<string, unknown>;
    assert.deepEqual(wireDefaults(read), canonical, `${c.name}: written back`);
  }
});

test("startOf is the inverse of wireDefaults for every pair of mode and bypass", () => {
  const base = { model: "m", effort: "e" };
  for (const mode of ["normal", "plan", "bypass"] as const)
    for (const bypass of [undefined, true] as const)
      for (const advisor of [undefined, "a"]) {
        const given = {
          ...base,
          mode,
          ...(bypass && { bypass }),
          ...(advisor && { advisor }),
        };
        const back = startOf(wireDefaults(given));
        // A bypass flag beside a mode other than plan says nothing more than the mode.
        const { bypass: _flag, ...plain } = given;
        assert.deepEqual(back, mode === "plan" && bypass ? given : plain);
      }
});

test("defaultsOf reads the defaults of a kind 8 and of a prompt by one rule", () => {
  assert.equal(defaultsOf(undefined), undefined);
  assert.deepEqual(defaultsOf({ model: "m", effort: "e", mode: "bypass", plan: true }), {
    model: "m",
    effort: "e",
    mode: "bypass",
    plan: true,
  });
  assert.equal(defaultsOf({ model: "m", effort: "e", mode: "normal", plan: true }), undefined);
  // The same rule refuses the kind 8 that holds it.
  assert.ok(!readState(state({ defaults: { model: "m", effort: "e", mode: "x" } })).ok);
});

// The files the threads write now (`steps`): an entry that does not read is dropped, and never refuses the state.

const step = (n: number, over: Record<string, unknown> = {}) => ({
  sender: sender(n),
  name: name(n),
  path: "/work/docs/notes.txt",
  at: 1_700_000_000_000,
  ...over,
});

test("a state carries the steps its threads run, sorted by root, written after the working roots and only when there is one", () => {
  const content = encodeState({ ...STATE, steps: [step(2), step(1)] });
  const read = readState(content);
  assert.ok(read.ok);
  assert.deepEqual(read.value.steps, [step(1), step(2)]);
  assert.equal(encodeState(read.value), content);
  assert.equal(content, state({ steps: [step(1), step(2)] }));
  assert.ok(
    encodeState({ ...STATE, steps: [step(1)], unbound: true }).includes(
      `"working":[],"steps":[${JSON.stringify(step(1))}],"unbound":true`,
    ),
  );
  for (const none of [{}, { steps: [] }]) {
    const plain = readState(state(none));
    assert.ok(plain.ok);
    assert.equal("steps" in plain.value, false, JSON.stringify(none));
  }
  assert.equal(encodeState({ ...STATE, steps: [] }), state(), "an empty list is not written");
});

test("a step that does not read is dropped by the reader and never encoded, and never refuses the state", () => {
  const unread: Record<string, unknown> = {
    "no object": 7,
    "a bad sender": step(1, { sender: "xyz" }),
    "a bad name": step(1, { name: "00" }),
    "no path": step(1, { path: undefined }),
    "an empty path": step(1, { path: "" }),
    "a path with a newline": step(1, { path: "/a\nb" }),
    "a path of 1025 code points": step(1, { path: "a".repeat(1_025) }),
    "no time": step(1, { at: undefined }),
    "a time as text": step(1, { at: "1" }),
    "a negative time": step(1, { at: -1 }),
    "a fraction of a time": step(1, { at: 1.5 }),
  };
  for (const [what, entry] of Object.entries(unread)) {
    const read = readState(state({ steps: [entry, step(2)] }));
    assert.ok(read.ok, what);
    assert.deepEqual(read.value.steps, [step(2)], what);
    assert.equal(
      encodeState({ ...STATE, steps: [entry, step(2)] as never }),
      state({ steps: [step(2)] }),
      what,
    );
  }
  for (const list of [null, {}, "steps", 1, true]) {
    const read = readState(state({ steps: list }));
    assert.ok(read.ok, JSON.stringify(list));
    assert.equal("steps" in read.value, false, JSON.stringify(list));
  }
  assert.ok(readState(state({ steps: [step(1, { path: "a".repeat(1_024), later: 1 })] })).ok);
  const long = readState(state({ steps: [step(1, { path: "a".repeat(1_024), later: 1 })] }));
  assert.ok(long.ok);
  assert.deepEqual(long.value.steps, [step(1, { path: "a".repeat(1_024) })], "the longest path");
});

test("a state names one step a thread, its last, and no more than the first 64 threads", () => {
  const read = readState(state({ steps: [step(1), step(1, { path: "/b" })] }));
  assert.ok(read.ok);
  assert.deepEqual(read.value.steps, [step(1, { path: "/b" })]);
  const many = Array.from({ length: 70 }, (_, i) => step(i));
  const cut = readState(encodeState({ ...STATE, steps: many.reverse() }));
  assert.ok(cut.ok);
  assert.equal(cut.value.steps?.length, MAX_WORKING);
  assert.equal(cut.value.steps?.[0]?.sender, sender(0));
});
