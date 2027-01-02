/**
 * The table of the fields (messages design, sections 4, 7 and 11) and what comes from it: the rows and their numbers, the
 * writer, the reader, the text a search reads and the vectors. The columns of the rows are those of the design's model
 * (`TABLE` of its `model.mjs`), written out here since the model lives apart from the package.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { turnEnd } from "../../src/protocol/bot-reader.ts";
import {
  head,
  markOf,
  readItem,
  rowOf,
  searched,
  searchedFields,
  searchText,
  writeItem,
} from "../../src/protocol/items.ts";
import { fields, maybe, type Shape, searchable, text } from "../../src/protocol/shape.ts";
import { type Row, type RowName, TABLE, TYPE } from "../../src/protocol/table.ts";
import { runVectors, tableVectors } from "../../src/protocol/vectors.ts";

const names = Object.keys(TABLE) as RowName[];

/** Each row as `type topic by to re thread closes place counts mark`: a topic's number is fixed for good, so a change here is a change of the wire. */
const COLUMNS: Record<RowName, string> = {
  prompt: "1 0 app to none may - conversation each copy",
  text: "1 0 any - turn may - conversation each copy",
  closing: "1 0 bot - own may closes conversation first copy",
  piece: "1 1 bot - own may - conversation each relay",
  line: "1 2 bot - own may - conversation each relay",
  "line-change": "1 3 bot - own may may conversation each relay",
  change: "1 4 any - own may - conversation each copy",
  request: "2 0 bot - own may - conversation each copy",
  decision: "2 5 app to to may - conversation first copy",
  outcome: "2 6 bot - own may closes conversation first copy",
  started: "3 7 bot - any may - conversation first copy",
  "not-run": "3 8 bot - named may closes conversation first copy",
  ended: "3 9 bot - own may closes conversation first copy",
  control: "3 10 app to none may - conversation each relay",
  "control-answer": "3 11 bot - own may closes conversation first relay",
  "work-done": "3 12 bot - none may - conversation each copy",
  title: "3 13 bot - none must - conversation thread copy",
  settings: "3 14 bot - none must - conversation thread copy",
  work: "3 15 bot - none must - conversation thread copy",
  next: "3 16 bot - none must - conversation thread copy",
  note: "3 17 app - none must - conversation thread copy",
  state: "3 18 app - none must - conversation thread copy",
  channel: "3 19 bot - none no - conversation bot newest",
  "channel-name": "3 20 app - none no - conversation channel newest",
  usage: "3 21 bot - none no - space bot newest",
  profile: "3 22 bot - none no - space bot newest",
  person: "3 23 app - none no - space space newest",
  sidebar: "3 24 app - none no - space space newest",
  device: "3 25 app - none no - space device newest",
};

/** The fields of each row, in the order a writer emits them. */
const LINE =
  "title status details output task message agent agentType model effort hookFailures calls preview detail path fold kind denied step startedAt background run";
const FIELDS: Record<RowName, string> = {
  prompt: "text images start beside",
  text: "markdown say title images",
  closing: "texts ended cut session",
  piece: "at markdown",
  line: `at ${LINE} of scheduledAt`,
  "line-change": LINE,
  change: "markdown withdrawn",
  request: "at title request",
  decision: "answer",
  outcome: "withdrawn answered markdown",
  started: "",
  "not-run": "why",
  ended: "ended session",
  control:
    "do folder model effort plan bypass path panel text about sha item number title body by template answers expect restart run have card seed",
  "control-answer": "markdown bind defaults settings panel modified session unknown",
  "work-done": "duration durationMs session usage",
  title: "title",
  settings: "settings",
  work: "session usage git",
  next: "next",
  note: "note",
  state: "state",
  channel: "folder state defaults working steps unbound github repository",
  "channel-name": "name",
  usage: "at session week cost",
  profile: "name account icon card models folders root panels start version build",
  person: "name icon",
  sidebar: "sections panels askBeside notify",
  device: "name push",
};

/** A row's columns in the form of `COLUMNS`. */
const columns = (row: Row): string =>
  [
    row.type,
    row.topic,
    row.by,
    row.to ? "to" : "-",
    row.re,
    row.thread,
    row.closes === true ? "closes" : row.closes === "may" ? "may" : "-",
    row.place,
    row.counts,
    row.mark,
  ].join(" ");

