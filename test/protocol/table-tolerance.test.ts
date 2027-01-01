/**
 * The tolerance the table keeps (messages design, section 7): what a reader keeps, drops and refuses, and what a writer
 * leaves out. Where a reader of its own still reads a content, the same inputs go to it and to the table.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { readLine } from "../../app/pages/shared/reading/message.ts";
import { readImageList } from "../../src/protocol/image-list.ts";
import { readItem, writeItem } from "../../src/protocol/items.ts";
import { notifyToggles } from "../../src/protocol/notify-toggles.ts";
import { fields, int, list, maybe, skipped, word } from "../../src/protocol/shape.ts";
import { type RowName, type Rows, TABLE } from "../../src/protocol/table.ts";

/** What the table reads of `content`, or `undefined` for an item it does not read. */
const read = (name: RowName, content: unknown, rows: Rows = TABLE) => {
  const got = readItem(name, JSON.stringify(content), "app", rows);
  return got.is === "read" ? (got.value as Record<string, unknown>) : undefined;
};

const written = (name: RowName, value: unknown) =>
  JSON.parse(writeItem(name, value as never)) as Record<string, unknown>;

const id = (digit: string, length = 32) => digit.repeat(length);

// The sidebar.

const section = (digit: string, more: object = {}) => ({
  id: id(digit),
  name: `section ${digit}`,
  channels: [id(digit, 64)],
  ...more,
});

/** The parents, the Panels channel, `askBeside` and the toggles of a sidebar, as its consumers ask them. */
const tableSays = (content: object) => {
  const value = read("sidebar", content);
  assert.ok(value, inspect(content));
  return {
    parents: (value.sections as { parent?: string }[]).map((s) => s.parent ?? null),
    panels: value.panels ?? null,
    askBeside: value.askBeside !== false,
    notify: notifyToggles(value.notify),
  };
};

test("a sidebar's parent stands only under a section it names, with no circle", () => {
  const [a, b, c, d] = [id("a"), id("b"), id("c"), id("d")];
  const parents = (...sections: object[]) => tableSays({ sections }).parents;
  for (const parent of [null, "x", 5, {}, id("A"), a, b, id("f")])
    assert.deepEqual(
      parents(section("a", { parent }), section("b")),
      [parent === b ? b : null, null],
      inspect(parent),
    );
  // A section that names itself is at the top, so its child keeps it.
  assert.deepEqual(parents(section("a", { parent: a }), section("b", { parent: a })), [null, a]);
  assert.deepEqual(
    parents(section("a", { parent: b }), section("b", { parent: c }), section("c")),
    [b, c, null],
  );
  assert.deepEqual(parents(section("a", { parent: b }), section("b", { parent: a })), [null, null]);
  assert.deepEqual(
    parents(
      section("a", { parent: b }),
      section("b", { parent: c }),
      section("c", { parent: b }),
      section("d", { parent: d }),
    ),
    [null, null, null, null],
  );
});

test("a sidebar's preference that does not read is absent, the sidebar standing", () => {
  const panels = id("e", 64);
  for (const value of [null, "x", 5, {}, id("e", 63), panels])
    assert.equal(
      tableSays({ sections: [section("a")], panels: value }).panels,
      value === panels ? panels : null,
      inspect(value),
    );
  for (const askBeside of [null, "false", 0, false, true])
    assert.equal(tableSays({ sections: [], askBeside }).askBeside, askBeside !== false);
  for (const notify of [null, 5, "on", [], {}])
    assert.deepEqual(tableSays({ sections: [], notify }).notify, {}, inspect(notify));
  const mixed = { on: "no", waiting: false, done: 1, checks: true, other: false };
  assert.deepEqual(tableSays({ sections: [], notify: mixed }).notify, {
    waiting: false,
    checks: true,
  });
});

test("a sidebar's writer leaves out a preference a reader drops", () => {
  const value = {
    sections: [section("a", { parent: null }), section("b", { parent: id("f") })],
    panels: null,
    askBeside: "no",
    notify: { on: false, done: "x" },
  };
  assert.deepEqual(written("sidebar", value), {
    sections: [section("a"), section("b")],
    notify: { on: false },
  });
});

// A phone's push registration.

const push = { token: "ab12", environment: "sandbox", topic: "a.b", key: id("c", 64) };

