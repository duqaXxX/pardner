/**
 * The picks of the panels' `Send to` (`FilesPanel.targets` and `target` of the Swift app): a new thread, which is no pick, and the
 * sessions of the panel's bot.
 */
import type { DevicesState } from "../../../host-interface.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { sessions } from "../../shared/reading/derived.ts";
import { threadTitle } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isActiveBot } from "./send.ts";

export interface Target {
  /** The thread's key. */
  readonly key: string;
  readonly title: string;
}

/** The threads of `channel` a message of the panel can go to: the sessions of its `bot` when it is the person's own, newest first. */
export function panelTargets(
  reading: ReadingState,
  devices: DevicesState | undefined,
  channel: string,
  bot: string,
): Target[] {
  const read = reading.channels.get(channel);
  if (!read || !isActiveBot({ devices }, bot)) return [];
  return sessions(read)
    .filter((thread) => thread.bot === bot)
    .map((thread) => ({ key: thread.key, title: shownInProse(threadTitle(thread)) || "Thread" }));
}

/** The picked thread while the picker offers it, else a new thread (none): a thread that went is never sent to. */
export const chosenTarget = (
  key: string | undefined,
  targets: readonly Target[],
): string | undefined => targets.find((target) => target.key === key)?.key;
