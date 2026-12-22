/**
 * The column of one thread (`ThreadPanel`): its head, the list of its replies, the session's activity at the foot and the composer's
 * place, in the right column's cell (`panels/column/column.tsx`), which is a flex column, or filling a thread's own window (#115,
 * `thread-window/app.tsx`). The main window mounts one for the thread it has open,
 * a new one for each, so that each opens at its end with its task list closed, unless it is given a `target`: a row to bring to the top.
 */
import { type ReactNode, useLayoutEffect, useState } from "react";
import type { Attention } from "../../host-interface.ts";
import type { Stopper } from "../composer/view/composers.ts";
import type { Menus } from "../shared/column/context-menu.ts";
import { createReveal, type RevealTarget } from "../shared/column/reveal.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { ThreadActivity } from "./activity.tsx";
import { ThreadHead } from "./head.tsx";
import { ThreadList, type ThreadListProps } from "./list.tsx";
import type { NoteSources } from "./note.tsx";

/** The thread the window has open, head to composer; `onClose` is the head's close button. */
export function ThreadPanel({
  menus,
  notes,
  onClose,
  closeLabel,
  goTo,
  onDetach,
  onAttach,
  selector,
  caption,
  attention,
  grip,
  composer,
  stop,
  target,
  onTaken,
  search,
  ...list
}: Omit<ThreadListProps, "reveal"> & {
  menus: Menus;
  /** What the head's note and state are written through. */
  notes: NoteSources;
  /** The head's close button, which a thread's own window has none of. */
  onClose?: () => void;
  /** Its name, when not `Close the thread`. */
  closeLabel?: string;
  /** The head's `Go to #channel`, drawn only on the sessions board. */
  goTo?: { name: string; onGo(): void };
  /** The head menu's `Detach` (#115), given by the main window alone. */
  onDetach?: () => void;
  /** The head menu's `Attach`, given by a thread's own window alone. */
  onAttach?: () => void;
  /** The right column's selector, with a panel to switch to: the head is then the panels' own. */
  selector?: ReactNode;
  /** The head's channel and bot, given by a thread's own window alone. */
  caption?: string;
  /** The head's dot for a thread that needs the owner, given by a thread's own window alone. */
  attention?: Attention;
  /** What the window drags the thread by, before the title, given by a thread's own window alone. */
  grip?: ReactNode;
  /** Under the activity row (the composer's, P7). */
  composer?: ReactNode;
  /** The activity row's Stop. */
  stop?: Stopper;
  /** A row the list is to open at, which the panel hands to its own `Reveal` (held until the list is drawn) once for each `n`. */
  target?: RevealTarget | undefined;
  /** Told of the `n` of a target once it is handed over, so that whoever holds it can let it go. */
  onTaken?: ((n: number) => void) | undefined;
  /**
   * The thread's own search (design 2.6), given to the panel of the side column alone: whether its row stands, the magnifier's press, the row, and the list that takes the place of the
   * thread's rows while it is shown (none otherwise).
   */
  search?: { open: boolean; onSearch(): void; row: ReactNode; list: ReactNode | undefined };
}) {
  const { reading, channel, thread } = list;
  // The list's own: the window's `reveal` is the conversation's, and the two lists are of one channel.
  const [reveal] = useState(createReveal);
  useLayoutEffect(() => {
    if (!target) return;
    reveal.to(target.request);
    onTaken?.(target.n);
  }, [target, reveal, onTaken]);
  return (
    <>
      <ThreadHead
        store={reading}
        channel={channel}
        thread={thread}
        menus={menus}
        notes={notes}
        onClose={onClose}
        closeLabel={closeLabel}
        {...(goTo && { goTo })}
        onDetach={onDetach}
        onAttach={onAttach}
        selector={selector}
        caption={caption}
        attention={attention}
        grip={grip}
        {...(search && { search: { open: search.open, onSearch: search.onSearch } })}
      />
      {search?.open && search.row}
      {search?.list}
      {/* Kept while the search list shows: its place and its open folds are what the reader comes back to. */}
      <ThreadList
        {...list}
        menus={menus}
        reveal={reveal}
        target={target}
        kept={search?.list !== undefined}
      />
      <ThreadActivity
        store={reading}
        channel={channel}
        thread={thread}
        presence={list.presence}
        stop={stop}
        onTask={(line) => reveal.to({ channel, root: rowId(line) })}
      />
      {composer}
    </>
  );
}
