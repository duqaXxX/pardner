/**
 * The phone page's `window.host` (design M4): the kind `phone`'s, built as the Mac's preload builds each window's
 * (`app/window-host.ts`), over the shell's one request handler. A request is its channel and the codec's
 * text of its arguments, its large arrays handed over before it in pieces; an event comes as
 * `hostEvent(event, text)`, which the shell calls.
 */

import { serial } from "../../../src/serial.ts";
import { decode, encode } from "../../codec.ts";
import { windowHost } from "../../window-host.ts";

/** What the page hands the shell's handler. */
export interface Posted {
  channel: string;
  args: string;
  /** The hand-over (`Piece.hand`) whose arrays stand beside `args`. */
  hand?: number;
}

/**
 * One piece of a large array of a request's arguments, which the shell joins: the handler takes no
 * binary type, and a posted `Uint8Array` arrives as a dictionary with an entry for each byte
 * (probed on macOS 27, 2026-12-26).
 */
export interface Piece {
  /** Numbers the hand-over of one request's arrays in this document. */
  hand: number;
  /** The array's place beside the text, from 0. */
  index: number;
  /** The whole array's length, and where this piece starts in it. */
  size: number;
  offset: number;
  /** The piece's base64. */
  data: string;
}

/** A multiple of three, so that the base64 of each piece stands by itself: 4 MiB. */
const PIECE = 3 * 1_048_576;

/**
 * Defines `host` and `hostEvent` on `target`, the page's global object; neither can be replaced.
 * `post` answers the codec's text of a request's value, or rejects with the refusal.
 */
export function installHost(
  target: object,
  post: (message: Posted | Piece) => Promise<string>,
): void {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let hands = 0;
  const inOrder = serial();
  // The requests in that queue that are not posted yet.
  let queued = 0;

  async function handOver(channel: string, args: string, beside: Uint8Array[]) {
    const hand = ++hands;
    for (const [index, bytes] of beside.entries())
      for (let offset = 0; offset < bytes.length; offset += PIECE) {
        const data = bytes.subarray(offset, offset + PIECE).toBase64();
        // One at a time, so that no more than one piece of the array is ever held as base64.
        await post({ hand, index, size: bytes.length, offset, data });
      }
    // Wrapped: the queue goes on once the request is posted, not once it is answered.
    return { answer: post({ channel, args, hand }) };
  }

  function ask(channel: string, args: unknown): Promise<string> {
    const beside: Uint8Array[] = [];
    const text = encode(args, beside);
    // The composer's requests arrive in the order they were made, or a Send would overtake the file it
    // is to hold. A persons' request waits too: a switch would end the view whose pieces are on their
    // way. Every other goes at once, a Stop and an approval's answer among them.
    const waits =
      queued > 0 &&
      (channel.startsWith("composer:") ||
        channel.startsWith("persons:") ||
        channel === "start:send");
    if (!beside.length && !waits) return post({ channel, args: text });
    // One hand-over at a time: the shell never holds the arrays of two.
    queued++;
    const posted = inOrder(async () =>
      beside.length ? handOver(channel, text, beside) : { answer: post({ channel, args: text }) },
    ).finally(() => queued--);
    return posted.then(({ answer }) => answer);
  }

  const host = windowHost("phone", {
    request: async (channel, args) => decode(await ask(channel, args)),
    listen: (event, heard) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(heard);
      return () => void set.delete(heard);
    },
  });

  Object.defineProperties(target, {
    host: { value: Object.freeze(host) },
    hostEvent: {
      value: (event: string, text: string) => {
        for (const listener of [...(listeners.get(event) ?? [])]) listener(decode(text));
      },
    },
  });
}
