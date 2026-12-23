/**
 * A thread window takes the drop of a tab (#571, point 6, D7). A window of one thread has no strip and its head is a drag region, where a
 * drop may not arrive: it takes a tab dropped anywhere on it, and the grip in its head is how one is dragged out of it. A window of several
 * tabs takes it on its head's row, as it takes it on its strip. A tab released on it joins the window (`tabs:join`, which the main process
 * checks: the id must be a tab of another window). A drag that carries no tab is left alone, and so is the drag this page started: the
 * window dragged from is no target for it.
 */
import { type DragEvent, useState } from "react";
import type { HostApi } from "../../host-interface.ts";
import { carriesTab, startedBy, tabIdOf } from "../shared/tab-drag.ts";

/** The head's row, or the empty strip of a window whose thread is not held yet, which moves the window. */
const HEAD_ROW = ".pd-thread-title-row, .pd-thread-drag";
const onHead = (event: DragEvent) =>
  event.target instanceof Element && event.target.closest(HEAD_ROW) !== null;

/**
 * The handlers of the element that holds the window, and whether a tab is over it now (it draws the mark). `tabbed` is whether the host's
 * strip is over the page, and `id` this page's own view id once it is told.
 */
export function useTabDrop(
  host: Pick<HostApi, "joinTab">,
  { tabbed, id }: { tabbed: boolean; id: number | undefined },
) {
  const [over, setOver] = useState(false);
  const takes = (event: DragEvent) =>
    carriesTab(event.dataTransfer) &&
    !startedBy(event.dataTransfer, id) &&
    (!tabbed || onHead(event));
  // A drop is allowed where `dragenter` and `dragover` are both cancelled: a release in the update that crosses from one element to
  // another has had a `dragenter` and no `dragover` yet, and a window of one thread is all elements.
  const allow = (event: DragEvent) => {
    if (!takes(event)) return setOver(false);
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setOver(true);
  };
  return {
    over,
    handlers: {
      onDragEnter: allow,
      onDragOver: allow,
      onDragLeave(event: DragEvent) {
        // A move from one element of the page to another is no leaving.
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOver(false);
      },
      onDrop(event: DragEvent) {
        setOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        const tab = tabIdOf(event.dataTransfer);
        if (tab !== undefined) void host.joinTab({ id: tab }).catch(() => {});
      },
    },
  };
}
