/**
 * UTF-8 for shared code that a JavaScriptCore context runs, which has no `TextEncoder` and no
 * `TextDecoder`: the language's own URI functions, which speak UTF-8. The platform's primitives do
 * the same for code that has them.
 */

/// <reference lib="es2024.string" />
import { toHex } from "../src/protocol/bytes.ts";

/** The bytes of `text`, a lone surrogate written as U+FFFD. */
export function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  const escapes = encodeURIComponent(text.toWellFormed());
  const out: number[] = [];
  for (let i = 0; i < escapes.length; i++) {
    if (escapes[i] !== "%") out.push(escapes.charCodeAt(i));
    else {
      out.push(Number.parseInt(escapes.slice(i + 1, i + 3), 16));
      i += 2;
    }
  }
  return new Uint8Array(out);
}

/** The text of `bytes`, a byte order mark kept; `undefined` for bytes that are not UTF-8. */
export function utf8Decode(bytes: Uint8Array): string | undefined {
  try {
    return decodeURIComponent(toHex(bytes as Uint8Array<ArrayBuffer>).replace(/../g, "%$&"));
  } catch {
    return undefined;
  }
}

/** The number of bytes `utf8Encode` would write, with none made. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit < 0xdc00 && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3; // a lone surrogate is written as U+FFFD, three bytes too
  }
  return bytes;
}