test("the rows are those of the design, each with its numbers and its columns", () => {
  assert.deepEqual(TYPE, { message: 1, approval: 2, info: 3 });
  assert.deepEqual(names, Object.keys(COLUMNS));
  for (const name of names) assert.equal(columns(TABLE[name]), COLUMNS[name], name);
  const topics = names.map((name) => TABLE[name].topic).filter((topic) => topic !== 0);
  assert.equal(new Set(topics).size, topics.length, "a number names one thing");
});

test("what has a `to` an app alone writes, so a thread's first item never names its own bot", () => {
  const rows = Object.values(TABLE) as Row[];
  assert.deepEqual(
    rows.filter((row) => row.to && row.by !== "app"),
    [],
  );
});

test("each row holds these fields", () => {
  for (const name of names)
    assert.equal(Object.keys(TABLE[name].content.fields).join(" "), FIELDS[name], name);
});

test("a header finds its row back", () => {
  for (const name of names) {
    const row: Row = TABLE[name];
    for (const closes of row.closes === "may" ? [false, true] : [row.closes]) {
      const h = head(name, closes);
      assert.deepEqual(h, { type: row.type, topic: row.topic, closes }, name);
      assert.equal(rowOf({ ...h, to: row.to }), name, name);
    }
  }
  assert.deepEqual(head("line-change"), { type: 1, topic: 3, closes: false });
  // An unknown type, an unknown topic, and a topic under another type are no row.
  for (const h of [
    { type: 4, topic: 0, closes: false, to: false },
    { type: 3, topic: 0, closes: false, to: false },
    { type: 1, topic: 200, closes: false, to: false },
    { type: 3, topic: 1, closes: false, to: false },
    { type: 1, topic: 13, closes: false, to: false },
  ])
    assert.equal(rowOf(h), undefined, inspect(h));
});

test("a header's mark is its row's, and a row this version does not know is kept as `copy`", () => {
  for (const name of names)
    assert.equal(markOf({ ...head(name), to: TABLE[name].to }), TABLE[name].mark);
  for (const h of [
    { type: 4, topic: 0, closes: false },
    { type: 3, topic: 200, closes: false },
  ])
    assert.equal(markOf(h), "copy", inspect(h));
});

/** A value of `name` with every field present, as its shapes sample it. */
const sample = (name: RowName) => TABLE[name].content.sample() as never;

test("what a writer writes, a reader reads back, for every row and both readers", () => {
  for (const name of names) {
    const value = sample(name);
    const written = writeItem(name, value);
    for (const by of ["app", "bot"] as const)
      assert.deepEqual(readItem(name, written, by), { is: "read", value }, name);
  }
});

test("a writer refuses what a reader would not take, and writes the keys it knows alone", () => {
  assert.throws(() => writeItem("title", {} as never), RangeError);
  assert.throws(() => writeItem("title", { title: 1 } as never), RangeError);
  assert.throws(() => writeItem("ended", { ended: "exploded" } as never), RangeError);
  assert.equal(writeItem("title", { title: "a", colour: "red" } as never), '{"title":"a"}');
  assert.equal(writeItem("closing", { texts: ["a"], ended: undefined }), '{"texts":["a"]}');
  // The order is the table's, whatever the caller's.
  assert.equal(writeItem("piece", { markdown: "a", at: 0 }), '{"at":0,"markdown":"a"}');
});

test("a thread's state is one length whatever its value, so its size says nothing", () => {
  for (const state of ["active", "verify", "publish", "done"] as const)
    assert.equal(writeItem("state", { state }).length, 32, state);
});

test("a key a reader does not know is skipped, at any depth", () => {
  const content = JSON.stringify({
    texts: ["a"],
    colour: "red",
  });
  assert.deepEqual(readItem("closing", content, "app"), { is: "read", value: { texts: ["a"] } });
  const nested = '{"settings":{"model":"m","effort":"e","mode":"plan","bypass":false,"new":1}}';
  assert.deepEqual(readItem("settings", nested, "app"), {
    is: "read",
    value: { settings: { model: "m", effort: "e", mode: "plan", bypass: false } },
  });
});

test("a word a reader does not know is skipped by an app, and hides no text", () => {
  const content = '{"texts":["the reply"],"ended":"evicted"}';
  for (const by of ["app", "bot"] as const)
    assert.deepEqual(readItem("closing", content, by), {
      is: "read",
      value: { texts: ["the reply"] },
    });
});

