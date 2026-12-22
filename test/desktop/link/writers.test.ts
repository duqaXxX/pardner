/**
 * The app's writers of the protocol (P1 design 2.6): what `channels:send` becomes, one row of the
 * table at a time. The expected contents are written out whole
 * (sorted keys, no escaped slash).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type ArgOf, REQUESTS } from "../../../app/host-interface.ts";
import { MAX_CONTENT, writeDraft, writeNote, writeState } from "../../../app/link/writers.ts";
import { imagePositions } from "../../../src/chat/relay/attachments.ts";
import { fieldName } from "../../../src/protocol/fields.ts";
import { fits } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { platform as nodePlatform } from "../../relay/support.ts";

type Outgoing = ArgOf<"channels:send">["message"];

const platform = {
  sha256: (data: Bytes) => new Uint8Array(createHash("sha256").update(data).digest()),
};
const channel = "c1".repeat(32);
const bot = "b0".repeat(32);
const root = { device: "d1".repeat(32), name: "e1".repeat(16) };
const request = { device: bot, name: "f1".repeat(16) };
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const png = { bytes: new Uint8Array([1, 2, 3]), type: "image/png", name: "image-1.png" };

/** The draft of a message the contract takes: a case the router would refuse proves nothing here. */
function written(message: Outgoing) {
  assert.ok(REQUESTS["channels:send"].arg.is({ message }), "not a message of the contract");
  const made = writeDraft(platform, message);
  assert.ok(made.is === "draft", `refused: ${made.is === "refused" && made.why}`);
  assert.deepEqual(made.channel, bytes(message.channel));
  assert.ok(fits(made.draft), "the protocol's table of kinds refuses the header");
  return made.draft;
}

test("a text is kind 1, its content {markdown}, with the page's thread and files", () => {
  const draft = written({ is: "text", channel, thread: root, text: "see a/b", files: [png] });
  assert.equal(draft.kind, 1);
  assert.equal(draft.content, '{"markdown":"see a/b"}');
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.to, undefined);
  assert.equal(draft.re, undefined);
  assert.deepEqual(draft.files, [png]);
});

test("a message of a channel's composer has no thread, whatever its kind", () => {
  assert.equal(written({ is: "text", channel, text: "hi", files: [] }).thread, undefined);
  assert.equal(written({ is: "prompt", channel, bot, text: "hi", files: [] }).thread, undefined);
});

test("a prompt's beside is written when the main process set it, and left out otherwise", () => {
  const content = (beside?: boolean) =>
    written({ is: "prompt", channel, bot, text: "go", files: [], beside }).content;
  assert.equal(content(true), '{"beside":true,"text":"go"}');
  assert.equal(content(false), '{"text":"go"}');
  assert.equal(content(), '{"text":"go"}');
});

test("a prompt's start is written as a sorted key, in the shape of the channel's defaults on the wire", () => {
  const start = (choice: object) =>
    written({ is: "prompt", channel, bot, text: "go", files: [], start: choice as never }).content;
  assert.equal(
    start({ model: "opus", effort: "high", mode: "plan", advisor: "sonnet" }),
    '{"start":{"advisor":"sonnet","effort":"high","mode":"plan","model":"opus"},"text":"go"}',
  );
  // Plan with bypass is mode `bypass` with `plan: true`, as `wireDefaults` writes it.
  assert.equal(
    start({ plan: true, mode: "bypass", model: "default", effort: "default" }),
    '{"start":{"effort":"default","mode":"bypass","model":"default","plan":true},"text":"go"}',
  );
  assert.equal(
    written({ is: "prompt", channel, bot, text: "go", files: [] }).content,
    '{"text":"go"}',
  );
});

test("a prompt is kind 2 to the bot, its content {text} alone when it asks nothing more", () => {
  const draft = written({
    is: "prompt",
    channel,
    bot,
    thread: root,
    text: "go",
    files: [],
    control: false,
    open: false,
    images: [],
  });
  assert.equal(draft.kind, 2);
  assert.deepEqual(draft.to, bytes(bot));
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.content, '{"text":"go"}');
});

test("a panel's request adds control, open, panel and about, keys sorted at every level", () => {
  const draft = written({
    is: "prompt",
    channel,
    bot,
    text: "/open a/b.ts",
    files: [],
    control: true,
    open: true,
    panel: "open",
    about: { thread: "t:1", channel: bot },
  });
  assert.equal(
    draft.content,
    `{"about":{"channel":"${bot}","thread":"t:1"},"control":true,"open":true,"panel":"open","text":"/open a/b.ts"}`,
  );
  const about = written({
    is: "prompt",
    channel,
    bot,
    text: "/x",
    files: [],
    about: { channel: bot },
  });
  assert.equal(about.content, `{"about":{"channel":"${bot}"},"text":"/x"}`);
});

