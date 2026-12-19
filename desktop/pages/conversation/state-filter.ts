/**
 * The channel's filter on its threads' states (thread state design 7): which states are shown, which threads it hides and the words of
 * its chip. A thread that runs or waits for the owner is never hidden, so that no request is, and neither is what is no session.
 */
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { OutboxItem, Prefs } from "../../host-interface.ts";
import { isAtRest, sessionOf } from "../requests/board/rows.ts";
import type { Channel } from "../shared/reading/channel.ts";
import { WORK_STATES } from "../shared/reading/field-content.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { isSession, type Thread } from "../shared/reading/thread.ts";
import { STATE_WORDS, stateView } from "../shared/state/state.ts";

/** What a channel shows until the owner changes it. */
const SHOWN: readonly WorkState[] = ["active", "verify"];

/** The states `channel` shows. */
export const shownStates = (filters: Prefs["stateFilters"], channel: Hex): readonly WorkState[] =>
  filters?.[channel] ?? SHOWN;

/** `shown` with `state` ticked the other way, in the states' own order; the last tick stays. */
export function toggled(shown: readonly WorkState[], state: WorkState): readonly WorkState[] {
  const next = WORK_STATES.filter((value) => shown.includes(value) !== (value === state));
  return next.length > 0 ? next : shown;
}

/** The chip's words: the ticked states by name, or `All`. */
export const filterWords = (shown: readonly WorkState[]): string =>
  `State: ${shown.length === WORK_STATES.length ? "All" : shown.map((state) => STATE_WORDS[state]).join(", ")}`;

/** Whether the filter showing `shown` leaves `thread` out of the channel's conversation. */
export function hiddenByState(
  thread: Thread | undefined,
  channel: Channel,
  shown: readonly WorkState[],
  outbox: readonly OutboxItem[] | undefined,
): boolean {
  if (!thread || !isSession(thread)) return false;
  const session = sessionOf(thread, channel);
  return (
    session !== undefined &&
    isAtRest(session.group) &&
    !shown.includes(stateView(thread, outbox).state)
  );
}
