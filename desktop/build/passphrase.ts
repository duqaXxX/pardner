/**
 * A passphrase typed at the terminal with no echo, for the two scripts that hold the update signing key
 * (`app-signing-key.ts`, `release-app.ts`). It is never taken from an argument or the environment, which a process list or a
 * child process would show.
 */
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/** The terminal the prompt runs on: `process.stdin` and `process.stderr` when the scripts run. */
export interface PromptIo {
  readonly input: Readable & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };
  readonly output: { write(text: string): unknown };
}

/** Asks `question` and reads a line with no echo; rejects when `input` is no terminal, or on Ctrl-C or Ctrl-D with nothing typed. */
export function promptHidden(
  question: string,
  io: PromptIo = { input: process.stdin, output: process.stderr },
): Promise<string> {
  const { input, output } = io;
  return new Promise((resolve, reject) => {
    if (!input.isTTY || !input.setRawMode) {
      reject(new Error("no terminal to ask the passphrase on"));
      return;
    }
    let typed: string[] = [];
    // A key that sends an escape sequence (an arrow, delete) is no part of the passphrase: `ESC [` parameters, a final byte.
    // The state lives across chunks, and so does the decoder's, for a character whose bytes arrive apart.
    let keySeq: "none" | "escape" | "sequence" = "none";
    const decoder = new StringDecoder("utf8");
    const finish = (end: () => void) => {
      input.removeListener("data", onData);
      input.setRawMode?.(false);
      input.pause();
      output.write("\n");
      end();
    };
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      for (const char of Array.from(text)) {
        if (keySeq === "sequence") {
          // Parameter and intermediate bytes (0x20 to 0x3f) go on; the final byte (0x40 to 0x7e) ends it. A control
          // character ends it too, and is read as typed, so that Enter still ends the prompt.
          if (char >= " " && char <= "?") continue;
          keySeq = "none";
          if (char >= "@" && char <= "~") continue;
        }
        if (keySeq === "escape") {
          keySeq = "none";
          if (char === "[") {
            keySeq = "sequence";
            continue;
          }
        }
        if (char === "\u001b") {
          keySeq = "escape";
          continue;
        }
        if (char === "\r" || char === "\n") return finish(() => resolve(typed.join("")));
        if (char === "\u0003" || (char === "\u0004" && typed.length === 0))
          return finish(() => reject(new Error("cancelled")));
        if (char === "\u007f" || char === "\b") typed = typed.slice(0, -1);
        else if (char >= " ") typed.push(char);
      }
    };
    output.write(question);
    input.setRawMode(true);
    input.on("data", onData);
    input.resume();
  });
}
