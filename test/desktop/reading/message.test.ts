/**
 * A link's view read into a `Message` (and the door's own cases): the shared fixtures, the thread of the header, the body by row.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  isNotice,
  leavesHint,
  type Message,
  readMessage,
  refOf,
} from "../../../app/pages/shared/reading/message.ts";
import { unreadableWords } from "../../../app/pages/shared/reading/naming.ts";
import type { FileView } from "../../../src/protocol/index.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { linear } from "../../support/linear-time.ts";
import { fileView, filled, fixture, hexOf, messageView, type ViewOptions } from "./fixtures.ts";

/** The message of a view that must read. */
function read(options: ViewOptions): Message {
  const message = readMessage(messageView(options));
  assert.ok(message, "the view reads");
  return message;
}

/** U+FEFF, written by its code so that no tool turns the escape into the invisible character. */
const BOM = String.fromCharCode(0xfeff);

const ROOT = hexOf(5, 32) + hexOf(6, 16);
const sha = (letter: string) => letter.repeat(64);

// MARK: bind content

interface BindCase {
  name: string;
  content: unknown;
  bind: { folder: string; state: string; applied?: boolean } | null;
}

test("every case of the shared bind fixture reads as it says", () => {
  const cases = fixture<BindCase>("content-vectors", "bind-content");
  assert.ok(cases.length >= 15);
  for (const c of cases) {
    const message = read({ row: "control-answer", text: c.content });
    // `applied` is read only as a JSON boolean: any other value is skipped alone.
    assert.equal(message.bind?.folder, c.bind?.folder, c.name);
    assert.equal(message.bind?.state, c.bind?.state, c.name);
    assert.equal(message.bind?.applied, c.bind?.applied, c.name);
    assert.deepEqual(
      message.body,
      { is: "control-answer", markdown: "Bound this channel to `/srv/code/demo`." },
      `${c.name}: the answer's words are read whatever the field says`,
    );
  }
});

// MARK: notice content

interface WhyCase {
  name: string;
  kind: 6 | 7;
  content: unknown;
  why: "removed" | null;
}

test("every case of the shared notice fixture reads the reason a prompt was not run, or skips it", () => {
  const cases = fixture<WhyCase>("content-vectors", "notice-why-content").filter(
    (c) => c.kind === 7,
  );
  assert.ok(cases.length >= 4);
  for (const c of cases) {
    const want = { is: "not-run", ...(c.why && { why: c.why }) };
    assert.deepEqual(read({ row: "not-run", text: c.content }).body, want, c.name);
  }
});

// MARK: message threads

test("the thread is the header's root as hex", () => {
  assert.equal(read({ text: { markdown: "hi" }, thread: [5, 6] }).thread, ROOT);
});

test("a body that names a thread does not place the message", () => {
  assert.equal(
    read({ text: { markdown: "hi", thread: ROOT } }).thread,
    undefined,
    "no header thread: none, whatever the body says",
  );
  assert.equal(
    read({ text: { markdown: "hi" }, thread: null }).thread,
    undefined,
    "a null thread is none",
  );
  const other = hexOf(7, 32) + hexOf(8, 16);
  assert.equal(
    read({ text: { markdown: "hi", thread: other }, thread: [5, 6] }).thread,
    ROOT,
    "the header wins over the body",
  );
});

test("a message whose body does not open still has its thread", () => {
  assert.equal(read({ text: "not json", thread: [5, 6] }).thread, ROOT, "the header is in clear");
});

test("a thread of the wrong shape is none", () => {
  const view = messageView({ text: "{}" });
  assert.equal(
    readMessage({ ...view, thread: { device: filled(5, 32) } })?.thread,
    undefined,
    "no name",
  );
  assert.equal(
    readMessage({ ...view, thread: ROOT })?.thread,
    undefined,
    "a text is not a reference",
  );
});

// MARK: prompt images content

interface ImageCase {
  name: string;
  /** 1 a text, 2 (the default) a prompt. */
  kind?: number;
  content: unknown;
  files?: { name: string; type: string }[];
  order?: string[];
}

/** A prompt (or a text) with `content` and `files` as the body holds them: each file has a blob of its own. */
function prompt(content: unknown, files: [string, string][], row: RowName = "prompt"): Message {
  return read({
    row,
    ...(row === "prompt" && { to: 9 }),
    text: content,
    files: files.map(([name, type], index) => fileView(index + 1, name, type)),
  });
}

