/**
 * The rules for the files of a prompt (attachments design 3.4), ported from the earlier Slack product's `attachments.test.ts`
 * (`d53e17c^`). The Slack download tests and the tests of a Slack file object's fields have no counterpart: the
 * bot holds the opened bytes and reads their size and an image's side from them. The new ones are the image
 * headers, the saved name cut in bytes, and the folder.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { readdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { ImageLimits } from "../../../src/agent/seam.ts";
import {
  attach as attachWith,
  imagePositions,
  imageSize,
  imagesRefusal as imagesRefusalWith,
  KEEP_SECONDS,
  logger,
  prepareUploads,
  promptFor,
  refusal as refusalWith,
  SaveFailed,
  SWEEP_EVERY_SECONDS,
  save,
  savedName,
  sweepEvery,
} from "../../../src/chat/relay/attachments.ts";
import { MAX_BLOB } from "../../../src/protocol/files.ts";
import type { MessageFile } from "../../../src/protocol/messages.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { IMAGE_LIMITS } from "../../support/image-limits.ts";
import { PLAIN_CAPABILITIES } from "../../support/plain-agent.ts";

// The limits the chat applies are the agent's: the rules' figures, unless a test says otherwise (`null`: it reads no images).
const CLAUDE = IMAGE_LIMITS;
const PLAIN = PLAIN_CAPABILITIES.images as ImageLimits;
const IMAGE_LIMIT = CLAUDE.bytes;
const IMAGES_LIMIT = CLAUDE.total;
const IMAGES_PER_MESSAGE = CLAUDE.count;
const refusal = (type: string, bytes: Uint8Array, images: ImageLimits | null = CLAUDE) =>
  refusalWith(type, bytes, images ?? undefined);
const imagesRefusal = (
  files: Parameters<typeof imagesRefusalWith>[0],
  images: ImageLimits | null = CLAUDE,
) => imagesRefusalWith(files, images ?? undefined);
const attach = (
  text: string,
  files: Parameters<typeof attachWith>[1],
  opened: Parameters<typeof attachWith>[2],
  folder: string,
  images: ImageLimits | null = CLAUDE,
  positions?: Parameters<typeof attachWith>[5],
) => attachWith(text, files, opened, folder, images ?? undefined, positions);

const be16 = (n: number) => [n >> 8, n & 255];
const be32 = (n: number) => [...be16(n >>> 16), ...be16(n & 0xffff)];
const le16 = (n: number) => [n & 255, n >> 8];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, n >> 16];
const le32 = (n: number) => [...le16(n & 0xffff), ...le16(n >>> 16)];
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat());

const png = (w: number, h: number) =>
  bytes(
    [0x89, ...ascii("PNG"), 13, 10, 26, 10],
    be32(13),
    ascii("IHDR"),
    be32(w),
    be32(h),
    [8, 2, 0, 0, 0],
    [0, 0, 0, 0],
  );
const gif = (w: number, h: number) => bytes(ascii("GIF89a"), le16(w), le16(h), [0, 0, 0]);
/** A JPEG up to its frame header: `before` sits between the start of image and the first segment, `sof` is the frame's marker. */
const jpeg = (w: number, h: number, sof = 0xc0, before: number[] = []) =>
  bytes(
    [0xff, 0xd8],
    before,
    [0xff, 0xe0],
    be16(16),
    Array(14).fill(0),
    [0xff, sof],
    be16(17),
    [8],
    be16(h),
    be16(w),
    [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
  );
const riff = (chunk: number[]) =>
  bytes(ascii("RIFF"), le32(chunk.length + 4), ascii("WEBP"), chunk);
const vp8 = (w: number, h: number) =>
  riff([...ascii("VP8 "), ...le32(10), 0x10, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
const vp8l = (w: number, h: number) =>
  riff([...ascii("VP8L"), ...le32(5), 0x2f, ...le32(w - 1 + (h - 1) * 16384)]);
const vp8x = (w: number, h: number) =>
  riff([...ascii("VP8X"), ...le32(10), 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

const BLOB = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const BLOB_HEX = Buffer.from(BLOB).toString("hex");
const file = (type: string, name = "f.bin"): MessageFile => ({
  blob: BLOB,
  fileKey: new Uint8Array(32),
  size: 0,
  type,
  name,
});

function folderIn(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "pardner-test-"));
  t.after(() => {
    // A test may leave a folder unwritable or unreadable.
    for (const path of [join(root, "uploads"), root]) {
      try {
        chmodSync(path, 0o700);
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

const LAYOUTS: [string, Uint8Array][] = [
  ["PNG", png(640, 480)],
  ["JPEG baseline", jpeg(640, 480)],
  [
    "JPEG progressive, a standalone marker before the frame",
    jpeg(640, 480, 0xc2, [0xff, 0x01, 0xff, 0xff, 0xd0]),
  ],
  ["GIF", gif(640, 480)],
  ["WebP VP8", vp8(640, 480)],
  ["WebP VP8L", vp8l(640, 480)],
  ["WebP VP8X", vp8x(640, 480)],
];
for (const [name, image] of LAYOUTS) {
  test(`the side of an image is read from its header [${name}]`, () => {
    assert.deepEqual(imageSize(image), { width: 640, height: 480 });
  });
}

test("a header past 8000 px is read whole, in each layout's width", () => {
  assert.deepEqual(imageSize(png(70000, 9000)), { width: 70000, height: 9000 });
  assert.deepEqual(imageSize(jpeg(65535, 8001)), { width: 65535, height: 8001 });
  assert.deepEqual(imageSize(vp8x(16_000_000, 9)), { width: 16_000_000, height: 9 });
});

test("a JPEG that is cut, loops or has no frame header has no side", () => {
  const whole = jpeg(640, 480);
  assert.equal(imageSize(whole.subarray(0, 12)), null, "cut inside a segment");
  assert.equal(imageSize(whole.subarray(0, 22)), null, "cut before the frame's size");
  assert.equal(
    imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0])),
    null,
    "a segment of length 0 would loop",
  );
  assert.equal(
    imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 1])),
    null,
    "a segment of length 1 would loop",
  );
  assert.equal(
    imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0])),
    null,
    "a length past the end",
  );
  assert.equal(
    imageSize(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xc0, 0, 17])),
    null,
    "the scan starts before a frame",
  );
  assert.equal(imageSize(bytes([0xff, 0xd8, ...Array(50).fill(0xff)])), null, "fill bytes only");
  assert.equal(imageSize(new Uint8Array(0)), null);
});

