/** The picture pipeline of the app over its real decoder, canvas and `picture:convert`, for a scenario to run. */
import type { HostApi } from "../../../../desktop/host-interface.ts";
import { botAvatar, personPicture } from "../../../../desktop/pages/settings/picture.ts";
import { webPictures } from "../../../../desktop/pages/settings/picture-web.ts";

declare const window: { host: HostApi };

/** What the pipeline makes of the file `data` (base64), with the kept picture's pixels at its corners and middle. */
async function picture(kind: "bot" | "person", data: string, limit?: number) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  let converted = false;
  const tools = webPictures({
    convertPicture: (argument) => {
      converted = true;
      return window.host.convertPicture(argument);
    },
  });
  const source = { size: bytes.length, read: async () => bytes };
  const made = await (kind === "bot"
    ? botAvatar(source, tools)
    : personPicture(source, tools, limit));
  if ("refused" in made) return { converted, refused: made.refused };
  const kept = made.bytes;
  const bitmap = await createImageBitmap(new Blob([kept.slice()]));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.drawImage(bitmap, 0, 0);
  const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
  const [w, h] = [bitmap.width - 1, bitmap.height - 1];
  let binary = "";
  for (const byte of kept) binary += String.fromCharCode(byte);
  return {
    converted,
    type: kept[0] === 0x89 ? "png" : kept[0] === 0xff ? "jpeg" : "other",
    width: bitmap.width,
    height: bitmap.height,
    length: kept.length,
    top: at(w >> 1, 2),
    bottom: at(w >> 1, h - 2),
    corner: at(0, 0),
    data: btoa(binary),
  };
}

Object.assign(globalThis, { picture });
