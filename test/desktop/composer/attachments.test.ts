/**
 * What the page makes of a pasted or dropped file (`attachments/read.ts`), on fake ports:
 * reading, naming, refusing and the limits (the limits themselves are `composer-rules.ts`'s, tested in `rules.test.ts`: here only
 * that the page applies them), and the plan's U4 row. A fake "picture" is a real magic number, a tag of its size ("40x20") and padding.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, type Piece, SEAL, tooLarge } from "../../../app/composer-rules.ts";
import { renamed } from "../../../app/pages/composer/attachments/kinds.ts";
import {
  type Attachment,
  attachFiles,
  type Incoming,
  type Ports,
  type Source,
  THUMBNAIL_SIDE,
} from "../../../app/pages/composer/attachments/read.ts";
import { assemble } from "../../../app/pages/composer/model/outgoing.ts";

const MIB = 1024 * 1024;
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const MAGIC = {
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  gif: ascii("GIF89a"),
  webp: [...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")],
} as const;
const TAG_AT = 16;

/** A fake picture of `kind`: its magic number, then its dimensions as text at a fixed offset, then padding up to `size`. */
function picture(kind: keyof typeof MAGIC, width: number, height: number, size = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(size, TAG_AT + 16));
  bytes.set(MAGIC[kind]);
  bytes.set(ascii(`${width}x${height}`), TAG_AT);
  return bytes;
}

/** Bytes that Chromium cannot decode: a magic number of no kind the page knows, and no dimensions. */
const opaque = (size = 64) => new Uint8Array(size).fill(7);

function dimensions(bytes: Uint8Array) {
  const tag = String.fromCharCode(...bytes.slice(TAG_AT, TAG_AT + 16)).replace(/\0.*/s, "");
  const match = /^(\d+)x(\d+)$/.exec(tag);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined;
}

interface Fake extends Source {
  readonly data: Uint8Array;
}
/** A file as the page gets it; `size` says what the file claims when a test must not allocate it. */
const fake = (name: string, data: Uint8Array, type = "", size = data.length): Fake => ({
  name,
  type,
  size,
  data,
});
const dropped = (file: Fake): Incoming<Fake> => ({ file });
const pasted = (file: Fake): Incoming<Fake> => ({ file, nameless: true });

interface Rig {
  readonly ports: Ports<Fake>;
  readonly attached: Attachment[];
  readonly reads: string[];
  readonly encodes: { type: string; side: number; quality: number }[];
  ready: boolean;
}

function rig(
  options: {
    held?: Piece[];
    jpegSize?: (side: number) => number | undefined;
    readyAfter?: number;
    failRead?: string;
  } = {},
): Rig {
  const attached: Attachment[] = [];
  const reads: string[] = [];
  const encodes: Rig["encodes"] = [];
  let numbers = 0;
  const state: Rig = {
    attached,
    reads,
    encodes,
    ready: true,
    ports: {
      ready: () => state.ready,
      held: () => [...(options.held ?? []), ...attached],
      number: () => ++numbers,
      readBytes: async (file) => {
        reads.push(file.name);
        if (file.name === options.failRead) throw new Error("denied");
        const ready = options.readyAfter;
        if (ready !== undefined && reads.length >= ready) state.ready = false;
        return file.data;
      },
      decode: async (bytes) => dimensions(bytes),
      encode: async (bytes, type, side, quality) => {
        encodes.push({ type, side, quality });
        const size = side <= THUMBNAIL_SIDE ? 300 : (options.jpegSize ?? (() => 5000))(side);
        if (size === undefined) return undefined;
        const from = dimensions(bytes) ?? { width: 1, height: 1 };
        const scale = Math.min(1, side / Math.max(from.width, from.height));
        return picture(
          "jpeg",
          Math.round(from.width * scale),
          Math.round(from.height * scale),
          size,
        );
      },
      // The page's own draft takes the file before the call's first await, as `Ports.attach` says.
      attach: async (file) => {
        attached.push(file);
      },
    },
  };
  return state;
}

const names = (r: Rig) => r.attached.map((a) => a.name);
const types = (r: Rig) => r.attached.map((a) => a.type);
const unreadable = (name: string) => `Pardner could not read “${name}”.`;

// MARK: pictures

