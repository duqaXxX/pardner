/**
 * A prompt's files, from the fetched blob to what the agent reads (attachments design 3.4): real sealed messages
 * of `test/protocol/sequence.ts` fed to `Inbound`, each blob fetch answered by the test, and `content()` of the
 * message the core receives. The rules themselves are in `attachments.test.ts`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { attach, imagePositions } from "../../../src/chat/relay/attachments.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { hex } from "../../protocol/bot.ts";
import { fill } from "../../protocol/sequence.ts";
import { skipOnElectronNode } from "../../support/electron-node.ts";
import { IMAGE_LIMITS } from "../../support/image-limits.ts";
import { PLAIN_CAPABILITIES } from "../../support/plain-agent.ts";
import { rig, wait } from "./inbound-rig.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
/** The bytes held by array buffers once garbage is collected: what a fetched file costs while something holds it. */
const held = () => {
  gc();
  gc();
  return process.memoryUsage().arrayBuffers;
};

const MB = 1024 * 1024;
const png = (w: number, h: number) =>
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    0,
    0,
    w >> 8,
    w & 255,
    0,
    0,
    h >> 8,
    h & 255,
    8,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
const text = (name: string, bytes = "hello\n") => ({
  bytes: Buffer.from(bytes),
  type: "text/plain",
  name,
});
type R = ReturnType<typeof rig>;
type Item = { files: { id: Bytes; blob: Bytes }[] };

/** Answers every fetch `Inbound` asks for, one after another, with the blob of `item` it names. */
async function fetched(r: R, item: Item, count: number) {
  for (let at = 0; at < count; at++) {
    const asked = r.fetching.asked[at];
    assert.ok(asked);
    asked.answer(item.files.find((f) => hex(f.id) === hex(asked.blob))?.blob);
    await wait();
  }
}

/** The message the core receives for a prompt with these files. */
async function received(
  r: R,
  content: object,
  files: { bytes: Bytes; type: string; name: string }[],
) {
  const item = r.prompt(content, r.bot.id, files);
  await r.feed();
  await fetched(r, item, files.length);
  await r.echo();
  const message = r.messages[0];
  assert.ok(message);
  return { item, message };
}

test("an image and a file reach the agent as an image part and a saved path, once", async () => {
  const r = rig();
  const shot = png(20, 10);
  const { item, message } = await received(r, { text: "look" }, [
    { bytes: shot, type: "image/png", name: "s.png" },
    text("notes.txt"),
  ]);
  assert.equal(message.literal, true);
  assert.equal(message.text, "look");
  const path = join(r.uploads, `${hex(item.files[1]?.id as Bytes)}-notes.txt`);
  const prompt = await message.content();
  assert.deepEqual(prompt, [
    { type: "text", text: `look\n\nAttached files:\n- ${path}` },
    { type: "image", mediaType: "image/png", data: Buffer.from(shot).toString("base64") },
  ]);
  assert.equal(readFileSync(path, "utf8"), "hello\n");
  assert.equal(
    await message.content(),
    prompt,
    "the files are taken once: a second read gives the same prompt",
  );
  assert.equal(readdirSync(r.uploads).length, 1);
});

test("a prompt with no file is read as before, and is not literal", async () => {
  const r = rig();
  r.prompt({ text: "plain" });
  await r.feed();
  await r.echo();
  assert.deepEqual([r.messages[0]?.literal, await r.messages[0]?.content()], [false, "plain"]);
  assert.equal(existsSync(r.uploads), false);
});

test("a file the rules refuse stops the message: the owner reads why, in the prompt's answer, and nothing is saved", async () => {
  const r = rig();
  const { item, message } = await received(r, { text: "go", thread: undefined }, [
    text("a.txt"),
    { bytes: Buffer.from("MZ"), type: "application/x-msdownload", name: "bad.exe" },
  ]);
  assert.equal(await message.content(), null);
  const answer = r.queued.find((q) => q.draft.kind === 5);
  assert.ok(answer);
  assert.deepEqual(answer.draft.re, { device: r.app.id, name: item.name });
  assert.match(
    answer.draft.content,
    /Nothing was sent to the bot: `bad\.exe` is a `application\/x-msdownload` file/,
  );
  assert.equal(existsSync(r.uploads), false, "a refused message leaves no copy behind");
  message.handled?.(false);
  await wait();
  assert.equal(r.queued.filter((q) => q.draft.kind === 5).length, 1, "one answer per prompt");
});