test("other bytes have no side", () => {
  assert.equal(imageSize(png(1, 1).subarray(0, 20)), null);
  assert.equal(imageSize(gif(1, 1).subarray(0, 8)), null);
  assert.equal(imageSize(vp8(1, 1).subarray(0, 24)), null);
  assert.equal(imageSize(Buffer.from("not an image at all, only text")), null);
});

test("a PNG, a JPEG and a text file are accepted", () => {
  assert.equal(refusal("image/png", png(10, 10)), null);
  assert.equal(refusal("image/jpeg", jpeg(10, 10)), null);
  assert.equal(refusal("text/plain", Buffer.from("hello")), null);
});

test("an image whose side cannot be read is refused with its type's reason", () => {
  const reason = refusal("image/png", Buffer.from("png in name only"));
  assert.match(reason ?? "", /^is an image of type `image\/png`/);
  assert.equal(
    refusal("image/png", jpeg(10, 10)),
    reason,
    "the declared type must match the bytes",
  );
});

// An image past what the agent reads is refused with the reason.
const IMAGE_REFUSALS: [string, string, () => Uint8Array, RegExp][] = [
  [
    "heic",
    "image/heic",
    () => Buffer.from("x"),
    /^is an image of type `image\/heic`, and the bot reads only JPEG, PNG, GIF and WebP images$/,
  ],
  [
    "size",
    "image/png",
    () => new Uint8Array(IMAGE_LIMIT + 1),
    /^is 7,500,001 bytes, over the 7,500,000 bytes the bot accepts for an image$/,
  ],
  [
    "size that rounds to the limit's figure",
    "image/png",
    () => new Uint8Array(7_520_000),
    /^is 7,520,000 bytes, over the 7,500,000 bytes the bot accepts for an image$/,
  ],
  [
    "size that reads larger in megabytes",
    "image/png",
    () => new Uint8Array(8_000_000),
    /^is 7\.6 MB, over the 7\.2 MB the bot accepts for an image$/,
  ],
  [
    "side",
    "image/png",
    () => png(8001, 100),
    /^is 8001x100 px, over the 8000x8000 px the bot accepts for an image$/,
  ],
  ["height", "image/gif", () => gif(100, 8001), /^is 100x8001 px, /],
];
for (const [name, type, image, reason] of IMAGE_REFUSALS) {
  test(`an image past the agent s limits is refused with the reason [${name}]`, () => {
    assert.match(refusal(type, image()) ?? "", reason);
  });
}

test("the limits are the agent's: a figure under the rules' refuses an image they pass", () => {
  assert.equal(refusal("image/png", png(500, 500)), null);
  assert.match(
    refusal("image/png", png(500, 500), PLAIN) ?? "",
    /^is 500x500 px, over the 100x100 px the bot accepts for an image$/,
  );
  assert.match(
    refusal("image/png", new Uint8Array(PLAIN.bytes + 1), PLAIN) ?? "",
    /^is 1,001 bytes, over the 1,000 bytes the bot accepts for an image$/,
  );
  assert.equal(refusal("image/png", png(100, 100), PLAIN), null);
  // A type the agent does not list is refused with the type's reason, though the rules list it.
  assert.equal(
    refusal("image/jpeg", jpeg(10, 10), PLAIN),
    "is an image of type `image/jpeg`, and the bot reads only PNG and GIF images",
  );
  const image = { type: "image/png", bytes: new Uint8Array(10) };
  assert.equal(imagesRefusal(Array(PLAIN.count).fill(image), PLAIN), null);
  assert.equal(
    imagesRefusal(Array(PLAIN.count + 1).fill(image), PLAIN),
    "Nothing was sent to the bot: the message has 3 images, over the 2 one message takes.",
  );
  const heavy = { type: "image/png", bytes: new Uint8Array(PLAIN.bytes) };
  assert.match(
    imagesRefusal([heavy, heavy], PLAIN) ?? "",
    /^Nothing was sent to the bot: its images total 2,000 bytes, over the 1,500 bytes/,
  );
});

test("an agent that declares no images has every image refused with the type's reason, and no limit is read", async (t) => {
  assert.equal(
    refusal("image/png", png(10, 10), null),
    "is an image of type `image/png`, and the bot reads no images",
  );
  assert.equal(refusal("text/plain", Buffer.from("hello"), null), null, "files are not images");
  assert.equal(imagesRefusal([{ type: "image/png", bytes: new Uint8Array(1) }], null), null);
  const folder = join(folderIn(t), "uploads");
  const got = await attach("look", [file("image/png", "s.png")], [png(10, 10)], folder, null);
  assert.equal(
    (got as { refusal: string }).refusal,
    "Nothing was sent to the bot: `s.png` is an image of type `image/png`, and the bot reads no images. Send the message again without it.",
  );
});

test("the refusal lists only the declared types the chat can measure", () => {
  const limits = { ...PLAIN, types: ["image/heic", "image/png"] };
  assert.equal(
    refusal("image/jpeg", jpeg(10, 10), limits),
    "is an image of type `image/jpeg`, and the bot reads only PNG images",
  );
  assert.equal(
    refusal("image/jpeg", jpeg(10, 10), { ...PLAIN, types: ["image/heic"] }),
    "is an image of type `image/jpeg`, and the bot reads no images",
  );
  // A declared type the chat cannot measure is refused, whatever its bytes.
  assert.equal(
    refusal("image/heic", jpeg(10, 10), limits),
    "is an image of type `image/heic`, and the bot reads only PNG images",
  );
});

