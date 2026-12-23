/**
 * The adapters of the composer's file reading in a real window under the app's content policy (plan 5.7, 6 row U4): a PNG
 * decodes, a picture over the limits is written again as a JPEG within them, and bytes that are no image fail to decode. The
 * pictures are made by the page's own canvas: nothing here touches the clipboard or any state the machine shares.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { crc32 } from "node:zlib";
import { LIMITS } from "../../../app/composer-rules.ts";
import { MAX_THUMBNAIL } from "../../../app/host-interface.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("attachments.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

const png = (width: number, height: number) => page.eval<number[]>(`pngOf(${width}, ${height})`);

test("a PNG decodes, with the size it was made at", async () => {
  const bytes = await png(40, 20);
  assert.deepEqual(await page.eval(`decodeOf(${literal(bytes)})`), { width: 40, height: 20 });
});

test("bytes that are no image fail to decode, and so do no bytes at all", async () => {
  const text = [...new TextEncoder().encode("not an image")];
  assert.equal(await page.eval(`decodeOf(${literal(text)})`), undefined);
  assert.equal(await page.eval("decodeOf([])"), undefined);
});

test("a File that fits is attached as it is, with a thumbnail within a few kilobytes", async () => {
  const bytes = await png(300, 200);
  const out = await page.eval<{
    notices: string[];
    attached: { name: string; type: string; size: number; thumbnail: number; sniff: number[] }[];
  }>(`readFile("shot.png", ${literal(bytes)}, "image/png", false)`);
  assert.deepEqual(out.notices, []);
  const [made] = out.attached;
  assert.equal(made?.name, "shot.png");
  assert.equal(made?.type, "image/png");
  assert.equal(made?.size, bytes.length);
  assert.ok((made?.thumbnail ?? 0) > 0 && (made?.thumbnail ?? 0) < 8000, `${made?.thumbnail}`);
});

test("the thumbnail of the noisiest picture, 128 pixels at its longest side, fits what the store takes of one", async () => {
  const bytes = await page.eval<number[]>("noisePngOf(512, 384)");
  const out = await page.eval<{ attached: { thumbnail: number }[] }>(
    `readFile("noise.png", ${literal(bytes)}, "image/png", false)`,
  );
  const size = out.attached[0]?.thumbnail ?? 0;
  assert.ok(size > 0 && size <= MAX_THUMBNAIL, `${size} bytes of ${MAX_THUMBNAIL}`);
});

test("a picture of 9000 pixels is written again as a JPEG within the limits", async () => {
  const bytes = await png(9000, 100);
  const out = await page.eval<{
    notices: string[];
    attached: { name: string; type: string; size: number; sniff: number[] }[];
    after?: { width: number; height: number };
  }>(`readFile("wide.png", ${literal(bytes)}, "image/png", false)`);
  assert.deepEqual(out.notices, []);
  const [made] = out.attached;
  assert.equal(made?.name, "wide.jpg");
  assert.equal(made?.type, "image/jpeg");
  assert.deepEqual(made?.sniff, [0xff, 0xd8, 0xff], "a real JPEG");
  assert.ok((made?.size ?? Infinity) <= LIMITS.pictureBytes);
  assert.deepEqual(out.after, { width: LIMITS.pictureSide, height: 89 });
});

test("a pasted picture with no name is named for its own bytes, and bytes of no image are refused as a picture", async () => {
  const bytes = await png(8, 8);
  const pasted = await page.eval<{ attached: { name: string }[] }>(
    `readFile("image.png", ${literal(bytes)}, "image/png", true)`,
  );
  assert.equal(pasted.attached[0]?.name, "image-1.png");
  const broken = [...new TextEncoder().encode("not an image")];
  const refused = await page.eval<{ notices: string[]; attached: unknown[] }>(
    `readFile("broken.png", ${literal(broken)}, "image/png", false)`,
  );
  assert.deepEqual(refused.notices, ["Pardner could not read “broken.png”."]);
  assert.deepEqual(refused.attached, []);
});

// MARK: pictures that Chromium does not read, or reads and the bot does not (decision 3), as the app's engine answers them

interface Read {
  notices: string[];
  attached: { name: string; type: string; thumbnail: number; icon?: string; sniff: number[] }[];
}
const readFile = (name: string, bytes: number[], type = "") =>
  page.eval<Read>(`readFile(${literal(name)}, ${literal(bytes)}, ${literal(type)}, false)`);
const text = (value: string) => [...new TextEncoder().encode(value)];
const u32 = (value: number, little = false) => {
  const bytes = [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return little ? bytes.reverse() : bytes;
};

/** A little-endian TIFF with a header and an empty directory: valid, and a kind Chromium has no decoder for. */
const TIFF = [...text("II*"), 0, ...u32(8, true), 0, 0, 0, 0, 0, 0];
/** The `ftyp` box of a HEIC file: Chromium has no decoder for the container. */
const HEIC = [...u32(24), ...text("ftypheic"), 0, 0, 0, 0, ...text("mif1heic")];
const SVG = text(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
);
/** A 2 by 2 picture of 24 bits a pixel as a BMP: a kind Chromium decodes and the bot cannot read. */
const BMP = [
  ...text("BM"),
  ...u32(70, true),
  0,
  0,
  0,
  0,
  ...u32(54, true),
  ...u32(40, true),
  ...u32(2, true),
  ...u32(2, true),
  1,
  0,
  24,
  0,
  ...u32(0, true),
  ...u32(16, true),
  ...u32(2835, true),
  ...u32(2835, true),
  ...u32(0, true),
  ...u32(0, true),
  ...Array.from({ length: 16 }, (_, i) => (i % 8 < 6 ? 200 : 0)),
];

