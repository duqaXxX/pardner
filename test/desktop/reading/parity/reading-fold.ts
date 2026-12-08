/**
 * What the page folds of a case: every step taken with the page's reading model (`reading.ts`, over `channel.ts` and `thread.ts`), one state after
 * each step. The route of a message is the model's own; nothing here decides where a message goes.
 */
import { createHash } from "node:crypto";
import {
  fromHex,
  type Hex,
  isRecord,
  toHex,
} from "../../../../desktop/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  setBotAvatars,
  setBotNames,
  setOwn,
  takeArrangement,
  takeDropped,
  takeNames,
  takeProfile,
  takeProfileWrite,
  takeUsage,
  takeViews,
} from "../../../../desktop/pages/shared/reading/reading.ts";
import type { Thread } from "../../../../desktop/pages/shared/reading/thread.ts";
import { fromJson, type Step } from "./world.ts";

/** The name of the bot's answer to a prompt, as `answerName` of `src/protocol/messages.ts` writes it; `answer-name.ts` is checked against it. */
export function answerNameOf(prompt: { device: string; name: string }): string {
  const label = Buffer.from("blind-relay/1 answer-name");
  const input = Buffer.concat([
    Buffer.from([label.length]),
    label,
    fromHex(prompt.device),
    fromHex(prompt.name),
  ]);
  return createHash("sha256").update(input).digest().subarray(0, 16).toString("hex");
}

/** The answer name of each prompt among `views`, by the prompt's key: what the store's queue computes before it folds a batch. */
export function answerNamesOf(views: readonly unknown[]): Map<string, Hex> {
  const names = new Map<string, Hex>();
  for (const view of views) {
    if (!isRecord(view) || view.kind !== 2) continue;
    if (!(view.sender instanceof Uint8Array) || !(view.name instanceof Uint8Array)) continue;
    const prompt = { device: toHex(view.sender), name: toHex(view.name) };
    names.set(prompt.device + prompt.name, answerNameOf(prompt));
  }
  return names;
}

/** The effect of a step, by the function of the model that takes it. */
const EVENTS = {
  names: takeNames,
  arrangement: takeArrangement,
  profile: takeProfile,
  usage: takeUsage,
  "profile-write": takeProfileWrite,
  dropped: takeDropped,
} as const;

/** One step of a case taken by the model: the state it gives. */
export function take(state: ReadingState, step: Step): ReadingState {
  if ("views" in step) {
    const views = step.views.map(fromJson);
    return takeViews(state, views, answerNamesOf(views));
  }
  if ("own" in step) return setOwn(state, new Set(step.own), new Set(step.ownBots));
  if ("event" in step) return EVENTS[step.event](state, fromJson(step.value));
  if ("botNames" in step) return setBotNames(state, new Map(Object.entries(step.botNames)));
  return setBotAvatars(
    state,
    new Map(
      Object.entries(step.botAvatars).map(([bot, bytes]) => [bot, fromJson(bytes) as Uint8Array]),
    ),
  );
}

/** The page's side of a case: every step folded as a store folds it, and the state after each. */
export class ReadingFold {
  /** The state after each step taken. */
  readonly states: ReadingState[] = [];

  get state(): ReadingState {
    return this.states.at(-1) ?? emptyReading();
  }

  /** The first session of the case (a thread whose opening prompt went to a bot): the one the scenarios' assertions read. */
  get thread(): Thread {
    const [channel] = this.state.channels.values();
    const threads = [...(channel?.threads.values() ?? [])];
    const thread = threads.find((t) => t.bot !== undefined) ?? threads[0];
    if (!thread) throw new Error("no thread yet");
    return thread;
  }

  apply(step: Step): void {
    this.states.push(take(this.state, step));
  }
}
