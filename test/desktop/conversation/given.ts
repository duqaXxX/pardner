/** What a test says the shell gives the column of its harness page (`window/pages/conversation.tsx`), which is typed without Node's. */
import type { Events } from "../../../app/host-interface.ts";
import type { Hex } from "../../../app/pages/shared/reading/ids.ts";

export interface Given {
  channel: Hex;
  open?: string;
  unread?: string[];
  /** The threads that have their own window. */
  detached?: string[];
  light?: Events["link:light"];
  present?: Hex[] | null;
  bots?: Hex[];
  faulted?: boolean;
  unreadable?: boolean;
  /** The column asks the older history, which is told the channel as the app's window tells it. */
  paged?: boolean;
  /** A second list beside the column, as the thread panel stands: its head, then the channel's messages as rows of the thread `thread`. */
  panel?: { thread: string };
  /** The column is given what a session's state is written through, as the app's window gives it. */
  states?: boolean;
  /** The column is given what opens a thread at a task's line, as the Mac's window gives it: `Running` is then a button with its list. */
  opensTasks?: boolean;
}
