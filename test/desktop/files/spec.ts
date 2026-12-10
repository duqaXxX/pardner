/** What the files' test page (`../window/pages/files.tsx`) draws, as its test asks for it. */
import type { FileInfo } from "../../../desktop/pages/shared/reading/message.ts";

export interface Spec {
  kind: "message" | "bot" | "call";
  files?: FileInfo[];
  /** A bot's file body: its title. */
  title?: string;
  /** A call's path. */
  path?: string;
  /** Whether the files have somewhere to open. */
  opener?: boolean;
  /** Whether a text file's card shows its first lines. */
  preview?: boolean;
  /** Empty room above, so that the component starts out of view. */
  above?: number;
  /** Fetch through `window.host`, the contract's own method, and not through the page's table. */
  host?: "window";
}
