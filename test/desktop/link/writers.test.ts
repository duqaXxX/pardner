/**
 * The app's writers of the protocol (P1 design 2.6): what `channels:send` becomes, one row of the
 * table at a time. The expected contents are written out whole
 * (the fields in the table's order, no escaped slash).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type ArgOf, REQUESTS } from "../../../app/host-interface.ts";
import { writeDraft, writeNote, writeState } from "../../../app/link/writers.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import { readImageList } from "../../../src/protocol/image-list.ts";
import { mayQueue, rowOf } from "../../../src/protocol/items.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";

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
/** Whether the table lets an app queue `draft` into a conversation channel. */
const queueable = (draft: Parameters<typeof mayQueue>[0]) =>
  mayQueue(draft, { sender: bytes("a1".repeat(32)), by: "app", space: false });

/** The draft of a message the contract takes: a case the router would refuse proves nothing here. */
function written(message: Outgoing) {
  assert.ok(REQUESTS["channels:send"].arg.is({ message }), "not a message of the contract");
  const made = writeDraft(platform, message);
  assert.ok(made.is === "draft", `refused: ${made.is === "refused" && made.why}`);
  assert.deepEqual(made.channel, bytes(message.channel));
  assert.ok(queueable(made.draft), "the protocol's table refuses the header");
  return made.draft;
}

test("a text is the message row `text`, its content {markdown}, with the page's thread and files", () => {
  const draft = written({ is: "text", channel, thread: root, text: "see a/b", files: [png] });
  assert.equal(rowOf(draft), "text");
  assert.equal(draft.content, '{"markdown":"see a/b"}');
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.to, undefined);
  assert.equal(draft.re, undefined);
  assert.deepEqual(draft.files, [png]);
});

test("a message of a channel's composer has no thread, whatever it is", () => {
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
  assert.equal(content(true), '{"text":"go","beside":true}');
  assert.equal(content(false), '{"text":"go"}');
  assert.equal(content(), '{"text":"go"}');
});

test("a prompt's start is written in the shape of the channel's defaults on the wire, and no reader may skip it", () => {
  const start = (choice: object) =>
    written({ is: "prompt", channel, bot, text: "go", files: [], start: choice as never }).content;
  assert.equal(
    start({ model: "opus", effort: "high", mode: "plan" }),
    '{"text":"go","start":{"model":"opus","effort":"high","mode":"plan"},"needed":["start"]}',
  );
  // Plan with bypass is mode `bypass` with `plan: true`, as `wireDefaults` writes it.
  assert.equal(
    start({ plan: true, mode: "bypass", model: "default", effort: "default" }),
    '{"text":"go","start":{"model":"default","effort":"default","mode":"bypass","plan":true},"needed":["start"]}',
  );
  assert.equal(
    written({ is: "prompt", channel, bot, text: "go", files: [] }).content,
    '{"text":"go"}',
  );
});

test("a prompt is a message to the bot, its content {text} alone when it asks nothing more", () => {
  const draft = written({
    is: "prompt",
    channel,
    bot,
    thread: root,
    text: "go",
    files: [],
    images: [],
  });
  assert.equal(rowOf(draft), "prompt");
  assert.deepEqual(draft.to, bytes(bot));
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.content, '{"text":"go"}');
});

test("a prompt holds no command and no panel field: a control carries them", () => {
  for (const extra of [{ control: true }, { open: true }, { panel: "files" }, { run: "s" }]) {
    const message = { is: "prompt", channel, bot, text: "/x", files: [], ...extra };
    assert.equal(REQUESTS["channels:send"].arg.is({ message }), false, JSON.stringify(extra));
  }
});

/** A control to the bot in the channel, with `fields`. */
const control = (fields: object) =>
  written({ is: "control", channel, bot, files: [], ...fields } as Outgoing);

test("a control is the info row `control` to the bot, in the page's thread, its content the fields", () => {
  const draft = control({ thread: root, do: "set", model: "opus", effort: "high" });
  assert.equal(rowOf(draft), "control");
  assert.deepEqual(draft.to, bytes(bot));
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.re, undefined);
  assert.equal(draft.content, '{"do":"set","model":"opus","effort":"high"}');
  assert.equal(control({ do: "stop" }).content, '{"do":"stop"}');
});

