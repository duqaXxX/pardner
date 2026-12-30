/**
 * `ChatInbound.removed` (#771): a removal of senders stops what came from them and nothing else. A
 * session where something of theirs is in the agent is stopped and closed whole, since one task or
 * one prompt of it cannot be stopped alone (#655).
 */
import type { RemovalStop, ThreadRef } from "../../chat/seam.ts";
import { threadKey } from "../../chat/seam.ts";
import type { InFlight } from "./in-flight.ts";
import type { FlowDeps } from "./talk.ts";
import type { inboundStop } from "./words.ts";

export function removed(
  deps: FlowDeps,
  inFlight: InFlight,
  stop: ReturnType<typeof inboundStop>,
): (origins: ReadonlySet<string>) => RemovalStop[] {
  return (origins) => {
    const reached = new Map<string, RemovalStop>();
    const reach = (ref: ThreadRef, closes: boolean, done: Promise<unknown>) =>
      reached.set(threadKey(ref), { ref, closes, done: done.then(() => {}) });
    // (sync) First, as a stop does: what was handed over and has not reached a session, threads
    // that have none yet included.
    inFlight.abortSenders(origins);
    for (const session of deps.sessions.liveSessions()) {
      const ref = { channel: session.channelId, thread: session.threadId };
      if (session.worksFor(origins)) {
        reach(ref, true, stop(ref, { quiet: true, close: true, removal: true }));
        continue;
      }
      const stopping = session.dropPromptsOf(origins);
      if (stopping !== null) reach(ref, false, stopping);
    }
    // Forgotten once what was theirs has stopped, so that no later job or mark names them: a mark
    // written on the way keeps them, and the next start refuses it.
    void Promise.allSettled([...reached.values()].map((entry) => entry.done)).then(() =>
      deps.sessions.forgetSenders(origins),
    );
    return [...reached.values()];
  };
}