test("every case of the shared prompt images fixture gives its order", () => {
  const cases = fixture<ImageCase>("content-vectors", "prompt-images-content");
  assert.ok(cases.length >= 19);
  let reordered = 0;
  for (const c of cases) {
    const files = (c.files ?? []).map((f): [string, string] => [f.name ?? "", f.type ?? ""]);
    const names = files.map(([name]) => name);
    // No order says the files stay as the body holds them.
    const expected = c.order ?? names;
    assert.deepEqual(
      prompt(c.content, files, c.kind === 1 ? "text" : "prompt").files.map((f) => f.name),
      expected,
      c.name,
    );
    if (c.order && expected.join() !== names.join()) reordered++;
  }
  assert.ok(reordered > 0, "the fixture holds a case the reader reorders");
});

test("the files keep their blobs when they are reordered", () => {
  const read = prompt(
    {
      text: "these two",
      images: [
        { sha256: sha("a"), name: "b.png" },
        { sha256: sha("b"), name: "a.png" },
      ],
    },
    [
      ["a.png", "image/png"],
      ["b.png", "image/png"],
      ["notes.txt", "text/plain"],
    ],
  );
  assert.deepEqual(
    read.files.map((f) => f.name),
    ["b.png", "a.png", "notes.txt"],
  );
  assert.deepEqual(
    read.files.map((f) => f.blob),
    [hexOf(2, 32), hexOf(1, 32), hexOf(3, 32)],
  );
});

const second = (name: string, extra: object = {}) => ({ sha256: sha("a"), name, ...extra });

test("a list orders the files by its entries, then the others in body order, for both kinds", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["notes.txt", "text/plain"],
    ["b.png", "image/png"],
    ["c.png", "image/png"],
  ];
  const images = [second("c.png"), second("a.png")];
  for (const [row, content] of [
    ["prompt", { text: "look", images }],
    ["text", { markdown: "look", images }],
  ] as const)
    assert.deepEqual(
      prompt(content, files, row).files.map((f) => f.name),
      ["c.png", "a.png", "notes.txt", "b.png"],
      row,
    );
});

test("a list does not read the text, and a repeated digest is valid", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const images = [second("b.png"), second("a.png")];
  for (const text of ["", "[Image 1]"])
    assert.deepEqual(
      prompt({ text, images }, files).files.map((f) => f.name),
      ["b.png", "a.png"],
      String(text),
    );
});

test("a list that breaks a rule keeps the body order", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const order = (images: unknown[]) =>
    prompt({ text: "x", images }, files).files.map((f) => f.name);
  assert.deepEqual(
    order([second("b.png", { sha256: "ab" })]),
    ["a.png", "b.png"],
    "a short digest",
  );
  assert.deepEqual(order([second("b.png"), 7]), ["a.png", "b.png"], "an entry that is no object");
  assert.deepEqual(order([{ sha256: sha("a") }]), ["a.png", "b.png"], "an entry with no name");
  assert.deepEqual(order([second("b.png", { name: 7 })]), ["a.png", "b.png"], "a name no string");
  assert.deepEqual(order([second("b.png"), second("b.png")]), ["a.png", "b.png"], "a name twice");
  assert.deepEqual(order([second("gone.png")]), ["a.png", "b.png"], "a name that is no file");
  assert.deepEqual(order([second("b.png")]), ["b.png", "a.png"], "the list alone is valid");
});

test("two files of one name are ambiguous and keep today's order", () => {
  const read = prompt({ text: "x", images: [second("a.png")] }, [
    ["b.png", "image/png"],
    ["a.png", "image/png"],
    ["a.png", "image/png"],
  ]);
  assert.deepEqual(
    read.files.map((f) => f.name),
    ["b.png", "a.png", "a.png"],
  );
});

test("an empty list and an absent one change nothing", () => {
  for (const content of [{ text: "x", images: [] }, { text: "x" }])
    assert.deepEqual(
      prompt(content, [
        ["b.png", "image/png"],
        ["a.png", "image/png"],
      ]).files.map((f) => f.name),
      ["b.png", "a.png"],
    );
});

test("files each named by an entry are placed in a time that grows with their number, not with its square", () => {
  // A blob of its own for each file: the first four bytes count them.
  const blobOf = (n: number): Uint8Array => {
    const blob = filled(n % 251, 32);
    new DataView(blob.buffer).setUint32(0, n);
    return blob;
  };
  const view = (count: number) => {
    const files = Array.from({ length: count }, (_, n) => ({
      blob: blobOf(n),
      size: 1,
      type: "image/png",
      name: `${n}.png`,
    }));
    // Named from the last file to the first, so that the order of the files is not the order of the entries.
    const images = Array.from({ length: count }, (_, n) => ({
      sha256: sha("a"),
      name: `${count - 1 - n}.png`,
    }));
    const text = { text: "x".repeat(count), images };
    return messageView({ row: "prompt", to: 9, text, files });
  };
  // Twice what a 1 MiB frame holds: with a search of the files for each entry, 10,000 cost 0.6 s and 40,000 cost 9.5 s (2026-12-07),
  // where the check cannot tell them apart at half the size.
  const message = linear(view, readMessage, 10_000);
  assert.equal(message?.files[0]?.name, "9999.png");
  assert.equal(message?.files[9999]?.name, "0.png");
});

