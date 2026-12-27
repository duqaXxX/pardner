/**
 * A notification's name (P10 design 4.2): a request's is named by its place and its key, so that the same request raised
 * again replaces it. The menu panel's page makes it, and the main process reads a press's channel and thread off it.
 */

const REQUEST_ID = /^([0-9a-f]{64})\/([0-9a-f]{96})\/([0-9a-f]{96})$/;
/** A notification of something that ended, `Work done` or a pull request's checks: of its thread, with no request. */
const ENDED_ID = /^(?:done|checks)\/([0-9a-f]{64})\/([0-9a-f]{96})\//;

export const requestNoteId = (
  place: { readonly channel: string; readonly thread: string },
  request: string,
): string => `${place.channel}/${place.thread}/${request}`;

/** The thread a notification's name is of, and its request's key where it has one; nothing for a name that is no notification's. */
export function readNoteId(
  id: string,
): { place: { channel: string; thread: string }; request?: string } | undefined {
  const [, channel, thread, request] = REQUEST_ID.exec(id) ?? ENDED_ID.exec(id) ?? [];
  if (!channel || !thread) return undefined;
  return { place: { channel, thread }, ...(request && { request }) };
}