test("a set names plan and bypass as fields no reader may skip, and sets no folder with null", () => {
  assert.equal(
    control({ do: "set", folder: "/srv/a b", plan: true, bypass: false }).content,
    '{"do":"set","folder":"/srv/a b","plan":true,"bypass":false,"needed":["plan","bypass"]}',
  );
  assert.equal(control({ do: "set", folder: null }).content, '{"do":"set","folder":null}');
});

test("an open names its path, from the tree with the panel's subject", () => {
  assert.equal(
    control({ do: "open", path: "a/b c.ts", thread: root }).content,
    '{"do":"open","path":"a/b c.ts"}',
  );
  assert.equal(
    control({ do: "open", path: "/a/é.ts", about: { thread: "t:1", channel: bot } }).content,
    `{"do":"open","path":"/a/é.ts","about":{"channel":"${bot}","thread":"t:1"}}`,
  );
});

test("a panel's own fields are written beside its name, an empty text kept", () => {
  const draft = control({
    panel: "issue",
    title: "Crash / on start",
    body: "",
    by: "Ana",
    template: { oid: "ab".repeat(20), file: "bug.yml" },
    answers: { "2": [true, false], "0": "v1", "1": ["a"] },
    sha: "cd".repeat(20),
    item: "pull",
    number: 7,
    files: [png],
  });
  assert.equal(
    draft.content,
    `{"panel":"issue","sha":"${"cd".repeat(20)}","item":"pull","number":7,"title":"Crash / on start","body":"","by":"Ana","template":{"file":"bug.yml","oid":"${"ab".repeat(20)}"},"answers":{"0":"v1","1":["a"],"2":[true,false]}}`,
  );
  assert.deepEqual(draft.files, [png]);
  assert.equal(
    control({ panel: "word", text: "/help" }).content,
    '{"panel":"word","text":"/help"}',
  );
});

test("an agent's request is written with its run and, after the first answer, what the window holds", () => {
  const ask = (have?: string) =>
    control({
      panel: "agent",
      about: { channel: bot, thread: "t:1" },
      run: "s/a",
      ...(have !== undefined && { have }),
    }).content;
  const head = `{"panel":"agent","about":{"channel":"${bot}","thread":"t:1"},"run":"s/a"`;
  assert.equal(ask(), `${head}}`);
  assert.equal(ask("h1"), `${head},"have":"h1"}`);
});

test("a card request is written with the changed fields, a removal as null, and the old copy as its seed", () => {
  assert.equal(
    control({ panel: "card", card: { name: null, description: "d" }, seed: { name: "Old" } })
      .content,
    '{"panel":"card","card":{"name":null,"description":"d"},"seed":{"name":"Old"}}',
  );
});

test("an update's `restart` is written beside its `expect`, for the bot to cut the running work or wait", () => {
  assert.equal(
    control({ panel: "update", expect: "0.18.0", restart: "now" }).content,
    '{"panel":"update","expect":"0.18.0","restart":"now"}',
  );
});

test("a control the table would not read back is refused as bad input", () => {
  const made = (fields: object) =>
    writeDraft(platform, { is: "control", channel, bot, files: [], ...fields } as Outgoing);
  const bad = { is: "refused", why: "bad-input" };
  assert.deepEqual(made({ do: "set", folder: "/a\nb" }), bad);
  assert.deepEqual(made({ do: "set", model: "o\u200bpus" }), bad);
});

test("a new issue's text past what one message holds is refused as too long", () => {
  const made = writeDraft(platform, {
    is: "control",
    channel,
    bot,
    files: [],
    panel: "issue",
    title: "t",
    body: "x".repeat(MAX_CONTENT),
  });
  assert.deepEqual(made, { is: "refused", why: "too-long" });
});