test("a declared type outside image/* is a file in the refusal, the total and the prompt alike", async (t) => {
  const limits = { ...PLAIN, types: ["image/png", "application/pdf"], count: 1 };
  assert.equal(refusal("application/pdf", new Uint8Array(10), limits), null);
  const pdf = { type: "application/pdf", bytes: new Uint8Array(10) };
  assert.equal(imagesRefusal([pdf, pdf], limits), null);
  const folder = join(folderIn(t), "uploads");
  const got = await attach(
    "see",
    [file("application/pdf", "a.pdf")],
    [Buffer.from("%PDF")],
    folder,
    limits,
  );
  assert.equal(typeof got, "string");
});

test("a file past the limit is refused", () => {
  assert.equal(
    refusal("text/plain", new Uint8Array(MAX_BLOB + 1)),
    "is 104,857,601 bytes, over the 104,857,600 bytes limit for a file",
  );
  assert.equal(
    refusal("text/plain", new Uint8Array(MAX_BLOB + 1024 * 1024)),
    "is 101 MB, over the 100 MB limit for a file",
  );
});

test("a saved name cannot leave the uploads folder", () => {
  assert.equal(savedName(BLOB, "../../etc/passwd"), `${BLOB_HEX}-passwd`);
  assert.equal(savedName(BLOB, ""), BLOB_HEX);
  assert.equal(savedName(BLOB, ".."), BLOB_HEX);
  assert.equal(savedName(BLOB, "a/b/./"), `${BLOB_HEX}-b`);
});

test("a saved name fits 255 bytes, keeps its extension and never cuts a character", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const name = `${"é\u{1F600}".repeat(60)}.tar.gz`; // 7 bytes a pair: 420 bytes before the extension
  const saved = savedName(BLOB, name);
  assert.ok(Buffer.byteLength(saved) <= 255, `${Buffer.byteLength(saved)} bytes`);
  assert.ok(saved.startsWith(`${BLOB_HEX}-é\u{1F600}`) && saved.endsWith(".gz"));
  assert.ok(!saved.includes("�"), "no character was cut");
  assert.equal(
    Buffer.byteLength(savedName(BLOB, "a".repeat(190))),
    255,
    "exactly 255 is kept whole",
  );
  assert.equal(
    savedName(BLOB, "a".repeat(191)),
    savedName(BLOB, "a".repeat(190)),
    "one byte more is cut",
  );
  const long = savedName(BLOB, `a.${"x".repeat(300)}`); // an extension that cannot fit is cut with the rest
  assert.ok(Buffer.byteLength(long) <= 255);
  const path = await save(folder, BLOB, name, Buffer.from("x")); // the file system takes the name
  assert.ok(existsSync(path));
});

test("text and files make a plain prompt", () => {
  const prompt = promptFor("Summarize this file.", [], ["/tmp/cws/F1-notes.txt"]);
  assert.equal(prompt, "Summarize this file.\n\nAttached files:\n- /tmp/cws/F1-notes.txt");
  assert.equal(promptFor("", [], ["/a", "/b"]), "Attached files:\n- /a\n- /b");
});

// The seam's image part is `{type, mediaType, data}`, and the Claude back end converts it to the SDK's block.
test("images make one message of content blocks", () => {
  const blocks = promptFor(
    "What is in this image?",
    [{ mediaType: "image/png", data: Buffer.from("\x89PNG", "latin1") }],
    [],
  );
  assert.deepEqual(blocks, [
    { type: "text", text: "What is in this image?" },
    {
      type: "image",
      mediaType: "image/png",
      data: Buffer.from("\x89PNG", "latin1").toString("base64"),
    },
  ]);
  const imageOnly = promptFor("", [{ mediaType: "image/png", data: Buffer.from("x") }], []);
  assert.ok(Array.isArray(imageOnly));
  assert.equal(imageOnly[0]?.type, "image");
});

test("a message takes at most ten images and fifteen megabytes", () => {
  // The maintainer, 2026-09-25: images stay in the history and are sent again at every turn.
  const image = { type: "image/png", bytes: new Uint8Array(1_000_000) };
  assert.equal(imagesRefusal(Array(IMAGES_PER_MESSAGE).fill(image)), null);
  assert.equal(
    imagesRefusal(Array(IMAGES_PER_MESSAGE + 1).fill(image)),
    `Nothing was sent to the bot: the message has ${IMAGES_PER_MESSAGE + 1} images, over the ${IMAGES_PER_MESSAGE} one message takes.`,
  );
  const big = { type: "image/png", bytes: new Uint8Array(IMAGE_LIMIT) };
  assert.equal(
    imagesRefusal([big, big, big]),
    "Nothing was sent to the bot: its images total 21.5 MB, over the 15 MB one message takes.",
  );
  const edge = { type: "image/png", bytes: new Uint8Array(IMAGES_LIMIT / 2 + 1) };
  assert.equal(
    imagesRefusal([edge, { ...edge, bytes: new Uint8Array(IMAGES_LIMIT / 2) }]),
    "Nothing was sent to the bot: its images total 15,728,641 bytes, over the 15,728,640 bytes one message takes.",
  );
  const pdf = { type: "application/pdf", bytes: new Uint8Array(MAX_BLOB) };
  assert.equal(imagesRefusal(Array(9).fill(pdf)), null, "files are paths");
});

