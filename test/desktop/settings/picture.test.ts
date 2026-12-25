/**
 * What becomes of a file chosen as a picture, over an encoder the test gives (P9 design 4.5; the
 * ladder cases). The real decoder and `sips`
 * are in `picture-real.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  botAvatar,
  type Made,
  type PictureTools,
  personPicture,
  REFUSAL_LINES,
} from "../../../app/pages/settings/picture.ts";

const LIMIT = 65_536;

/** What the fake decoder answers: the picture's size, and how big each encoding of its square comes out. */
interface Fake {
  width?: number;
  height?: number;
  transparent?: boolean;
  png?: (side: number) => number;
  jpeg?: (quality: number) => number;
  /** The page's decoder refuses the file's own bytes: only a conversion's PNG decodes. */
  foreign?: boolean;
  converted?: Awaited<ReturnType<NonNullable<PictureTools["convert"]>>> | "rejects";
  /** The conversion's PNG does not decode either. */
  junk?: boolean;
}

const PNG = new Uint8Array([1]);

function fake(options: Fake = {}) {
  const asked: string[] = [];
  const { width = 300, height = 300, png = () => 100, jpeg = () => 100 } = options;
  const tools: PictureTools = {
    async decode(bytes) {
      asked.push(`decode ${bytes === PNG ? "converted" : "file"}`);
      if (options.foreign && (bytes !== PNG || options.junk)) return undefined;
      return {
        width,
        height,
        square: (side) => {
          asked.push(`square ${side}`);
          return {
            side,
            transparent: () => options.transparent === true,
            png: async (at) => {
              asked.push(`png ${at}`);
              return new Uint8Array(png(at)).fill(at % 251);
            },
            jpeg: async (quality) => {
              asked.push(`jpeg ${quality}`);
              return new Uint8Array(jpeg(quality));
            },
          };
        },
      };
    },
    async convert() {
      asked.push("convert");
      if (options.converted === "rejects") throw new Error("refused: picture:convert");
      return options.converted ?? { is: "png", bytes: PNG };
    },
  };
  return { tools, asked };
}

const file = (length = 10) => ({ size: length, read: async () => new Uint8Array(length) });
const length = (made: Made) => ("bytes" in made ? made.bytes.length : made.refused);

test("a large picture is cut to 256 pixels and a smaller one is not scaled up", async () => {
  for (const [width, height, side] of [
    [1000, 1000, 256],
    [100, 100, 100],
    [16, 16, 16],
    [600, 20, 20],
    [255, 300, 255],
    [256, 257, 256],
  ] as const) {
    const { tools, asked } = fake({ width, height });
    await botAvatar(file(), tools);
    assert.deepEqual(asked, ["decode file", `square ${side}`, `png ${side}`]);
  }
});

test("a picture under 16 pixels a side is refused, whichever side it is", async () => {
  for (const [width, height] of [
    [15, 15],
    [15, 400],
    [400, 1],
    [0, 0],
  ] as const) {
    const { tools, asked } = fake({ width, height });
    assert.deepEqual(await botAvatar(file(), tools), { refused: "too-small" });
    assert.deepEqual(asked, ["decode file"]);
  }
});

test("a file over 32,000,000 bytes is refused before it is read, and one byte under the bound is read", async () => {
  const { tools, asked } = fake();
  let read = false;
  const over = {
    size: 32_000_001,
    read: async () => {
      read = true;
      return new Uint8Array();
    },
  };
  assert.deepEqual(await personPicture(over, tools), { refused: "too-large" });
  assert.deepEqual(await botAvatar(over, tools), { refused: "too-large" });
  assert.equal(read, false);
  assert.deepEqual(asked, []);
  assert.ok("bytes" in (await botAvatar(file(32_000_000), tools)));
});

test("a file that grew past the bound since its size was read is refused, not cut", async () => {
  const { tools } = fake();
  const grew = { size: 10, read: async () => new Uint8Array(32_000_001) };
  assert.deepEqual(await botAvatar(grew, tools), { refused: "too-large" });
});