test("a pasted PNG stays the PNG it was, named for its type, with a thumbnail for its tile in the row", async () => {
  const r = rig();
  const png = picture("png", 40, 20);
  const notices = await attachFiles([pasted(fake("image.png", png, "image/png"))], r.ports);
  assert.deepEqual(notices, []);
  const [made] = r.attached;
  assert.equal(made?.bytes, png, "the bytes are the clipboard's own");
  assert.equal(made?.type, "image/png");
  assert.equal(made?.name, "image-1.png");
  assert.equal(made?.size, png.length);
  assert.ok(made?.thumbnail, "the row draws it");
  assert.equal(
    THUMBNAIL_SIDE,
    128,
    "48 points high on a screen of two pixels a point is 96 pixels, and the design takes 128",
  );
  assert.equal(made?.icon, undefined);
  assert.deepEqual(
    r.encodes.map((e) => e.side),
    [THUMBNAIL_SIDE],
    "the only encode is the thumbnail's",
  );
});

test("a pasted JPEG or GIF is named for its own type, whatever the board called it", async () => {
  const r = rig();
  await attachFiles(
    [
      pasted(fake("image.png", picture("jpeg", 40, 20), "image/png")),
      pasted(fake("image.png", picture("gif", 40, 20), "image/gif")),
      pasted(fake("image.png", picture("webp", 40, 20), "image/webp")),
    ],
    r.ports,
  );
  assert.deepEqual(names(r), ["image-1.jpg", "image-2.gif", "image-3.webp"]);
  assert.deepEqual(types(r), ["image/jpeg", "image/gif", "image/webp"]);
});

test("an image file of the right type keeps its name as it is", async () => {
  const r = rig();
  await attachFiles([dropped(fake("Holiday.JPEG", picture("jpeg", 30, 30)))], r.ports);
  assert.deepEqual(names(r), ["Holiday.JPEG"]);
  assert.deepEqual(types(r), ["image/jpeg"]);
});

test("an image file keeps its name and takes the extension of the type its bytes have", async () => {
  const r = rig();
  await attachFiles(
    [
      dropped(fake("Photo.png", picture("jpeg", 30, 30))),
      dropped(fake("photo.gif", picture("png", 30, 30))),
      dropped(fake("Épreuve.v2.jpg", picture("png", 30, 30))),
    ],
    r.ports,
  );
  assert.deepEqual(names(r), ["Photo.jpg", "photo.png", "Épreuve.v2.png"]);
});

test("an image file that cannot be decoded is refused in place of sent as an image", async () => {
  const r = rig();
  const notices = await attachFiles(
    [dropped(fake("broken.png", new TextEncoder().encode("not an image")))],
    r.ports,
  );
  assert.deepEqual(r.attached, []);
  assert.deepEqual(notices, [unreadable("broken.png")]);
});

test("a pasted picture that cannot be read says so, in the words for an image with no name", async () => {
  const r = rig();
  const notices = await attachFiles([pasted(fake("image.png", opaque(), "image/png"))], r.ports);
  assert.deepEqual(r.attached, []);
  assert.deepEqual(notices, ["Pardner could not read this image."]);
});

