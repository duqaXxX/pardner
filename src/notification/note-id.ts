/**
 * A notification's name (P10 design 4.2): a request's is named by its place and its key, so that the same request raised
 * again replaces it, and each `Work done` and each end of checks is its own. The Mac's menu panel page makes it, and its main process reads a press's channel
 * and thread off it; the bot names a phone's by it (push design 5).
 */

const REQUEST_ID = /^([0-9a-f]{64})\/([0-9a-f]{96})\/([0-9a-f]{96})$/;
/** A notification of something that ended, `Work done` or a pull request's checks: of its thread, with no request. */
const ENDED_ID = /^(?:done|checks)\/([0-9a-f]{64})\/([0-9a-f]{96})\//;

export const requestNoteId = (
  place: { readonly channel: string; readonly thread: string },
  request: string,
): string => `${place.channel}/${place.thread}/${request}`;

/** `unique` is the caller's, so that no `Work done` replaces another. */
export const doneNoteId = (
  place: { readonly channel: string; readonly thread: string },
  unique: string,
): string => `done/${place.channel}/${place.thread}/${unique}`;

/** As `doneNoteId`, for the end of a pull request's checks. */
export const checksNoteId = (
  place: { readonly channel: string; readonly thread: string },
  unique: string,
): string => `checks/${place.channel}/${place.thread}/${unique}`;

/** The thread a notification's name is of, and its request's key where it has one; nothing for a name that is no notification's. */
export function readNoteId(
  id: string,
): { place: { channel: string; thread: string }; request?: string } | undefined {
  const [, channel, thread, request] = REQUEST_ID.exec(id) ?? ENDED_ID.exec(id) ?? [];
  if (!channel || !thread) return undefined;
  return { place: { channel, thread }, ...(request && { request }) };
}
