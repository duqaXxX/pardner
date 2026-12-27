/** A request of the bot's as the cards read it: by type, from the body the bot wrote. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerRequest } from "../../../app/pages/shared/reading/derived.ts";
import { readMessage } from "../../../app/pages/shared/reading/message.ts";
import {
  indented,
  type OwnerRequest,
  readOwnerRequest,
} from "../../../src/notification/owner-request.ts";
import { hexOf, messageView } from "./fixtures.ts";

const request = (fields: unknown): OwnerRequest | undefined =>
  readOwnerRequest(JSON.stringify({ thread: "t", request: fields, title: "x" }));

test("the request's fields are read by type", () => {
  assert.equal(request({ type: "setup", models: [], efforts: [] }), undefined, "an older bot's");
  const permission = request({
    type: "permission",
    toolName: "Edit",
    input: { path: "a/b", n: 1 },
    title: null,
    description: "Edit a file",
    plan: null,
  });
  assert.deepEqual(permission, {
    is: "permission",
    toolName: "Edit",
    input: '{\n  "n" : 1,\n  "path" : "a/b"\n}',
    subject: null,
    description: "Edit a file",
  });
  const question = request({
    type: "question",
    title: null,
    questions: [
      {
        header: "H",
        text: "Which?",
        multiSelect: true,
        options: [{ label: "a", description: "A", preview: null }],
      },
    ],
  });
  assert.deepEqual(question, {
    is: "question",
    questions: [
      {
        header: "H",
        text: "Which?",
        multiSelect: true,
        options: [{ label: "a", description: "A" }],
      },
    ],
  });
  assert.deepEqual(request({ type: "shell", command: "ls\npwd", folder: "docs" }), {
    is: "shell",
    command: "ls\npwd",
    folder: "docs",
  });
  const channel = hexOf(0x0a, 32);
  const thread = hexOf(0xb1, 32) + hexOf(0xc2, 16);
  const hold = (other: unknown) => request({ type: "hold", other, link: "x" });
  assert.deepEqual(hold({ channel, thread }), {
    is: "hold",
    link: "x",
    other: { channel, key: thread },
  });
  assert.deepEqual(
    hold({ channel: channel.toUpperCase(), thread }),
    { is: "hold", link: "x", other: { channel, key: thread } },
    "hex in either case, written in lowercase",
  );
  // What does not read as a channel of 32 bytes and a thread of the relay leaves `other` out.
  const none = { is: "hold", link: "x" };
  for (const [what, other] of [
    ["a channel that is not hex", { channel: "c", thread }],
    ["a channel that is short", { channel: "0aff", thread }],
    ["a channel that is long", { channel: `${channel}00`, thread }],
    ["a thread that is no key", { channel, thread: "t" }],
    ["a thread of a short name", { channel, thread: `${hexOf(0xb1, 32)}c2` }],
    ["a thread in upper case", { channel, thread: thread.toUpperCase() }],
    ["no thread", { channel }],
    ["no channel", { thread }],
    ["a thread that is no text", { channel, thread: 5 }],
    ["an other that is no object", "x"],
  ] as const)
    assert.deepEqual(hold(other), none, what);
  assert.deepEqual(request({ type: "hold", link: "x" }), { is: "hold", link: "x" });
  assert.deepEqual(request({ type: "terminal", state: "move", running: "a turn", command: null }), {
    is: "terminal",
    state: "move",
    running: "a turn",
  });
  assert.equal(
    request({ type: "unknown" }),
    undefined,
    "a type this device does not know has no controls",
  );
  assert.equal(
    request({ type: "shell", command: 3 }),
    undefined,
    "a field of the wrong type is no request",
  );
});

test("a question's header and flag default, and one bad option spoils the request", () => {
  assert.deepEqual(
    request({ type: "question", questions: [{ text: "Q", options: [{ label: "a" }] }] }),
    {
      is: "question",
      questions: [{ header: "", text: "Q", multiSelect: false, options: [{ label: "a" }] }],
    },
  );
  assert.equal(
    request({ type: "question", questions: [{ text: "Q", options: [{ label: 1 }] }] }),
    undefined,
  );
  assert.equal(request({ type: "question", questions: [{ options: [] }] }), undefined);
  assert.equal(request({ type: "question", questions: "x" }), undefined);
  assert.deepEqual(request({ type: "question", questions: [] }), { is: "question", questions: [] });
});

test("a permission's input is indented JSON with its keys sorted, nested and empty values as the terminal's reader writes them", () => {
  const input = { b: { z: [], y: {} }, a: [1, { d: "é/\u0001", c: true, e: null }], n: 1.5 };
  const read = request({ type: "permission", toolName: "T", input });
  assert.equal(
    read?.is === "permission" ? read.input : undefined,
    '{\n  "a" : [\n    1,\n    {\n      "c" : true,\n      "d" : "é/\\u0001",\n      "e" : null\n    }\n  ],\n  "b" : {\n    "y" : {\n\n    },\n    "z" : [\n\n    ]\n  },\n  "n" : 1.5\n}',
  );
  assert.equal(
    request({ type: "permission", toolName: "T", input: {} })?.is === "permission" ? "ok" : "no",
    "ok",
  );
  assert.equal(
    request({ type: "permission", toolName: "T", input: [] }),
    undefined,
    "an input that is no object",
  );
  assert.equal(request({ type: "permission", input: {} }), undefined);
  const full = request({
    type: "permission",
    toolName: "T",
    input: {},
    title: "t",
    description: "d",
    plan: "p",
  });
  assert.deepEqual(full, {
    is: "permission",
    toolName: "T",
    input: "{\n\n}",
    subject: null,
    title: "t",
    description: "d",
    plan: "p",
  });
});

test("a permission's subject is the one the bot named; a message with no field is read as before it named one", () => {
  const subject = (input: object, field: object = {}) => {
    const read = request({ type: "permission", toolName: "T", input, ...field });
    assert.ok(read?.is === "permission");
    return read.subject;
  };
  const named = { key: "line", is: "command", quiet: ["summary"] };
  assert.deepEqual(subject({ line: "ls", command: "no" }, { subject: named }), named);
  // The bot said none, so no key is read here.
  assert.equal(subject({ command: "ls" }, { subject: null }), null);
  // An input that holds no text under the named key has no subject.
  assert.equal(subject({ line: 1 }, { subject: named }), null);
  assert.equal(subject({}, { subject: named }), null);
  // A field that does not read names nothing, and is no older message.
  for (const broken of [
    "command",
    {},
    { key: "command", is: "url", quiet: [] },
    { key: 1, is: "file", quiet: [] },
    { key: "command", is: "command", quiet: "description" },
    { key: "command", is: "command", quiet: [1] },
    { key: "command", is: "command" },
  ])
    assert.equal(subject({ command: "ls" }, { subject: broken }), null, JSON.stringify(broken));
  // An older bot: `command`, else `file_path`, and nothing else.
  assert.deepEqual(subject({ command: "ls", file_path: "a" }), {
    key: "command",
    is: "command",
    quiet: ["description", "timeout"],
  });
  assert.deepEqual(subject({ command: 1, file_path: "a" }), {
    key: "file_path",
    is: "file",
    quiet: ["offset", "limit"],
  });
  assert.equal(subject({ notebook_path: "n" }), null);
});

/**
 * The order Foundation's `JSONSerialization` gives these keys with `.sortedKeys`, measured on macOS 27.2 on 2026-12-07
 * with `String(decoding:)` of `data(withJSONObject:options:[.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])`: a collation, not the code
 * units. Each list is one object; the lists that hold two keys Foundation folds into one (`é` and `e` with an accent) are left out.
 */