test("a file that is no image is not placed", () => {
  const read = prompt({ text: "x", images: [second("b.txt")] }, [
    ["a.png", "image/png"],
    ["b.txt", "text/plain"],
  ]);
  assert.deepEqual(
    read.files.map((f) => f.name),
    ["a.png", "b.txt"],
  );
});

// MARK: what a work's end says

test("a usage whose numbers no drawing could turn into an integer is not read", () => {
  const cases: unknown[] = [
    { at: 1, cost: true },
    { at: true, cost: 1 },
    { at: 1, cost: 1e300 },
    { at: 1, cost: -0.5 },
    { at: 1 },
    { at: 1, cost: null },
  ];
  const done = (usage: unknown) => {
    const { body } = read({ row: "work-done", text: { duration: "5s", usage } });
    assert.ok(body.is === "work-done");
    return body;
  };
  for (const [index, usage] of cases.entries())
    assert.equal(done(usage).usage, undefined, `case ${index}`);
  assert.ok(Object.is(done({ at: 1, cost: -0 }).usage?.cost, 0), "-0 reads as 0");
});

// MARK: the door's own cases

test("a view that is not a message, or lacks a header field, is no message", () => {
  const view = messageView({ text: { markdown: "x" } });
  assert.ok(readMessage(view));
  for (const bad of [
    null,
    undefined,
    "x",
    7,
    [],
    {},
    { ...view, do: "deletion" },
    { ...view, position: undefined },
    { ...view, position: 1.5 },
    { ...view, position: Number.NaN },
    { ...view, position: Number.POSITIVE_INFINITY },
    { ...view, position: "1" },
    { ...view, channel: filled(1, 31) },
    { ...view, channel: hexOf(1, 32) },
    { ...view, sender: undefined },
    { ...view, name: filled(1, 32) },
    { ...view, time: undefined },
    { ...view, time: Number.NaN },
    { ...view, type: "1" },
    { ...view, type: 1.5 },
    { ...view, type: undefined },
    { ...view, topic: undefined },
    { ...view, type: 3, topic: 200 },
  ])
    assert.equal(
      readMessage(bad),
      undefined,
      JSON.stringify(bad, (_, v) => (v instanceof Uint8Array ? "bytes" : v)),
    );
});

test("an absent, undefined or null optional field reads as absent", () => {
  const view = messageView({ text: { markdown: "x" } });
  const nulls = { ...view, to: null, re: null, thread: null, files: null, text: null };
  const message = readMessage(nulls);
  assert.ok(message);
  assert.equal(message.to, undefined);
  assert.equal(message.re, undefined);
  assert.equal(message.thread, undefined);
  assert.deepEqual(message.files, []);
  assert.deepEqual(message.body, { is: "unreadable" });
  assert.equal(message.opened, false);
  assert.ok(
    readMessage({
      ...view,
      to: undefined,
      re: undefined,
      thread: undefined,
      files: undefined,
      text: undefined,
    }),
  );
});

test("the header is read into hex, a key and times in milliseconds", () => {
  const message = read({
    text: { markdown: "x" },
    position: 7,
    to: 9,
    re: [5, 6],
    time: 1_700_000_123_456,
  });
  assert.equal(message.item, "message");
  assert.equal(message.position, 7);
  assert.equal(message.channel, hexOf(1, 32));
  assert.equal(message.sender, hexOf(3, 32));
  assert.equal(message.name, hexOf(4, 16));
  assert.equal(message.key, hexOf(3, 32) + hexOf(4, 16));
  assert.deepEqual(refOf(message), { device: hexOf(3, 32), name: hexOf(4, 16) });
  assert.equal(refKey(refOf(message)), message.key);
  assert.equal(message.to, hexOf(9, 32));
  assert.deepEqual(message.re, { device: hexOf(5, 32), name: hexOf(6, 16) });
  assert.equal(message.time, 1_700_000_123_456);
  assert.deepEqual([message.type, message.topic, message.row], [1, 0, "prompt"]);
  assert.equal(message.opened, true);
});

