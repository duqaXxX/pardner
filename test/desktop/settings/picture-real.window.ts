/**
 * The picture pipeline over what ships: Chromium's decoder and canvas, `picture:convert` and `sips`
 * (P9 design 4.5; the file cases of `AvatarImportTests` and `PersonPictureImportTests`). The files are
 * synthetic, made here.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import type { Content, Held } from "../../../desktop/host-interface.ts";
import { readMessage } from "../../../desktop/pages/shared/reading/message.ts";
import { tempDirSync } from "../../support/temp.ts";
import { messageView } from "../reading/fixtures.ts";
import { draw, redraw } from "../rows/page.ts";
import { ALICE, BOT } from "../rows/session.ts";
import { openPage } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { runScenario } from "../window/run.ts";
import { PREFS } from "../window/shell.ts";

type Colour = [number, number, number, number];
const RED: Colour = [255, 0, 0, 255];
const BLUE: Colour = [0, 0, 255, 255];
const CLEAR: Colour = [0, 0, 0, 0];

/** An RGBA PNG of `width` by `height` pixels, each as `pixel` says. */
function rgba(width: number, height: number, pixel: (x: number, y: number) => Colour): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Grain that no encoder shrinks, the same at each run, its rows over `clearTo` transparent. */
function noise(side: number, clearTo = 0): Uint8Array {
  let state = 7;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (state >> 16) & 255;
  };
  return rgba(side, side, (_, y) => (y < clearTo ? CLEAR : [next(), next(), next(), 255]));
}

const folder = tempDirSync("pardner-pictures-");
let files = 0;
/** `bytes` rewritten by `sips` in `format`. */
function as(format: string, bytes: Uint8Array): Buffer {
  const input = join(folder, `in-${++files}`);
  const output = join(folder, `out-${files}.${format}`);
  writeFileSync(input, bytes);
  execFileSync("/usr/bin/sips", ["-s", "format", format, input, "--out", output], {
    stdio: "ignore",
    timeout: 60_000,
  });
  return readFileSync(output);
}

/** The JPEG `jpeg` with an EXIF block: this orientation, and a GPS directory. */
function withExif(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.alloc(8 + 30 + 18);
  tiff.write("MM", 0);
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8); // two entries
  tiff.set([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0], 10);
  tiff.set([0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38], 22);
  tiff.writeUInt16BE(1, 38); // the GPS directory: its latitude's reference
  tiff.set([0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0], 40);
  const body = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

// 300 by 100, red at the left: shown turned a quarter clockwise it is 100 by 300, red at the top.
const sideways = rgba(300, 100, (x) => (x < 150 ? RED : BLUE));
const turned = () => withExif(as("jpeg", sideways), 6);
const stacked = rgba(300, 200, (_, y) => (y < 100 ? RED : BLUE));
const logo = rgba(300, 300, (x, y) => ((x - 150) ** 2 + (y - 150) ** 2 < 120 ** 2 ? RED : CLEAR));

const FILES: Record<string, { kind: "bot" | "person"; bytes: () => Uint8Array; limit?: number }> = {
  heic: { kind: "bot", bytes: () => as("heic", stacked) },
  rotatedHeic: { kind: "bot", bytes: () => as("heic", turned()) },
  tiff: { kind: "person", bytes: () => as("tiff", stacked) },
  tinyTiff: {
    kind: "bot",
    bytes: () =>
      as(
        "tiff",
        rgba(8, 4, () => RED),
      ),
  },
  rotatedJpeg: { kind: "person", bytes: turned },
  bmp: { kind: "bot", bytes: () => as("bmp", stacked) },
  avif: { kind: "bot", bytes: () => as("avif", stacked) },
  gif: { kind: "bot", bytes: () => as("gif", stacked) },
  logo: { kind: "person", bytes: () => logo },
  photo: { kind: "bot", bytes: () => noise(600) },
  personPhoto: { kind: "person", bytes: () => noise(600) },
  // One clear pixel is transparency: it stays a PNG, at a side that fits.
  onePixel: { kind: "person", bytes: () => noise(256, 1) },
  veil: { kind: "person", bytes: () => noise(256, 128), limit: 7000 },
  text: { kind: "person", bytes: () => new TextEncoder().encode("not a picture") },
};

interface Made {
  converted: boolean;
  refused?: string;
  type: string;
  width: number;
  height: number;
  length: number;
  top: number[];
  bottom: number[];
  corner: number[];
  data: string;
}

