/**
 * The bot's own state, given to a chat that tells its app (paged-history design 4.8): the usage the
 * daemon holds, and for each bound channel its folder, the bind check's word, whether the folder has a
 * GitHub remote, its defaults and the threads working beyond a prompt's own turn. The core reads; the chat decides what to write
 * and when (`ChatProvider.botState`).
 */

import type { AgentBackend } from "../agent/seam.ts";
import type { BotStateSource, BotUsage } from "../chat/seam.ts";
import type { Clock } from "../clock.ts";
import type { CodeHost } from "../code-host/seam.ts";
import { getLogger } from "../log.ts";
import { errorName } from "../values.ts";
import { stateOf } from "./flows/bind.ts";
import { hasHostedRemote } from "./flows/host-panel.ts";
import { isCancelled } from "./flows/talk.ts";
import type { SessionManager } from "./sessions/manager.ts";
import { DEFAULT_CHOICE } from "./setup.ts";
import type { StateStore } from "./state.ts";
import type { UsageCache } from "./turn-end.ts";

const logger = getLogger("pardner.core.bot-state");

export interface BotStateDeps {
  readonly state: StateStore;
  readonly sessions: SessionManager;
  /** The agent, whose record of trusted repositories says where git may run. */
  readonly agent: AgentBackend;
  /** The code host modules, which say whether a folder's repository has a host. */
  readonly hosts: readonly CodeHost[];
  /** The clock the git run's time limit is on; the monotonic one when absent. */
  readonly clock?: Clock;
  /** The usage cache, or null for an agent that reports no limits. */
  readonly usage: () => UsageCache | null;
}

/** What a check of a folder found. */
interface Checked {
  readonly folder: string;
  readonly word: ReturnType<typeof stateOf>;
  readonly github: boolean;
}

/** The usage as the bot tells it, from what `cache` holds now; null while it has nothing to say. */
export function usageOf(cache: UsageCache): BotUsage | null {
  const current = cache.current;
  // The cache holds the limits and their date together; an account with no limit has nothing to say of them.
  const limits =
    current && cache.readAt !== null && (current.session || current.week) ? current : null;
  const cost = cache.cost;
  if (!limits && !cost) return null;
  return {
    // The limits' date; a cost alone is as new as the turn that carried it, as in the turn-end message.
    at: limits ? (cache.readAt as number) : (cost as { at: number }).at,
    session: limits?.session ?? null,
    week: limits?.week ?? null,
    ...(cost && { cost: cost.value }),
  };
}

/** The source a chat that tells its app the bot's state is given. */
export function botStateSource(deps: BotStateDeps): BotStateSource {
  const { state, sessions } = deps;
  // The last word the bind check gave for each channel's folder, with whether it has a remote on a code host; the check is made again only when asked for or when the folder is another.
  const checked = new Map<string, Checked>();
  // The checks started for each channel: one that a later check overtook is not told, whatever it found, as it found the folder before.
  const started = new Map<string, number>();
  // The check now running for each channel, with the folder it is of: a decision that asks for none waits for it rather than starting another, which would overtake it (a repeated rest would keep any check from finishing).
  const running = new Map<
    string,
    { mine: number; folder: string; result: Promise<Checked | undefined> }
  >();
  /** A check of `folder`, which `bound` says a channel has: its result, or undefined when a later check overtook it or it failed. */
  const runCheck = (channel: string, folder: string, bound: boolean) => {
    const mine = (started.get(channel) ?? 0) + 1;
    started.set(channel, mine);
    const result = (async (): Promise<Checked | undefined> => {
      try {
        const word = stateOf(await sessions.unavailable(folder));
        // Git runs only in a folder a session can start in, and never for a channel with no folder.
        const github =
          word === "usable" && bound ? await hasHostedRemote(deps, folder, logger) : false;
        return started.get(channel) === mine ? { folder, word, github } : undefined;
      } catch (error) {
        if (!isCancelled(error))
          logger.warning(
            `could not check the bound folder for the bot's state: ${errorName(error)}`,
          );
        return undefined;
      } finally {
        if (running.get(channel)?.mine === mine) running.delete(channel);
      }
    })();
    running.set(channel, { mine, folder, result });
    return result;
  };
  return {
    usage() {
      const cache = deps.usage();
      return cache ? usageOf(cache) : null;
    },
    channels: () => state.channels(),
    async channel(channel, check, take) {
      let fresh: Checked | undefined;
      for (;;) {
        const record = state.channel(channel);
        if (record === null) return;
        const kept = checked.get(channel);
        const known =
          fresh?.folder === record.last
            ? fresh
            : !check && kept?.folder === record.last
              ? kept
              : undefined;
        if (known) {
          // No await from here to `take`: the stored folder read above is the one it is given.
          checked.set(channel, known);
          if (known.word === null) return;
          take({
            folder: record.last,
            unbound: record.directory === null,
            state: known.word,
            // A cached check outlives `/unbind` (the last folder is kept), but the icon goes with the folder.
            github: record.directory !== null && known.github,
            defaults: record.defaults ?? DEFAULT_CHOICE,
            working: sessions
              .sessionsOf(channel)
              .filter((session) => session.workingAside)
              .map((session) => session.threadId),
          });
          return;
        }
        // A decision that asks for no check waits for the one running for this folder; one that asks for it, or finds another folder, starts its own and overtakes it.
        const waited = check ? undefined : running.get(channel);
        const found = await (waited?.folder === record.last
          ? waited.result
          : runCheck(channel, record.last, record.directory !== null));
        if (!found) return;
        fresh = found;
      }
    },
  };
}