test("saved files last three days", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const old = await save(folder, BLOB, "old.txt", Buffer.from("x"));
  const fresh = await save(folder, Uint8Array.of(2), "fresh.txt", Buffer.from("x"));
  const stamp = Date.now() / 1000 - KEEP_SECONDS - 60;
  await utimes(old, stamp, stamp);
  await prepareUploads(folder);
  assert.ok(!existsSync(old) && existsSync(fresh)); // a resumed session still finds its files
  assert.equal(KEEP_SECONDS, 3 * 24 * 3600); // the maintainer, 2026-09-25
});

test("a folder that is not private is never written", async (t) => {
  const root = folderIn(t);
  const folder = join(root, "uploads");
  mkdirSync(folder, { mode: 0o777 });
  chmodSync(folder, 0o777);
  await assert.rejects(save(folder, BLOB, "a.txt", Buffer.from("x")), {
    name: "SaveFailed",
    message: /not private/,
  });
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere, { mode: 0o700 });
  const link = join(root, "link");
  symlinkSync(elsewhere, link);
  await assert.rejects(save(link, BLOB, "a.txt", Buffer.from("x")), {
    name: "SaveFailed",
    message: /not private/,
  });
});

const READABLE = [
  "text/plain",
  "text/x-python",
  "application/pdf",
  "application/json",
  "application/x-yaml",
  "application/xml",
  "application/x-ipynb+json",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
];
for (const type of READABLE) {
  test(`common files pass [${type}]`, () => {
    assert.equal(refusal(type, Buffer.from("x")), null);
  });
}

const OTHERS: [string, string][] = [
  ["7z", "application/x-7z-compressed"],
  ["application/x-msdownload", "application/x-msdownload"],
  ["macro-enabled workbook", "application/vnd.ms-excel.sheet.macroenabled.12"],
  ["empty", ""],
];
for (const [name, type] of OTHERS) {
  test(`other files are refused with their type [${name}]`, () => {
    // The maintainer, 2026-09-25: the most common files only.
    const shown = type || "unknown";
    assert.equal(
      refusal(type, Buffer.from("x")),
      `is a \`${shown}\` file, and the bot passes on only text, source code, PDF, JSON, XML, YAML, notebook, Excel (.xls, .xlsx), Word (.docx), PowerPoint (.pptx) and zip files`,
    );
  });
}

test("a file that cannot be written says why", async (t) => {
  const folder = join(folderIn(t), "uploads");
  mkdirSync(folder, { mode: 0o500 }); // private, but not writable
  await assert.rejects(save(folder, BLOB, "a.txt", Buffer.from("x")), {
    name: "SaveFailed",
    message: /could not be saved/,
  });
});

test("a folder that is not private is logged at start", async (t) => {
  const folder = join(folderIn(t), "uploads");
  mkdirSync(folder, { mode: 0o777 });
  chmodSync(folder, 0o777);
  const warnings: string[] = [];
  t.mock.method(logger, "warning", (message: string) => warnings.push(message));
  await prepareUploads(folder);
  assert.ok(warnings.some((message) => message.includes("not private")));
});

// A large text file may come labelled `application/octet-stream` (measured with Slack by the earlier product, 2026-11-07,
// #183): the bytes decide.
const BINARY_REFUSAL = /^is a `application\/octet-stream` file, and the bot passes on only text/;

test("an octet-stream file is not refused by its type", () => {
  assert.equal(refusal("application/octet-stream", Buffer.from("x")), null);
});

test("an octet-stream file of valid UTF-8 is passed on", () => {
  assert.equal(
    refusal("application/octet-stream", Buffer.from("<html><body>héllo ☃</body></html>")),
    null,
  );
});

test("an octet-stream file with a NUL byte is refused as before", () => {
  assert.match(
    refusal("application/octet-stream", Buffer.from([0x3c, 0x68, 0x00, 0x3e])) ?? "",
    BINARY_REFUSAL,
  );
});

test("an octet-stream file of invalid UTF-8 is refused as before", () => {
  assert.match(
    refusal("application/octet-stream", Buffer.from([0x3c, 0xff, 0xfe, 0x3e])) ?? "",
    BINARY_REFUSAL,
  );
});

test("a text/plain file is not looked into", () => {
  assert.equal(refusal("text/plain", Buffer.from([0x00, 0xff])), null);
});

/** A `swept` callback and the wait for its next call: the pass's file work ends before it fires. */
function passes(): { swept: () => void; next: () => Promise<void> } {
  let count = 0;
  const waiting: Array<() => void> = [];
  return {
    swept: () => {
      count += 1;
      for (const wake of waiting.splice(0)) wake();
    },
    next: async () => {
      const seen = count;
      while (count === seen) await new Promise<void>((resolve) => waiting.push(resolve));
    },
  };
}

test("the sweep runs again while the daemon runs, and ends at the stop", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const clock = new FakeClock();
  const stop = new AbortController();
  const pass = passes();
  const swept = sweepEvery({ folder, clock, signal: stop.signal, swept: pass.swept });
  const old = await save(folder, BLOB, "old.txt", Buffer.from("x"));
  const fresh = await save(folder, Uint8Array.of(2), "fresh.txt", Buffer.from("x"));
  const stamp = Date.now() / 1000 - KEEP_SECONDS - 60;
  await utimes(old, stamp, stamp);
  await clock.advance(SWEEP_EVERY_SECONDS - 1);
  assert.ok(existsSync(old)); // not yet
  const first = pass.next();
  await clock.advance(1);
  await first;
  assert.ok(!existsSync(old) && existsSync(fresh));
  const later = await save(folder, Uint8Array.of(3), "later.txt", Buffer.from("x"));
  await utimes(later, stamp, stamp);
  stop.abort();
  await swept; // resolves at the stop
  await clock.advance(SWEEP_EVERY_SECONDS);
  assert.ok(existsSync(later)); // no sweep after the stop
});

