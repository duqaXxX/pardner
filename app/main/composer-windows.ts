/**
 * What the composer's flows (`composer-setup.ts`, `composer-start.ts`) ask of the windows that hold a form, which each app keeps its own way.
 */
import type { Content, Results } from "../host-interface.ts";

export interface ComposerWindows {
  /** Opens the window of the content, or raises the one that exists for it; the answer is `window:open`'s. */
  open(content: Content): Promise<Results["window:open"]>;
  /** The close a page asks of its own window: on the desktop, a thread's page closed this way ends its tab and does not attach. */
  close(id: number): void;
  /** The id of the open window that is the first set-up of `bot` in `channel`; none when there is none (a change, another bot, a closed window). */
  setupWindow(channel: string, bot: string): number | undefined;
  /** The id of the open window that is the message window of `bot` in `channel`; none when there is none. */
  startWindow(channel: string, bot: string): number | undefined;
}