test("a word unknown to it in an item addressed to a bot makes the item unknown to the bot", () => {
  const control = '{"do":"set","folder":"/a","panel":"new-panel"}';
  assert.deepEqual(readItem("control", control, "bot"), { is: "unknown" });
  assert.deepEqual(readItem("control", control, "app"), {
    is: "read",
    value: { do: "set", folder: "/a" },
  });
  const prompt = '{"text":"go","start":{"model":"m","effort":"e","mode":"stricter"}}';
  assert.deepEqual(readItem("prompt", prompt, "bot"), { is: "unknown" });
  assert.equal(readItem("prompt", prompt, "app").is, "read");
});

test("a field that must not be skipped makes the item unknown to a reader that lacks it", () => {
  // The writer fills the list from the table's marks, with the fields the item holds.
  assert.equal(
    writeItem("control", { do: "set", plan: false, model: "m" }),
    '{"do":"set","model":"m","plan":false,"needed":["plan"]}',
  );
  assert.equal(
    writeItem("control", { do: "set", plan: true, bypass: true }),
    '{"do":"set","plan":true,"bypass":true,"needed":["plan","bypass"]}',
  );
  assert.equal(writeItem("control", { do: "stop" }), '{"do":"stop"}');
  assert.equal(
    writeItem("prompt", { text: "go", start: { model: "m", effort: "e", mode: "plan" } }),
    '{"text":"go","start":{"model":"m","effort":"e","mode":"plan"},"needed":["start"]}',
  );
  for (const by of ["app", "bot"] as const) {
    assert.deepEqual(readItem("control", '{"do":"set","needed":["plan"],"plan":true}', by), {
      is: "read",
      value: { do: "set", plan: true },
    });
    for (const needed of [
      ["sandbox"],
      ["plan", "sandbox"],
      ["start.sandbox"],
      ["plan.sandbox"],
      ["constructor"],
      [""],
    ])
      assert.deepEqual(
        readItem("control", JSON.stringify({ do: "set", needed }), by),
        { is: "unknown" },
        inspect(needed),
      );
    // A list that is no list of texts is a key that does not read.
    for (const needed of ["plan", [1], null])
      assert.deepEqual(readItem("control", JSON.stringify({ do: "set", needed }), by), {
        is: "unreadable",
      });
  }
});

test("a known key that does not read makes the item unreadable, and so does what is no object", () => {
  for (const content of ['{"title":1}', "{}", "[]", "1", "null", "", "{", '"title"'])
    assert.deepEqual(readItem("title", content, "app"), { is: "unreadable" }, content);
  assert.deepEqual(readItem("control", '{"do":1}', "bot"), { is: "unreadable" });
});

/** Every field of `shape`, at any depth, by its path, with its shape. */
function walk(shape: Shape<unknown>, path: string): [string, Shape<unknown>][] {
  const under = [
    ...Object.entries(shape.fields ?? {}).map(([key, field]) =>
      walk(field, path === "" ? key : `${path}.${key}`),
    ),
    ...(shape.item ? [walk(shape.item, path)] : []),
    ...(shape.branches ?? []).map((branch) => walk(branch, path)),
  ].flat();
  return path === "" ? under : [[path, shape], ...under];
}

test("the words that must be there are these, and no field is called `needed`", () => {
  const must: string[] = [];
  for (const name of names)
    for (const [path, shape] of walk(TABLE[name].content, "")) {
      assert.notEqual(path, "needed", name);
      if (shape.words && !shape.is(undefined)) must.push(`${name}.${path}`);
    }
  // Today's readers ask for these. Every other field of words may be absent: a word a reader skips leaves it out.
  assert.deepEqual(must, ["prompt.start.mode", "request.request.state", "state.state"]);
});

