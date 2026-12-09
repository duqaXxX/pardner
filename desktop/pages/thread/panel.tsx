/**
 * The column of one thread (`ThreadPanel`): its head, the list of its replies, the session's activity at the foot and the composer's
 * place, in the frame's panel, which is a flex column. The window mounts one for the thread it has open, a new one for each, so that each
 * opens at its end with its task list closed.
 */
import { type ReactNode, useState } from "react";
import type { Menus } from "../shared/column/context-menu.ts";
import { createReveal } from "../shared/column/reveal.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { ThreadActivity } from "./activity.tsx";
import { ThreadHead } from "./head.tsx";
import { ThreadList, type ThreadListProps } from "./list.tsx";

/** The thread the window has open, head to composer; `onClose` is the head's button. */
export function ThreadPanel({
  menus,
  onClose,
  composer,
  ...list
}: Omit<ThreadListProps, "reveal" | "card"> & {
  menus: Menus;
  /** The head's close button. */
  onClose(): void;
  /** Under the activity row (the composer's, P7). */
  composer?: ReactNode;
}) {
  const { reading, channel, thread } = list;
  // The list's own: the window's `reveal` is the conversation's, and the two lists are of one channel.
  const [reveal] = useState(createReveal);
  return (
    <>
      <ThreadHead
        store={reading}
        channel={channel}
        thread={thread}
        menus={menus}
        onClose={onClose}
      />
      <ThreadList {...list} menus={menus} reveal={reveal} />
      <ThreadActivity
        store={reading}
        channel={channel}
        thread={thread}
        onTask={(line) => reveal.to({ channel, root: rowId(line) })}
      />
      {composer}
    </>
  );
}