let made: Record<string, Made>;
before(async () => {
  // By path: the files are too large for the environment that carries a scenario's parameters.
  const given = Object.fromEntries(
    Object.entries(FILES).map(([name, { kind, bytes, limit }]) => {
      const path = join(folder, name);
      writeFileSync(path, bytes());
      return [name, { kind, path, limit }];
    }),
  );
  const outcome = await runScenario({
    name: "settings-pictures",
    options: { pages: testPages(), temp: tempDirSync("pardner-temp-") },
    params: { files: given },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  made = outcome.result as Record<string, Made>;
});

const of = (name: string) => {
  const found = made[name];
  assert.ok(found, `${name}: ${JSON.stringify(made)}`);
  return found;
};
/** Red or blue, as near as a lossy format keeps them. */
const colour = (pixel: number[]) => {
  const [r = 0, , b = 0] = pixel;
  return r > 200 && b < 60 ? "red" : b > 200 && r < 60 ? "blue" : `${pixel}`;
};
const upright = (name: string, side: number, converted: boolean) => {
  const picture = of(name);
  assert.deepEqual(
    [picture.refused, picture.converted, picture.width, picture.height],
    [undefined, converted, side, side],
    name,
  );
  assert.deepEqual([colour(picture.top), colour(picture.bottom)], ["red", "blue"], name);
};

test("HEIC and TIFF go through sips, and come back the right way up", () => {
  upright("heic", 200, true);
  upright("rotatedHeic", 100, true);
  upright("tiff", 200, true);
});

test("what Chromium decodes is not converted, BMP, AVIF and GIF among it", () => {
  for (const name of ["bmp", "avif", "gif"]) upright(name, 200, false);
});

test("a rotated JPEG is turned, and neither its EXIF block nor its place stays", () => {
  upright("rotatedJpeg", 100, false);
  const kept = Buffer.from(of("rotatedJpeg").data, "base64");
  assert.equal(kept.includes("Exif"), false);
  assert.equal(kept.includes("eXIf"), false);
});

test("a picture under 16 pixels and a file that is no picture are refused", () => {
  assert.equal(of("tinyTiff").refused, "too-small");
  assert.equal(of("text").refused, "unreadable");
});

test("a transparent PNG stays a PNG with its clear parts", () => {
  const picture = of("logo");
  assert.deepEqual([picture.type, picture.corner[3]], ["png", 0]);
  assert.ok(picture.length <= 65_536);
});

test("one clear pixel keeps a PNG, at a smaller side, and a JPEG shows clear parts as white", () => {
  const one = of("onePixel");
  assert.equal(one.type, "png");
  assert.ok([192, 128, 96, 64].includes(one.width) && one.length <= 65_536, `${one.width}`);
  const veiled = of("veil");
  assert.deepEqual([veiled.type, veiled.width], ["jpeg", 256]);
  assert.ok(veiled.length <= 7000, `${veiled.length}`);
  assert.ok(
    veiled.corner.every((channel) => channel > 245),
    `${veiled.corner}`,
  );
});

test("a photograph is a person's JPEG within the limit, and a bot's PNG over it", () => {
  const person = of("personPhoto");
  assert.deepEqual([person.type, person.width], ["jpeg", 256]);
  assert.ok(person.length <= 65_536);
  const bot = of("photo");
  assert.deepEqual([bot.type, bot.width], ["png", 256]);
  assert.ok(bot.length > 65_536 && bot.length <= 300_000, `${bot.length}`);
});

test("that avatar is drawn in a message and in a file's window", async () => {
  const avatar = new Uint8Array(Buffer.from(of("photo").data, "base64"));
  const page = await openPage({ pages: testPages() });
  const drawn = "document.querySelector('.pd-avatar img:not([hidden])')?.naturalWidth === 256";
  try {
    const message = readMessage(
      messageView({ kind: 1, sender: BOT, to: ALICE, text: { markdown: "hi" } }),
    );
    assert.ok(message);
    await draw(page, []);
    await redraw(page, [
      { is: "message", row: { message, name: "mini", bot: true, pictures: [avatar] } },
    ]);
    await page.until(drawn);
    const held: Held = {
      bytes: new TextEncoder().encode("hello"),
      name: "report.txt",
      sender: "Mini",
      isBot: true,
      avatar,
      line: "report.txt",
    };
    const id = "ab".repeat(32);
    const content: Content = {
      kind: "file",
      channel: id,
      thread: "",
      bot: id,
      source: { is: "sent", blob: id, name: "report.txt", size: 5, type: "text/plain", at: 1 },
    };
    await page.load(
      "file.html",
      { windowContent: content, windowHeld: held, prefs: PREFS, closeWindow: undefined },
      { kind: "file", content },
    );
    await page.until(drawn);
  } finally {
    await page.close();
  }
});
