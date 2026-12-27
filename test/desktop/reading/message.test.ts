/**
 * A link's view read into a `Message` (and the door's own cases): the shared fixtures, the thread of the header, the body by kind.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  changesSettings,
  hidesAnswer,
  isControlWord,
  isNotice,
  leavesHint,
  type Message,
  readMessage,
  refOf,
} from "../../../app/pages/shared/reading/message.ts";
import type { FileView } from "../../../src/protocol/index.ts";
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
    const message = read({ kind: 1, text: c.content });
    // `applied` is read only as a JSON boolean: any other value is skipped alone.
    assert.equal(message.bind?.folder, c.bind?.folder, c.name);
    assert.equal(message.bind?.state, c.bind?.state, c.name);
    assert.equal(message.bind?.applied, c.bind?.applied, c.name);
    assert.deepEqual(
      message.body,
      { is: "text", markdown: "Bound this channel to `/srv/code/demo`.", say: "notice" },
      `${c.name}: the text is drawn whatever the field says`,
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

test("every case of the shared notice fixture reads the reason or skips it, and draws the notice either way", () => {
  const cases = fixture<WhyCase>("content-vectors", "notice-why-content");
  assert.ok(cases.length >= 8);
  for (const c of cases) {
    assert.deepEqual(
      read({ kind: c.kind, text: c.content }).body,
      { is: c.kind === 6 ? "cut" : "not-read", ...(c.why && { why: c.why }) },
      c.name,
    );
  }
});

// MARK: control content

test("every case of the shared control fixture reads as it says", () => {
  const cases = fixture<{ name: string; content: unknown; inThread?: boolean; control: boolean }>(
    "content-vectors",
    "control-content",
  );
  assert.ok(cases.length >= 10);
  for (const c of cases) {
    const message = read({
      kind: 2,
      text: c.content,
      // The header names a thread, which the body no longer does.
      thread: c.inThread === true ? [5, 6] : null,
    });
    assert.equal(message.control, c.control, c.name);
  }
});

test("a control flag on a kind that is no prompt marks nothing", () => {
  assert.equal(
    read({ kind: 1, text: { control: true, text: "/stop", markdown: "x" } }).control,
    false,
  );
});

test("the words of the controls, and what each one hides and changes", () => {
  for (const word of [
    "/stop",
    "/bypass on",
    "/bypass off",
    "/plan on",
    "/plan off",
    "/bind /srv/x",
    "/model a",
    "/effort b",
    "/advisor opus",
    "/advisor off",
  ])
    assert.equal(isControlWord(word), true, word);
  for (const word of [
    "/bind",
    "/bind ",
    "/bind   ",
    "/bind  ",
    "/model",
    "/model  ",
    "/effort a b",
    "/advisor",
    "/advisor ",
    "/advisor a b",
    "/stop ",
    "stop",
    "",
    "/Model a",
  ])
    assert.equal(isControlWord(word), false, JSON.stringify(word));
  assert.equal(
    isControlWord("/bind  a path with  blanks "),
    true,
    "a path is everything after the first space",
  );
  assert.equal(hidesAnswer("/stop"), true);
  assert.equal(hidesAnswer("/plan on"), false);
  assert.equal(changesSettings("/stop"), false);
  assert.equal(changesSettings("/bind /srv/x"), false);
  assert.equal(changesSettings("/model opus"), true);
  assert.equal(changesSettings("/advisor off"), true);
});

// MARK: message threads

test("the thread is the header's root as hex", () => {
  assert.equal(read({ kind: 1, text: { markdown: "hi" }, thread: [5, 6] }).thread, ROOT);
});

test("a body that names a thread does not place the message", () => {
  assert.equal(
    read({ kind: 1, text: { markdown: "hi", thread: ROOT } }).thread,
    undefined,
    "no header thread: none, whatever the body says",
  );
  assert.equal(
    read({ kind: 1, text: { markdown: "hi" }, thread: null }).thread,
    undefined,
    "a null thread is none",
  );
  const other = hexOf(7, 32) + hexOf(8, 16);
  assert.equal(
    read({ kind: 1, text: { markdown: "hi", thread: other }, thread: [5, 6] }).thread,
    ROOT,
    "the header wins over the body",
  );
});

test("a message whose body does not open still has its thread", () => {
  assert.equal(
    read({ kind: 1, text: "not json", thread: [5, 6] }).thread,
    ROOT,
    "the header is in clear",
  );
});

test("a thread of the wrong shape is none", () => {
  const view = messageView({ kind: 1, text: "{}" });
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

test("a bare model is a control at the top and the agent's own word in a thread", () => {
  const text = { text: "/model", control: true };
  assert.equal(read({ kind: 2, text }).control, true, "at the top of a channel");
  assert.equal(
    read({ kind: 2, text, thread: [5, 6] }).control,
    false,
    "in a thread, by the header",
  );
});

// MARK: prompt images content

interface ImageCase {
  name: string;
  kind?: number;
  content: unknown;
  files?: { name: string; type: string }[];
  order?: string[];
}

/** A kind 2 message with `content` and `files` as the body holds them: each file has a blob of its own. */
function prompt(content: unknown, files: [string, string][], kind = 2): Message {
  return read({
    kind,
    text: content,
    files: files.map(([name, type], index) => fileView(index + 1, name, type)),
  });
}