test("the chat applies the limits of the agent the daemon runs, read when the message is", async () => {
  const r = rig();
  const big = [{ bytes: png(500, 500), type: "image/png", name: "big.png" }];
  r.images.limits = PLAIN_CAPABILITIES.images; // smaller than the rules, which pass this image
  const { message } = await received(r, { text: "go" }, big);
  assert.equal(await message.content(), null);
  assert.match(
    r.queued.find((q) => q.draft.kind === 5)?.draft.content ?? "",
    /`big\.png` is 500x500 px, over the 100x100 px/,
  );
});

test("an agent that reads no images has them refused with the type's reason", async () => {
  const r = rig();
  r.images.limits = undefined;
  const { message } = await received(r, { text: "go" }, [
    { bytes: png(10, 10), type: "image/png", name: "s.png" },
  ]);
  assert.equal(await message.content(), null);
  assert.match(
    r.queued.find((q) => q.draft.kind === 5)?.draft.content ?? "",
    /`s\.png` is an image of type `image\/png`/,
  );
});

test("an image whose header gives no side is refused with its type's reason", async () => {
  const r = rig();
  const { message } = await received(r, { text: "go" }, [
    { bytes: Buffer.from("not a png"), type: "image/png", name: "x.png" },
  ]);
  assert.equal(await message.content(), null);
  assert.match(
    r.queued.find((q) => q.draft.kind === 5)?.draft.content ?? "",
    /`x\.png` is an image of type `image\/png`/,
  );
});

test("a prompt whose blob the relay does not give is not read, as before", async () => {
  const r = rig();
  r.prompt({ text: "go" }, r.bot.id, [text("a.txt")]);
  await r.feed();
  r.fetching.asked[0]?.answer(undefined);
  await wait();
  assert.deepEqual(
    r.queued.map((q) => q.draft.kind),
    [7],
  );
  assert.equal(r.messages.length, 0);
});

// D2 on the bot: the fetched bytes leave memory once saved or put in the prompt (ledger G).
test("the fetched bytes leave memory when the files are saved", {
  skip: skipOnElectronNode(
    "`process.memoryUsage().arrayBuffers` does not count the buffers Electron allocates",
  ),
}, async () => {
  const r = rig();
  const item = r.prompt({ text: "big" }, r.bot.id, [text("big.txt", "x".repeat(40 * MB))]);
  await r.feed();
  const before = held(); // the sealed file the test holds, and the ciphertext `Inbound` waits for
  await fetched(r, item, 1);
  assert.ok(held() - before > 30 * MB, "the opened file waits for the start to be read back");
  await r.echo();
  const message = r.messages[0];
  assert.ok(message);
  assert.ok(held() - before > 30 * MB, "and for the core to take the message");
  assert.equal(typeof (await message.content()), "string");
  assert.ok(held() - before < 10 * MB, "once saved, nothing of it is held");
});

test("a prompt deleted during its fetch frees its bytes when its start is dropped", {
  skip: skipOnElectronNode(
    "`process.memoryUsage().arrayBuffers` does not count the buffers Electron allocates",
  ),
}, async () => {
  const r = rig();
  const item = r.prompt({ text: "big" }, r.bot.id, [text("big.txt", "x".repeat(40 * MB))]);
  await r.feed();
  const before = held();
  await fetched(r, item, 1);
  assert.deepEqual(
    r.queued.map((q) => q.draft.kind),
    [3],
  );
  assert.ok(held() - before > 30 * MB);
  r.covering.on = true; // a deletion read covers the prompt: its start never lands
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: {},
    position: 1,
  } as never);
  await wait();
  assert.ok(held() - before < 10 * MB, "the reader no longer holds the file");
  await r.echo(); // even a start read back finds nothing to run
  assert.equal(r.messages.length, 0);
});

test("a whole-channel deletion of another channel leaves a pending prompt, and its files, alone", async () => {
  const r = rig();
  const other = fill(7, 32);
  r.prompt({ text: "run me" });
  await r.feed();
  assert.deepEqual(
    r.queued.map((q) => q.draft.kind),
    [3],
  );
  r.covering.on = true;
  r.covering.channel = other; // a deletion of `other` is read before the start of the prompt in the default channel
  r.inbound.take({ do: "deletion", channel: other, deletion: {}, position: 99 } as never);
  await r.echo();
  assert.equal(r.messages.length, 1, "the prompt of its own channel runs");
});

// Images in place (expanded composer design 4.2 and 4.3): `images` says where each image sits in the text.
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const b64 = (data: Uint8Array) => Buffer.from(data).toString("base64");
const imageAt = (data: Uint8Array) => ({ type: "image", mediaType: "image/png", data: b64(data) });
const words = (text: string) => ({ type: "text", text });

