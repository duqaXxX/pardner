// The composer's file reading on the real web platform (plan 5.7): the adapters over `createImageBitmap` and `OffscreenCanvas` under
// the app's content policy, and the whole read of a `File` through them. The test calls the functions below and reads the answers.
import { type Attachment, attachFiles } from "../../../../app/pages/composer/attachments/read.ts";
import { webPorts } from "../../../../app/pages/composer/attachments/web.ts";

declare global {
  var ready: boolean;
  var decodeOf: (bytes: number[]) => Promise<{ width: number; height: number } | undefined>;
  var pngOf: (width: number, height: number) => Promise<number[]>;
  var noisePngOf: (width: number, height: number) => Promise<number[]>;
  var readFile: (
    name: string,
    bytes: number[],
    type: string,
    nameless: boolean,
  ) => Promise<{
    notices: string[];
    attached: {
      name: string;
      type: string;
      size: number;
      thumbnail: number;
      icon?: string;
      sniff: number[];
    }[];
    after?: { width: number; height: number };
  }>;
}

/** A solid picture of `width` by `height` written as a PNG, by the page's own canvas. */
globalThis.pngOf = async (width, height) => {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.fillStyle = "#c33";
  context.fillRect(0, 0, width, height);
  return [
    ...new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()),
  ];
};

/** A picture of `width` by `height` whose every pixel is random, the worst case for a JPEG's size. */
globalThis.noisePngOf = async (width, height) => {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  const pixels = context.createImageData(width, height);
  for (let at = 0; at < pixels.data.length; at += 65536)
    crypto.getRandomValues(pixels.data.subarray(at, at + 65536));
  for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
  context.putImageData(pixels, 0, 0);
  return [
    ...new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()),
  ];
};

globalThis.decodeOf = (bytes) => webPorts.decode(new Uint8Array(bytes), "");

globalThis.readFile = async (name, bytes, type, nameless) => {
  const attached: Attachment[] = [];
  const file = new File([new Uint8Array(bytes)], name, { type });
  const notices = await attachFiles([{ file, nameless }], {
    ...webPorts,
    ready: () => true,
    held: () => attached,
    number: () => 1,
    attach: async (made) => {
      attached.push(made);
    },
  });
  const first = attached[0];
  return {
    notices,
    attached: attached.map((a) => ({
      name: a.name,
      type: a.type,
      size: a.size,
      thumbnail: a.thumbnail?.length ?? 0,
      icon: a.icon,
      sniff: [...a.bytes.slice(0, 3)],
    })),
    after: first ? await webPorts.decode(first.bytes, first.type) : undefined,
  };
};

globalThis.ready = true;
document.documentElement.dataset.ready = "true";
