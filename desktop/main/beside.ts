/**
 * The owner's `askBeside` as the bot hears it (#575): the bot asks before a prompt is written beside another thread at work in its
 * folder, so a No goes to it in the prompt itself. No page writes the field (`senderMayCall`).
 */

import type { LinkInterface } from "../../app/main/router.ts";
import type { PrefsStore } from "./prefs.ts";

/** The link's `channels:send` with `beside` on a prompt while the setting is No; it is read at each send. */
export function markingBeside(
  link: Pick<LinkInterface, "send">,
  prefs: Pick<PrefsStore, "get">,
): Pick<LinkInterface, "send"> {
  return {
    async send(from, argument) {
      const { askBeside } = await prefs.get();
      const { message } = argument;
      if (askBeside || message.is !== "prompt") return link.send(from, argument);
      return link.send(from, { message: { ...message, beside: true } });
    },
  };
}
