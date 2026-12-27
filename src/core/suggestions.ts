/** The agent's last guess at the next prompt, per thread (`/next`): memory only, apart from the session. */
import { randomUUID } from "node:crypto";
import type { ThreadRef } from "../chat/seam.ts";

export interface Suggestion {
  readonly text: string;
  readonly id: string;
}

/** One key for a thread, for a map of them. */
export const threadKey = (ref: ThreadRef): string => `${ref.channel}\n${ref.thread}`;

export class Suggestions {
  readonly #held = new Map<string, Suggestion>();
  readonly #taken = new Map<string, string>();
  /** Set by the flows: whether a prompt of the owner's is on its way in a thread. */
  promptOnItsWay: (ref: ThreadRef) => boolean = () => false;

  /** Holds `text` under a fresh id, unless a prompt is on its way: that guess belongs to the turn before. Whether it was held. */
  hold(ref: ThreadRef, text: string): boolean {
    if (this.promptOnItsWay(ref)) return false;
    this.#held.set(threadKey(ref), { text, id: randomUUID() });
    return true;
  }

  held(ref: ThreadRef): Suggestion | null {
    return this.#held.get(threadKey(ref)) ?? null;
  }

  take(ref: ThreadRef): Suggestion | null {
    const key = threadKey(ref);
    const found = this.#held.get(key) ?? null;
    this.#held.delete(key);
    if (found !== null) this.#taken.set(key, found.id);
    return found;
  }

  wasTaken(ref: ThreadRef, id: string): boolean {
    return this.#taken.get(threadKey(ref)) === id;
  }

  clear(ref: ThreadRef): void {
    this.#held.delete(threadKey(ref));
  }
}