const FOUNDATION_KEY_ORDERS: string[][] = [
  ["_x", "a", "B", "item2", "item10", "Z"],
  ["_", "\ud83d\ude00", "a", "a b", "aa", "b", "B", "\ue000", "\uffff"],
  ["1", "01", "001", "2", "9", "10", "a1", "A1", "a2", "a10"],
  ["a", "A", "aa", "aA", "Aa", "AA", "ab", "aB", "Ab", "AB", "b", "B"],
  ["a", "ä", "b", "e", "E", "é", "É", "è", "ê", "ë", "ē", "f", "z", "Z"],
  [
    " ",
    "_",
    "_a",
    "-",
    "-a",
    ".",
    ".a",
    "a",
    "a  b",
    "a b",
    "a_",
    "a_b",
    "a-",
    "a-b",
    "a.",
    "a.b",
    "ab",
  ],
  ["☃", "\ud83d\ude00", "\ud83d\ude01", "a", "ae", "æ", "o", "ø", "oe", "œ", "ſ", "ss", "ß", "z"],
  ["a", "α", "ж", "Ж", "я", "א", "한", "あ", "ア", "中", "日"],
  ["1x", "2x", "10x", "x", "x 1", "x-1", "x.1", "x0", "x00", "x1", "x01", "x9", "x10", "x100"],
  ["file path", "file_path", "File_Path", "file-path", "file.path", "filePath", "FilePath", "path"],
  [
    "command",
    "Command",
    "COMMAND",
    "dangerouslyDisableSandbox",
    "description",
    "run_in_background",
    "timeout",
  ],
  ["v1.2", "V1.2", "v1.2.1", "v1.2.2", "v1.2.10", "v1.9", "v1.10", "v2", "v10"],
  ["0", "00", "000", "1", "01", "001", "2", "02", "10", "010"],
  ["a1b1", "a1b2", "a1b02", "a1b002", "a01b2", "a01b02", "a001b2", "a2b1"],
  ["x1", "x01", "x1 ", "x1y", "x01y", "x001y", "x1y1", "x01y01"],
  ["1.0", "1.00", "1.1", "1.5", "1.05", "1.9", "1.10"],
  ["1", "१", "2", "٢", "२", "3", "٣", "10", "१०"],
  ["a0", "a00", "a000", "a0b", "a00b", "a0b0", "a0b00", "a00b0", "a00b00"],
  ["ab", "aB", "Ab", "AB", "b", "B", "ba", "bA", "Ba", "BA", "bB", "Bb"],
  ["tool", "Tool", "TOOL", "tool_2", "tool-2", "tool2", "Tool2", "tool10", "Tool10"],
  ["-1", "-2", "-10", "+1", "1", "2", "10"],
  ["a\u0009b", "a\u000ab", "a b", "a\u2003b", "a\u00a0b", "ab"],
];

