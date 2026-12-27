/**
 * The composer's own window and what points at it (P7 plan 5.5 and 5.6):
 * the content a window is opened with and the place it names, its title, the words of the stub the small composer shows while the window has the
 * draft, of the key that sends, and of a first mention held for its bot's set-up. Pure: the views draw these words as text.
 */

import { shownInProse } from "../../../../src/notification/marks.ts";
import type { Content } from "../../../host-interface.ts";
import { channelName, shownBot } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { Place } from "./place.ts";

type ComposerContent = Extract<Content, { kind: "composer" }>;

/** The content that opens the window of `place`: the main process keeps one window for each. */
export const composerContent = ({ channel, thread, panel, bot }: Place): ComposerContent => ({
  kind: "composer",
  channel,
  ...(thread !== undefined && { thread }),
  panel: panel === true,
  ...(bot !== undefined && { bot }),
});

/** The place a window was opened for; none for a window of another kind, which the page then closes. */
export function composerPlace(content: Content | undefined): Place | undefined {
  if (content?.kind !== "composer") return undefined;
  const { channel, thread, panel, bot } = content;
  return {
    channel,
    ...(thread !== undefined && { thread }),
    ...(panel && { panel }),
    ...(bot !== undefined && { bot }),
  };
}

/** The window's title: a panel composer's bot, a thread's, or the channel's name. */
export function windowTitle(place: Place, reading: ReadingState): string {
  const { channel, thread, panel, bot } = place;
  if (panel === true) {
    // Two bots may have a window each in one channel: the title says which is which.
    return bot === undefined
      ? "Message from the panel"
      : `Message to ${shownInProse(shownBot(bot, reading))}`;
  }
  return thread === undefined ? `Message ${channelName(channel, reading)}` : "Message in thread";
}

/** What the small composer says in the place of its card while the place's window is open, and the words of its link. */
export const STUB = {
  text: "Writing in a window.",
  show: "Show",
  label: "Show the window",
} as const;

/** The words beside the send button: the key that sends. In the window Return is a new line and Command-Return sends. */
export const sendHint = (inWindow: boolean): string =>
  inWindow ? "⌘Return to send" : "Return to send";

/** Said while a first mention waits for its bot's set-up: the field being empty would read as a lost message. */
export const HELD_LINE = "Your message will be sent when the set-up is done.";

/** The line for a held message, none when nothing is held. */
export const heldLine = (held: boolean): string | undefined => (held ? HELD_LINE : undefined);
