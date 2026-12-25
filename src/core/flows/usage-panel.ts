/** The read of the account's usage the owner asks for from the app (`ChatInbound.panelUsage`). */
import type { ChatInbound } from "../../chat/seam.ts";
import { usageOf } from "../bot-state.ts";
import * as texts from "../texts.ts";
import { declaredUsage } from "../turn-end.ts";
import type { FlowDeps } from "./talk.ts";

/** Reads the limits now, unless no agent process may start, and answers what the bot's state says of them after it. */
export function panelUsage(deps: FlowDeps): NonNullable<ChatInbound["panelUsage"]> {
  const { sessions, stopped } = deps;
  return async () => {
    if (stopped.aborted) return { refusal: texts.USAGE_STOPPING };
    const usage = declaredUsage(deps.agent, deps.usage);
    if (usage === null) return { refusal: texts.USAGE_UNREADABLE };
    // The read starts an agent process of its own.
    const held = await sessions.refusesStarts();
    if (stopped.aborted) return { refusal: texts.USAGE_STOPPING };
    // No await from here to the read's start: an install may have begun in the wait above.
    if (held || sessions.startsBlocked) return { refusal: texts.USAGE_UPDATING };
    if ((await usage.readNow(() => sessions.startsBlocked)) === "failed")
      return { refusal: texts.USAGE_UNREADABLE };
    return usageOf(usage) ?? { refusal: texts.USAGE_UNREADABLE };
  };
}
