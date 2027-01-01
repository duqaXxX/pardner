/** What each answer of a form's act says: nothing when it is done. */
import { MAX_CHANNEL_NAME } from "../../../src/protocol/profile-rules.ts";
import type { Results } from "../../host-interface.ts";
import { NAME_RULE, NOT_CONNECTED, NOT_READY } from "../shared/sentences.ts";

const CHANNEL_NAME_RULE = `Use only lowercase letters, digits, - and _, up to ${MAX_CHANNEL_NAME} characters.`;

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
      if (answer.why === "bad-input") return what === "channel" ? CHANNEL_NAME_RULE : NAME_RULE;
      if (answer.why === "not-ready") return NOT_READY;
      if (answer.why === "not-member") return "This Mac is not a member of this channel.";
      return "Pardner could not set the name. Try again in a moment.";
  }
}
