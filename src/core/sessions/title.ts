/**
 * The session's title on its thread's root: the agent is asked for the title it shows for the
 * session (generated, or set by the owner) at the end of each turn, and until it answers one (or
 * fails) also at the end of each message, and the chat gives it to the thread as its name. A chat that replaces the root's words has them kept in `state.json` first (`rootPrompt`),
 * for `/status`; one that leaves the root alone never calls `keep`. Both
 * sides are optional capabilities; without either nothing happens. A chat that holds a thread's
 * title apart from its messages (`publishTitle`) is given, once, the title of each thread titled
 * before it held them (`publishTitles`).
 */
import { ChatError } from "../../chat/seam.ts";
import { getLogger } from "../../log.ts";
import { errorName } from "../../values.ts";
import type { SessionDeps } from "./deps.ts";

export const logger = getLogger("pardner.core.sessions.title");

export class ThreadTitle {
  readonly #deps: Pick<SessionDeps, "agent" | "chat" | "state">;
  readonly #channel: string;
  readonly #thread: string;
  readonly #directory: string;
  // True once the daemon is stopping: a title resolving after that touches neither the chat nor
  // the state.
  readonly #stopped: () => boolean;
  // The last title the chat was given, in memory only: after a restart the first turn asks the
  // chat again, which skips an edit that would change nothing.
  #shown: string | null = null;
  #settled = false;
  // Reads of one thread run one after another, so a slow one cannot land after a newer one.
  #tail: Promise<void> = Promise.resolve();

  constructor(
    deps: Pick<SessionDeps, "agent" | "chat" | "state">,
    channel: string,
    thread: string,
    directory: string,
    stopped: () => boolean = () => false,
  ) {
    this.#stopped = stopped;
    this.#deps = deps;
    this.#channel = channel;
    this.#thread = thread;
    this.#directory = directory;
  }

  /**
   * Whether this object got a title or a failure: until then a turn asks at each message's end.
   * After either, the turn's end alone asks, so a failure is not repeated all through a turn.
   */
  get settled(): boolean {
    return this.#settled;
  }

  /**
   * Shows the session's current title on the root, once the earlier call is done. The promise
   * never rejects; a turn does not await it, so a title neither delays a turn nor fails it.
   */
  refresh(): Promise<void> {
    // Caught here as well as in `#show`: a rejected link would skip every later refresh.
    this.#tail = this.#tail
      .then(() => this.#show())
      .catch((error: unknown) => {
        logger.warning(
          `could not show the session's title of ${this.#channel}/${this.#thread}: ${errorName(error)}`,
        );
      });
    return this.#tail;
  }

  /**
   * The agent's title for the session `session`, or null when it has none or the agent offers
   * none (`sessionTitles`). Rejects when the agent cannot read it.
   */
  async read(session: string): Promise<string | null> {
    const { agent } = this.#deps;
    if (!agent.capabilities.sessionTitles || agent.sessionTitle === undefined) return null;
    return agent.sessionTitle(this.#directory, session);
  }

  async #show(): Promise<void> {
    const { chat, state } = this.#deps;
    // The agent's side is `read`'s: it answers null for an agent with no titles.
    if (!chat.capabilities.threadTitles || chat.titleThread === undefined) return;
    if (this.#stopped()) return;
    let title: string | null = null;
    let stored = false;
    try {
      const id = state.thread(this.#channel, this.#thread)?.sessionId;
      if (id === null || id === undefined) return;
      title = await this.read(id);
      if (title !== null) this.#settled = true;
      if (title === null || title === this.#shown || this.#stopped()) return;
      const ref = { channel: this.#channel, thread: this.#thread };
      // What the root says is kept before the chat replaces it, so that no crash between the two
      // steps loses it: the chat reads the root once and runs `keep` before its edit. A stored
      // prompt, even an empty one, means the root was replaced already: it is never overwritten,
      // and a title is never kept as the prompt.
      // `keep` runs inside the chat's serialized task and stores only if nothing is stored by
      // then (`setRootPrompt` never replaces): a second session object for the thread, reading
      // the root after the first replaced it, keeps nothing.
      const keep =
        state.thread(this.#channel, this.#thread)?.rootPrompt === null
          ? (text: string) => {
              stored = state.setRootPrompt(this.#channel, this.#thread, text);
            }
          : undefined;
      await chat.titleThread(ref, title, keep);
      this.#shown = title;
      // Such a chat holds the title apart in `titleThread` too: no start has to give it again.
      if (chat.publishTitle !== undefined) state.markTitlePublished(this.#channel, this.#thread);
    } catch (error) {
      this.#settled = true;
      // A refusal that cannot change is not asked again until the title does. If the words were
      // kept for this edit and the edit is refused for good, the root still holds them.
      if (error instanceof ChatError && error.permanent) {
        this.#shown = title;
        if (stored) state.clearRootPrompt(this.#channel, this.#thread);
      }
      // The name only: a title is the owner's content.
      logger.warning(
        `could not show the session's title of ${this.#channel}/${this.#thread}: ${errorName(error)}`,
      );
    }
  }
}

/**
 * Gives a chat that holds a thread's title apart (`ChatProvider.publishTitle`) the title of each
 * thread with a session whose title it was never given (`ThreadState.titlePublished`), read from
 * the agent, one thread at a time until `signal` aborts. A thread the agent has no title for, or
 * whose read or write fails, is left for the next start, as one a turn is titling is until that
 * turn's title is held. Never rejects.
 */
export async function publishTitles(
  deps: Pick<SessionDeps, "agent" | "chat" | "state">,
  signal: AbortSignal,
): Promise<void> {
  const { agent, chat, state } = deps;
  if (chat.publishTitle === undefined) return;
  if (!agent.capabilities.sessionTitles || agent.sessionTitle === undefined) return;
  for (const [channel, thread, entry] of state.threads()) {
    if (signal.aborted) return;
    const session = entry.sessionId;
    if (session === null || entry.titlePublished) continue;
    try {
      const title = await agent.sessionTitle(entry.directory, session);
      if (!title || signal.aborted) continue;
      // Read again: the thread may be gone, on another session, or titled by a turn meanwhile.
      const now = state.thread(channel, thread);
      if (now === null || now.sessionId !== session || now.titlePublished) continue;
      // Not written: a turn is titling the thread, and marks it itself once its title is held.
      if (await chat.publishTitle({ channel, thread }, title))
        state.markTitlePublished(channel, thread);
    } catch (error) {
      // The name only: a title is the owner's content.
      logger.warning(
        `could not publish the session's title of ${channel}/${thread}: ${errorName(error)}`,
      );
    }
  }
}