test("a push registration that does not read is none, the name standing either way", () => {
  const { key, ...noKey } = push;
  const values: [unknown, boolean][] = [
    [push, true],
    [{ ...push, more: 1 }, true],
    [{ ...push, environment: "production" }, true],
    [noKey, false],
    [{ ...push, key: "cc" }, false],
    [{ ...push, key: id("C", 64) }, false],
    [{ ...push, token: "AB" }, false],
    [{ ...push, token: "" }, false],
    [{ ...push, token: "a" }, false],
    [{ ...push, token: id("a", 514) }, false],
    [{ ...push, environment: "staging" }, false],
    [{ ...push, environment: 1 }, false],
    [{ ...push, topic: "a b" }, false],
    [{ ...push, topic: undefined }, false],
    [{}, false],
    [null, false],
    [5, false],
    [[], false],
  ];
  for (const [value, reads] of values) {
    const got = read("device", { name: "phone", push: value });
    const { token, environment, topic } = value === null ? push : (value as typeof push);
    assert.deepEqual(
      got?.push,
      reads ? { token, environment, topic, key } : undefined,
      inspect(value),
    );
    assert.equal(got?.name, "phone", inspect(value));
  }
  // The writer refuses what a reader skips.
  assert.throws(() => writeItem("device", { name: "phone", push: noKey as never }), RangeError);
});

// The images of a prompt and of a text.

test("a message's images read as `readImageList` reads them, the text standing either way", () => {
  const sha256 = id("a", 64);
  const values: unknown[] = [
    [],
    [{ sha256 }],
    [{ sha256, name: 5 }],
    [{ sha256, name: "a.png", more: 1 }],
    [
      { sha256, name: "b" },
      { sha256, name: "a" },
    ],
    Array.from({ length: 200 }, () => ({ sha256 })),
    [{ sha256: id("A", 64) }],
    [{ sha256 }, { name: "a" }],
    [{ sha256 }, null],
    {},
    "a",
    null,
  ];
  for (const images of values) {
    const today = readImageList(images);
    for (const [name, key] of [
      ["prompt", "text"],
      ["text", "markdown"],
    ] as const) {
      const got = read(name, { [key]: "look", images });
      assert.deepEqual(got?.images, today, inspect(images));
      assert.equal(got?.[key], "look", inspect(images));
      assert.deepEqual(
        written(name, { [key]: "look", images }),
        { [key]: "look", ...(today && { images: today }) },
        inspect(images),
      );
    }
  }
});

// A channel's threads and roots at work.

const root = (digit: string) => ({ sender: id(digit, 64), name: id(digit) });
const step = (digit: string, at = 1) => ({ ...root(digit), path: `/s/${digit}`, at });
const many = <T>(count: number, make: (digit: string, i: number) => T) =>
  Array.from({ length: count }, (_, i) => ({
    ...make("a", i),
    name: i.toString(16).padStart(32, "0"),
  }));

const channel = (working: unknown, steps?: unknown) => ({
  folder: "/f",
  state: "usable",
  defaults: { model: "m", effort: "e", mode: "plan" },
  working,
  ...(steps !== undefined && { steps }),
});

test("a channel's steps that read stand, sorted and one for each thread, the state standing either way", () => {
  const steps = (given: unknown) => {
    const got = read("channel", channel([], given));
    assert.ok(got, inspect(given));
    return got.steps as object[] | undefined;
  };
  for (const none of [null, 5, {}, []]) assert.equal(steps(none), undefined, inspect(none));
  assert.deepEqual(steps([step("b"), step("a", 2), step("b", 3)]), [step("a", 2), step("b", 3)]);
  const bad = [step("a"), null, { ...step("b"), at: -1 }, { ...step("c"), path: "" }, root("d")];
  assert.deepEqual(steps(bad), [step("a")]);
  assert.equal(steps(many(70, step))?.length, 64);
});

test("a channel's roots at work are sorted and one each, and a bad one or too many refuse the state", () => {
  const working = (given: unknown) => read("channel", channel(given))?.working;
  assert.deepEqual(working([]), []);
  assert.deepEqual(working([root("b"), root("a"), root("b")]), [root("a"), root("b")]);
  assert.deepEqual(working([{ ...root("a"), more: 1 }]), [root("a")]);
  assert.equal((working(many(64, root)) as object[]).length, 64);
  const bad = [many(65, root), [root("a"), null], [root("a"), { sender: "x", name: id("a") }]];
  for (const given of [...bad, null, 5, undefined])
    assert.equal(working(given), undefined, inspect(given));
});

test("a channel's writer leaves out a root and a step a reader would not take", () => {
  const got = (working: unknown[], steps: unknown) => written("channel", channel(working, steps));
  const two = got([root("b"), null, { sender: "x" }, root("a"), root("b")], [step("a"), null]);
  assert.deepEqual([two.working, two.steps], [[root("a"), root("b")], [step("a")]]);
  const many65 = got(many(65, root), many(65, step));
  assert.equal((many65.working as object[]).length, 64);
  assert.equal((many65.steps as object[]).length, 64);
  assert.deepEqual(got([], []).steps, undefined);
  assert.deepEqual(got([], [{ ...step("a"), path: "" }]).steps, undefined);
  for (const working of [undefined, 5])
    assert.throws(() => writeItem("channel", channel(working) as never), RangeError);
});

