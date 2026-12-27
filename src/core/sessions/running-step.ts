/**
 * The file a thread's write call is on, which a chat that tells its app the bot's state says (`BotChannelState.steps`): the calls
 * of the session's own that write a file and that a reply holds, so that no line of theirs is written while they run, from the
 * moment the agent prepares one (`call_preparing`) to its end. Held in memory alone.
 */
import type { SessionEvent } from "../../agent/seam.ts";
import type { WrittenFile } from "../../chat/seam.ts";
import type { Previews } from "../reply/previews.ts";

export type RunningStep = WrittenFile;

export class RunningSteps {
  readonly #previews: Previews;
  readonly #now: () => number;
  // The open calls by id, oldest first; `started` is false while one is only prepared.
  readonly #open = new Map<string, { readonly step: RunningStep; started: boolean }>();

  constructor(previews: Previews, now: () => number) {
    this.#previews = previews;
    this.#now = now;
  }

  /** The newest open call's; null for none. The same object for as long as that call is the newest. */
  get current(): RunningStep | null {
    return [...this.#open.values()].at(-1)?.step ?? null;
  }

  /** Takes one event of the session; true when `current` is another one. */
  note(event: SessionEvent): boolean {
    const before = this.current;
    switch (event.type) {
      case "call_preparing":
        this.#begin(event.callId, event.toolName, event.path, false);
        break;
      case "call_started":
        if (event.parentCallId === null) {
          const path = this.#previews.written(event.toolName, event.input);
          this.#begin(event.callId, event.toolName, path, true);
        }
        break;
      case "call_ended":
        this.#open.delete(event.callId);
        break;
      case "message_started":
      case "message_ended":
        // A response that was dropped or retried leaves a prepared call with no start.
        if (event.parentCallId !== null) break;
        for (const [callId, call] of this.#open) if (!call.started) this.#open.delete(callId);
        break;
      case "turn_ended":
        this.#open.clear();
        break;
      default:
        break;
    }
    return this.current !== before;
  }

  /** No call runs any more. */
  clear(): void {
    this.#open.clear();
  }

  #begin(callId: string, toolName: string, path: string | null, started: boolean): void {
    const open = this.#open.get(callId);
    if (open !== undefined) {
      open.started ||= started;
    } else if (path !== null && this.#previews.holdsWrite(toolName)) {
      this.#open.set(callId, { step: { path, at: this.#now() }, started });
    }
  }
}
