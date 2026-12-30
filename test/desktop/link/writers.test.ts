/**
 * The app's writers of the protocol (P1 design 2.6): what `channels:send` becomes, one row of the
 * table at a time. The expected contents are written out whole
 * (sorted keys, no escaped slash).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type ArgOf, REQUESTS } from "../../../app/host-interface.ts";
import { writeDraft, writeNote, writeState } from "../../../app/link/writers.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import { fieldName } from "../../../src/protocol/fields.ts";
import { readImageList } from "../../../src/protocol/image-list.ts";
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

test("a prompt's beside is written when the link says not to ask, and left out otherwise", () => {
  const content = (beside?: boolean) => {
    const prompt: Outgoing = { is: "prompt", channel, bot, text: "go", files: [] };
    const out = writeDraft(platform, prompt, beside);
    assert.ok(out.is === "draft");
    return out.draft.content;
  };
  assert.equal(content(true), '{"beside":true,"text":"go"}');
  assert.equal(content(false), '{"text":"go"}');
  assert.equal(content(), '{"text":"go"}');
});

test("a prompt's start is written as a sorted key, in the shape of the channel's defaults on the wire", () => {
  const start = (choice: object) =>
    written({ is: "prompt", channel, bot, text: "go", files: [], start: choice as never }).content;
  assert.equal(
    start({ model: "opus", effort: "high", mode: "plan" }),
    '{"start":{"effort":"high","mode":"plan","model":"opus"},"text":"go"}',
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

test("an agent's request is written with its run and, after the first answer, what the window holds", () => {
  const ask = (have?: string) =>
    written({
      is: "prompt",
      channel,
      bot,
      text: "/agent",
      files: [],
      open: true,
      panel: "agent",
      about: { channel: bot, thread: "t:1" },
      run: "s/a",
      ...(have !== undefined && { have }),
    }).content;
  const about = `{"about":{"channel":"${bot}","thread":"t:1"},`;
  assert.equal(ask(), `${about}"open":true,"panel":"agent","run":"s/a","text":"/agent"}`);
  assert.equal(
    ask("h1"),
    `${about}"have":"h1","open":true,"panel":"agent","run":"s/a","text":"/agent"}`,
  );
});

test("a card request is written with the changed fields, a removal as null, and the old copy as its seed", () => {
  const made = written({
    is: "prompt",
    channel,
    bot,
    text: "/card",
    files: [],
    open: true,
    panel: "card",
    card: { name: null, description: "d" },
    seed: { name: "Old" },
  }).content;
  assert.equal(
    made,
    '{"card":{"description":"d","name":null},"open":true,"panel":"card","seed":{"name":"Old"},"text":"/card"}',
  );
});

test("an update's `restart` is written beside its `expect`, for the bot to cut the running work or wait", () => {
  const { content } = written({
    is: "prompt",
    channel,
    bot,
    text: "/update",
    files: [],
    open: true,
    panel: "update",
    expect: "0.18.0",
    restart: "now",
  });
  assert.equal(
    content,
    '{"expect":"0.18.0","open":true,"panel":"update","restart":"now","text":"/update"}',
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

test("a list of images is written in its order, a digest for each, for a prompt and for a text to people", () => {
  const second = { bytes: new Uint8Array([9]), type: "image/png", name: "été 2.png" };
  const digest = (b: Bytes) => createHash("sha256").update(b).digest("hex");
  const images = [{ name: "été 2.png" }, { name: "image-1.png" }, { name: "image-1.png" }];
  const entries = `[{"name":"été 2.png","sha256":"${digest(second.bytes)}"},{"name":"image-1.png","sha256":"${digest(png.bytes)}"},{"name":"image-1.png","sha256":"${digest(png.bytes)}"}]`;
  const prompt = written({
    is: "prompt",
    channel,
    bot,
    text: "look",
    files: [png, second],
    images,
  });
  assert.equal(prompt.kind, 2);
  assert.equal(prompt.content, `{"images":${entries},"text":"look"}`);
  const text = written({ is: "text", channel, text: "look", files: [png, second], images });
  assert.equal(text.kind, 1);
  assert.equal(text.content, `{"images":${entries},"markdown":"look"}`);
  assert.deepEqual(text.files, [png, second]);
  // The bot reads the list the app writes, the text not read.
  const read = readImageList(JSON.parse(prompt.content).images);
  assert.deepEqual(
    read?.map(({ sha256 }) => ({ sha256 })),
    [
      { sha256: digest(second.bytes) },
      { sha256: digest(png.bytes) },
      { sha256: digest(png.bytes) },
    ],
  );
  // Nothing to say: a text to people with no images is as before, an empty list included.
  for (const none of [undefined, []])
    assert.equal(
      written({ is: "text", channel, text: "x", files: [], images: none }).content,
      '{"markdown":"x"}',
    );
});

test("an image of a text to people whose name is in no file, or on two, is refused", () => {
  for (const files of [[], [png, { ...png, bytes: new Uint8Array([9]) }]]) {
    const made = writeDraft(platform, {
      is: "text",
      channel,
      text: "x",
      files,
      images: [{ name: png.name }],
    });
    assert.deepEqual(made, { is: "refused", why: "bad-input" });
  }
});

test("an image whose name is in no file is refused", () => {
  for (const files of [[], [png]]) {
    const made = writeDraft(platform, {
      is: "prompt",
      channel,
      bot,
      text: "x",
      files,
      images: [{ name: "other.png" }],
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
    images: [{ name: png.name }],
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

test("the five answer shapes, and a skipped question as answers: null", () => {
  type Answer = Extract<Outgoing, { is: "reply" }>["answer"];
  const cases: [Answer, string][] = [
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
