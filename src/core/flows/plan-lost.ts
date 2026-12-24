/**
 * A thread an earlier run of the daemon left shown in plan mode, whose process is gone
 * (`ChatInbound.planLost`): plan ended with that process, however it ended, so the thread is told
 * the mode its next prompt runs in. A stored bypass switch decides it, since a `/bypass-permissions` word can
 * store one and write no settings; while none was chosen, the logged `settings.bypass` does: it is
 * what a connect would run, the folder's own bypass included. A switch stored off under a logged
 * bypass is a bypass that waited for the plan's approval, which the loss turned off.
 */
import type { ThreadRef, ThreadSettings } from "../../chat/seam.ts";
import * as texts from "../texts.ts";
import { named } from "../texts.ts";
import type { FlowDeps } from "./talk.ts";

/** What follows `ChatInbound.planLost`. */
export type PlanLost = (ref: ThreadRef, settings: ThreadSettings) => Promise<void>;

export function planLost(deps: FlowDeps): PlanLost {
  const { sessions, state, names } = deps;
  const tellLost = async ({ channel, thread }: ThreadRef, settings: ThreadSettings) => {
    const stored = state.thread(channel, thread);
    if (stored === null || stored.sessionId === null) return;
    if (sessions.planning(channel, thread)) return;
    const bypass = stored.bypass ?? settings.bypass;
    const text =
      stored.bypass === false && settings.bypass
        ? texts.PLAN_LOST_BYPASS_OFF
        : bypass
          ? texts.PLAN_LOST_BYPASS
          : texts.PLAN_LOST;
    // The mode the lost process ran is no word of the next one's: no name of it is carried.
    const { planStays: _stays, runs: _ran, ...rest } = settings;
    await sessions.chatOf(channel, thread).tell(named(text, names), {
      settings: { ...rest, bypass, mode: bypass ? "bypass" : "normal" },
    });
  };
  return async (ref, settings) => {
    // A thread a restart marked in plan mode gets it back with its prompt (#632): the line is kept,
    // for a mark that goes with nothing sent.
    if (state.thread(ref.channel, ref.thread)?.restart?.plan) {
      sessions.restartHeld(ref.channel, ref.thread).planLost = (known) =>
        tellLost(ref, known ?? settings);
      return;
    }
    await tellLost(ref, settings);
  };
}