test("a file that does not read is left out and the good ones stay", () => {
  const good = fileView(1, "a.txt", "text/plain", 5);
  const files = [
    good,
    { ...fileView(2, "b"), size: Number.NaN },
    { ...fileView(3, "c"), size: -1 },
    { ...fileView(4, "d"), size: 1.5 },
    { ...fileView(5, "e"), blob: filled(5, 31) },
    { ...fileView(6, "f"), type: 7 },
    { ...fileView(7, "g"), name: undefined },
    "x",
    null,
  ] as unknown as FileView[];
  assert.deepEqual(read({ text: { markdown: "x" }, files }).files, [
    { blob: hexOf(1, 32), size: 5, type: "text/plain", name: "a.txt" },
  ]);
  const view = messageView({ text: { markdown: "x" } });
  assert.deepEqual(readMessage({ ...view, files: "no" })?.files, []);
});

test("the body is read once by its row", () => {
  const body = (row: RowName, text: unknown, options: Partial<ViewOptions> = {}) =>
    read({ row, text, ...options }).body;
  assert.deepEqual(body("text", { markdown: "hi", say: "notice" }), {
    is: "text",
    markdown: "hi",
    say: "notice",
  });
  assert.deepEqual(body("text", { markdown: "hi" }), { is: "text", markdown: "hi" });
  assert.deepEqual(body("text", { say: "tell" }), { is: "unreadable" }, "a text with no markdown");
  assert.deepEqual(body("text", { markdown: 3 }), { is: "unreadable" });
  assert.deepEqual(body("text", { markdown: "", say: "file", title: "a.txt" }), {
    is: "file",
    title: "a.txt",
  });
  assert.deepEqual(body("prompt", { text: "go" }, { to: 9 }), { is: "prompt", text: "go" });
  assert.deepEqual(body("prompt", { markdown: "go" }, { to: 9 }), { is: "unreadable" });
  assert.deepEqual(body("started", {}), { is: "started" });
  assert.deepEqual(body("ended", {}), { is: "ended" });
  assert.deepEqual(body("ended", { ended: "removed" }), { is: "ended", ended: "removed" });
  assert.deepEqual(body("piece", { at: 0, markdown: "p" }), {
    is: "piece",
    at: 0,
    markdown: "p",
  });
  assert.deepEqual(body("closing", { texts: ["a"], cut: true }), {
    is: "closing",
    texts: ["a"],
    cut: true,
  });
  assert.deepEqual(body("closing", {}), { is: "unreadable" });
  const title = "Run?";
  const request = { at: 0, title, request: { type: "shell", command: "ls", folder: "." } };
  assert.deepEqual(body("request", request), {
    is: "request",
    at: 0,
    title,
    type: "shell",
    json: JSON.stringify(request),
  });
  assert.deepEqual(body("request", { at: 0, title: "x" }), {
    is: "request",
    at: 0,
    title: "x",
    json: JSON.stringify({ at: 0, title: "x" }),
  });
  assert.deepEqual(body("request", { at: 0, title: 1 }), { is: "unreadable" });
  const answer = { answer: { type: "permission", allow: true } };
  assert.deepEqual(body("decision", answer, { to: 9 }), {
    is: "decision",
    type: "permission",
    json: JSON.stringify(answer),
  });
  assert.deepEqual(body("decision", { answer: "no" }, { to: 9 }), { is: "unreadable" });
  assert.deepEqual(body("outcome", { withdrawn: true }), {
    is: "outcome",
    withdrawn: true,
    answered: false,
  });
  assert.deepEqual(body("outcome", { answered: true, markdown: "m" }), {
    is: "outcome",
    withdrawn: false,
    answered: true,
    markdown: "m",
  });
  assert.deepEqual(
    body("outcome", { withdrawn: 1 }),
    { is: "outcome", withdrawn: false, answered: false },
    "a boolean is a JSON boolean",
  );
  assert.deepEqual(body("change", { withdrawn: true }), { is: "change", withdrawn: true });
});

test("a line's kind is one of the known words, and a denial is the flag alone", () => {
  const fields = (extra: object) => {
    const text = { at: 0, title: "x", status: "complete", ...extra };
    const body = read({ row: "line", text }).body;
    assert.ok(body.is === "line");
    return body.fields;
  };
  for (const kind of ["shell", "read", "write", "skill", "agent", "message"])
    assert.equal(fields({ kind }).kind, kind);
  for (const kind of ["other", "Shell", "", 1, null, ["shell"]])
    assert.equal("kind" in fields({ kind }), false, JSON.stringify(kind));
  assert.equal(fields({ denied: true }).denied, true);
  for (const denied of [false, "true", 1, null])
    assert.equal("denied" in fields({ denied }), false, JSON.stringify(denied));
  assert.equal(fields({ step: true }).step, true);
  assert.equal(fields({ background: true }).background, true);
  for (const background of [false, "true", 1, null])
    assert.equal("background" in fields({ background }), false, JSON.stringify(background));
  for (const step of [false, "true", 1, null])
    assert.equal("step" in fields({ step }), false, JSON.stringify(step));
});