test("images reach the agent at their place in the text, the files list ending it", async () => {
  const r = rig();
  const one = png(20, 10);
  const two = png(30, 10);
  const content = "look [Image 1] and [Image 2] ok";
  const { item, message } = await received(
    r,
    {
      text: content,
      images: [
        { at: 14, sha256: sha(one), name: "one.png" },
        { at: 28, sha256: sha(two), name: "two.png" },
      ],
    },
    [
      { bytes: two, type: "image/png", name: "two.png" },
      text("notes.txt"),
      { bytes: one, type: "image/png", name: "one.png" },
    ],
  );
  const path = join(r.uploads, `${hex(item.files[1]?.id as Bytes)}-notes.txt`);
  assert.deepEqual(await message.content(), [
    words("look [Image 1]"),
    imageAt(one),
    words(" and [Image 2]"),
    imageAt(two),
    words(` ok\n\nAttached files:\n- ${path}`),
  ]);
  assert.equal(message.text, content, "the text the core reads is the one the owner wrote");
});

test("a malformed images key is skipped whole: the prompt is the one of a body without it", async () => {
  const shot = png(20, 10);
  const files = [{ bytes: shot, type: "image/png", name: "s.png" }, text("n.txt")];
  const plain = async (content: object) => {
    const r = rig();
    const { item, message } = await received(r, content, files);
    const path = join(r.uploads, `${hex(item.files[1]?.id as Bytes)}-n.txt`);
    return JSON.stringify(await message.content()).replaceAll(path, "<path>");
  };
  const body = "a [Image 1] b";
  const today = await plain({ text: body });
  assert.match(today, /Attached files/);
  const good = { at: 11, sha256: sha(shot) };
  for (const images of [
    "images",
    { at: 11, sha256: sha(shot) },
    [good, { at: 11, sha256: sha(shot) }],
    [{ ...good, at: 99 }],
    [{ ...good, sha256: sha(shot).toUpperCase().replace(/[0-9]/g, "A") }],
    [good, null],
  ]) {
    assert.equal(await plain({ text: body, images }), today, JSON.stringify(images));
  }
  // The same body with a well-formed key is not the same prompt: the test above is not vacuous.
  assert.notEqual(await plain({ text: body, images: [good] }), today);
});

test("an older body with no images key gives today's prompt", async () => {
  const r = rig();
  const shot = png(20, 10);
  const { message } = await received(r, { text: "look [Image 1] here" }, [
    { bytes: shot, type: "image/png", name: "s.png" },
  ]);
  assert.deepEqual(await message.content(), [words("look [Image 1] here"), imageAt(shot)]);
});

test("an entry whose digest matches no image is dropped alone", async () => {
  const r = rig();
  const shot = png(20, 10);
  const { message } = await received(
    r,
    {
      text: "a [Image 1] b [Image 2] c",
      images: [
        { at: 11, sha256: "0".repeat(64) },
        { at: 23, sha256: sha(shot) },
      ],
    },
    [{ bytes: shot, type: "image/png", name: "s.png" }],
  );
  assert.deepEqual(await message.content(), [
    words("a [Image 1] b [Image 2]"),
    imageAt(shot),
    words(" c"),
  ]);
});

test("a list with no at puts the images after the text in its order, each after its words", async () => {
  const r = rig();
  const one = png(20, 10);
  const two = png(30, 10);
  const { item, message } = await received(
    r,
    {
      text: "compare these",
      images: [
        { sha256: sha(two), name: "two.png" },
        { sha256: sha(one), name: "one.png" },
      ],
    },
    [
      { bytes: one, type: "image/png", name: "one.png" },
      text("notes.txt"),
      { bytes: two, type: "image/png", name: "two.png" },
    ],
  );
  const path = join(r.uploads, `${hex(item.files[1]?.id as Bytes)}-notes.txt`);
  assert.deepEqual(await message.content(), [
    words("compare these"),
    words("[Image 1]"),
    imageAt(two),
    words("[Image 2]"),
    imageAt(one),
    words(`Attached files:\n- ${path}`),
  ]);
  assert.equal(message.text, "compare these", "the text the core reads is the one the owner wrote");
});