test("a TIFF and a HEIC that Chromium cannot decode go as files with an image icon, by their extension", async () => {
  for (const [name, bytes, type] of [
    ["scan.tiff", TIFF, "image/tiff"],
    ["IMG_0001.HEIC", HEIC, "image/heic"],
  ] as const) {
    const out = await readFile(name, bytes);
    assert.deepEqual(out.notices, [], name);
    assert.deepEqual(
      out.attached.map(({ name: n, type: t, thumbnail, icon }) => ({ n, t, thumbnail, icon })),
      [{ n: name, t: type, thumbnail: 0, icon: "image" }],
      name,
    );
  }
});

test("an SVG, which has no size of its own for a bitmap, goes as a file with an image icon", async () => {
  const out = await readFile("logo.svg", SVG);
  assert.deepEqual(out.notices, []);
  assert.deepEqual(
    out.attached.map(({ name, type, thumbnail, icon }) => ({ name, type, thumbnail, icon })),
    [{ name: "logo.svg", type: "image/svg+xml", thumbnail: 0, icon: "image" }],
  );
});

test("a BMP, which Chromium decodes and the bot cannot read, becomes a JPEG", async () => {
  const out = await readFile("tiny.bmp", BMP);
  assert.deepEqual(out.notices, []);
  const [made] = out.attached;
  assert.equal(made?.name, "tiny.jpg");
  assert.equal(made?.type, "image/jpeg");
  assert.deepEqual(made?.sniff, [0xff, 0xd8, 0xff]);
});

test("a PNG cut short is refused as unreadable, and the page goes on reading", async () => {
  const bytes = await png(300, 200);
  const out = await readFile("cut.png", bytes.slice(0, Math.floor(bytes.length / 2)));
  assert.deepEqual(out.notices, ["Pardner could not read “cut.png”."]);
  assert.deepEqual(out.attached, []);
  assert.deepEqual(await page.eval(`decodeOf(${literal(await png(4, 4))})`), {
    width: 4,
    height: 4,
  });
});

test("a PNG whose header declares 60000 by 60000 pixels is refused with a notice, and the page survives", async () => {
  const chunk = (kind: string, data: number[]) => {
    const body = [...text(kind), ...data];
    return [...u32(data.length), ...body, ...u32(crc32(Buffer.from(body)))];
  };
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = [...u32(60000), ...u32(60000), 8, 2, 0, 0, 0];
  const huge = [...header, ...chunk("IHDR", ihdr), ...chunk("IEND", [])];
  const out = await readFile("huge.png", huge, "image/png");
  assert.deepEqual(out.notices, ["Pardner could not read “huge.png”."]);
  assert.deepEqual(out.attached, []);
  assert.deepEqual(await page.eval(`decodeOf(${literal(await png(4, 4))})`), {
    width: 4,
    height: 4,
  });
});