test("a line's detail is read leniently: what a call was given and what it said, else nothing", () => {
  const fields = (detail: unknown) => {
    const text = { at: 0, title: "x", status: "complete", detail };
    const body = read({ row: "line", text }).body;
    assert.ok(body.is === "line");
    return body.fields;
  };
  assert.deepEqual(fields({ input: "ls -la", output: "a\nb" }).detail, {
    input: "ls -la",
    output: "a\nb",
  });
  assert.deepEqual(fields({ input: "words", prose: true }).detail, {
    input: "words",
    prose: true,
  });
  assert.deepEqual(fields({ output: "o" }).detail, { output: "o" });
  // A wrong shape is left out, and what is left of it stands.
  assert.deepEqual(fields({ input: 3, output: "o", prose: "yes" }).detail, { output: "o" });
  assert.deepEqual(fields({ input: "i", output: ["o"], prose: 1 }).detail, { input: "i" });
  for (const none of [
    undefined,
    null,
    "ls",
    3,
    [],
    ["a"],
    {},
    { input: "" },
    { output: "" },
    { prose: true },
    { input: null, output: null },
    { input: "\n", output: "\r\n\n" },
  ])
    assert.equal("detail" in fields(none), false, JSON.stringify(none));
});

test("a line is a task with a title and a status, and its optional fields read by shape", () => {
  const task = (fields: object) => read({ row: "line", text: { at: 0, ...fields } }).body;
  assert.deepEqual(task({ title: "Edit", status: "pending" }), {
    is: "line",
    at: 0,
    fields: { title: "Edit", status: "pending", task: false, message: false, calls: 0 },
  });
  assert.deepEqual(task({ status: "pending" }), { is: "unreadable" });
  assert.deepEqual(task({ title: "x", status: "done" }), { is: "unreadable" });
  assert.deepEqual(read({ row: "line", text: '"x"' }).body, { is: "unreadable" });
  const full = task({
    title: "Run",
    status: "in_progress",
    details: "d",
    output: "o",
    task: true,
    message: true,
    calls: 3.9,
    agent: "a",
    agentType: "implementer",
    model: "Sonnet 5.5",
    effort: "high",
    path: "p",
    startedAt: 1_700_000_000_000,
    fold: ["One call", "{n} calls"],
    preview: { title: "t", summary: "s", body: "a\nb", language: "diff", plain: true },
  });
  assert.deepEqual(full, {
    is: "line",
    at: 0,
    fields: {
      title: "Run",
      status: "in_progress",
      details: "d",
      output: "o",
      task: true,
      message: true,
      calls: 3,
      agent: "a",
      agentType: "implementer",
      model: "Sonnet 5.5",
      effort: "high",
      path: "p",
      startedAt: 1_700_000_000_000,
      fold: { one: "One call", many: "{n} calls" },
      preview: {
        title: "t",
        summary: "s",
        body: "a\nb",
        language: "diff",
        plain: true,
        record: false,
        rows: ["a\nb"],
      },
    },
  });
  const odd = task({
    title: "x",
    status: "complete",
    fold: ["one"],
    preview: { title: "t" },
    calls: "5",
    task: 1,
    startedAt: "now",
    agentType: 3,
    model: ["Sonnet"],
    effort: null,
  });
  assert.deepEqual(odd, {
    is: "line",
    at: 0,
    fields: { title: "x", status: "complete", task: false, message: false, calls: 0 },
  });
  const change = { title: "x", status: "error" };
  assert.deepEqual(read({ row: "line-change", text: change }).body, { is: "line-change", change });
});

test("a line's hook failures read by shape: well-formed ones only, at most six, none when there is none", () => {
  const task = (hookFailures: unknown) =>
    (
      read({ row: "line", text: { at: 0, title: "x", status: "error", hookFailures } }).body as {
        fields: { hookFailures?: unknown };
      }
    ).fields.hookFailures;
  const one = { title: "PreToolUse:Bash hook failed", line: "boom", text: "all of it", count: 2 };
  assert.deepEqual(task([one]), [one]);
  // Unknown keys stay out; a malformed entry is dropped, the rest kept.
  assert.deepEqual(
    task([
      { ...one, extra: 1 },
      { ...one, count: 0 },
      { ...one, count: 1.5 },
      { ...one, count: "2" },
      { ...one, line: 3 },
      { title: "t" },
      null,
      "x",
    ]),
    [one],
  );
  // A row that only counts the failures left out has no text.
  const more = { title: "+2 more hook failures", line: "", text: "", count: 2 };
  assert.deepEqual(task([more]), [more]);
  assert.equal(task(Array.from({ length: 9 }, () => one)) instanceof Array, true);
  assert.equal((task(Array.from({ length: 9 }, () => one)) as unknown[]).length, 6);
  assert.equal(task([]), undefined);
  assert.equal(task("x"), undefined);
  assert.equal(task([{ title: "t" }]), undefined);
});

