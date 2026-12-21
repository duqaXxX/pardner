/**
 * What marks a thread's own window as needing the owner (#571): a request waiting for an answer, and a reply not read while the window is
 * minimised. An open window reads each reply as it arrives (`ReadsDrawn`, D7 of #115), so an unread reply is only ever one it holds minimised.
 */
import type { ReadMarks } from "../requests/board/read-marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { type Thread, threadState } from "../shared/reading/thread.ts";

/** `title` led by the dot the Window menu and Mission Control show, when `marked`. */
export const markedTitle = (title: string, marked: boolean): string =>
  marked ? `● ${title}` : title;

/** Whether `held`, the window's thread of `channel`, waits for the owner's answer, or has an unread reply while `minimised`. */
export const isMarked = (
  held: Thread,
  channel: Hex,
  minimised: boolean,
  marks: Pick<ReadMarks, "isUnread">,
): boolean => threadState(held) === "waiting" || (minimised && marks.isUnread(channel, held));
