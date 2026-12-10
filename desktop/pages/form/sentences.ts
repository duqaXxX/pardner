/** What each answer of a form's act says (`ChannelsModel.finishCreate` and `finishName`): nothing when it is done. */
import type { Results } from "../../host-interface.ts";

const CHANNEL_NAME_RULE = "Use only lowercase letters, digits, - and _, up to 80 characters.";
export const DEVICE_NAME_RULE = "Use up to 64 characters, with no hidden characters.";
/** The request itself failed: the host's own error is not for a person's eyes. */
export const FAILED = "Pardner could not do this. Try again.";
export const NOT_READY = "Pardner is still reading your devices. Try again in a moment.";
export const NOT_CONNECTED = "Pardner is not connected. Try again in a moment.";

/** The sentence for an answer to creating a channel, or nothing when it was created. */
export function createProblem(answer: Results["channels:create"]): string | undefined {
  switch (answer.is) {
    case "created":
      return undefined;
    case "not-saved":
      return "Pardner could not save the new channel. Try again.";
    case "ended":
      return NOT_CONNECTED;
    case "refused":
      if (answer.why === "busy") return "Another channel is being created.";
      if (answer.why === "not-ready") return NOT_READY;
      if (answer.why === "bad-input") return CHANNEL_NAME_RULE;
      return `The new channel could not be made (${answer.why}).`;
  }
}

/** The sentence for an answer to setting a channel's or this Mac's name, or nothing when it is queued. */
export function nameProblem(
  answer: Results["channels:set-name"],
  what: "channel" | "device",
): string | undefined {
  switch (answer.is) {
    case "queued":
      return undefined;
    case "not-saved":
      return "Pardner could not save the name. Try again.";
    case "ended":
      return NOT_CONNECTED;
    case "refused":
      if (answer.why === "bad-input")
        return what === "channel" ? CHANNEL_NAME_RULE : DEVICE_NAME_RULE;
      if (answer.why === "not-ready") return NOT_READY;
      if (answer.why === "not-member") return "This Mac is not a member of this channel.";
      return "Pardner could not set the name. Try again in a moment.";
  }
}