test("the periodic sweep leaves a folder that is not private untouched", async (t) => {
  const folder = join(folderIn(t), "uploads");
  mkdirSync(folder, { mode: 0o777 });
  chmodSync(folder, 0o777);
  const old = join(folder, "old.txt");
  writeFileSync(old, "x");
  const stamp = Date.now() / 1000 - KEEP_SECONDS - 60;
  await utimes(old, stamp, stamp);
  const clock = new FakeClock();
  const stop = new AbortController();
  const pass = passes();
  const swept = sweepEvery({ folder, clock, signal: stop.signal, swept: pass.swept });
  const first = pass.next();
  await clock.advance(SWEEP_EVERY_SECONDS);
  await first; // a pass ran, and left the file
  assert.ok(existsSync(old));
  stop.abort();
  await swept;
});

test("a sweep that fails does not end the timer", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const clock = new FakeClock();
  const stop = new AbortController();
  const pass = passes();
  writeFileSync(folder, "a file where the folder should be");
  const swept = sweepEvery({ folder, clock, signal: stop.signal, swept: pass.swept });
  const failed = pass.next();
  await clock.advance(SWEEP_EVERY_SECONDS); // mkdir fails: logged, not thrown
  await failed;
  rmSync(folder);
  const old = await save(folder, BLOB, "old.txt", Buffer.from("x"));
  const stamp = Date.now() / 1000 - KEEP_SECONDS - 60;
  await utimes(old, stamp, stamp);
  const second = pass.next();
  await clock.advance(SWEEP_EVERY_SECONDS);
  await second;
  assert.ok(!existsSync(old));
  stop.abort();
  await swept;
});

// The whole message: the files are judged before any is saved.
test("a message with an image and files makes one prompt, the files saved and named", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const shot = png(20, 10);
  const note = Buffer.from("notes\n");
  const got = await attach(
    "look",
    [file("image/png", "s.png"), file("text/plain", "n.txt")],
    [shot, note],
    folder,
  );
  const path = join(folder, `${BLOB_HEX}-n.txt`);
  assert.deepEqual(got, [
    { type: "text", text: `look\n\nAttached files:\n- ${path}` },
    { type: "image", mediaType: "image/png", data: Buffer.from(shot).toString("base64") },
  ]);
  assert.deepEqual(await readdir(folder), [`${BLOB_HEX}-n.txt`]);
});

test("one file refused stops the whole message and saves nothing", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const got = await attach(
    "look",
    [file("text/plain", "n.txt"), file("application/x-msdownload", "bad`name.exe")],
    [Buffer.from("x"), Buffer.from("x")],
    folder,
  );
  assert.ok(typeof got === "object" && "refusal" in got);
  assert.match(
    got.refusal,
    /^Nothing was sent to the bot: `badname\.exe` is a `application\/x-msdownload` file, and the bot passes on only /,
  );
  assert.match(got.refusal, /\. Send the message again without it\.$/);
  assert.equal(existsSync(folder), false, "nothing was saved");
  const second = await attach(
    "",
    [file("application/octet-stream", "")],
    [Buffer.from([0, 1])],
    folder,
  );
  assert.ok(typeof second === "object" && "refusal" in second);
  assert.match(
    second.refusal,
    /^Nothing was sent to the bot: a file is a `application\/octet-stream` file/,
  );
});

test("a folder that is not private refuses the message with the reason", async (t) => {
  const folder = join(folderIn(t), "uploads");
  mkdirSync(folder, { mode: 0o777 });
  chmodSync(folder, 0o777);
  const got = await attach("", [file("text/plain", "n.txt")], [Buffer.from("x")], folder);
  assert.ok(typeof got === "object" && "refusal" in got);
  assert.match(got.refusal, /`n\.txt` could not be saved \(the uploads folder .* is not private\)/);
  assert.ok(new SaveFailed("x") instanceof Error);
});

