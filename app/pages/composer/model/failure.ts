/** The line of a send that queued nothing; `notSentWords` is the one table of them. */

import type { Device, Sent } from "../../../host-interface.ts";
import { notSentWords, SEND_FAILED } from "../../requests/cards/not-sent.ts";

/** The line of a call that threw: the host's own error is not for a person's eyes. */
export const SENT_THREW = SEND_FAILED;

/** Why `sent` did not queue the message, or nothing when it did. */
export const failureLine = (sent: Sent, device?: Device): string | undefined =>
  sent.is === "queued" ? undefined : notSentWords(sent, device);