test("a list of images is written in its order, a digest for each, for a prompt and for a text to people", () => {
  const second = { bytes: new Uint8Array([9]), type: "image/png", name: "été 2.png" };
  const digest = (b: Bytes) => createHash("sha256").update(b).digest("hex");
  const images = [{ name: "été 2.png" }, { name: "image-1.png" }, { name: "image-1.png" }];
  const entry = (name: string, b: Bytes) => `{"sha256":"${digest(b)}","name":"${name}"}`;
  const entries = `[${entry("été 2.png", second.bytes)},${entry("image-1.png", png.bytes)},${entry("image-1.png", png.bytes)}]`;
  const prompt = written({
    is: "prompt",
    channel,
    bot,
    text: "look",
    files: [png, second],
    images,
  });
  assert.equal(rowOf(prompt), "prompt");
  assert.equal(prompt.content, `{"text":"look","images":${entries}}`);
  const text = written({ is: "text", channel, text: "look", files: [png, second], images });
  assert.equal(rowOf(text), "text");
  assert.equal(text.content, `{"markdown":"look","images":${entries}}`);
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

test("a reply is a decision to the request's sender, naming it, in the page's thread", () => {
  const draft = written({
    is: "reply",
    channel,
    request,
    thread: root,
    answer: { type: "permission", allow: true },
  });
  assert.equal(rowOf(draft), "decision");
  assert.deepEqual(draft.to, bytes(request.device));
  assert.deepEqual(draft.re, { device: bytes(request.device), name: bytes(request.name) });
  assert.deepEqual(draft.thread, { device: bytes(root.device), name: bytes(root.name) });
  assert.equal(draft.content, '{"answer":{"type":"permission","allow":true}}');
  assert.equal(draft.files, undefined);
});

test("the five answer shapes, and a skipped question as answers: null", () => {
  type Answer = Extract<Outgoing, { is: "reply" }>["answer"];
  const cases: [Answer, object][] = [
    [
      { type: "permission", allow: false },
      { type: "permission", allow: false },
    ],
    [
      { type: "question", answers: { "b?": ["y", "x"], "a?": "one/two" } },
      { type: "question", answers: { "b?": ["y", "x"], "a?": "one/two" } },
    ],
    [{ type: "question" }, { type: "question", answers: null }],
    [
      { type: "shell", run: true },
      { type: "shell", run: true },
    ],
    [
      { type: "hold", send: false },
      { type: "hold", send: false },
    ],
    [
      { type: "terminal", go: true },
      { type: "terminal", go: true },
    ],
  ];
  for (const [answer, expected] of cases) {
    const draft = written({ is: "reply", channel, request, answer });
    assert.deepEqual(JSON.parse(draft.content), { answer: expected });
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

test("a note is the field message of its thread's root: the row `note` in the root's thread, its content {note}", () => {
  const rootRef = { device: bytes(root.device), name: bytes(root.name) };
  for (const text of ["Why it exists\nand where I left off", "", "😀".repeat(500)]) {
    const made = writeNote({ is: "note", channel, thread: root, text });
    assert.ok(made.is === "draft", text);
    assert.deepEqual(made.channel, bytes(channel));
    assert.equal(rowOf(made.draft), "note");
    assert.deepEqual(made.draft.thread, rootRef);
    assert.equal(made.draft.re, undefined);
    assert.equal(made.draft.content, JSON.stringify({ note: text }));
    assert.equal(made.draft.to, undefined);
    assert.ok(queueable(made.draft), "the protocol's table refuses the header");
  }
  const long = { is: "note", channel, thread: root, text: "x".repeat(501) } as const;
  assert.deepEqual(writeNote(long), { is: "refused", why: "bad-input" });
});

test("writeDraft refuses a note: only writeNote writes one", () => {
  assert.deepEqual(writeDraft(platform, { is: "note", channel, thread: root, text: "x" }), {
    is: "refused",
    why: "bad-input",
  });
});

test("a state is the field message of its thread's root: the row `state`, its content padded to 32 bytes", () => {
  const rootRef = { device: bytes(root.device), name: bytes(root.name) };
  for (const state of ["active", "verify", "publish", "done"] as const) {
    const made = writeState({ is: "state", channel, thread: root, state });
    assert.ok(made.is === "draft", state);
    assert.deepEqual(made.channel, bytes(channel));
    assert.equal(rowOf(made.draft), "state");
    assert.deepEqual(made.draft.thread, rootRef);
    assert.equal(made.draft.re, undefined);
    assert.equal(made.draft.content, JSON.stringify({ state }).padEnd(32));
    assert.equal(made.draft.to, undefined);
    assert.ok(queueable(made.draft), "the protocol's table refuses the header");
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
    assert.equal(rowOf(sent), "prompt", text);
    assert.equal(sent.re, undefined, text);
  }
});
