/**
 * The words of the question before a restart (design of 2026-12-22, #632, section 10) that the
 * chat's card and the app's Updates panel both say. It imports nothing: the app's pages take it too.
 */
export const RESTART_CARD = "Restart now?";
export const RESTART_CARD_WARNING =
  "A command cut in the middle may run twice. Restart now cuts what runs when you press it.";
export const RESTART_NOW = "Restart now";
export const RESTART_NOW_SAYS = "Cuts the work and resumes it after the restart";
export const RESTART_WAIT = "Wait";
export const RESTART_WAIT_SAYS = "Restarts once the work has finished";
export const RESTART_CANCEL = "Cancel";
export const RESTART_CANCEL_SAYS = "Does not restart";
/** The line on the `count` rows a list left out. */
export function moreWords(count: number): string {
  return `…and ${count} more.`;
}
/** What a row calls a session with no title yet. */
export const RESTART_WAIT_SESSION = "Session";
/** The line on the messages not sent yet, which a restart drops; null with none. */
export function notSentWords(count: number): string | null {
  if (count < 1) return null;
  return count === 1
    ? "1 message not sent yet will have to be sent again."
    : `${count} messages not sent yet will have to be sent again.`;
}