test("a panel's own fields are written beside its word, keys sorted at every level, an empty text kept", () => {
  const draft = written({
    is: "prompt",
    channel,
    bot,
    text: "/issue",
    files: [],
    open: true,
    panel: "issue",
    title: "Crash / on start",
    body: "",
    by: "Ana",
    template: { oid: "ab".repeat(20), file: "bug.yml" },
    answers: { "2": [true, false], "0": "v1", "1": ["a"] },
    sha: "cd".repeat(20),
    item: "pull",
    number: 7,
  });
  assert.equal(
    draft.content,
    `{"answers":{"0":"v1","1":["a"],"2":[true,false]},"body":"","by":"Ana","item":"pull","number":7,"open":true,"panel":"issue","sha":"${"cd".repeat(20)}","template":{"file":"bug.yml","oid":"${"ab".repeat(20)}"},"text":"/issue","title":"Crash / on start"}`,
  );
});

test("a new issue's text past what one message holds is refused as too long", () => {
  const made = writeDraft(platform, {
    is: "prompt",
    channel,
    bot,
    text: "/issue",
    files: [],
    title: "t",
    body: "x".repeat(MAX_CONTENT),
  });
  assert.deepEqual(made, { is: "refused", why: "too-long" });
});

test("each image gets the digest of its file's bytes, as the bot reads it", () => {
  const second = { bytes: new Uint8Array([9]), type: "image/png", name: "été 2.png" };
  const text = "[Image 1] and [Image 2]";
  const draft = written({
    is: "prompt",
    channel,
    bot,
    text,
    files: [png, second],
    images: [
      { at: 9, name: "image-1.png" },
      { at: 23, name: "été 2.png" },
    ],
  });
  const digest = (b: Bytes) => createHash("sha256").update(b).digest("hex");
  assert.equal(
    draft.content,
    `{"images":[{"at":9,"name":"image-1.png","sha256":"${digest(png.bytes)}"},` +
      `{"at":23,"name":"été 2.png","sha256":"${digest(second.bytes)}"}],"text":"${text}"}`,
  );
  assert.deepEqual(imagePositions(JSON.parse(draft.content).images, text), [
    { at: 9, sha256: digest(png.bytes) },
    { at: 23, sha256: digest(second.bytes) },
  ]);
  assert.deepEqual(draft.files, [png, second]);
});

test("an image whose name is in no file is refused", () => {
  for (const files of [[], [png]]) {
    const made = writeDraft(platform, {
      is: "prompt",
      channel,
      bot,
      text: "x",
      files,
      images: [{ at: 0, name: "other.png" }],
    });
    assert.deepEqual(made, { is: "refused", why: "bad-input" });
  }
});

test("an image whose name is on two files is refused", () => {
  const made = writeDraft(platform, {
    is: "prompt",
    channel,
    bot,
    text: "x",
    files: [png, { ...png, bytes: new Uint8Array([9]) }],
    images: [{ at: 0, name: png.name }],
  });
  assert.deepEqual(made, { is: "refused", why: "bad-input" });
});

test("a reply is kind 10 to the request's sender, naming it, in the page's thread", () => {
  const draft = written({
    is: "reply",
    channel,
    request,
    thread: root,
    answer: { type: "permission", allow: true },
  });
  assert.equal(draft.kind, 10);
  assert.deepEqual(draft.to, bytes(request.device));
  assert.deepEqual(draft.re, { device: bytes(request.device), name: bytes(request.name) });
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.content, '{"answer":{"allow":true,"type":"permission"}}');
  assert.equal(draft.files, undefined);
});

