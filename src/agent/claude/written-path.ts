/**
 * The path a call's input names, read while the model is still writing that input: a tool's input is streamed as pieces of one
 * JSON object (`input_json_delta`, Messages API streaming), and no reader of a JSON still being written is in the stdlib or a
 * dependency's public API. The finished values of other keys are read past until the path's own string is whole.
 */
import { parsed } from "./touched.ts";

/** A key with its value longer than this is not waited for: no path a system takes is as long (PATH_MAX, 4,096 on Linux). */
const PAIR_LIMIT = 4_096;

// The brace or comma before a key, the key's string and its colon.
const KEY = /\s*[{,]\s*("(?:[^"\\]|\\[\s\S])*")\s*:\s*/y;

/** Where the value that starts at `from` ends; undefined while it is not whole. */
function valueEnd(text: string, from: number): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at];
    if (quoted) {
      if (sign === "\\") at += 1;
      else if (sign === '"') {
        quoted = false;
        if (depth === 0) return at + 1;
      }
    } else if (sign === '"') quoted = true;
    else if (sign === "{" || sign === "[") depth += 1;
    else if (sign === "}" || sign === "]") {
      if (depth === 0) return at; // the object's end closes a number or a word
      depth -= 1;
      if (depth === 0) return at + 1;
    } else if (sign === "," && depth === 0) return at;
  }
  return undefined;
}

/** One input being written, read for the string of `key`. */
export class WrittenPath {
  readonly #key: string;
  #rest = ""; // what is not yet read past: it starts before a key

  constructor(key: string) {
    this.#key = key;
  }

  /** The path, once `piece` completes it; null when this input will tell none; undefined while more of it may. */
  take(piece: string): string | null | undefined {
    this.#rest += piece;
    for (;;) {
      KEY.lastIndex = 0;
      const key = KEY.exec(this.#rest);
      const from = KEY.lastIndex;
      const end = key === null ? undefined : valueEnd(this.#rest, from);
      if ((end ?? this.#rest.length) > PAIR_LIMIT) return null;
      if (key === null || end === undefined) return undefined;
      if (parsed(key[1] as string) === this.#key) {
        const path = parsed(this.#rest.slice(from, end));
        return typeof path === "string" && path.trim() !== "" ? path : null;
      }
      this.#rest = this.#rest.slice(end);
    }
  }
}