test("a TIFF or a HEIC, which Chromium cannot decode, goes as the file it is, by its extension (decision 3)", async () => {
  const r = rig();
  const notices = await attachFiles(
    [
      dropped(fake("Screenshot.tiff", opaque())),
      dropped(fake("IMG_0001.HEIC", opaque())),
      pasted(fake("image.tiff", opaque(), "image/tiff")),
    ],
    r.ports,
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(names(r), ["Screenshot.tiff", "IMG_0001.HEIC", "image-1.tiff"]);
  assert.deepEqual(types(r), ["image/tiff", "image/heic", "image/tiff"]);
  for (const made of r.attached) {
    assert.equal(made.thumbnail, undefined, "no thumbnail");
    assert.equal(made.icon, "image", "an icon in its place");
  }
  assert.deepEqual(r.encodes, [], "nothing is re-encoded");
});

test("an undecodable TIFF over the picture limits is still a file: only 100 MiB refuses it", async () => {
  const r = rig();
  const big = new Uint8Array(LIMITS.pictureBytes + 1).fill(7);
  assert.deepEqual(await attachFiles([dropped(fake("scan.tif", big))], r.ports), []);
  assert.deepEqual(names(r), ["scan.tif"]);
  const over = fake("huge.heic", opaque(), "", LIMITS.file - SEAL + 1);
  const notices = await attachFiles([dropped(over)], r.ports);
  assert.deepEqual(notices, [tooLarge("huge.heic")]);
  assert.deepEqual(names(r), ["scan.tif"]);
});

test("a pasted picture of a type the page has no extension for goes as a file, named with no invented extension (decision 3)", async () => {
  const r = rig();
  const notices = await attachFiles(
    [
      pasted(fake("image.png", opaque(), "image/jxl")),
      pasted(fake("image.png", opaque(), "image/x-icon")),
      pasted(fake("image.png", opaque(), "image/vnd.long-subtype")),
    ],
    r.ports,
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(names(r), ["image-1.jxl", "image-2", "image-3"]);
  assert.deepEqual(types(r), ["image/jxl", "image/x-icon", "image/vnd.long-subtype"]);
  for (const made of r.attached) {
    assert.equal(made.thumbnail, undefined);
    assert.equal(made.icon, "image");
  }
});

test("a decoded picture of a type the page has no extension for is still written again as a JPEG", async () => {
  const r = rig();
  await attachFiles(
    [pasted(fake("image.png", picture("png", 10, 10).fill(1, 0, 4), "image/jxl"))],
    r.ports,
  );
  assert.deepEqual(names(r), ["image-1.jpg"]);
});

test("a name's extension is cut by its own length, whatever its lower case is", () => {
  // "İ" lower-cases to two code units: the extension of "holiday.İMG" is not 4 long. No caller reaches it today (a name with such an
  // extension is no picture), so the function is read directly.
  assert.equal(renamed("holiday.İMG", "image/png"), "holiday.png");
  assert.equal(renamed("İ.İ", "image/jpeg"), "İ.jpg");
  assert.equal(renamed("image-1.png", "image/jxl"), "image-1.jxl");
});

test("a written JPEG is kept at exactly 7,500,000 bytes and written again smaller one byte past", async () => {
  const kept = rig({ jpegSize: () => 7_500_000 });
  await attachFiles([dropped(fake("a.png", picture("png", 9000, 100)))], kept.ports);
  assert.equal(kept.attached[0]?.size, 7_500_000);
  assert.deepEqual(
    kept.encodes.map((e) => e.side).filter((side) => side > THUMBNAIL_SIDE),
    [8000],
  );
  const past = rig({ jpegSize: (side) => (side === 8000 ? 7_500_001 : 7_500_000) });
  await attachFiles([dropped(fake("a.png", picture("png", 9000, 100)))], past.ports);
  assert.equal(past.attached[0]?.size, 7_500_000);
  assert.deepEqual(
    past.encodes.map((e) => e.side).filter((side) => side > THUMBNAIL_SIDE),
    [8000, 6000],
  );
  const only = rig({ jpegSize: () => 7_500_001 });
  const notices = await attachFiles(
    [dropped(fake("a.png", picture("png", 9000, 100)))],
    only.ports,
  );
  assert.deepEqual(only.attached, []);
  assert.deepEqual(notices, [unreadable("a.png")]);
});

test("a picture of 9000 pixels is scaled to the side the bot accepts, as a JPEG, and no further", async () => {
  const r = rig();
  await attachFiles([pasted(fake("image.png", picture("png", 9000, 100), "image/png"))], r.ports);
  const [made] = r.attached;
  assert.equal(made?.type, "image/jpeg");
  assert.equal(made?.name, "image-1.jpg");
  assert.deepEqual(dimensions(made?.bytes ?? new Uint8Array()), { width: 8000, height: 89 });
  assert.deepEqual(r.encodes[0], { type: "image/png", side: 8000, quality: 0.85 });
});

test("the picture limits: kept at 8,000 pixels and 7,500,000 bytes, written again one past either", async () => {
  const cases = [
    { size: 7_500_000, side: 8000, again: false },
    { size: 7_500_001, side: 8000, again: true },
    { size: 7_500_000, side: 8001, again: true },
  ];
  for (const { size, side, again } of cases) {
    const r = rig();
    await attachFiles([dropped(fake("p.png", picture("png", side, 10, size)))], r.ports);
    assert.equal(r.attached[0]?.type, again ? "image/jpeg" : "image/png", `${size} bytes, ${side}`);
    assert.equal(r.attached[0]?.name, again ? "p.jpg" : "p.png");
  }
});

test("a picture past the bytes starts at its own side, and a picture Chromium decodes but the bot cannot read becomes a JPEG", async () => {
  const r = rig();
  await attachFiles(
    [
      dropped(fake("big.png", picture("png", 5000, 4000, 7_600_000))),
      dropped(fake("scan.bmp", picture("png", 10, 10).fill(1, 0, 4))),
    ],
    r.ports,
  );
  assert.equal(r.encodes[0]?.side, 5000);
  assert.deepEqual(names(r), ["big.jpg", "scan.jpg"]);
  assert.deepEqual(types(r), ["image/jpeg", "image/jpeg"]);
});

test("the side steps down by three quarters to 256 pixels until the JPEG fits", async () => {
  const r = rig({ jpegSize: (side) => (side > 1000 ? 8_000_000 : 5000) });
  await attachFiles([dropped(fake("a.png", picture("png", 9000, 100)))], r.ports);
  assert.deepEqual(
    r.encodes.map((e) => e.side).filter((side) => side > THUMBNAIL_SIDE),
    [8000, 6000, 4500, 3375, 2531, 1898, 1423, 1067, 800],
  );
  assert.equal(r.attached[0]?.type, "image/jpeg");
});

test("a picture that no side down to 256 pixels makes fit is refused, and a failed write steps down too", async () => {
  const r = rig({ jpegSize: () => 8_000_000 });
  const notices = await attachFiles([dropped(fake("a.png", picture("png", 9000, 100)))], r.ports);
  assert.deepEqual(r.attached, []);
  assert.deepEqual(notices, [unreadable("a.png")]);
  assert.deepEqual(
    r.encodes.map((e) => e.side),
    [8000, 6000, 4500, 3375, 2531, 1898, 1423, 1067, 800, 600, 450, 337, 256],
  );
  const failing = rig({ jpegSize: (side) => (side > 3000 ? undefined : 5000) });
  await attachFiles(
    [pasted(fake("image.png", picture("png", 4000, 100, 7_600_000), "image/png"))],
    failing.ports,
  );
  assert.equal(failing.attached[0]?.name, "image-1.jpg");
  assert.equal(failing.encodes[0]?.side, 4000);
});

test("a picture that fits has a thumbnail for the row, and one whose thumbnail fails keeps an icon in its place", async () => {
  const r = rig();
  r.ports.encode = async () => undefined;
  await attachFiles([dropped(fake("a.png", picture("png", 10, 10)))], r.ports);
  assert.equal(r.attached[0]?.thumbnail, undefined);
  assert.equal(r.attached[0]?.icon, "image");
});

// MARK: other files

test("a file goes as it is, typed by its extension and else as octet-stream, whatever the browser said", async () => {
  const r = rig();
  const text = new TextEncoder().encode("hello");
  await attachFiles(
    [
      dropped(fake("notes.txt", text, "application/x-wrong")),
      dropped(fake("Report.PDF", text)),
      dropped(fake("data.zzz", text, "text/plain")),
      dropped(fake("README", text)),
      dropped(fake(".png", text)),
    ],
    r.ports,
  );
  assert.deepEqual(types(r), [
    "text/plain",
    "application/pdf",
    "application/octet-stream",
    "application/octet-stream",
    "application/octet-stream",
  ]);
  assert.deepEqual(names(r), ["notes.txt", "Report.PDF", "data.zzz", "README", ".png"]);
  assert.equal(r.attached[0]?.bytes, text);
  assert.equal(r.attached[0]?.icon, "file");
  assert.equal(r.attached[0]?.thumbnail, undefined);
  assert.equal(r.attached[0]?.size, 5);
});

test("a pasted PDF is Pasted.pdf, and a pasted file with a name keeps it", async () => {
  const r = rig();
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  await attachFiles(
    [
      pasted(fake("whatever.pdf", pdf, "application/pdf")),
      pasted(fake("drop-sample.bin", pdf, "application/macbinary")),
    ],
    r.ports,
  );
  assert.deepEqual(names(r), ["Pasted.pdf", "drop-sample.bin"]);
  assert.deepEqual(types(r), ["application/pdf", "application/octet-stream"]);
  assert.equal(r.encodes.length, 0);
});

test("the pasted pictures are counted in the order they come, a PDF taking no number", async () => {
  const r = rig();
  await attachFiles(
    [
      pasted(fake("image.png", picture("png", 8, 8), "image/png")),
      pasted(fake("x.pdf", new Uint8Array(4), "application/pdf")),
      pasted(fake("image.png", picture("png", 9, 9), "image/png")),
    ],
    r.ports,
  );
  assert.deepEqual(names(r), ["image-1.png", "Pasted.pdf", "image-2.png"]);
});

// MARK: refusals and limits

test("a file over 100 MiB is refused before its bytes are read, and the largest size is taken", async () => {
  const r = rig();
  const claimed = (size: number) => fake("big.bin", new Uint8Array(1), "", size);
  const notices = await attachFiles([dropped(claimed(LIMITS.file - SEAL + 1))], r.ports);
  assert.deepEqual(notices, ["“big.bin” is over 100 MiB, the most one file can be."]);
  assert.deepEqual(r.reads, [], "the file was never read");
  assert.deepEqual(r.attached, []);
  const data = new Uint8Array(LIMITS.file - SEAL);
  assert.deepEqual(await attachFiles([dropped(fake("fits", data))], r.ports), []);
  assert.deepEqual(r.reads, ["fits"]);
  assert.deepEqual(names(r), ["fits"]);
  assert.deepEqual(types(r), ["application/octet-stream"]);
});

test("the refusal before the read is for the file's size alone: a picture over the picture bytes is still read", async () => {
  const r = rig();
  const notices = await attachFiles(
    [dropped(fake("p.png", picture("png", 100, 100, 8 * MIB)))],
    r.ports,
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(r.reads, ["p.png"]);
  assert.equal(r.attached[0]?.type, "image/jpeg");
});

test("an eleventh picture is refused and the ten first stay", async () => {
  const r = rig();
  const files = Array.from({ length: 11 }, () =>
    pasted(fake("image.png", picture("png", 8, 8), "image/png")),
  );
  const notices = await attachFiles(files, r.ports);
  assert.equal(r.attached.length, 10);
  assert.deepEqual(notices, ["A message can hold 10 images at most."]);
  assert.equal(r.attached.at(-1)?.name, "image-10.png");
});

test("pictures past 15 MiB are refused, the limit itself is taken, and other files do not count as pictures", async () => {
  const held: Piece[] = [0, 1, 2].map((i) => ({
    name: `a${i}.png`,
    type: "image/png",
    size: 5 * MIB - (i === 0 ? 100 : 0),
  }));
  // Held: 15 MiB less 100 bytes.
  const r = rig({ held });
  const fits = fake("fits.png", picture("png", 8, 8, 100));
  const past = fake("past.png", picture("png", 8, 8, 101));
  const pdf = fake("b.pdf", new Uint8Array(5 * MIB));
  const notices = await attachFiles([dropped(fits), dropped(past), dropped(pdf)], r.ports);
  assert.deepEqual(notices, ["The images of a message can add up to 15 MiB at most."]);
  assert.deepEqual(names(r), ["fits.png", "b.pdf"]);
});

test("files past 256 MiB sealed are refused: bytes plus 16 a file", async () => {
  const held: Piece[] = ["a.bin", "b.bin"].map((name) => ({
    name,
    type: "application/octet-stream",
    size: 100 * MIB,
  }));
  // Two held at 100 MiB + 16 leave 56 MiB - 32 of the 256 MiB.
  const last = 56 * MIB - 32 - SEAL;
  const r = rig({ held });
  const notices = await attachFiles([dropped(fake("c.bin", new Uint8Array(last + 1)))], r.ports);
  assert.deepEqual(notices, ["The files of a message can add up to 256 MiB at most."]);
  await attachFiles([dropped(fake("d.bin", new Uint8Array(last)))], r.ports);
  assert.deepEqual(names(r), ["d.bin"]);
});

test("a message holds 256 files at most, and the limit counts the files the page holds", async () => {
  const held: Piece[] = Array.from({ length: 255 }, (_, i) => ({
    name: `f${i}`,
    type: "text/plain",
    size: 1,
  }));
  const r = rig({ held });
  const notices = await attachFiles(
    [dropped(fake("last.txt", new Uint8Array(1))), dropped(fake("more.txt", new Uint8Array(1)))],
    r.ports,
  );
  assert.deepEqual(names(r), ["last.txt"]);
  assert.deepEqual(notices, ["A message can hold 256 files at most."]);
});

test("the size judged is the bytes read, not the size the file claimed", async () => {
  const r = rig({ held: [{ name: "a", type: "text/plain", size: 255 * MIB }] });
  const liar = fake("liar.bin", new Uint8Array(2 * MIB), "", 10);
  const notices = await attachFiles([dropped(liar)], r.ports);
  assert.deepEqual(notices, ["The files of a message can add up to 256 MiB at most."]);
});

test("a file that cannot be read says so and the others stay, one task each", async () => {
  const r = rig({ failRead: "none.txt" });
  const notices = await attachFiles(
    [
      dropped(fake("first.txt", new Uint8Array(1))),
      dropped(fake("none.txt", new Uint8Array(1))),
      dropped(fake("broken.png", new TextEncoder().encode("no image"))),
      dropped(fake("huge.bin", new Uint8Array(1), "", LIMITS.file)),
      dropped(fake("last.txt", new Uint8Array(1))),
    ],
    r.ports,
  );
  assert.deepEqual(notices, [
    unreadable("none.txt"),
    unreadable("broken.png"),
    tooLarge("huge.bin"),
  ]);
  assert.deepEqual(names(r), ["first.txt", "last.txt"]);
});

test("each file is read once, in order, and one at a time", async () => {
  const r = rig();
  const order: string[] = [];
  const read = r.ports.readBytes;
  r.ports.readBytes = async (file) => {
    order.push(`start ${file.name}`);
    const bytes = await read(file);
    await Promise.resolve();
    order.push(`end ${file.name}`);
    return bytes;
  };
  await attachFiles(
    [dropped(fake("a.txt", new Uint8Array(1))), dropped(fake("b.txt", new Uint8Array(1)))],
    r.ports,
  );
  assert.deepEqual(order, ["start a.txt", "end a.txt", "start b.txt", "end b.txt"]);
  assert.deepEqual(r.reads, ["a.txt", "b.txt"]);
});

test("a file the draft cannot take says so, and the others and the notices already collected stay", async () => {
  const r = rig();
  const attach = r.ports.attach;
  r.ports.attach = async (file) => {
    if (file.name === "bad.txt") throw new Error("the draft is gone");
    await attach(file);
  };
  const notices = await attachFiles(
    [
      dropped(fake("big.bin", new Uint8Array(1), "", LIMITS.file)),
      dropped(fake("bad.txt", new Uint8Array(1))),
      dropped(fake("last.txt", new Uint8Array(1))),
    ],
    r.ports,
  );
  assert.deepEqual(notices, [tooLarge("big.bin"), unreadable("bad.txt")]);
  assert.deepEqual(names(r), ["last.txt"]);
});

test("a refusal of the store reaches the notices in its own words, a thrown call in the generic ones", async () => {
  const LINE = "The files of a message can add up to 256 MiB at most.";
  const r = rig();
  const attach = r.ports.attach;
  r.ports.attach = async (file) => {
    if (file.name === "full.txt") return LINE;
    if (file.name === "bad.txt") throw new Error("the draft is gone");
    return attach(file);
  };
  const notices = await attachFiles(
    [
      dropped(fake("full.txt", new Uint8Array(1))),
      dropped(fake("bad.txt", new Uint8Array(1))),
      dropped(fake("last.txt", new Uint8Array(1))),
    ],
    r.ports,
  );
  assert.deepEqual(notices, [LINE, unreadable("bad.txt")]);
  assert.deepEqual(names(r), ["last.txt"]);
});

test("a draft whose files cannot be listed refuses that file alone", async () => {
  const r = rig();
  const held = r.ports.held;
  let calls = 0;
  r.ports.held = () => {
    if (++calls === 1) throw new Error("no draft");
    return held();
  };
  const notices = await attachFiles(
    [dropped(fake("a.txt", new Uint8Array(1))), dropped(fake("b.txt", new Uint8Array(1)))],
    r.ports,
  );
  assert.deepEqual(notices, [unreadable("a.txt")]);
  assert.deepEqual(names(r), ["b.txt"]);
});

// MARK: a composer that stops being ready

test("a read ends when the composer stops being ready: the file being read is dropped with no notice, the next is never read", async () => {
  // A send or a closed composer is the owner's own act: what the read made after it has nowhere to go (plan 6, row U4).
  const r = rig({ readyAfter: 1 });
  const notices = await attachFiles(
    [dropped(fake("a.txt", new Uint8Array(1))), dropped(fake("b.txt", new Uint8Array(1)))],
    r.ports,
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(r.reads, ["a.txt"]);
  assert.deepEqual(r.attached, []);
});

test("a file whose read ends after the composer stopped being ready is dropped even when it would have been refused", async () => {
  const r = rig({ readyAfter: 1, held: [{ name: "a", type: "text/plain", size: 255 * MIB }] });
  const liar = fake("liar.bin", new Uint8Array(2 * MIB), "", 10);
  assert.deepEqual(
    await attachFiles([dropped(liar)], r.ports),
    [],
    "no notice for a send's own act",
  );
  assert.deepEqual(r.attached, []);
});

test("notices collected before the composer stopped being ready are returned", async () => {
  const r = rig({ readyAfter: 1 });
  const notices = await attachFiles(
    [
      dropped(fake("big.bin", new Uint8Array(1), "", LIMITS.file)),
      dropped(fake("a.txt", new Uint8Array(1))),
      dropped(fake("b.txt", new Uint8Array(1))),
    ],
    r.ports,
  );
  assert.deepEqual(notices, [tooLarge("big.bin")]);
  assert.deepEqual(r.attached, []);
});

test("a composer that is not ready reads nothing, and an empty list does nothing", async () => {
  const r = rig();
  r.ready = false;
  assert.deepEqual(await attachFiles([dropped(fake("a.txt", new Uint8Array(1)))], r.ports), []);
  assert.deepEqual(r.reads, []);
  assert.deepEqual(await attachFiles([], rig().ports), []);
});

test("two reads at once count the page's files as they go: the limit holds across them", async () => {
  const r = rig();
  const six = () =>
    Array.from({ length: 6 }, () => pasted(fake("image.png", picture("png", 8, 8), "image/png")));
  const [one, two] = await Promise.all([attachFiles(six(), r.ports), attachFiles(six(), r.ports)]);
  assert.equal(r.attached.length, 10);
  assert.equal(one.length + two.length, 2);
});

// MARK: names and the chip

test("two files of one name both come in under it: the message's names are told apart at the send", async () => {
  const r = rig();
  await attachFiles(
    [dropped(fake("a.png", picture("png", 8, 8))), dropped(fake("a.png", picture("png", 9, 9)))],
    r.ports,
  );
  assert.deepEqual(names(r), ["a.png", "a.png"]);
  const pieces = r.attached.map((a, i) => ({
    id: `${i}`,
    name: a.name,
    type: a.type,
    size: a.size,
  }));
  const made = assemble("", pieces, false);
  assert.equal(made.is, "made");
  assert.deepEqual(made.is === "made" ? made.files.map((f) => f.name) : [], ["a.png", "a 2.png"]);
});

test("the row's data is the file's name, size and type, and the thumbnail's bytes are the page's own", async () => {
  const r = rig();
  await attachFiles([dropped(fake("a.png", picture("png", 8, 8, 200)))], r.ports);
  const [made] = r.attached;
  assert.deepEqual(
    { name: made?.name, type: made?.type, size: made?.size, icon: made?.icon },
    { name: "a.png", type: "image/png", size: 200, icon: undefined },
  );
  assert.ok(made?.thumbnail instanceof Uint8Array);
  assert.equal(made?.thumbnail?.length, 300);
  assert.deepEqual(r.encodes, [{ type: "image/png", side: THUMBNAIL_SIDE, quality: 0.8 }]);
});

test("a re-encoded picture's chip has the size of the JPEG, not of the file it came from", async () => {
  const r = rig({ jpegSize: () => 4321 });
  await attachFiles([dropped(fake("a.png", picture("png", 9000, 10)))], r.ports);
  assert.equal(r.attached[0]?.size, 4321);
});
