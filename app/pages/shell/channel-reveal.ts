/**
 * The menu bar panel's `#channel` (P10 design 4.10) and a thread's window's `Go to #channel` (#620): a window opened on a
 * thread with `inChannel` leaves the sessions board and, once the channel's column draws the thread's message, scrolls to it. A window
 * just opened draws it only when its reading has it. The reader's input before that gives it up, the scroll that loads an older page too:
 */
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { REVEAL_INPUTS, type Reveal } from "../shared/column/reveal.ts";
import { messageAt } from "../shared/reading/derived.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import type { LinkState, ThreadChoice } from "./state.ts";

/** Whether the channel's list has the thread's message: its row is the message's key. */
const listed = (reading: ReadingState, { channel, root }: ThreadChoice): boolean => {
  const held = reading.channels.get(channel);
  return held?.timeline.some((position) => messageAt(held, position)?.key === root) ?? false;
};

/** For a `target` with `inChannel`: brings the conversation up, and sends the channel to the thread's message once its list has it. */
export function useChannelReveal({
  target,
  reading,
  toConversation,
  reveal,
  unhide,
}: {
  target: LinkState["target"];
  reading: ReadingStore;
  toConversation(): void;
  reveal: Reveal;
  /** Has the channel's filter show the thread; true when it was hidden, and is drawn only after this commit. */
  unhide(thread: ThreadChoice): boolean;
}): void {
  const [seen, setSeen] = useState<LinkState["target"]>();
  const [wanted, setWanted] = useState<ThreadChoice>();
  if (seen !== target) {
    setSeen(target);
    const root = target?.inChannel ? target.thread : undefined;
    setWanted(target && root !== undefined ? { channel: target.channel, root } : undefined);
    if (target?.inChannel) toConversation();
  }
  const there = useSyncExternalStore(
    reading.subscribe,
    () => wanted !== undefined && listed(reading.snapshot().reading, wanted),
  );
  // After the commit, so that the row is in the document, and the column that draws it listens.
  useLayoutEffect(() => {
    if (wanted === undefined) return;
    if (there) {
      // Run again after the commit that draws the row: `unhide` is another function by then.
      if (unhide(wanted)) return;
      reveal.to(wanted);
      setWanted(undefined);
      return;
    }
    const given = () => setWanted(undefined);
    for (const input of REVEAL_INPUTS) addEventListener(input, given, true);
    return () => {
      for (const input of REVEAL_INPUTS) removeEventListener(input, given, true);
    };
  }, [wanted, there, reveal, unhide]);
}
