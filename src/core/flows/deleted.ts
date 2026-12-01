/**
 * What the owner deleted, as the chat tells it (`ChatInbound.deleted`, deletion design 3.7): the sessions
 * it touches are closed, a turn at work with them, and then the threads and channels are forgotten. The
 * agent's transcript and a session open in a terminal are not touched.
 */
import type { Gone, ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { type FlowDeps, logger } from "./talk.ts";

/** What follows `ChatInbound.deleted`. */
export type Deleted = (gone: Gone) => Promise<void>;

/**
 * Holds each thread whose session is to close (a thread already held is a delete under way's, and is left
 * to it), cancels the owner's question that waits in it, closes the session with `Session.close` (not `stop`,
 * which ends the turn and closes nothing: a background task would go on and its hand-back would open a turn in
 * a deleted thread), silently (it writes no line and no note, since either may quote a deleted prompt), then
 * forgets a deleted thread, and frees each hold after its own close. A thread of a deleted channel is freed once
 * the channel is forgotten, or `sessions.get` would build a session in it. A close that fails keeps its thread,
 * and a channel with one is not forgotten whole, though the threads that did close are. A deletion that names
 * a thread an earlier one is still closing waits for it.
 */
export function deleted(deps: FlowDeps): Deleted {
  const { sessions, holds, state } = deps;
  const at = (r: ThreadRef) => `${r.channel}/${r.thread}`;
  const closing = new Map<string, Promise<void>>(); // a deletion's close under way, by thread

  return async (gone) => {
    const touched = () => {
      const live = gone.channels.flatMap((channel) =>
        sessions.sessionsOf(channel).map((s): ThreadRef => ({ channel, thread: s.threadId })),
      );
      return {
        live,
        named: new Map([...gone.stop, ...gone.threads, ...live].map((r) => [at(r), r])),
      };
    };
    // The closes of earlier deletions that hold a thread this one names; one read meanwhile joins the wait.
    const earlier = () => [...touched().named.keys()].flatMap((k) => closing.get(k) ?? []);
    for (let wait = earlier(); wait.length > 0; wait = earlier()) await Promise.all(wait);
    const { live, named } = touched();
    const { stop, threads, channels } = gone;
    const kept = new Set(stop.map(at));
    for (const r of [...threads, ...live]) kept.delete(at(r));
    const forgotten = new Set(threads.map(at));
    const held = [...named.values()].filter((r) => sessions.holdDeleted(r.channel, r.thread));
    const failed = new Set<string>(); // the channels with a close that failed
    const closed = new Set<string>();
    const run = (async () => {
      await Promise.all(
        held.map(async (r) => {
          try {
            await holds.cancel(r.channel, r.thread, { gone: true })?.ended;
            // A start under way ends first, as for a deleted first message: its message then sees
            // the thread is held and posts nothing.
            await sessions.endStart(r.channel, r.thread);
            await sessions.closeHeld(r.channel, r.thread, { forget: !kept.has(at(r)) });
            closed.add(at(r));
            if (forgotten.has(at(r))) state.removeThread(r.channel, r.thread);
          } catch (error) {
            failed.add(r.channel);
            logger.warning(`could not close what was deleted: ${errorName(error)}`);
          } finally {
            if (!channels.includes(r.channel)) sessions.free(r.channel, r.thread);
          }
        }),
      );
      for (const channel of channels) {
        if (!failed.has(channel)) state.removeChannel(channel);
        else
          for (const r of held)
            if (r.channel === channel && closed.has(at(r))) state.removeThread(r.channel, r.thread);
      }
      for (const r of held) if (channels.includes(r.channel)) sessions.free(r.channel, r.thread);
    })();
    for (const r of held) closing.set(at(r), run);
    try {
      await run;
    } finally {
      for (const r of held) if (closing.get(at(r)) === run) closing.delete(at(r));
    }
  };
}
