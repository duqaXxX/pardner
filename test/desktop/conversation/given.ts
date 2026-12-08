/** What a test says the shell gives the column of its harness page (`window/pages/conversation.tsx`), which is typed without Node's. */
import type { Events } from "../../../desktop/host-interface.ts";
import type { Hex } from "../../../desktop/pages/shared/reading/ids.ts";

export interface Given {
  channel: Hex;
  open?: string;
  light?: Events["link:light"];
  present?: Hex[] | null;
  bots?: Hex[];
  faulted?: boolean;
  /** The column asks the older history, which is told the channel as the app's window tells it. */
  paged?: boolean;
}
