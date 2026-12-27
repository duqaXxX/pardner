/**
 * The stale notifications of the person in use, taken away by their page (iPhone push design 10): a request's goes once the
 * reading holds the request and sees it closed, or sees its thread or channel deleted. One a reply was sent to is not closed,
 * since the bot may not take the reply, and this page raises no notification again. One the reading does not hold stays:
 * the phone judges a reading that can be as old as its suspension, and a request raised since is not in it.
 */
import type { HostApi } from "../../host-interface.ts";
import { judgeShown } from "../shared/delivered.ts";
import { isRecord } from "../shared/reading/ids.ts";
import { threadAt } from "../shared/reading/naming.ts";
import { keysOf, listOf, type ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";

/** Where each request the reading holds stands: what a judgement can turn on. */
const statesOf = ({ channels }: ReadingState): string =>
  [...channels.values()]
    .flatMap(({ threads }) =>
      [...threads.values()].flatMap(({ requests }) =>
        [...requests].map(([key, status]) => `${key}=${status.is}`),
      ),
    )
    .join();

/**
 * Judges what the system shows at each change of a request's state in `reading` and at each deletion, for the page's life.
 * What it gives back judges once more, for a return to the app. One judgement is under way at a time: what is asked meanwhile
 * is one more after it.
 */
export function followStale(
  host: Pick<HostApi, "deliveredNotifications" | "removeNotifications">,
  reading: Pick<ReadingStore, "subscribe" | "snapshot" | "onValue">,
): () => void {
  /** The messages a deletion covered: a thread whose root is one is deleted, also one the reading never held. */
  const deleted = new Set<string>();
  let judging = false;
  let owed = false;
  const judge = () => {
    // The one under way may have read the list before what asks for this one.
    if (judging) {
      owed = true;
      return;
    }
    judging = true;
    void judgeShown(host, {
      isOpen: ({ place, request }) => {
        const now = reading.snapshot().reading;
        if (now.erased.has(place.channel)) return false;
        const thread = threadAt(now, place);
        if (!thread) return !deleted.has(place.thread);
        const status = thread.requests.get(request)?.is;
        return status === undefined || status === "open" || status === "replied";
      },
    }).finally(() => {
      judging = false;
      if (!owed) return;
      owed = false;
      judge();
    });
  };
  let seen = "";
  reading.subscribe(() => {
    const states = statesOf(reading.snapshot().reading);
    if (states === seen) return;
    seen = states;
    judge();
  });
  reading.onValue((event) => {
    if (event.is !== "delivered") return;
    const deletions = listOf(event.views).filter(
      (view) => isRecord(view) && view.do === "deletion",
    ) as { covered?: unknown }[];
    if (deletions.length === 0) return;
    for (const { covered } of deletions) for (const key of keysOf(covered)) deleted.add(key);
    judge();
  });
  return judge;
}