test("a list mixing the forms is skipped whole: the prompt is the one of a body without it", async () => {
  const shot = png(20, 10);
  const files = [{ bytes: shot, type: "image/png", name: "s.png" }, text("n.txt")];
  const plain = async (content: object) => {
    const r = rig();
    const { item, message } = await received(r, content, files);
    const path = join(r.uploads, `${hex(item.files[1]?.id as Bytes)}-n.txt`);
    return JSON.stringify(await message.content()).replaceAll(path, "<path>");
  };
  const body = "a [Image 1] b";
  const today = await plain({ text: body });
  for (const images of [
    [{ at: 11, sha256: sha(shot) }, { sha256: sha(shot) }],
    [{ sha256: sha(shot) }, { at: 11, sha256: sha(shot) }],
  ])
    assert.equal(await plain({ text: body, images }), today, JSON.stringify(images));
  // The same entries as a list of the second form are not the same prompt: the test above is not vacuous.
  assert.notEqual(await plain({ text: body, images: [{ sha256: sha(shot) }] }), today);
});

test("a message with images keys and no file reads as text, as today", async () => {
  const r = rig();
  r.prompt({ text: "hello [Image 1]", images: [{ at: 15, sha256: "0".repeat(64) }] });
  await r.feed();
  await r.echo();
  assert.equal(await r.messages[0]?.content(), "hello [Image 1]");
});

// The vectors the app's tests rebuild (`prompt-images-content.json`): the bot takes the positions each case says.
type Vector = {
  name: string;
  kind?: number;
  content: { text: string; images?: unknown };
  files: { name: string; type: string; sha256?: string }[];
  positions?: { at?: number; sha256: string }[] | null;
  parts?: ({ text: string } | { image: string })[];
  appBuilt?: boolean;
};
const vectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/prompt-images-content.json", import.meta.url),
    "utf8",
  ),
) as { bytes: Record<string, { utf8: string }>; cases: Vector[] };

test("the digests of the vectors are those of their synthetic bytes", () => {
  assert.ok(Object.keys(vectors.bytes).length >= 2);
  for (const [digest, { utf8 }] of Object.entries(vectors.bytes)) {
    assert.equal(sha(Buffer.from(utf8)), digest);
  }
});

test("the vectors cover every kind of case the design names", () => {
  const names = vectors.cases.map((c) => c.name).join("\n");
  for (const kind of [
    /middle/,
    /emoji/,
    /very end/,
    /only an image/,
    /at is negative/,
    /past the text/,
    /not an integer/,
    /offsets repeat/,
    /offsets fall/,
    /surrogate pair/,
    /sha256 is short/,
    /sha256 is uppercase/,
    /matches no file/,
    /same bytes/,
    /no images key/,
    /form 2: two images in the order/,
    /form 2: an image the list does not name/,
    /form 2: a digest that matches no file/,
    /form 2: an entry with no name/,
    /form 2: the images of a kind 1/,
    /mixing the forms, the first/,
    /mixing the forms, the second/,
  ]) {
    assert.match(names, kind);
  }
  assert.ok(vectors.cases.some((c) => c.appBuilt === true));
  assert.ok(vectors.cases.some((c) => c.positions === null));
});

// The bot reads the images of a prompt only: a kind 1 case is the app reader's.
for (const c of vectors.cases.filter((c) => c.kind !== 1)) {
  test(`the bot takes the positions of the vector: ${c.name}`, () => {
    const got = imagePositions(c.content.images, c.content.text);
    assert.deepEqual(got ?? null, c.positions);
  });
}

// The vectors' bytes are text, which the bot would refuse as an image: each digest stands for a picture of its own here, and the case's entries
// and expected parts are read through that map, so the prompt is the one `attach` builds.
const pictures = new Map(
  Object.keys(vectors.bytes).map((digest, n) => [digest, png(20 + n, 10)] as const),
);
const realDigest = (digest: string) => {
  const picture = pictures.get(digest);
  return picture ? sha(picture) : digest;
};

for (const c of vectors.cases.filter((c) => c.parts)) {
  test(`the bot builds the prompt of the vector: ${c.name}`, async () => {
    const entries = (c.content.images as { sha256: string }[]).map((e) => ({
      ...e,
      sha256: realDigest(e.sha256),
    }));
    const positions = imagePositions(entries, c.content.text) ?? [];
    const bytes = c.files.map((f) => pictures.get(f.sha256 ?? "") as Uint8Array);
    const files = c.files.map((f) => ({
      blob: new Uint8Array(32),
      fileKey: new Uint8Array(32),
      size: 0,
      type: f.type,
      name: f.name,
    }));
    const got = await attach(c.content.text, files, bytes, "", IMAGE_LIMITS, positions);
    const part = (p: NonNullable<Vector["parts"]>[number]) =>
      "text" in p ? words(p.text) : imageAt(pictures.get(p.image) as Uint8Array);
    assert.deepEqual(got, c.parts?.map(part));
  });
}
