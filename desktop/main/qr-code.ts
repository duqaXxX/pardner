/**
 * The QR code of a text, as PNG bytes: the main process's own addon (`desktop/native/qrcode.swift`,
 * built by `build.sh`), which no other process loads. Loaded at the first code asked, so that a run
 * that shows none needs no build.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { Refusal } from "../../app/main/router.ts";

/** What `desktop/native/qrcode-bridge.mm` exports. */
interface Addon {
  /** Throws for a text longer than a QR code holds. */
  png(message: Buffer): Buffer;
}

/** Where `build.sh` leaves the addon in a checkout, and where the pack puts it, beside `main/`. */
const ADDON = join(import.meta.dirname, "..", "out", "native", "qrcode.node");

/** Draws with the addon at `file`; throws a `Refusal` when it does not load or does not draw. */
export function createQrCode(file: string = ADDON): (text: string) => Uint8Array {
  let addon: Addon | undefined;
  return (text) => {
    try {
      addon ??= createRequire(import.meta.url)(file) as Addon;
      return new Uint8Array(addon.png(Buffer.from(text, "utf8")));
    } catch (error) {
      // The loader's error names the app's folder: the page hears only that nothing was drawn, and the
      // log keeps why. No error of the addon or its loader holds the text.
      console.error(
        `pardner: the QR code was not drawn: ${error instanceof Error ? error.message : error}`,
      );
      throw new Refusal("devices:qr", "not drawn");
    }
  };
}