test("every case of the shared prompt images fixture gives its order", () => {
  const cases = fixture<ImageCase>("content-vectors", "prompt-images-content");
  assert.ok(cases.length >= 25);
  let reordered = 0;
  for (const c of cases) {
    const files = (c.files ?? []).map((f): [string, string] => [f.name ?? "", f.type ?? ""]);
    const names = files.map(([name]) => name);
    // No order says the files stay as the body holds them.
    const expected = c.order ?? names;
    assert.deepEqual(
      prompt(c.content, files, c.kind).files.map((f) => f.name),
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
      text: "[Image 1][Image 2]",
      images: [
        { at: 9, sha256: sha("a"), name: "b.png" },
        { at: 18, sha256: sha("b"), name: "a.png" },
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

test("a first form list has a text to be read against: a kind 1 has none and keeps its order", () => {
  const content = { markdown: "[Image 1]", images: [{ at: 9, sha256: sha("a"), name: "b.png" }] };
  const read = prompt(
    content,
    [
      ["a.png", "image/png"],
      ["b.png", "image/png"],
    ],
    1,
  );
  assert.deepEqual(
    read.files.map((f) => f.name),
    ["a.png", "b.png"],
  );
});

const second = (name: string, extra: object = {}) => ({ sha256: sha("a"), name, ...extra });

test("a list with no at orders the files by its entries, then the others in body order, for both kinds", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["notes.txt", "text/plain"],
    ["b.png", "image/png"],
    ["c.png", "image/png"],
  ];
  const images = [second("c.png"), second("a.png")];
  for (const [kind, content] of [
    [2, { text: "look", images }],
    [1, { markdown: "look", images }],
  ] as const)
    assert.deepEqual(
      prompt(content, files, kind).files.map((f) => f.name),
      ["c.png", "a.png", "notes.txt", "b.png"],
      `kind ${kind}`,
    );
});

test("a list with no at does not read the text, and a repeated digest is valid", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const images = [second("b.png"), second("a.png")];
  for (const text of [undefined, "", 7, "[Image 1]"])
    assert.deepEqual(
      prompt({ text, images }, files).files.map((f) => f.name),
      ["b.png", "a.png"],
      String(text),
    );
});

test("a list that mixes the forms, or breaks one, keeps the body order", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const order = (images: unknown[], kind = 2) =>
    prompt(
      kind === 2 ? { text: "[Image 1][Image 2]", images } : { markdown: "x", images },
      files,
      kind,
    ).files.map((f) => f.name);
  const first = { at: 9, sha256: sha("a"), name: "b.png" };
  assert.deepEqual(order([first, second("a.png")]), ["a.png", "b.png"], "an at, then none");
  assert.deepEqual(
    order([second("b.png"), { ...first, name: "a.png" }]),
    ["a.png", "b.png"],
    "none, then an at",
  );
  assert.deepEqual(
    order([second("b.png", { at: null })]),
    ["a.png", "b.png"],
    "an at that is null",
  );
  assert.deepEqual(
    order([second("b.png", { sha256: "ab" })]),
    ["a.png", "b.png"],
    "a short digest",
  );
  assert.deepEqual(order([second("b.png"), 7]), ["a.png", "b.png"], "an entry that is no object");
  assert.deepEqual(order([{ sha256: sha("a") }]), ["a.png", "b.png"], "an entry with no name");
  assert.deepEqual(order([second("b.png"), second("b.png")]), ["a.png", "b.png"], "a name twice");
  assert.deepEqual(order([second("gone.png")]), ["a.png", "b.png"], "a name that is no file");
  assert.deepEqual(order([second("b.png")]), ["b.png", "a.png"], "the list alone is valid");
  assert.deepEqual(
    order([second("b.png"), { ...first, name: "a.png" }], 1),
    ["a.png", "b.png"],
    "kind 1, mixed",
  );
});

test("two files of one name are ambiguous and keep today's order", () => {
  const read = prompt({ text: "[Image 1]", images: [{ at: 9, sha256: sha("a"), name: "a.png" }] }, [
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

test("the number and the name are read as the bot reads them", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const order = (images: unknown[]) =>
    prompt({ text: "[Image 1]", images }, files).files.map((f) => f.name);
  const hash = sha("c");
  // A whole number written with a fraction is a whole number to the bot's `Number.isInteger`; a boolean is none.
  assert.deepEqual(order([{ at: 9.0, sha256: hash, name: "b.png" }]), ["b.png", "a.png"]);
  assert.deepEqual(order([{ at: true, sha256: hash, name: "b.png" }]), ["a.png", "b.png"]);
  assert.deepEqual(order([{ at: 9, sha256: hash, name: 7 }]), ["a.png", "b.png"]);
  assert.deepEqual(
    order([
      { at: 9, sha256: hash, name: "b.png" },
      { at: 12, sha256: hash, name: "b.png" },
    ]),
    ["a.png", "b.png"],
    "a name once",
  );
});

test("a marker inside a surrogate pair, a past end, a bad hash and a non object entry keep the order", () => {
  const files: [string, string][] = [
    ["a.png", "image/png"],
    ["b.png", "image/png"],
  ];
  const order = (text: string, images: unknown[]) =>
    prompt({ text, images }, files).files.map((f) => f.name);
  const entry = (at: number, extra: object = {}) => ({
    at,
    sha256: sha("c"),
    name: "b.png",
    ...extra,
  });
  assert.deepEqual(order("a\u{1F600}b", [entry(1)]), ["b.png", "a.png"], "before the pair");
  assert.deepEqual(order("a\u{1F600}b", [entry(2)]), ["a.png", "b.png"], "between its halves");
  assert.deepEqual(order("a\u{1F600}b", [entry(3)]), ["b.png", "a.png"], "after the pair");
  assert.deepEqual(order("abc", [entry(3)]), ["b.png", "a.png"], "at the end");
  assert.deepEqual(order("abc", [entry(4)]), ["a.png", "b.png"], "past the end");
  assert.deepEqual(order("abc", [entry(0)]), ["b.png", "a.png"]);
  assert.deepEqual(order("abc", [entry(-1)]), ["a.png", "b.png"]);
  assert.deepEqual(
    order("abc", [entry(1, { sha256: "C".repeat(64) })]),
    ["a.png", "b.png"],
    "upper case hash",
  );
  assert.deepEqual(order("abc", [entry(1, { sha256: sha("c").slice(1) })]), ["a.png", "b.png"]);
  assert.deepEqual(order("abc", [entry(1), 7]), ["a.png", "b.png"], "an entry that is no object");
  assert.deepEqual(
    order("abc", [entry(1), entry(1, { name: "a.png" })]),
    ["a.png", "b.png"],
    "rising offsets only",
  );
  assert.deepEqual(
    prompt({ text: 7, images: [entry(0)] }, files).files.map((f) => f.name),
    ["a.png", "b.png"],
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
    const images = Array.from({ length: count }, (_, at) => ({
      at,
      sha256: sha("a"),
      name: `${count - 1 - at}.png`,
    }));
    return messageView({ kind: 2, text: { text: "x".repeat(count), images }, files });
  };
  // Twice what a 1 MiB frame holds: with a search of the files for each entry, 10,000 cost 0.6 s and 40,000 cost 9.5 s (2026-12-07),
  // where the check cannot tell them apart at half the size.
  const message = linear(view, readMessage, 10_000);
  assert.equal(message?.files[0]?.name, "9999.png");
  assert.equal(message?.files[9999]?.name, "0.png");
});

test("a file that is no image is not placed", () => {
  const read = prompt({ text: "[Image 1]", images: [{ at: 9, sha256: sha("a"), name: "b.txt" }] }, [
    ["a.png", "image/png"],
    ["b.txt", "text/plain"],
  ]);
  assert.deepEqual(
    read.files.map((f) => f.name),
    ["a.png", "b.txt"],
  );
});

// MARK: what a message reads of its text

interface TextCase {
  name: string;
  content: unknown;
  reads: {
    kind: string;
    duration?: string | null;
    session?: string | null;
    usage?: unknown;
    title?: string | null;
    at?: number;
    next?: string;
    line?: string;
    done?: { durationMs?: number } | null;
  };
}

/** A usage as the fixture writes it (`null` for a window that is none), as the reading holds it (absent). */
function held(usage: unknown): unknown {
  if (usage === null || usage === undefined) return undefined;
  const u = usage as Record<string, { percent: number; resetsAt: number | null } | null | number>;
  const window = (w: unknown) => {
    const x = w as { percent: number; resetsAt: number | null } | null | undefined;
    return x
      ? { percent: x.percent, ...(x.resetsAt !== null && { resetsAt: x.resetsAt }) }
      : undefined;
  };
  return {
    at: u.at,
    ...(u.session && { session: window(u.session) }),
    ...(u.week && { week: window(u.week) }),
    ...(typeof u.cost === "number" && { cost: u.cost }),
  };
}

test("every text of the shared session text fixture reads as it says", () => {
  const texts = fixture<TextCase>("content-vectors", "session-text-content", "texts");
  assert.ok(texts.length >= 19);
  for (const t of texts) {
    const message = read({ kind: 1, text: t.content });
    const reads = t.reads;
    const text = message.sessionText;
    switch (reads.kind) {
      case "turn-end":
        assert.equal(text?.is, "turn-end", t.name);
        if (text?.is !== "turn-end") break;
        assert.equal(text.duration, reads.duration ?? undefined, t.name);
        assert.equal(text.session, reads.session ?? undefined, t.name);
        assert.deepEqual(text.usage, held(reads.usage), t.name);
        assert.deepEqual(text.done, reads.done ?? undefined, t.name);
        break;
      case "title":
        assert.deepEqual(text, { is: "title", ...(reads.title && { title: reads.title }) }, t.name);
        break;
      case "run":
        assert.deepEqual(text, { is: "run", at: reads.at }, t.name);
        break;
      case "next":
        assert.deepEqual(text, { is: "next", guess: reads.next }, t.name);
        break;
      case "image":
        // The text's files, which the fixture does not hold, are the thread's to keep: here the body names the line.
        assert.deepEqual(message.body, { is: "image", line: reads.line }, t.name);
        assert.equal(text, undefined, t.name);
        break;
      case "none":
        assert.equal(text, undefined, t.name);
        break;
      default:
        assert.fail(`${t.name}: unknown kind`);
    }
  }
});

test("a usage whose numbers no drawing could turn into an integer is not read", () => {
  const cases: unknown[] = [
    { at: 1, session: { percent: 1e20, resetsAt: null } },
    { at: 1, session: { percent: 40, resetsAt: 1e300 } },
    { at: 1e300, week: { percent: 40, resetsAt: null } },
    { at: 1, week: { percent: -1, resetsAt: null } },
    { at: 1, cost: true },
    { at: true, week: { percent: 40, resetsAt: null } },
    { at: 1, cost: 1e300 },
    { at: 1, cost: -0.5 },
    { at: 1, session: { percent: 40 } },
    { at: 1 },
    { at: 1, session: null, week: null, cost: null },
  ];
  for (const [index, usage] of cases.entries()) {
    const text = read({ kind: 1, text: { say: "footer", markdown: "5s", usage } }).sessionText;
    assert.equal(text?.is, "turn-end", `case ${index}`);
    assert.equal(text?.is === "turn-end" ? text.usage : "no", undefined, `case ${index}`);
  }
  const zero = read({
    kind: 1,
    text: { say: "footer", markdown: "5s", usage: { at: 1, cost: -0 } },
  }).sessionText;
  assert.ok(zero?.is === "turn-end" && Object.is(zero.usage?.cost, 0), "-0 reads as 0");
});

// MARK: the door's own cases

test("a view that is not a message, or lacks a header field, is no message", () => {
  const view = messageView({ kind: 1, text: { markdown: "x" } });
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
    { ...view, kind: "1" },
    { ...view, kind: 1.5 },
    { ...view, kind: undefined },
  ])
    assert.equal(
      readMessage(bad),
      undefined,
      JSON.stringify(bad, (_, v) => (v instanceof Uint8Array ? "bytes" : v)),
    );
});

test("an absent, undefined or null optional field reads as absent", () => {
  const view = messageView({ kind: 1, text: { markdown: "x" } });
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
    kind: 1,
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
  assert.equal(message.kind, 1);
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
  assert.deepEqual(read({ kind: 1, text: { markdown: "x" }, files }).files, [
    { blob: hexOf(1, 32), size: 5, type: "text/plain", name: "a.txt" },
  ]);
  const view = messageView({ kind: 1, text: { markdown: "x" } });
  assert.deepEqual(readMessage({ ...view, files: "no" })?.files, []);
});

test("the body is read once by kind", () => {
  const body = (kind: number, text: unknown, options: Partial<ViewOptions> = {}) =>
    read({ kind, text, ...options }).body;
  assert.deepEqual(body(1, { markdown: "hi", say: "notice" }), {
    is: "text",
    markdown: "hi",
    say: "notice",
  });
  assert.deepEqual(body(1, { markdown: "hi" }), { is: "text", markdown: "hi" });
  assert.deepEqual(body(1, { say: "tell" }), { is: "unreadable" }, "a text with no markdown");
  assert.deepEqual(body(1, { markdown: 3 }), { is: "unreadable" });
  assert.deepEqual(body(1, { say: "file", title: "a.txt" }), { is: "file", title: "a.txt" });
  assert.deepEqual(body(1, { say: "file" }), { is: "unreadable" });
  assert.deepEqual(body(1, { say: "image", line: "AB".repeat(16) }), {
    is: "image",
    line: "ab".repeat(16),
  });
  assert.deepEqual(body(1, { say: "image", line: "ab".repeat(15) }), { is: "unreadable" });
  assert.deepEqual(body(1, { say: "image", line: "zz".repeat(16) }), { is: "unreadable" });
  assert.deepEqual(body(2, { text: "go" }), { is: "prompt", text: "go" });
  assert.deepEqual(body(2, { markdown: "go" }), { is: "unreadable" });
  for (const [kind, is] of [
    [3, "start"],
    [6, "cut"],
    [7, "not-read"],
    [8, "state"],
    [12, "build"],
    [13, "profile"],
    [14, "naming"],
    [15, "naming"],
    [16, "naming"],
    [17, "naming"],
  ] as const)
    assert.deepEqual(body(kind, {}), { is }, `kind ${kind}`);
  assert.deepEqual(body(4, { markdown: "p" }), { is: "part", markdown: "p" });
  assert.deepEqual(body(5, { markdown: "a" }), { is: "answer", markdown: "a" });
  assert.deepEqual(body(5, {}), { is: "unreadable" });
  for (const kind of [0, 18, 99, -1])
    assert.deepEqual(body(kind, {}), { is: "unreadable" }, `kind ${kind}`);
  const request = { title: "Run?", request: { type: "shell", command: "ls", folder: "." } };
  assert.deepEqual(body(9, request), {
    is: "request",
    title: "Run?",
    type: "shell",
    json: JSON.stringify(request),
  });
  assert.deepEqual(body(9, { title: "x", request: {} }), {
    is: "request",
    title: "x",
    json: JSON.stringify({ title: "x", request: {} }),
  });
  assert.deepEqual(body(9, { title: 1, request: {} }), { is: "unreadable" });
  assert.deepEqual(body(9, { title: "x" }), { is: "unreadable" });
  const answer = { answer: { type: "permission", allow: true } };
  assert.deepEqual(body(10, answer), {
    is: "reply",
    type: "permission",
    json: JSON.stringify(answer),
  });
  assert.deepEqual(body(10, { answer: "no" }), { is: "unreadable" });
  assert.deepEqual(body(11, { withdrawn: true }), { is: "edit", withdrawn: true, answered: false });
  assert.deepEqual(body(11, { answered: true, markdown: "m" }), {
    is: "edit",
    withdrawn: false,
    answered: true,
    markdown: "m",
  });
  assert.deepEqual(
    body(11, { withdrawn: 1 }),
    { is: "edit", withdrawn: false, answered: false },
    "a boolean is a JSON boolean",
  );
});

test("a line's kind is one of the known words, and a denial is the flag alone", () => {
  const fields = (extra: object) => {
    const body = read({
      kind: 1,
      text: { say: "task", task: { title: "x", status: "complete", ...extra } },
    }).body;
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
    const body = read({
      kind: 1,
      text: { say: "task", task: { title: "x", status: "complete", detail } },
    }).body;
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
  const task = (fields: unknown) => read({ kind: 1, text: { say: "task", task: fields } }).body;
  assert.deepEqual(task({ title: "Edit", status: "pending" }), {
    is: "line",
    fields: { title: "Edit", status: "pending", task: false, message: false, calls: 0 },
  });
  assert.deepEqual(task({ status: "pending" }), { is: "unreadable" });
  assert.deepEqual(task({ title: "x", status: "done" }), { is: "unreadable" });
  assert.deepEqual(task("x"), { is: "unreadable" });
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
    fields: { title: "x", status: "complete", task: false, message: false, calls: 0 },
  });
  const edit = read({ kind: 11, text: { task: { title: "x", status: "error" } } }).body;
  assert.equal(edit.is, "line-edit");
  assert.deepEqual(read({ kind: 11, text: { task: { status: "error" } } }).body, {
    is: "unreadable",
  });
});

test("a line's hook failures read by shape: well-formed ones only, at most six, none when there is none", () => {
  const task = (hookFailures: unknown) =>
    (
      read({ kind: 1, text: { say: "task", task: { title: "x", status: "error", hookFailures } } })
        .body as { fields: { hookFailures?: unknown } }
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
    const body = read({
      kind: 1,
      text: {
        say: "task",
        task: {
          title: "x",
          status: "complete",
          preview: { title: "t", summary: "s", body: lines.join("\n"), ...extra },
        },
      },
    }).body;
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

test("every advisor case of the bot-state vectors reads in the app as the codec reads it", () => {
  const cases = fixture<{ name: string; op: string; text: string; output?: string }>(
    "vectors",
    "bot-state",
  ).filter((c) => c.op === "state-read" && /advisor/.test(c.name));
  assert.ok(cases.length >= 10, "the vectors name the advisor");
  for (const c of cases) {
    const state = read({ kind: 8, text: c.text }).channelState;
    const written = c.output === undefined ? undefined : JSON.parse(c.output).defaults;
    assert.deepEqual(state?.defaults, written, c.name);
  }
});

test("a channel's state is read as the codec reads it, and a byte order mark refuses it", () => {
  const state = {
    folder: "/srv/demo",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "plan" },
    working: [],
  };
  const ok = read({ kind: 8, text: state }).channelState;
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
    read({ kind: 8, text: { ...state, working: roots } }).channelState?.working,
    new Set(["a".repeat(64) + "b".repeat(32), "c".repeat(64) + "d".repeat(32)]),
    "each root as the key of its thread",
  );
  assert.deepEqual(
    read({ kind: 8, text: { ...state, steps: [{ ...roots[0], path: "/srv/a.ts", at: 7 }] } })
      .channelState?.steps,
    new Map([["a".repeat(64) + "b".repeat(32), { path: "/srv/a.ts", at: 7 }]]),
    "each step under the key of its thread",
  );
  assert.equal(
    read({ kind: 8, text: { ...state, unbound: true, github: true } }).channelState?.unbound,
    true,
  );
  assert.equal(read({ kind: 8, text: { ...state, github: true } }).channelState?.github, true);
  assert.equal(
    read({ kind: 8, text: { ...state, repository: true } }).channelState?.repository,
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
    const message = read({ kind: 8, text: content });
    assert.equal(message.channelState, undefined, name);
    assert.deepEqual(
      message.body,
      { is: "state" },
      `${name}: the message is read, its state is not`,
    );
  }
  assert.equal(
    read({
      kind: 8,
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
  const withMark = read({ kind: 8, text: `${BOM}${JSON.stringify(state)}` });
  assert.equal(
    withMark.channelState,
    undefined,
    "the codec's JSON.parse refuses a byte order mark",
  );
  assert.equal(
    read({ kind: 1, text: { ...state, markdown: "x" } }).channelState,
    undefined,
    "only a kind 8",
  );
});

test("the defaults of a bot's answer are read as its state's: a model past 128 characters or a hidden one leaves them unread", () => {
  const content = {
    say: "notice",
    markdown: "Bound this channel to `/srv/demo`.",
    bind: { folder: "/srv/demo", state: "usable", applied: true },
    defaults: { model: "x".repeat(128), effort: "e".repeat(32), mode: "plan" },
  };
  assert.deepEqual(read({ kind: 1, text: content }).defaults, content.defaults, "at the limits");
  for (const [name, defaults] of Object.entries({
    "a model of 129": { ...content.defaults, model: "x".repeat(129) },
    "an effort of 33": { ...content.defaults, effort: "e".repeat(33) },
    "an advisor of 129": { ...content.defaults, advisor: "x".repeat(129) },
    "a model with an invisible code point": { ...content.defaults, model: "a\u200bb" },
  })) {
    const message = read({ kind: 1, text: { ...content, defaults } });
    assert.equal(message.defaults, undefined, name);
    // The rest of the answer is read as before: the bot's words and the folder.
    assert.equal(message.bind?.folder, "/srv/demo", name);
    assert.equal(message.body.is, "text", name);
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
  const message = read({ kind: 8, text: nested(state, 600) });
  assert.equal(message.channelState?.bind.folder, "/srv/demo");
  assert.equal(message.opened, true);
  assert.deepEqual(message.body, { is: "state" });
  // A state that does not read stays as any body so nested: it did not open.
  const unread = read({ kind: 8, text: nested({ ...state, folder: "" }, 600) });
  assert.equal(unread.channelState, undefined);
  assert.equal(unread.opened, false);
  assert.deepEqual(unread.body, { is: "unreadable" });
  // A hostile depth is read or refused, never thrown at.
  assert.doesNotThrow(() => read({ kind: 8, text: nested(state, 100_000) }));
  assert.equal(read({ kind: 8, text: nested(state, 100_000) }).opened, true);
  assert.equal(read({ kind: 8, text: nested(state, 1_000_000) }).kind, 8);
  // A kind 1 so nested stays unread.
  assert.equal(read({ kind: 1, text: nested({ markdown: "x" }, 600) }).opened, false);
});

test("a body with a byte order mark is read for any kind but 8's state", () => {
  const message = read({ kind: 1, text: `${BOM}${JSON.stringify({ markdown: "hi" })}` });
  assert.deepEqual(message.body, { is: "text", markdown: "hi" });
  assert.equal(message.opened, true);
});

test("a content that is no JSON object does not open", () => {
  for (const text of ["", "x", "[]", "7", "null", '"s"', "{", '{"a":', `[${"[".repeat(100_000)}`]) {
    const message = read({ kind: 1, text });
    assert.equal(message.opened, false, text.slice(0, 10));
    assert.deepEqual(message.body, { is: "unreadable" });
    assert.equal(message.sessionText, undefined);
    assert.equal(message.bind, undefined);
    assert.equal(message.control, false);
    assert.deepEqual(message.files, []);
  }
});

test("the other fields of a kind 1, 2 and 5 are read by kind", () => {
  const settings = { model: "opus", effort: "high", mode: "plan", bypass: true };
  const one = read({
    kind: 1,
    text: {
      markdown: "x",
      defaults: { model: "opus", effort: "high", mode: "plan" },
      settings,
      answers: hexOf(0xab, 32) + hexOf(0xcd, 16),
    },
  });
  assert.deepEqual(one.defaults, { model: "opus", effort: "high", mode: "plan" });
  assert.deepEqual(one.settings, {
    choice: { model: "opus", effort: "high", mode: "plan" },
    bypass: true,
  });
  assert.deepEqual(one.answers, { device: hexOf(0xab, 32), name: hexOf(0xcd, 16) });
  const two = read({ kind: 2, text: { text: "go", open: true, panel: "files" } });
  assert.equal(two.open, true);
  assert.equal(two.panel, "files");
  assert.equal(read({ kind: 2, text: { text: "go", open: 1 } }).open, false, "1 is no boolean");
  assert.equal(read({ kind: 2, text: { text: "go", panel: 3 } }).panel, undefined);
  const answered = read({ kind: 5, text: { markdown: "", panel: "files" } });
  assert.equal(answered.panel, undefined, "an answer is no request");
  assert.equal(
    read({ kind: 1, text: { markdown: "x", open: true, panel: "files" } }).open,
    false,
    "only a kind 2",
  );
  assert.equal(read({ kind: 1, text: { markdown: "x", settings }, thread: [5, 6] }).control, false);
  const five = read({
    kind: 5,
    text: { markdown: "a", session: false, modified: 1_700_000_000_000 },
  });
  assert.equal(five.noSession, true);
  assert.equal(five.modified, 1_700_000_000_000);
  assert.equal(
    read({ kind: 5, text: { markdown: "a", session: "no", modified: "x" } }).noSession,
    false,
  );
  assert.equal(
    read({ kind: 1, text: { markdown: "a", session: false } }).noSession,
    false,
    "only a kind 5",
  );
  assert.equal(read({ kind: 5, text: { markdown: "a", modified: "x" } }).modified, undefined);
});

test("a notice, and what leaves a thread's hint", () => {
  assert.equal(isNotice(read({ kind: 1, text: { markdown: "Stopped.", say: "notice" } })), true);
  assert.equal(isNotice(read({ kind: 1, text: { markdown: "Stopped." } })), false);
  assert.equal(isNotice(read({ kind: 2, text: { text: "x" } })), false);
  assert.equal(leavesHint(read({ kind: 1, text: { say: "footer", markdown: "5s" } })), true);
  assert.equal(leavesHint(read({ kind: 1, text: { say: "turn-end", markdown: "5s" } })), true);
  assert.equal(leavesHint(read({ kind: 1, text: { say: "title", markdown: "T" } })), true);
  assert.equal(leavesHint(read({ kind: 1, text: { say: "run", at: 5 } })), false);
  assert.equal(leavesHint(read({ kind: 1, text: { markdown: "x" } })), false);
});

test("the ids of a view's bytes are the hex of the bytes, as `fromHex` reads them back", () => {
  const message = read({ kind: 1, text: { markdown: "x" }, sender: 0xfe });
  assert.deepEqual(fromHex(message.sender), filled(0xfe, 32));
});

// Foundation's reader refuses a body whose containers nest past 512 levels, an empty one at the 513th excepted (measured
// on macOS 27.2, 2026-12-07), and the message is then one whose body did not open. The body's own object is the first level.
const deep = (lists: number, bottom: string) =>
  `{"markdown":"hi","k":${"[".repeat(lists)}${bottom}${"]".repeat(lists)}}`;

test("a body nested past 512 levels did not open, and one at 512 does", () => {
  assert.equal(read({ kind: 1, text: deep(511, "0") }).body.is, "text", "512 levels");
  assert.equal(read({ kind: 1, text: deep(512, "0") }).body.is, "unreadable", "513 levels");
  assert.equal(
    read({ kind: 1, text: deep(512, "") }).body.is,
    "text",
    "an empty list at the 513th",
  );
  assert.equal(read({ kind: 1, text: deep(513, "") }).body.is, "unreadable");
  // The header is in clear: the thread of a refused body is still placed.
  assert.equal(read({ kind: 1, text: deep(512, "0"), thread: [5, 6] }).thread, ROOT);
  // A refused control reads as no control, as a body that is not JSON does.
  assert.equal(read({ kind: 2, text: deep(512, "0") }).body.is, "unreadable");
});

test("a body nested a million levels deep is refused without throwing", () => {
  assert.doesNotThrow(() => read({ kind: 1, text: deep(1_000_000, "0") }));
  assert.equal(read({ kind: 1, text: deep(1_000_000, "0") }).body.is, "unreadable");
});

test("a line's run is an opaque string of 1 to 256 characters, kept as the agent's view sends it back", () => {
  const fields = (run: unknown) => {
    const body = read({
      kind: 1,
      text: { say: "task", task: { title: "x", status: "complete", run } },
    }).body;
    assert.ok(body.is === "line");
    return body.fields;
  };
  for (const run of ["a/b", "r".repeat(256)]) assert.equal(fields(run).run, run);
  for (const run of ["", "r".repeat(257), 1, null, ["a"], undefined])
    assert.equal("run" in fields(run), false, JSON.stringify(run));
});
