/**
 * What marks a thread's own window as needing the owner (#571): what the board says the thread asks (`attentionOf`: a request waiting for an
 * answer, or a reply not read once the turn is over), the reply only while the thread is not seen (`window:seen`: its tab is the one shown,
 * its window is not minimised and is the focused one). A seen thread reads each reply as it arrives (`ReadsDrawn`, D7 of #115), so an unread
 * reply is only ever one it holds unseen.
 */
import type { Attention } from "../../host-interface.ts";
import { attentionOf } from "../requests/board/board.ts";
import type { ReadMarks } from "../requests/board/read-marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { Thread } from "../shared/reading/thread.ts";

/** What `held`, the window's thread of `channel`, asks of the owner: a waiting request always, an unread reply while `unseen`. */
export const markOf = (
  reading: ReadingState,
  channel: Hex,
  held: Thread,
  unseen: boolean,
  marks: Pick<ReadMarks, "isUnread">,
): Attention | undefined => {
  const attention = attentionOf(reading, channel, held, marks);
  return attention === "unread" && !unseen ? undefined : attention;
};