test("the six answer shapes, and a skipped question as answers: null", () => {
  type Answer = Extract<Outgoing, { is: "reply" }>["answer"];
  const cases: [Answer, string][] = [
    [
      { type: "setup", selection: { model: "default", effort: "high", bypass: false } },
      '{"selection":{"bypass":false,"effort":"high","model":"default"},"type":"setup"}',
    ],
    [{ type: "permission", allow: false }, '{"allow":false,"type":"permission"}'],
    [
      { type: "question", answers: { "b?": ["y", "x"], "a?": "one/two" }, notes: {} },
      '{"answers":{"a?":"one/two","b?":["y","x"]},"notes":{},"type":"question"}',
    ],
    [{ type: "question", notes: {} }, '{"answers":null,"notes":{},"type":"question"}'],
    [{ type: "shell", run: true }, '{"run":true,"type":"shell"}'],
    [{ type: "hold", send: false }, '{"send":false,"type":"hold"}'],
    [{ type: "terminal", go: true }, '{"go":true,"type":"terminal"}'],
  ];
  for (const [answer, expected] of cases) {
    const draft = written({ is: "reply", channel, request, answer });
    assert.equal(draft.content, `{"answer":${expected}}`);
  }
});

test("the frame limit is on the final content in bytes", () => {
  const around = Buffer.byteLength('{"markdown":""}');
  const text = (value: string): Outgoing => ({ is: "text", channel, text: value, files: [] });
  assert.equal(written(text("a".repeat(MAX_CONTENT - around))).content.length, MAX_CONTENT);
  const over = { is: "refused", why: "too-long" };
  assert.deepEqual(writeDraft(platform, text("a".repeat(MAX_CONTENT - around + 1))), over);
  // Fewer UTF-16 units than the limit, more bytes: é is 2, a quote is written as 2.
  assert.deepEqual(writeDraft(platform, text("é".repeat(MAX_CONTENT / 2))), over);
  assert.deepEqual(writeDraft(platform, text('"'.repeat(MAX_CONTENT / 2))), over);
});

test("a note is the field message of its thread's root: kind 11, its re the sender and the root's note name, its content {note}", () => {
  const self = bytes("a1".repeat(32));
  const rootRef = { device: bytes(root.device), name: bytes(root.name) };
  for (const text of ["Why it exists\nand where I left off", "", "😀".repeat(500)]) {
    const made = writeNote(nodePlatform, self, { is: "note", channel, thread: root, text });
    assert.ok(made.is === "draft", text);
    assert.deepEqual(made.channel, bytes(channel));
    assert.equal(made.draft.kind, 11);
    assert.deepEqual(made.draft.thread, rootRef);
    assert.deepEqual(made.draft.re, {
      device: self,
      name: fieldName(nodePlatform, rootRef, "note"),
    });
    assert.equal(made.draft.content, JSON.stringify({ note: text }));
    assert.equal(made.draft.to, undefined);
    assert.ok(fits(made.draft), "the protocol's table of kinds refuses the header");
  }
  const long = { is: "note", channel, thread: root, text: "x".repeat(501) } as const;
  assert.deepEqual(writeNote(nodePlatform, self, long), { is: "refused", why: "bad-input" });
});

test("writeDraft refuses a note: only writeNote, which knows the sender, writes one", () => {
  assert.deepEqual(writeDraft(platform, { is: "note", channel, thread: root, text: "x" }), {
    is: "refused",
    why: "bad-input",
  });
});

test("a state is the field message of its thread's root: kind 11, its re the sender and the root's state name, its content padded to 32 bytes", () => {
  const self = bytes("a1".repeat(32));
  const rootRef = { device: bytes(root.device), name: bytes(root.name) };
  for (const state of ["active", "verify", "publish", "done"] as const) {
    const made = writeState(nodePlatform, self, { is: "state", channel, thread: root, state });
    assert.ok(made.is === "draft", state);
    assert.deepEqual(made.channel, bytes(channel));
    assert.equal(made.draft.kind, 11);
    assert.deepEqual(made.draft.thread, rootRef);
    assert.deepEqual(made.draft.re, {
      device: self,
      name: fieldName(nodePlatform, rootRef, "state"),
    });
    assert.equal(made.draft.content, JSON.stringify({ state }).padEnd(32));
    assert.equal(made.draft.to, undefined);
    assert.ok(fits(made.draft), "the protocol's table of kinds refuses the header");
  }
});

test("writeDraft refuses a state, and what it writes into a thread is no field: a prompt, a typed word and a shell command", () => {
  const state = { is: "state", channel, thread: root, state: "done" } as const;
  assert.deepEqual(writeDraft(platform, state), { is: "refused", why: "bad-input" });
  for (const text of ["one more thing", "/status", "!ls"]) {
    const sent = written({
      is: "prompt",
      channel,
      bot: root.device,
      thread: root,
      text,
      files: [],
    });
    assert.equal(sent.kind, 2, text);
    assert.equal(sent.re, undefined, text);
  }
});