test("a call's body is cut into rows of 200 lines, a record in one", () => {
  const lines = Array.from({ length: 450 }, (_, i) => `l${i}`);
  const preview = (extra: object) => {
    const shown = { title: "t", summary: "s", body: lines.join("\n"), ...extra };
    const text = { at: 0, title: "x", status: "complete", preview: shown };
    const body = read({ row: "line", text }).body;
    return body.is === "line" ? body.fields.preview : undefined;
  };
  const rows = preview({})?.rows;
  assert.deepEqual(
    rows?.map((r) => r.split("\n").length),
    [200, 200, 50],
  );
  assert.equal(rows?.join("\n"), lines.join("\n"));
  assert.equal(preview({ record: true })?.rows.length, 1);
  assert.deepEqual(preview({ body: "" })?.rows, []);
  assert.deepEqual(preview({ body: "a\r\nb" })?.rows, ["a\r\nb"], "a line end is \\n alone");
});

test("an older bot's state with an advisor reads in the app as the codec reads it: the advisor ignored", () => {
  const cases = fixture<{ name: string; op: string; text: string; output: string }>(
    "vectors",
    "bot-state",
  ).filter((c) => c.op === "state-read" && /advisor/.test(c.name));
  assert.equal(cases.length, 3, "the vectors name the advisor");
  for (const c of cases) {
    const state = read({ row: "channel", text: c.text }).channelState;
    assert.deepEqual(state?.defaults, JSON.parse(c.output).defaults, c.name);
  }
});

test("a channel's state is read as the codec reads it, and a byte order mark refuses it", () => {
  const state = {
    folder: "/srv/demo",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "plan" },
    working: [],
  };
  const ok = read({ row: "channel", text: state }).channelState;
  assert.deepEqual(ok, {
    bind: { folder: "/srv/demo", state: "usable" },
    defaults: { model: "opus", effort: "high", mode: "plan" },
    working: new Set(),
    steps: new Map(),
    unbound: false,
    github: false,
    repository: false,
  });
  const roots = [
    { sender: "a".repeat(64), name: "b".repeat(32) },
    { sender: "c".repeat(64), name: "d".repeat(32) },
  ];
  assert.deepEqual(
    read({ row: "channel", text: { ...state, working: roots } }).channelState?.working,
    new Set(["a".repeat(64) + "b".repeat(32), "c".repeat(64) + "d".repeat(32)]),
    "each root as the key of its thread",
  );
  assert.deepEqual(
    read({ row: "channel", text: { ...state, steps: [{ ...roots[0], path: "/srv/a.ts", at: 7 }] } })
      .channelState?.steps,
    new Map([["a".repeat(64) + "b".repeat(32), { path: "/srv/a.ts", at: 7 }]]),
    "each step under the key of its thread",
  );
  assert.equal(
    read({ row: "channel", text: { ...state, unbound: true, github: true } }).channelState?.unbound,
    true,
  );
  assert.equal(
    read({ row: "channel", text: { ...state, github: true } }).channelState?.github,
    true,
  );
  assert.equal(
    read({ row: "channel", text: { ...state, repository: true } }).channelState?.repository,
    true,
  );
  const bad: Record<string, unknown> = {
    "no folder": { ...state, folder: undefined },
    "an empty folder": { ...state, folder: "" },
    "a folder with a control": { ...state, folder: "a\u0001b" },
    "a folder of 1025 code points": { ...state, folder: "x".repeat(1025) },
    "an unknown state": { ...state, state: "locked" },
    "no defaults": { ...state, defaults: undefined },
    "a mode that is none": { ...state, defaults: { ...state.defaults, mode: "auto" } },
    "a model with an invisible code point": {
      ...state,
      defaults: { ...state.defaults, model: "a​b" },
    },
    "an effort of 33": { ...state, defaults: { ...state.defaults, effort: "x".repeat(33) } },
    "working that is no list": { ...state, working: {} },
    "no working": { ...state, working: undefined },
    "65 roots": {
      ...state,
      working: Array.from({ length: 65 }, () => ({ sender: "a".repeat(64), name: "b".repeat(32) })),
    },
    "a root in upper case": {
      ...state,
      working: [{ sender: "A".repeat(64), name: "b".repeat(32) }],
    },
    "a root that is short": {
      ...state,
      working: [{ sender: "a".repeat(64), name: "b".repeat(31) }],
    },
    "unbound that is null": { ...state, unbound: null },
    "unbound that is 1": { ...state, unbound: 1 },
    "github that is a text": { ...state, github: "true" },
    "repository that is 1": { ...state, repository: 1 },
  };
  for (const [name, content] of Object.entries(bad)) {
    const message = read({ row: "channel", text: content });
    assert.equal(message.channelState, undefined, name);
    assert.deepEqual(message.row, "channel", `${name}: the message is read, its state is not`);
  }
  assert.equal(
    read({
      row: "channel",
      text: {
        ...state,
        working: Array.from({ length: 64 }, () => ({
          sender: "a".repeat(64),
          name: "b".repeat(32),
        })),
      },
    }).channelState?.bind.state,
    "usable",
  );
  const withMark = read({ row: "channel", text: `${BOM}${JSON.stringify(state)}` });
  assert.equal(
    withMark.channelState,
    undefined,
    "the codec's JSON.parse refuses a byte order mark",
  );
  assert.equal(
    read({ text: { ...state, markdown: "x" } }).channelState,
    undefined,
    "only a channel's state",
  );
});

