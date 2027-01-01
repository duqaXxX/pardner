/**
 * What follows `ChatInbound.caughtUp`: every thread a restart marked is taken up again by a prompt of
 * the bot's own (#632). The chat says which it may take up; the prompts go on by themselves, so a
 * thread that waits for the owner holds no other.
 */
import type { MessageId, ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import type { RestartMark } from "../state.ts";
import * as texts from "../texts.ts";
import type { InFlight, Ticket } from "./in-flight.ts";
import { type FlowDeps, logger, type Talk } from "./talk.ts";

/** What follows `ChatInbound.caughtUp`. */
export type CaughtUp = () => Promise<readonly MessageId[]>;

type SendResume = (
  ref: ThreadRef,
  prompt: string,
  ticket: Ticket,
  restart: readonly MessageId[],
) => Promise<void>;

/** The prompt that takes up what `mark` kept. */
export function resumePrompt({ tasks }: Pick<RestartMark, "tasks">): string {
  const background = tasks === "" ? "" : texts.fill(texts.RESTART_BACKGROUND, { tasks });
  return texts.fill(texts.RESTART_PROMPT, { background });
}

/** The flow of `ChatInbound.caughtUp`: takes up every thread a restart marked, through `send`. */
export function afterRestart(
  deps: FlowDeps,
  talk: Talk,
  send: SendResume,
  inFlight: InFlight,
): CaughtUp {
  const { chat, sessions, state } = deps;

  /** The chat will not take the thread's work up: the mark goes, and the thread says why. */
  async function refuse(
    ref: ThreadRef,
    reason: "deleted" | "removed-device" | "no-device",
  ): Promise<void> {
    await sessions.get(ref.channel, ref.thread)?.dropMark();
    // The owner who deletes a message stops its work, and nothing is said, as in a running bot.
    if (reason === "deleted") return;
    const why = reason === "removed-device" ? texts.NOT_RESUMED_REMOVED : texts.NOT_RESUMED;
    await talk.tell(ref, why, { stays: true });
  }

  return async () => {
    const refused: Promise<void>[] = [];
    const left: MessageId[] = [];
    for (const [channel, thread, { restart: mark }] of state.threads()) {
      // A thread deleted meanwhile is held by its deletion.
      if (mark === null || sessions.held(channel, thread)) continue;
      // A stop that begins now leaves the marks for the next start.
      if (talk.stopped || sessions.draining) {
        left.push(...mark.prompts);
        continue;
      }
      const ref = { channel, thread };
      // (sync) With no wait from the chat's answer to the prompt's place in line: a removal the
      // chat reads next finds the messages with it again.
      const taken = chat.resume?.(ref, mark.prompts, mark.origins);
      if (taken === undefined) break;
      if ("refused" in taken) {
        refused.push(refuse(ref, taken.refused));
        continue;
      }
      sessions.restartHeld(channel, thread).handled = taken.handled;
      const ticket = inFlight.take(ref, mark.origins);
      void send(ref, resumePrompt(mark), ticket, mark.prompts)
        .catch((error: unknown) => {
          logger.warning(`could not take up ${channel}/${thread} again: ${errorName(error)}`);
        })
        .finally(() => ticket.release());
    }
    await Promise.all(refused);
    return left;
  };
}
