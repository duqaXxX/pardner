/**
 * What a session and its parts share and none of them changes: the values that are fixed from the
 * session's construction, and the sessions' logger.
 */
import type { ThreadChat, ThreadRef } from "../../chat/seam.ts";
import { getLogger } from "../../log.ts";
import type { Previews } from "../reply/previews.ts";
import type * as texts from "../texts.ts";
import type { SessionDeps } from "./deps.ts";

export const logger = getLogger("pardner.core.sessions");

/** How a status is changed (`Session.setStatus`). */
export interface StatusChange {
  /** Aborts the chat's change, which may be left half made. */
  readonly signal?: AbortSignal;
  /** An answer never reached the chat: `state.json` keeps the status crash repair needs. */
  readonly unlanded?: boolean;
  /** The owner's own act made the change (`/stop`, a hold he cancelled): he is not told of it. */
  readonly byOwner?: boolean;
}

/**
 * The values of one session that never change, built by its constructor and handed to each part.
 * A value that changes is never copied here: a part reaches it through its host.
 */
export interface Place {
  readonly deps: SessionDeps;
  readonly channelId: string;
  readonly threadId: string;
  readonly directory: string;
  /** The names the texts of this session take from its agent and its chat. */
  readonly names: texts.Names;
  /** `<channel>/<thread>`, as the logs name a session. */
  readonly where: string;
  readonly ref: ThreadRef;
  readonly thread: ThreadChat;
  /** The agent's tools the terminal shows in words of its own. */
  readonly previews: Previews;
  /** The session's clock: milliseconds since the epoch. */
  readonly now: () => number;
}
