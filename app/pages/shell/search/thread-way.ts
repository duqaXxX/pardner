/**
 * Whether a result of a thread opens in the side column (design 4.4): a typed word's answer is drawn under its block in the conversation, so such a result opens there; any other thread opens
 * in the side column, whose list finds the row of the hit in what it draws (`shared/rows/thread-place.ts`). A hit on the thread's opening message carries no `thread` (a prompt that opens a
 * thread is a message of the channel's timeline): the channel's opening takes it. No DOM here.
 */
import type { Channel } from "../../shared/reading/channel.ts";
import { isWord } from "../../shared/reading/thread.ts";
import type { Opening } from "./results.ts";

export type ThreadWay =
  /** The thread is a typed word's: its prompt's block of the conversation, at `position`, is where the result opens. */
  | { readonly is: "word"; readonly position: number }
  /** The thread opens in the side column. */
  | { readonly is: "session" };

/** Where the thread opens the result; none when the reading holds no such thread. */
export function threadWay(
  channel: Channel | undefined,
  { result }: Opening,
): ThreadWay | undefined {
  const thread = result.thread === undefined ? undefined : channel?.threads.get(result.thread);
  if (!thread) return undefined;
  if (isWord(thread)) return thread.root && { is: "word", position: thread.root.position };
  return { is: "session" };
}