test("an empty file and one that cannot be read are no picture, with nothing asked of the decoders", async () => {
  const { tools, asked } = fake();
  assert.deepEqual(await botAvatar(file(0), tools), { refused: "unreadable" });
  const broken = { size: 5, read: async () => Promise.reject(new Error("gone")) };
  assert.deepEqual(await personPicture(broken, tools), { refused: "unreadable" });
  assert.deepEqual(asked, []);
});

test("a file the page cannot decode is converted, and the PNG goes through the same ladder", async () => {
  const { tools, asked } = fake({ foreign: true, width: 400, height: 200 });
  assert.ok("bytes" in (await botAvatar(file(), tools)));
  assert.deepEqual(asked, ["decode file", "convert", "decode converted", "square 200", "png 200"]);
});

test("a conversion's refusal, its failure and a PNG the page cannot decode are refusals", async () => {
  for (const [options, refused] of [
    [{ converted: { is: "refused", why: "unreadable" } }, "unreadable"],
    [{ converted: { is: "refused", why: "too-small" } }, "too-small"],
    [{ converted: "rejects" }, "unreadable"],
    [{ junk: true }, "unreadable"],
  ] as const) {
    const { tools } = fake({ foreign: true, ...options });
    assert.deepEqual(await personPicture(file(), tools), { refused });
  }
});

test("in a window with no conversion, a file the page cannot decode is unreadable", async () => {
  const { tools, asked } = fake({ foreign: true });
  const decoder: PictureTools = { decode: tools.decode };
  assert.deepEqual(await botAvatar(file(), decoder), { refused: "unreadable" });
  assert.deepEqual(asked, ["decode file"]);
});

test("an opaque picture whose PNG fits stays a PNG", async () => {
  const { tools, asked } = fake({ png: () => LIMIT });
  assert.equal(length(await personPicture(file(), tools)), LIMIT);
  assert.deepEqual(asked, ["decode file", "square 256", "png 256"]);
});

test("an opaque picture whose PNG does not fit is a JPEG at the first quality that fits, from 0.85 down by 0.10", async () => {
  const { tools, asked } = fake({
    png: () => LIMIT + 1,
    jpeg: (quality) => (quality > 0.5 ? LIMIT + 1 : 500),
  });
  assert.equal(length(await personPicture(file(), tools)), 500);
  assert.deepEqual(asked.slice(2), [
    "png 256",
    "jpeg 0.85",
    "jpeg 0.75",
    "jpeg 0.65",
    "jpeg 0.55",
    "jpeg 0.45",
  ]);
});

test("a transparent picture goes down in side as a PNG before any JPEG, sides over its own left out", async () => {
  const small = (side: number) => (side <= 96 ? 100 : LIMIT + 1);
  const big = fake({ transparent: true, png: small });
  assert.equal(length(await personPicture(file(), big.tools)), 100);
  assert.deepEqual(big.asked.slice(2), ["png 256", "png 192", "png 128", "png 96"]);
  const narrow = fake({ transparent: true, width: 100, height: 100, png: () => LIMIT + 1 });
  await personPicture(file(), narrow.tools);
  assert.deepEqual(narrow.asked.slice(2, 5), ["png 100", "png 96", "png 64"]);
  assert.equal(narrow.asked[5], "jpeg 0.85", "then a JPEG on white");
});

test("a picture that never fits is refused, after every quality down to 0.15", async () => {
  for (const transparent of [false, true]) {
    const { tools, asked } = fake({ transparent, png: () => 300, jpeg: () => 300 });
    assert.deepEqual(await personPicture(file(), tools, 200), { refused: "unfit" });
    assert.deepEqual(
      asked.filter((call) => call.startsWith("jpeg")),
      [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15].map((q) => `jpeg ${q}`),
    );
  }
});

test("a bot's avatar stops at the 256 pixel PNG, also over a person's limit", async () => {
  const { tools, asked } = fake({ png: () => 263_473 });
  assert.equal(length(await botAvatar(file(), tools)), 263_473);
  assert.deepEqual(asked.slice(2), ["png 256"]);
});

test("each refusal has Swift's line", () => {
  assert.deepEqual(REFUSAL_LINES, {
    "too-large": "The image is larger than 32 MB.",
    unreadable: "Pardner cannot read this file as an image.",
    "too-small": "The image is smaller than 16 pixels a side.",
    unfit: "Pardner could not make this picture small enough. Try another one.",
  });
});