test("the marks sit on these fields", () => {
  const marked = (mark: "searchable" | "needed" | "skipped") =>
    names.flatMap((name) =>
      walk(TABLE[name].content, "")
        .filter(([, shape]) => shape[mark])
        .map(([path]) => `${name}.${path}`),
    );
  assert.deepEqual(marked("searchable"), [
    "prompt.text",
    "text.markdown",
    "text.title",
    "closing.texts",
    "piece.markdown",
    "line.title",
    "line-change.title",
    "change.markdown",
    "request.title",
    "outcome.markdown",
    "title.title",
  ]);
  assert.deepEqual(marked("needed"), ["prompt.start", "control.plan", "control.bypass"]);
  // What today's readers drop and read past; no field a reader must know is one of them.
  const under = (row: string, fields: string) => fields.split(" ").map((part) => `${row}.${part}`);
  const line =
    "details output task message agent agentType model effort hookFailures calls preview preview.language preview.plain preview.record detail path fold kind denied step startedAt background run";
  const request =
    "request description plan subject title questions.header questions.multiSelect questions.options.description questions.options.preview other running command";
  assert.deepEqual(marked("skipped"), [
    "prompt.images",
    "text.say",
    "text.images",
    "closing.session",
    ...under("line", line),
    "line.scheduledAt",
    ...under("line-change", line),
    "change.markdown",
    "change.withdrawn",
    "request.request",
    ...under("request.request", request.slice("request ".length)),
    "outcome.withdrawn",
    "outcome.answered",
    "outcome.markdown",
    "not-run.why",
    "ended.session",
    ...under("control", "about sha item number title body expect restart run have"),
    ...under("control-answer", "markdown bind defaults settings panel modified session unknown"),
    ...under("work-done", "duration durationMs session usage"),
    "channel.steps",
    ...under(
      "sidebar",
      "sections.parent panels askBeside notify notify.on notify.waiting notify.done notify.checks",
    ),
    "device.push",
  ]);
});

test("a search reads the marked fields alone", () => {
  assert.equal(searchText("closing", { texts: ["one", "two"], ended: "stopped" }), "one\ntwo");
  assert.equal(searchText("text", { markdown: "body", title: "notes.txt" }), "body\nnotes.txt");
  assert.equal(searchText("text", { markdown: "", title: "notes.txt" }), "notes.txt");
  const line = { at: 0, title: "Read a.ts", status: "complete", output: "x" } as const;
  assert.equal(searchText("line", line), "Read a.ts");
  assert.equal(searchText("line-change", { output: "x" }), undefined);
  assert.equal(searchText("control", { do: "set", model: "m" }), undefined);
  // The names the copy keeps of a line for a search, one it leaves out included.
  assert.deepEqual(searchedFields("line"), ["title"]);
  assert.deepEqual(searchedFields("control"), []);
});

test("a new searchable field takes one entry: its writer, reader, search and vector follow", () => {
  const rows = {
    ...TABLE,
    title: {
      ...TABLE.title,
      content: fields({ ...TABLE.title.content.fields, label: maybe(searchable(text(20))) }),
    },
  };
  const value = { title: "a session", label: "urgent" };
  const written = writeItem("title", value, rows);
  assert.equal(written, '{"title":"a session","label":"urgent"}');
  assert.deepEqual(readItem("title", written, "app", rows), { is: "read", value });
  assert.equal(searchText("title", value, rows), "a session\nurgent");
  const file = tableVectors(rows);
  assert.deepEqual(runVectors(createNodePlatform(), file, undefined, undefined, rows), []);
  const cases = file.cases.filter((c) => c.text === "title");
  assert.ok(cases.some((c) => c.op === "item-write" && c.output?.includes('"label":"a"')));
  assert.ok(cases.some((c) => c.op === "item-search" && c.output === "a\na"));
  // The table as it is reads the new field past.
  assert.deepEqual(readItem("title", written, "app"), {
    is: "read",
    value: { title: "a session" },
  });
});

test("the table's vectors pass on the modules, and a wrong one is reported", () => {
  const platform = createNodePlatform();
  const file = tableVectors();
  for (const name of names)
    assert.ok(
      file.cases.some((c) => c.text === name),
      name,
    );
  assert.deepEqual(runVectors(platform, file), []);
  const changed = structuredClone(file);
  const first = changed.cases[0] as { name: string; output?: string };
  first.output = "{}";
  assert.deepEqual(runVectors(platform, changed), [first.name]);
});

const hex = (digit: string, length = 32) => digit.repeat(length);
const section = (digit: string, more: object = {}) => ({
  id: hex(digit),
  name: digit,
  channels: [hex(digit, 64)],
  ...more,
});
const said = (name: RowName, content: object) => readItem(name, JSON.stringify(content), "app").is;
const rule = (name: RowName, content: object, refused: boolean) => {
  assert.equal(said(name, content), refused ? "unreadable" : "read", inspect(content));
  // The writer refuses what the reader refuses.
  if (refused) assert.throws(() => writeItem(name, content as never), RangeError, inspect(content));
  else assert.doesNotThrow(() => writeItem(name, content as never), inspect(content));
};
/** `depth` lists, one inside the other. */
const nested = (depth: number) => JSON.parse(`${"[".repeat(depth)}${"]".repeat(depth)}`);

