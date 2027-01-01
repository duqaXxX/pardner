/**
 * UTF-8 for shared code that a JavaScriptCore context runs, which has no `TextEncoder` and no
 * `TextDecoder`: the language's own URI functions, which speak UTF-8. The platform's primitives do
 * the same for code that has them.
 */

/// <reference lib="es2024.string" />
import { toHex } from "../src/protocol/bytes.ts";
import type { Shape } from "../src/protocol/shape.ts";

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
    return decodeURIComponent(toHex(bytes).replace(/../g, "%$&"));
  } catch {
    return undefined;
  }
}

/** The value of `bytes` that are JSON in UTF-8 of the shape `wanted`; undefined for any other bytes. */
export function fromJson<T>(bytes: Uint8Array, wanted: Shape<T>): T | undefined {
  const text = utf8Decode(bytes);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return wanted.is(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