// The parts of a line.

/** A line without what reads as absent: a `null`, a `false`, an empty text, no calls, and the rows made of a body. */
const said = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(said);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, v]) => key !== "rows" && v !== null && v !== false && v !== "" && v !== 0)
      .map(([key, v]) => [
        key,
        key === "fold" && !Array.isArray(v) ? Object.values(v as object) : said(v),
      ]),
  );
};

const preview = {
  title: "t",
  summary: "s",
  body: "b",
  language: "diff",
  plain: true,
  record: true,
};
const failure = { title: "t", line: "l", text: "x", count: 1 };

const PARTS: Record<string, unknown[]> = {
  details: [null, "", "d", 5],
  output: [null, "o", {}],
  task: [true, false, 1, "true", null],
  message: [true, false, "x"],
  agent: [null, "", "a", 5],
  agentType: ["", "a", null, 5],
  model: ["m", 5],
  effort: ["e", false],
  calls: [0, 3, 2.7, -1.5, 1e300, "3", null],
  preview: [
    null,
    5,
    {},
    preview,
    { title: "t", summary: "s", body: "" },
    { ...preview, language: "python" },
    { ...preview, language: 5, plain: "x", record: 1 },
    { ...preview, plain: false, record: false, more: 1 },
    { ...preview, title: 5 },
    { ...preview, summary: undefined },
    { ...preview, body: null },
  ],
  detail: [
    null,
    5,
    {},
    { prose: true },
    { input: "\n\r\n", output: "" },
    { input: "i", output: 5 },
    { input: 5, output: "o", prose: false },
    { input: "\n", output: "o", prose: true },
    { input: "i", prose: "yes", more: 1 },
  ],
  hookFailures: [
    null,
    "x",
    [],
    [failure],
    [null, { ...failure, count: 0 }, { ...failure, count: 1.5 }, { ...failure, title: 5 }],
    [
      { ...failure, count: "1" },
      { ...failure, more: 1 },
    ],
    Array.from({ length: 9 }, (_, i) => ({ ...failure, count: i + 1 })),
  ],
  path: ["", "/a", "a".repeat(5000), 5, null],
  fold: [["a", "b"], ["a"], ["a", "b", "c"], [1, "b"], "ab", null],
  kind: ["shell", "teleport", 5, null],
  denied: [true, false, 1],
  step: [true, false, "true"],
  background: [true, false, {}],
  startedAt: [null, 0, -5, 1.5, 1e300, "1", {}],
  run: ["", "r", "r".repeat(256), "r".repeat(257), 5, null],
};

test("the parts of a line beside its title and status read as `readLine` reads them", () => {
  const head = { title: "Read a.ts", status: "complete" };
  for (const [part, values] of Object.entries(PARTS))
    for (const value of values) {
      const line = { ...head, [part]: value };
      const today = readLine(line);
      for (const [name, more] of [
        ["line", { at: 0 }],
        ["line-change", {}],
      ] as const) {
        const got = read(name, { ...more, ...line });
        assert.ok(got, `${name} ${part} ${inspect(value)}`);
        const { at, ...parts } = got;
        assert.deepEqual(said(parts), said(today), `${name} ${part} ${inspect(value)}`);
      }
    }
});

test("a line with no title or status that reads is no line; a change to a line may have neither", () => {
  const bad: object[] = [
    {},
    { title: "t" },
    { status: "complete" },
    { title: 5, status: "complete" },
    { title: null, status: "complete" },
    { title: "t", status: "evicted" },
    { title: "t", status: 1 },
  ];
  for (const line of bad) {
    assert.equal(readLine(line), undefined, inspect(line));
    assert.equal(read("line", { at: 0, ...line }), undefined, inspect(line));
  }
  assert.equal(read("line", { at: 0, title: "", status: "pending" })?.title, "");
  assert.deepEqual(read("line-change", { output: "o" }), { output: "o" });
  // A change keeps the design's rule for a word: the rest of it is read.
  assert.deepEqual(read("line-change", { status: "evicted", output: "o" }), { output: "o" });
  for (const line of [{ title: 5 }, { status: 1 }])
    assert.equal(read("line-change", line), undefined, inspect(line));
});

test("a line's writer leaves out a part a reader drops", () => {
  const value = {
    at: 0,
    title: "t",
    status: "error",
    kind: 5,
    fold: ["a"],
    run: "",
    detail: { input: "\n" },
    preview: { title: "t" },
    hookFailures: [{ ...failure, count: 0 }],
  };
  assert.deepEqual(written("line", value), { at: 0, title: "t", status: "error" });
});