test("a permission's input lists its keys in the order Foundation sorts them: numbers by value, lower case first, accents after their letter, punctuation before digits", () => {
  const keyLines = (input: string) =>
    [...input.matchAll(/^ {2}("(?:[^"\\]|\\.)*") : /gm)].map((m) => JSON.parse(m[1] as string));
  for (const [index, order] of FOUNDATION_KEY_ORDERS.entries()) {
    // Written in the reverse order and in a rotation of it, so that neither the order of writing nor of the code units is the answer.
    const reversed = [...order].reverse();
    for (const keys of [reversed, [...reversed.slice(3), ...reversed.slice(0, 3)]]) {
      const text = `{"type":"permission","toolName":"T","input":{${keys.map((key) => `${JSON.stringify(key)}:1`).join(",")}}}`;
      const read = readOwnerRequest(`{"request":${text}}`);
      assert.deepEqual(
        read?.is === "permission" ? keyLines(read.input) : undefined,
        order,
        `list ${index}`,
      );
    }
  }
});

test("keys that compare equal are told apart by the count of their digits, then by their code units", () => {
  const read = (keys: string[]) => {
    const text = `{"request":{"type":"permission","toolName":"T","input":{${keys.map((key) => `${JSON.stringify(key)}:1`).join(",")}}}}`;
    const input = readOwnerRequest(text);
    return input?.is === "permission"
      ? [...input.input.matchAll(/^ {2}("(?:[^"\\]|\\.)*") : /gm)].map((m) =>
          JSON.parse(m[1] as string),
        )
      : undefined;
  };
  // `é` as one code point and as `e` with an accent are one key to Foundation and two to a page: both are kept, in code unit order.
  assert.deepEqual(read(["e\u0301", "\u00e9"]), ["e\u0301", "\u00e9"]);
  assert.deepEqual(read(["\u00e9", "e\u0301"]), ["e\u0301", "\u00e9"]);
  assert.deepEqual(read(["x01", "x1", "x001"]), ["x1", "x01", "x001"]);
});

test("a body that is no request has no controls", () => {
  for (const json of [
    "",
    "x",
    "[]",
    "null",
    "{}",
    '{"request":3}',
    '{"request":{}}',
    '{"request":{"type":3}}',
  ])
    assert.equal(readOwnerRequest(json), undefined, json);
});

// Foundation's reader refuses a body whose containers nest past 512 levels, an empty one at the 513th excepted (measured on macOS 27.2,
// 2026-12-07: a non-empty container deeper than 512 fails the whole body). The body's own levels count: `request` is the second, `input` the third.
const nested = (lists: number, bottom: string) =>
  `{"request":{"type":"permission","toolName":"T","input":{"k":${"[".repeat(lists)}${bottom}${"]".repeat(lists)}}}}`;

test("a request nested past 512 levels, as Foundation counts them, has no controls", () => {
  // The input is an object that nests: it is walked by the writer, so these also fail when the reader does not stop at the bound.
  assert.equal(
    readOwnerRequest(nested(509, "0"))?.is,
    "permission",
    "512 levels, the last of them holding a number",
  );
  assert.equal(readOwnerRequest(nested(510, "0")), undefined, "513 levels");
  assert.equal(
    readOwnerRequest(nested(510, ""))?.is,
    "permission",
    "an empty list at the 513th level holds nothing to read",
  );
  assert.equal(
    readOwnerRequest(nested(511, "")),
    undefined,
    "an empty list at the 514th level sits in one that holds it",
  );
  assert.equal(
    readOwnerRequest(nested(509, "{}"))?.is,
    "permission",
    "an empty object at the 513th level",
  );
  assert.equal(readOwnerRequest(nested(510, "{}")), undefined);
});

test("a request nested far past what the reader can walk has no controls and throws nothing", () => {
  for (const bottom of ["", "0"]) {
    const json = nested(200_000, bottom);
    assert.doesNotThrow(() => readOwnerRequest(json));
    assert.equal(readOwnerRequest(json), undefined);
  }
  const asInput = `{"request":{"type":"permission","toolName":"T","input":${"[".repeat(200_000)}${"]".repeat(200_000)}}}`;
  assert.equal(readOwnerRequest(asInput), undefined);
  // A body that is deep where nothing is read (a field the card ignores) is as unreadable.
  const ignored = `{"request":{"type":"shell","command":"ls","folder":".","x":${"[".repeat(600)}0${"]".repeat(600)}}}`;
  assert.equal(readOwnerRequest(ignored), undefined);
});

// Advisory vvg6, F26: a body of one frame (1 MiB) nested 509 levels with a leaf on each of thousands of lines writes about half a billion
// characters. The tests pass a small limit, so none builds that case.
const wide = (levels: number, leaves: number) =>
  `{"request":{"type":"permission","toolName":"T","input":{"k":${"[".repeat(levels)}${"0,".repeat(leaves)}0${"]".repeat(levels)}}}}`;

test("indented writes nothing past its limit: the text of a wide, deep value is cut to none", () => {
  const value = JSON.parse(`${"[".repeat(300)}${"0,".repeat(3000)}0${"]".repeat(300)}`);
  const whole = indented(value, Number.POSITIVE_INFINITY);
  assert.ok(whole !== undefined && whole.length > 1_000_000, "the value alone is long");
  assert.equal(indented(value, 1000), undefined);
  assert.equal(indented(value, whole.length - 1), undefined, "one character short");
  assert.equal(indented(value, whole.length), whole, "the limit itself is kept");
  assert.equal(indented([], 4), "[\n\n]", "an empty list is two line ends");
  assert.equal(indented({ a: 1 }, 13), '{\n  "a" : 1\n}');
  assert.equal(indented({ a: 1 }, 12), undefined);
});

test("a request whose input is longer than the limit has no controls", () => {
  const json = wide(300, 3000);
  assert.equal(readOwnerRequest(json)?.is, "permission", "it reads while the limit is the default");
  assert.equal(readOwnerRequest(json, 1000), undefined);
  // A plan, a title or a description does not make it readable: the input is what the owner allows.
  const withPlan = json.replace('"toolName":"T"', '"toolName":"T","plan":"p","title":"t"');
  assert.equal(readOwnerRequest(withPlan, 1000), undefined);
  assert.equal(readOwnerRequest(nested(2, "0"), 1000)?.is, "permission", "a short one is read");
});

test("a message exposes its request", () => {
  const body = {
    thread: "t",
    title: "Run?",
    request: { type: "shell", command: "ls", folder: "." },
  };
  const message = readMessage(messageView({ kind: 9, text: body, re: [5, 6] }));
  assert.ok(message);
  assert.deepEqual(ownerRequest(message), { is: "shell", command: "ls", folder: "." });
  const prompt = readMessage(messageView({ kind: 2, text: { text: "go" } }));
  assert.ok(prompt);
  assert.equal(ownerRequest(prompt), undefined);
  const hold = readOwnerRequest(
    JSON.stringify({
      title: "x",
      request: {
        type: "hold",
        link: "l",
        other: { channel: hexOf(1, 32), thread: hexOf(2, 32) + hexOf(3, 16) },
      },
    }),
  );
  assert.deepEqual(hold, {
    is: "hold",
    link: "l",
    other: { channel: hexOf(1, 32), key: hexOf(2, 32) + hexOf(3, 16) },
  });
});