test("a refused message leaves none of the files saved before the one that failed", async (t) => {
  const folder = join(folderIn(t), "uploads");
  mkdirSync(folder, { mode: 0o700 });
  mkdirSync(join(folder, savedName(BLOB, "b.txt"))); // a directory where the second file goes: its write fails
  const got = await attach(
    "",
    [file("text/plain", "a.txt"), file("text/plain", "b.txt")],
    [Buffer.from("a"), Buffer.from("b")],
    folder,
  );
  assert.ok(typeof got === "object" && "refusal" in got);
  assert.match(got.refusal, /^Nothing was sent to the bot: `b\.txt` could not be saved \(/);
  assert.deepEqual(await readdir(folder), [savedName(BLOB, "b.txt")], "a.txt was removed");
});

test("a folder that cannot be made refuses the file, as one that cannot be written does", async (t) => {
  const dir = folderIn(t);
  writeFileSync(join(dir, "plain"), "x");
  const folder = join(dir, "plain", "uploads"); // under a file
  await assert.rejects(save(folder, BLOB, "a.txt", Buffer.from("x")), {
    name: "SaveFailed",
    message: /^could not be saved \(/,
  });
  const got = await attach("", [file("text/plain", "n.txt")], [Buffer.from("x")], folder);
  assert.ok(typeof got === "object" && "refusal" in got);
  assert.match(got.refusal, /^Nothing was sent to the bot: `n\.txt` could not be saved \(/);
});

test("a declared type and name reach a refusal with no backtick or control character", () => {
  const dirty = "a`b\r\nc\0d\u001be\u2028f";
  const reason = refusal(`application/${dirty}`, new Uint8Array(1));
  assert.equal(
    reason,
    "is a `application/abcdef` file, and the bot passes on only text, source code, PDF, JSON, XML, YAML, notebook, Excel (.xls, .xlsx), Word (.docx), PowerPoint (.pptx) and zip files",
  );
  assert.equal(
    refusal(`image/${dirty}`, new Uint8Array(1)),
    "is an image of type `image/abcdef`, and the bot reads only JPEG, PNG, GIF and WebP images",
  );
  assert.match(refusal("`\n", new Uint8Array(1)) ?? "", /^is a `unknown` file/);
});

test("a declared name reaches the refusal clean, and the saved name keeps one line", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const dirty = "x`\r\ny\0z\u2029.exe";
  const got = await attach(
    "",
    [file("application/x-msdownload", dirty)],
    [Buffer.from("x")],
    folder,
  );
  assert.ok(typeof got === "object" && "refusal" in got);
  assert.match(got.refusal, /^Nothing was sent to the bot: `xyz\.exe` is a /);
  assert.equal(savedName(BLOB, "a\nb\rc\0d\u001be\u2028f.txt"), `${BLOB_HEX}-a_b_c_d_e_f.txt`);
  const ok = await attach("", [file("text/plain", "a\nb.txt")], [Buffer.from("x")], folder);
  assert.equal(typeof ok, "string");
  assert.equal(String(ok).split("\n").length, 2, "the Attached files list is one path per line");
});

// Images in place (expanded composer design 4.2 and 4.3): the app says where each image sits in the text.
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const piece = (data: string, at?: number, rank?: number) => ({
  mediaType: "image/png",
  data: Buffer.from(data),
  ...(at === undefined ? {} : { at }),
  ...(rank === undefined ? {} : { rank }),
});
const imagePart = (data: string) => ({
  type: "image",
  mediaType: "image/png",
  data: Buffer.from(data).toString("base64"),
});
const textPart = (text: string) => ({ type: "text", text });

test("an image goes after its slice of the text, and the rest of the text follows", () => {
  const text = "look [Image 1] and [Image 2] done";
  assert.deepEqual(promptFor(text, [piece("a", 14), piece("b", 28)], []), [
    textPart("look [Image 1]"),
    imagePart("a"),
    textPart(" and [Image 2]"),
    imagePart("b"),
    textPart(" done"),
  ]);
});

test("a slice that is empty or only whitespace is left out", () => {
  assert.deepEqual(promptFor("[Image 1]", [piece("a", 0)], []), [
    imagePart("a"),
    textPart("[Image 1]"),
  ]);
  assert.deepEqual(promptFor("[Image 1]\n [Image 2]", [piece("a", 9), piece("b", 20)], []), [
    textPart("[Image 1]"),
    imagePart("a"),
    textPart("\n [Image 2]"),
    imagePart("b"),
  ]);
  assert.deepEqual(promptFor("\n\t ", [piece("a", 0), piece("b", 2)], []), [
    imagePart("a"),
    imagePart("b"),
  ]);
});

test("a slice that has text keeps its whitespace as written", () => {
  assert.deepEqual(promptFor("  x  [Image 1]  y  ", [piece("a", 14)], []), [
    textPart("  x  [Image 1]"),
    imagePart("a"),
    textPart("  y  "),
  ]);
});

test("images no entry names go after the last slice, as today", () => {
  assert.deepEqual(promptFor("one [Image 1] two", [piece("a", 13), piece("z"), piece("y")], []), [
    textPart("one [Image 1]"),
    imagePart("a"),
    textPart(" two"),
    imagePart("z"),
    imagePart("y"),
  ]);
});

test("the list of files ends the last text part, or follows the images when the text ends on an image", () => {
  assert.deepEqual(promptFor("a [Image 1] b", [piece("x", 11)], ["/p"]), [
    textPart("a [Image 1]"),
    imagePart("x"),
    textPart(" b\n\nAttached files:\n- /p"),
  ]);
  assert.deepEqual(promptFor("a [Image 1]", [piece("x", 11), piece("z")], ["/p", "/q"]), [
    textPart("a [Image 1]"),
    imagePart("x"),
    imagePart("z"),
    textPart("Attached files:\n- /p\n- /q"),
  ]);
  assert.deepEqual(promptFor("a [Image 1] b", [piece("x", 11), piece("z")], ["/p"]), [
    textPart("a [Image 1]"),
    imagePart("x"),
    textPart(" b\n\nAttached files:\n- /p"),
    imagePart("z"),
  ]);
});

test("a text that is only images and a list gives the images, then the list", () => {
  assert.deepEqual(promptFor("", [piece("x", 0)], ["/p"]), [
    imagePart("x"),
    textPart("Attached files:\n- /p"),
  ]);
});

test("images with no position make today's prompt, byte for byte", () => {
  const images = [piece("a"), piece("b")];
  assert.deepEqual(promptFor("hello [Image 1]", images, ["/p"]), [
    textPart("hello [Image 1]\n\nAttached files:\n- /p"),
    imagePart("a"),
    imagePart("b"),
  ]);
  assert.deepEqual(promptFor("", images, ["/p"]), [
    textPart("Attached files:\n- /p"),
    imagePart("a"),
    imagePart("b"),
  ]);
});

const entry = (at: number, data: string) => ({ at, sha256: sha(Buffer.from(data)) });

test("a well-formed list of positions is read, whatever extra keys an entry has", () => {
  const text = "a [Image 1] b";
  assert.deepEqual(imagePositions([{ ...entry(11, "x"), name: "x.png", extra: 1 }], text), [
    entry(11, "x"),
  ]);
  assert.deepEqual(imagePositions([entry(0, "x"), entry(text.length, "y")], text), [
    entry(0, "x"),
    entry(text.length, "y"),
  ]);
  assert.deepEqual(imagePositions([], text), []);
});

test("the whole key is skipped when anything is malformed", () => {
  const text = "a 😀 b";
  const good = entry(2, "x");
  const bad: [string, unknown][] = [
    ["not a list", { at: 2, sha256: good.sha256 }],
    ["not a list (a string)", "images"],
    ["an entry that is no record", [good, 3]],
    ["an entry that is a list", [good, []]],
    ["an entry that is null", [null]],
    ["at is negative", [{ ...good, at: -1 }]],
    ["at is past the text", [{ ...good, at: text.length + 1 }]],
    ["at is fractional", [{ ...good, at: 1.5 }]],
    ["at is a string", [{ ...good, at: "2" }]],
    ["at is null", [{ ...good, at: null }]],
    ["one entry has no at and the other has", [good, { sha256: good.sha256, name: "x.png" }]],
    [
      "the first entry has no at and the second has",
      [{ sha256: good.sha256, name: "x.png" }, good],
    ],
    ["a form 2 entry with a short digest", [{ sha256: "ab", name: "x.png" }]],
    ["a form 2 entry with no digest", [{ name: "x.png" }]],
    ["a form 2 list with an entry that is no record", [{ sha256: good.sha256, name: "x.png" }, 3]],
    ["at is not finite", [{ ...good, at: Number.POSITIVE_INFINITY }]],
    ["at is not a number", [{ ...good, at: Number.NaN }]],
    ["offsets repeat", [good, good]],
    ["offsets fall", [entry(5, "y"), good]],
    ["at is inside a surrogate pair", [{ ...good, at: 3 }]],
    ["a malformed entry after good ones", [good, entry(5, "y"), { at: 6, sha256: "ab" }]],
    ["sha256 is short", [{ ...good, sha256: good.sha256.slice(1) }]],
    ["sha256 is long", [{ ...good, sha256: `${good.sha256}0` }]],
    [
      "sha256 is uppercase",
      [{ ...good, sha256: good.sha256.toUpperCase().replace(/[0-9]/g, "A") }],
    ],
    ["sha256 is not hex", [{ ...good, sha256: "g".repeat(64) }]],
    ["sha256 ends with a line break", [{ ...good, sha256: `${good.sha256.slice(1)}\n` }]],
    ["sha256 is missing", [{ at: 2 }]],
    ["sha256 is a number", [{ at: 2, sha256: 7 }]],
  ];
  for (const [what, value] of bad) assert.equal(imagePositions(value, text), undefined, what);
  // Either side of the pair is a legal place; only the middle is not.
  assert.deepEqual(imagePositions([{ ...good, at: 2 }], text), [good]);
  assert.deepEqual(imagePositions([{ ...good, at: 4 }], text), [{ ...good, at: 4 }]);
  assert.deepEqual(imagePositions([{ ...good, at: 0 }], ""), [{ ...good, at: 0 }]);
  assert.equal(imagePositions([{ ...good, at: 1 }], ""), undefined);
});

test("a list of entries with no at is the second form: read whole, the text not read", () => {
  const form2 = (data: string, name = `${data}.png`) => ({ sha256: sha(Buffer.from(data)), name });
  const list = [form2("x"), form2("y"), form2("x")];
  const want = list.map(({ sha256 }) => ({ sha256 }));
  // A digest repeated is valid; `text` has no part in it, so any text, even one of no length, reads the same.
  for (const text of ["", "look", "a 😀 b"]) assert.deepEqual(imagePositions(list, text), want);
  // `name` is the app reader's: the bot ignores it, as for the first form.
  assert.deepEqual(imagePositions([{ sha256: sha(Buffer.from("x")) }], ""), [
    { sha256: sha(Buffer.from("x")) },
  ]);
  assert.deepEqual(imagePositions([{ ...form2("x"), extra: 1 }], ""), [
    { sha256: sha(Buffer.from("x")) },
  ]);
});

test("a form 2 list in order: the text, then each image after its words, the files list last", () => {
  assert.deepEqual(
    promptFor("look", [piece("b", undefined, 1), piece("a", undefined, 0)], ["/p"]),
    [
      textPart("look"),
      textPart("[Image 1]"),
      imagePart("a"),
      textPart("[Image 2]"),
      imagePart("b"),
      textPart("Attached files:\n- /p"),
    ],
  );
  // No text: the first part is the first image's words; no list: the prompt ends on the last image.
  assert.deepEqual(promptFor("", [piece("a", undefined, 0)], []), [
    textPart("[Image 1]"),
    imagePart("a"),
  ]);
  assert.deepEqual(promptFor("  \n", [piece("a", undefined, 0)], []), [
    textPart("[Image 1]"),
    imagePart("a"),
  ]);
});

test("an image the form 2 list does not name follows the named ones, in file order, with no words", () => {
  assert.deepEqual(
    promptFor(
      "t",
      [piece("u1"), piece("a", undefined, 1), piece("b", undefined, 0), piece("u2")],
      [],
    ),
    [
      textPart("t"),
      textPart("[Image 1]"),
      imagePart("b"),
      textPart("[Image 2]"),
      imagePart("a"),
      imagePart("u1"),
      imagePart("u2"),
    ],
  );
});

test("a blank text is kept with no positions, as today, and left out when the images are placed by rank or by offset", () => {
  assert.deepEqual(promptFor("  ", [piece("u")], []), [textPart("  "), imagePart("u")]);
  assert.deepEqual(promptFor("  ", [piece("u")], ["/p"]), [
    textPart("  \n\nAttached files:\n- /p"),
    imagePart("u"),
  ]);
  // One named and one unnamed image: no text part, the words and the named image, the unnamed one, then the list.
  assert.deepEqual(promptFor("  ", [piece("u"), piece("n", undefined, 0)], ["/p"]), [
    textPart("[Image 1]"),
    imagePart("n"),
    imagePart("u"),
    textPart("Attached files:\n- /p"),
  ]);
  assert.deepEqual(promptFor("  ", [piece("u"), piece("n", 2)], ["/p"]), [
    imagePart("n"),
    imagePart("u"),
    textPart("Attached files:\n- /p"),
  ]);
});

test("attach reads a form 2 list: the order of the list, equal images in turn, an entry with no file dropped alone", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const shot = png(20, 10);
  const other = png(21, 10);
  const note = Buffer.from("notes\n");
  const image = (b: Uint8Array) => ({
    type: "image",
    mediaType: "image/png",
    data: Buffer.from(b).toString("base64"),
  });
  const got = await attach(
    "look",
    [
      file("image/png", "a.png"),
      file("text/plain", "n.txt"),
      file("image/png", "b.png"),
      file("image/png", "c.png"),
    ],
    [shot, note, other, shot],
    folder,
    CLAUDE,
    [
      { sha256: sha(other) },
      { sha256: "0".repeat(64) }, // a digest no file has: dropped, so the numbers do not skip
      { sha256: sha(shot) },
      { sha256: sha(note) }, // the digest of a file that is no image
      { sha256: sha(shot) },
    ],
  );
  const path = join(folder, `${BLOB_HEX}-n.txt`);
  assert.deepEqual(got, [
    textPart("look"),
    textPart("[Image 1]"),
    image(other),
    textPart("[Image 2]"),
    image(shot),
    textPart("[Image 3]"),
    image(shot),
    textPart(`Attached files:\n- ${path}`),
  ]);
  // Every entry matches no file: today's prompt, with no words.
  assert.deepEqual(
    await attach("look", [file("image/png", "a.png")], [shot], folder, CLAUDE, [
      { sha256: "0".repeat(64) },
    ]),
    [textPart("look"), image(shot)],
  );
});

test("attach puts each image at its place, matched by the digest of its bytes", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const one = png(20, 10);
  const two = png(30, 10);
  const text = "first [Image 1] second [Image 2] end";
  const got = await attach(
    text,
    [file("image/png", "two.png"), file("image/png", "one.png")],
    [two, one],
    folder,
    CLAUDE,
    [
      { at: 15, sha256: sha(one) },
      { at: 32, sha256: sha(two) },
    ],
  );
  assert.deepEqual(got, [
    textPart("first [Image 1]"),
    { type: "image", mediaType: "image/png", data: Buffer.from(one).toString("base64") },
    textPart(" second [Image 2]"),
    { type: "image", mediaType: "image/png", data: Buffer.from(two).toString("base64") },
    textPart(" end"),
  ]);
});