// The usage windows.

test("a usage window that does not read refuses the usage, and none reads as `null`", () => {
  const window = { percent: 1, resetsAt: 2 };
  // Each value with what it reads as; `undefined` refuses the whole item.
  const values: [unknown, object | null | undefined][] = [
    [undefined, null],
    [null, null],
    [window, window],
    [{ percent: 1000 }, { percent: 1000, resetsAt: null }],
    [
      { percent: 0, resetsAt: null, more: 1 },
      { percent: 0, resetsAt: null },
    ],
    [{ percent: 1001 }, undefined],
    [{ percent: "1" }, undefined],
    [{ percent: 1, resetsAt: -1 }, undefined],
    [{}, undefined],
    [5, undefined],
  ];
  for (const [session, first] of values)
    for (const [week, second] of values) {
      const content = { at: 1, session, week };
      assert.deepEqual(
        read("usage", content),
        first === undefined || second === undefined
          ? undefined
          : { at: 1, session: first, week: second },
        inspect(content),
      );
    }
  assert.deepEqual(written("usage", { at: 1 }), { at: 1, session: null, week: null });
  assert.throws(() => writeItem("usage", { at: 1, session: 5 } as never), RangeError);
});

// The two limits of the mark.

test("a field the item's `needed` list names is never skipped", () => {
  const prompt = (needed: string[]) => ({ text: "go", images: 5, needed });
  assert.deepEqual(read("prompt", prompt([])), { text: "go" });
  for (const by of ["app", "bot"] as const)
    assert.deepEqual(readItem("prompt", JSON.stringify(prompt(["images"])), by), {
      is: "unreadable",
    });
  const line = (needed: string[], part: object) => ({ title: "t", needed, preview: part });
  for (const needed of [["preview"], ["preview.title"]])
    assert.equal(read("line-change", line(needed, { title: 5 })), undefined, inspect(needed));
  // Nothing under a named field is skipped either.
  assert.equal(read("line-change", line(["preview"], { ...preview, plain: 1 })), undefined);
  // A list that names another field leaves the rest as tolerant as before.
  assert.deepEqual(read("line-change", line(["title"], { title: 5 })), { title: "t" });
});

test("a `needed` path under a field a codec reads is known, but below a list its sample leaves empty", () => {
  const got = (name: RowName, path: string) => {
    const content = { ...(TABLE[name].content.sample() as object), needed: [path] };
    return readItem(name, JSON.stringify(content), "app").is;
  };
  const known: [RowName, string][] = [
    ["prompt", "images.sha256"],
    ["line", "detail.input"],
    ["line", "hookFailures.count"],
    ["control-answer", "bind.folder"],
    ["control-answer", "defaults.mode"],
    ["settings", "settings.runs"],
    ["channel", "working.sender"],
    ["channel", "steps.path"],
    ["usage", "session.percent"],
    ["work", "git.commits"],
    ["sidebar", "notify.done"],
    ["device", "push.token"],
  ];
  for (const [name, path] of known) assert.equal(got(name, path), "read", `${name} ${path}`);
  for (const [name, path] of [
    ["line", "detail.later"],
    ["line", "calls.later"],
    ["work", "git.repositories.name"],
  ] as const)
    assert.equal(got(name, path), "unknown", `${name} ${path}`);
});

test("a word unknown to the bot is never skipped in an item addressed to it, whatever fails beside it", () => {
  const part = fields({ count: int(0, 9), mode: maybe(word("a")) });
  const rows: Rows = {
    ...TABLE,
    control: {
      ...TABLE.control,
      content: fields({ one: skipped(part), some: skipped(list(part, 4)) }),
    },
  };
  for (const content of [
    { one: { count: "x", mode: "new" } },
    { some: [{ count: "x" }, { count: 1, mode: "new" }] },
  ]) {
    const text = JSON.stringify(content);
    assert.deepEqual(readItem("control", text, "bot", rows), { is: "unknown" }, text);
    assert.deepEqual(readItem("control", text, "app", rows), { is: "read", value: {} }, text);
  }
  // With no unknown word the bot skips it as the app does.
  assert.deepEqual(readItem("control", '{"one":{"count":"x","mode":"a"}}', "bot", rows), {
    is: "read",
    value: {},
  });
});

test("a writer refuses a request that does not read, which a reader would drop, leaving a card nobody can answer", () => {
  const card = { at: 0, title: "t" };
  for (const request of [{}, { type: "later" }, { type: "shell", command: "ls" }, "shell", null])
    assert.throws(() => writeItem("request", { ...card, request } as never), RangeError);
  assert.deepEqual(written("request", card), card);
});
