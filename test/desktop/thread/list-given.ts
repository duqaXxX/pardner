/** What a test says the panel gives the thread's list on its harness page (`window/pages/thread-list.tsx`), typed without Node's. */
import type { Events } from "../../../app/host-interface.ts";
import type { RevealTarget } from "../../../app/pages/shared/column/reveal.ts";
import type { Hex } from "../../../app/pages/shared/reading/ids.ts";

export interface ListGiven {
  channel: Hex;
  /** The key of the thread whose list is drawn. */
  thread: string;
  light?: Events["link:light"];
  present?: Hex[] | null;
  bots?: Hex[];
  /** The thread is opened as the app's window opens it, which asks its page. */
  paged?: boolean;
  /** The list is given a way to show a reply whole. */
  replies?: boolean;
  /** A card is given for each request, as the part of the requests will. */
  card?: boolean;
  /** The words of a row held for what is being sent, as the composer's part will draw one. */
  pending?: string;
  /** The whole panel is drawn, with these words in the composer's place. */
  composer?: string;
  /** The column's width. */
  width?: number;
  /** A row the list is to open at, as a search result names it. */
  target?: RevealTarget;
}