test("the defaults of a bot's answer are read as its state's: a model past 128 characters or a hidden one leaves them unread", () => {
  const content = {
    markdown: "Bound this channel to `/srv/demo`.",
    bind: { folder: "/srv/demo", state: "usable", applied: true },
    defaults: { model: "x".repeat(128), effort: "e".repeat(32), mode: "plan" },
  };
  const answer = (text: object) => read({ row: "control-answer", text });
  assert.deepEqual(answer(content).defaults, content.defaults, "at the limits");
  for (const [name, defaults] of Object.entries({
    "a model of 129": { ...content.defaults, model: "x".repeat(129) },
    "an effort of 33": { ...content.defaults, effort: "e".repeat(33) },
    "a model with an invisible code point": { ...content.defaults, model: "a\u200bb" },
  })) {
    const message = answer({ ...content, defaults });
    assert.equal(message.defaults, undefined, name);
    // The rest of the answer is read as before: the bot's words and the folder.
    assert.equal(message.bind?.folder, "/srv/demo", name);
    assert.equal(message.body.is, "control-answer", name);
  }
});

test("a channel's state is read whatever an unknown key holds, as the codec reads it, though its body nests past 512 levels", () => {
  const state = {
    folder: "/srv/demo",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "normal" },
    working: [],
  };
  const nested = (body: object, levels: number) =>
    `${JSON.stringify(body).slice(0, -1)},"later":${"[".repeat(levels)}0${"]".repeat(levels)}}`;
  const message = read({ row: "channel", text: nested(state, 600) });
  assert.equal(message.channelState?.bind.folder, "/srv/demo");
  assert.equal(message.opened, true);
  assert.deepEqual(message.body, { is: "other" });
  // A state that does not read stays as any body so nested: it did not open.
  const unread = read({ row: "channel", text: nested({ ...state, folder: "" }, 600) });
  assert.equal(unread.channelState, undefined);
  assert.equal(unread.opened, false);
  assert.deepEqual(unread.body, { is: "unreadable" });
  // A hostile depth is read or refused, never thrown at.
  assert.doesNotThrow(() => read({ row: "channel", text: nested(state, 100_000) }));
  assert.equal(read({ row: "channel", text: nested(state, 100_000) }).opened, true);
  assert.equal(read({ row: "channel", text: nested(state, 1_000_000) }).row, "channel");
  // A body of another row so nested: its known keys are read all the same.
  assert.equal(read({ text: nested({ markdown: "x" }, 600) }).opened, true);
});

test("a body with a byte order mark opened and does not read, as the table's reader takes it", () => {
  const message = read({ text: `${BOM}${JSON.stringify({ markdown: "hi" })}` });
  assert.deepEqual(message.body, { is: "unreadable" });
  assert.equal(message.opened, true);
});

test("a content that is no JSON object does not open", () => {
  for (const text of ["", "x", "[]", "7", "null", '"s"', "{", '{"a":', `[${"[".repeat(100_000)}`]) {
    const message = read({ text });
    assert.equal(message.opened, false, text.slice(0, 10));
    assert.deepEqual(message.body, { is: "unreadable" });
    assert.equal(message.bind, undefined);
    assert.deepEqual(message.files, []);
  }
});