test("two equal images match their entries in turn", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const shot = png(20, 10);
  const other = png(21, 10);
  const text = "[Image 1][Image 2][Image 3]";
  const got = await attach(
    text,
    [file("image/png", "a.png"), file("image/png", "b.png"), file("image/png", "c.png")],
    [shot, other, shot],
    folder,
    CLAUDE,
    [
      { at: 9, sha256: sha(shot) },
      { at: 18, sha256: sha(shot) },
      { at: 27, sha256: sha(other) },
    ],
  );
  const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
  const image = (b: Uint8Array) => ({ type: "image", mediaType: "image/png", data: b64(b) });
  assert.deepEqual(got, [
    textPart("[Image 1]"),
    image(shot),
    textPart("[Image 2]"),
    image(shot),
    textPart("[Image 3]"),
    image(other),
  ]);
  // A third entry for two equal images has no image left: it is dropped alone.
  const short = await attach(
    "[Image 1][Image 2][Image 3]",
    [file("image/png", "a.png"), file("image/png", "b.png")],
    [shot, shot],
    folder,
    CLAUDE,
    [
      { at: 9, sha256: sha(shot) },
      { at: 18, sha256: sha(shot) },
      { at: 27, sha256: sha(shot) },
    ],
  );
  assert.deepEqual(short, [
    textPart("[Image 1]"),
    image(shot),
    textPart("[Image 2]"),
    image(shot),
    textPart("[Image 3]"),
  ]);
});