test("a profile's root needs its folders", () => {
  rule("profile", { name: "atlas", root: "/r" }, true);
  rule("profile", { name: "atlas", root: "/r", folders: [] }, false);
});

test("a thread's start plans only beside bypass", () => {
  const prompt = (mode: string) => ({
    text: "go",
    start: { model: "m", effort: "e", mode, plan: true },
  });
  rule("prompt", prompt("normal"), true);
  rule("prompt", prompt("plan"), true);
  rule("prompt", prompt("bypass"), false);
});

test("a sidebar holds no id twice and no more than its caps", () => {
  rule("sidebar", { sections: [section("a"), section("a", { channels: [] })] }, true);
  rule("sidebar", { sections: [section("a"), section("b", { channels: [hex("a", 64)] })] }, true);
  const channels = (n: number) =>
    Array.from({ length: n }, (_, i) => i.toString(16).padStart(64, "0"));
  rule("sidebar", { sections: [section("a", { channels: channels(1024) })] }, false);
  rule("sidebar", { sections: [section("a", { channels: channels(1024) }), section("b")] }, true);
});

test("a sidebar and a person's profile are bounded in bytes, depth and what they carry", () => {
  for (const [name, base] of [
    ["sidebar", { sections: [] }],
    ["person", { name: "Ada", icon: null }],
  ] as const) {
    rule(name, { ...base, later: "x".repeat(8_000) }, false);
    rule(name, { ...base, later: "x".repeat(8_200) }, true);
    rule(name, { ...base, later: nested(31) }, false);
    rule(name, { ...base, later: nested(32) }, true);
    // Past the content's own cap: spaces alone, so that nothing else is over.
    const content = JSON.stringify(base).padEnd(200_000);
    assert.equal(readItem(name, content, "app").is, "unreadable", name);
  }
  // A section's `parent` counts among what is carried, as a reader that does not know it counts it.
  const pad = (n: number) => ({
    sections: [section("a"), section("b", { parent: hex("a") })],
    later: "x".repeat(n),
  });
  rule("sidebar", pad(8_192 - 45 - 12), false);
  rule("sidebar", pad(8_192 - 45 - 11), true);
});

test("the sidebar and a person's profile keep the keys a later version wrote, at any place they rewrite", () => {
  const sidebar = {
    sections: [section("a", { colour: "red" })],
    notify: { on: false, sound: "bell", done: "yes" },
    later: { a: [1] },
  };
  const read = readItem("sidebar", JSON.stringify(sidebar), "app");
  assert.equal(read.is, "read");
  const written = JSON.parse(writeItem("sidebar", (read as unknown as { value: never }).value));
  // A known toggle that does not read is left out; one the row does not know stays.
  assert.deepEqual(written, {
    sections: [section("a", { colour: "red" })],
    notify: { on: false, sound: "bell" },
    later: { a: [1] },
  });
  const person = '{"name":"Ada","icon":null,"pronouns":"she","__proto__":{"x":1}}';
  const got = readItem("person", person, "app");
  assert.equal(got.is, "read");
  assert.equal(writeItem("person", (got as unknown as { value: never }).value), person);
  // A row no writer rewrites skips them.
  assert.equal(writeItem("title", { title: "a", later: 1 } as never), '{"title":"a"}');
});

test("a turn closed with no text says that no session ran", () => {
  assert.equal(turnEnd([], { session: false }).content, '{"session":false}');
  const failed = turnEnd([], { ended: "failed", session: false }).content;
  assert.equal(failed, '{"ended":"failed","session":false}');
  assert.equal(turnEnd([], {}).content, "{}");
});

test("a search reads the rows of the table with a searchable field, but those the table says it leaves out (messages design 7)", () => {
  assert.deepEqual(
    names.filter((name) => searched(name)),
    ["prompt", "text", "closing", "line", "request", "title"],
  );
});

test("a searchable field added to the table alone makes its row one a search reads (messages design 7)", () => {
  const content = fields({
    ...TABLE["work-done"].content.fields,
    label: maybe(searchable(text(20))),
  });
  const rows = { ...TABLE, "work-done": { ...TABLE["work-done"], content } } as typeof TABLE;
  assert.equal(searched("work-done", rows), true);
  assert.equal(searched("work-done"), false, "control");
});