test("the other fields of a control, its answer and a closing message are read by row", () => {
  const settings = { model: "opus", effort: "high", mode: "plan", bypass: true };
  const text = {
    markdown: "x",
    defaults: { model: "opus", effort: "high", mode: "plan" },
    settings,
    modified: 1_700_000_000_000,
    session: false,
  };
  const answer = read({ row: "control-answer", text });
  assert.deepEqual(answer.defaults, { model: "opus", effort: "high", mode: "plan" });
  assert.deepEqual(answer.settings, {
    choice: { model: "opus", effort: "high", mode: "plan" },
    bypass: true,
  });
  assert.equal(answer.modified, 1_700_000_000_000);
  assert.equal(answer.noSession, true);
  const about = { channel: hexOf(1, 32) };
  const panel = read({ row: "control", to: 9, text: { panel: "files", about } });
  assert.equal(panel.panelChannel, hexOf(1, 32));
  assert.deepEqual(panel.body, { is: "control", panel: "files" });
  const closing = read({ row: "closing", text: { texts: ["a"], session: false } });
  assert.equal(closing.noSession, true);
  assert.equal(read({ text: { markdown: "a", session: false } }).noSession, false, "not a text");
});

test("a notice, and what leaves a thread's hint", () => {
  assert.equal(isNotice(read({ text: { markdown: "Stopped.", say: "notice" } })), true);
  assert.equal(isNotice(read({ text: { markdown: "Stopped." } })), false);
  assert.equal(isNotice(read({ row: "prompt", to: 9, text: { text: "x" } })), false);
  assert.equal(leavesHint(read({ row: "work-done", text: { duration: "5s" } })), true);
  assert.equal(leavesHint(read({ text: { markdown: "x" } })), false);
});

test("the ids of a view's bytes are the hex of the bytes, as `fromHex` reads them back", () => {
  const message = read({ text: { markdown: "x" }, sender: 0xfe });
  assert.deepEqual(fromHex(message.sender), filled(0xfe, 32));
});

// An unknown key is skipped however deep it nests (messages design 8), and no depth is thrown at.
const deep = (lists: number) => `{"markdown":"hi","k":${"[".repeat(lists)}0${"]".repeat(lists)}}`;

test("a body whose unknown key nests deep reads as its known keys say, and never throws", () => {
  for (const lists of [511, 513, 100_000, 1_000_000]) {
    const message = read({ text: deep(lists), thread: [5, 6] });
    assert.deepEqual(message.body, { is: "text", markdown: "hi" }, `${lists}`);
    assert.equal(message.thread, ROOT);
  }
});

test("a line's run is an opaque string of 1 to 256 characters, kept as the agent's view sends it back", () => {
  const fields = (run: unknown) => {
    const body = read({ row: "line", text: { at: 0, title: "x", status: "complete", run } }).body;
    assert.ok(body.is === "line");
    return body.fields;
  };
  for (const run of ["a/b", "r".repeat(256)]) assert.equal(fields(run).run, run);
  for (const run of ["", "r".repeat(257), 1, null, ["a"], undefined])
    assert.equal("run" in fields(run), false, JSON.stringify(run));
});

test("messages rules 2 and 4: a message this version does not know asks for a newer one, and an information item of it says nothing", () => {
  const body = (options: ViewOptions, header: object = {}) =>
    readMessage({ ...messageView(options), ...header })?.body;
  const newer = { is: "unreadable", newer: true };
  const text = { text: { markdown: "x" } } as const;
  assert.deepEqual(body(text, { topic: 99 }), newer, "a message of an unknown topic");
  assert.deepEqual(body(text, { type: 7 }), newer, "an unknown type");
  assert.deepEqual(body({ row: "request", text: {} }, { topic: 99 }), newer, "an approval's");
  const needed = { markdown: "x", needed: ["later"] };
  assert.deepEqual(body({ text: needed }), newer, "a needed field it does not know");
  const later = { needed: ["later"] };
  assert.equal(
    body({ row: "work-done", text: later }),
    undefined,
    "an information item says nothing",
  );
  // A start is kept, unread: its header names the prompt it answers (design 6).
  assert.deepEqual(body({ row: "started", text: later }), { is: "unreadable" });
  // One that closes still ends what its header names, and asks for nothing.
  assert.deepEqual(body({ row: "ended", text: later }), { is: "unreadable" });
  // What does not open, or does not read, is not a matter of versions.
  assert.deepEqual(body({}), { is: "unreadable" });
  assert.deepEqual(body({ text: "no JSON" }), { is: "unreadable" });
  assert.equal(unreadableWords(1, true), "This message needs a newer Pardner.");
  assert.equal(unreadableWords(3, true), "3 messages need a newer Pardner.");
  assert.equal(unreadableWords(1), "This message cannot be read on this device.");
});