test("an entry that matches no image is dropped alone, the image going after the text", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const shot = png(20, 10);
  const note = Buffer.from("notes\n");
  const got = await attach(
    "a [Image 1] b [Image 2] c",
    [file("image/png", "s.png"), file("text/plain", "n.txt")],
    [shot, note],
    folder,
    CLAUDE,
    [
      { at: 11, sha256: "0".repeat(64) }, // a digest no file has
      { at: 23, sha256: sha(note) }, // the digest of a file that is no image
    ],
  );
  const path = join(folder, `${BLOB_HEX}-n.txt`);
  assert.deepEqual(got, [
    textPart(`a [Image 1] b [Image 2] c\n\nAttached files:\n- ${path}`),
    { type: "image", mediaType: "image/png", data: Buffer.from(shot).toString("base64") },
  ]);
  // One entry dropped, the other kept.
  const kept = await attach(
    "a [Image 1] b [Image 2] c",
    [file("image/png", "s.png")],
    [shot],
    folder,
    CLAUDE,
    [
      { at: 11, sha256: "0".repeat(64) },
      { at: 23, sha256: sha(shot) },
    ],
  );
  assert.deepEqual(kept, [
    textPart("a [Image 1] b [Image 2]"),
    { type: "image", mediaType: "image/png", data: Buffer.from(shot).toString("base64") },
    textPart(" c"),
  ]);
});

test("no positions, or an empty list, make today's prompt", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const shot = png(20, 10);
  const args = ["look [Image 1]", [file("image/png", "s.png")], [shot], folder] as const;
  const today = await attach(...args);
  assert.deepEqual(today, [
    textPart("look [Image 1]"),
    { type: "image", mediaType: "image/png", data: Buffer.from(shot).toString("base64") },
  ]);
  assert.deepEqual(await attach(...args, CLAUDE, []), today);
});

test("a refused message is refused whatever the positions say", async (t) => {
  const folder = join(folderIn(t), "uploads");
  const got = await attach(
    "x",
    [file("image/png", "s.png")],
    [Buffer.from("not an image")],
    folder,
    CLAUDE,
    [{ at: 1, sha256: sha(Buffer.from("not an image")) }],
  );
  assert.ok(typeof got === "object" && "refusal" in got);
});
