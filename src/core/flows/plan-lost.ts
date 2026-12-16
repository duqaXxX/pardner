/**
 * A thread the daemon last told to be in plan mode, by an earlier run whose process is gone
 * (`ChatInbound.planLost`): plan ended with that process, however it ended, so the thread is told
 * the mode its next prompt runs in. A stored bypass switch decides it, since a `/bypass` word can
 * store one and write no settings; while none was chosen, the logged `settings.bypass` does: it is
 * what a connect would run, the folder's own bypass included.
 */
import type { ThreadRef, ThreadSettings } from "../../chat/seam.ts";
import * as texts from "../texts.ts";
import { named } from "../texts.ts";
import type { FlowDeps } from "./talk.ts";

/** What follows `ChatInbound.planLost`. */
export type PlanLost = (ref: ThreadRef, settings: ThreadSettings) => Promise<void>;

export function planLost(deps: FlowDeps): PlanLost {
  const { sessions, state, names } = deps;
  return async ({ channel, thread }, settings) => {
    const stored = state.thread(channel, thread);
    if (stored === null || stored.sessionId === null) return;
    if (sessions.planning(channel, thread)) return;
    const bypass = stored.bypass ?? settings.bypass;
    const { planStays: _stays, ...rest } = settings;
    await sessions
      .chatOf(channel, thread)
      .tell(named(bypass ? texts.PLAN_LOST_BYPASS : texts.PLAN_LOST, names), {
        settings: { ...rest, bypass, mode: bypass ? "bypass" : "normal" },
      });
  };
}
