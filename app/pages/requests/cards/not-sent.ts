/** Why a message of a card or of the set-up form was not queued. */

import { shownInProse } from "../../../../src/notification/marks.ts";
import type { Device, Sent } from "../../../host-interface.ts";
import { NOT_CONNECTED } from "../../shared/sentences.ts";

/** The words of a call that threw: the host's own error is not for a person's eyes. */
export const SEND_FAILED = "Pardner could not send the message: an unexpected error. Try again.";

const NOT_SAVED = "Pardner could not save the message. Try again.";
const REFUSED: Record<string, string> = {
  fault: "Pardner stopped sending in this channel.",
  "not-ready": NOT_SAVED,
  "bad-input": "This message cannot be sent.",
};

/** The line for a `channels:send` that queued nothing, which names `device` as the one it stands on. */
export function notSentWords(sent: Exclude<Sent, { is: "queued" }>, device?: Device): string {
  if (sent.is === "not-saved") return NOT_SAVED;
  if (sent.is === "ended") return NOT_CONNECTED;
  if (sent.why === "not-member") return `This ${device ?? "Mac"} is not a member of this channel.`;
  return Object.hasOwn(REFUSED, sent.why)
    ? (REFUSED[sent.why] as string)
    : `The message could not be sent (${shownInProse(sent.why)}).`;
}
