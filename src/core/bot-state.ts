/**
 * The bot's own state, given to a chat that tells its app (paged-history design 4.8): the usage the
 * daemon holds, and for each bound channel its folder, the bind check's word, its defaults and the
 * threads working with no prompt of the owner open. The core reads; the chat decides what to write
 * and when (`ChatProvider.botState`).
 */
import type { BotStateSource } from "../chat/seam.ts";
import { getLogger } from "../log.ts";
import { errorName } from "../values.ts";
import { stateOf } from "./flows/bind.ts";
import { isCancelled } from "./flows/talk.ts";
import type { UsageCache } from "./footer.ts";
import type { SessionManager } from "./sessions/manager.ts";
import { DEFAULT_CHOICE } from "./setup.ts";
import type { StateStore } from "./state.ts";

const logger = getLogger("pardner.core.bot-state");

export interface BotStateDeps {
  readonly state: StateStore;
  readonly sessions: SessionManager;
  /** The usage cache, or null for an agent that reports no limits. */
  readonly usage: () => UsageCache | null;
}

/** The source a chat that tells its app the bot's state is given. */
export function botStateSource(deps: BotStateDeps): BotStateSource {
  const { state, sessions } = deps;
  // The last word the bind check gave for each channel's folder; the check is made again only when asked for or when the folder is another.
  const checked = new Map<string, { folder: string; word: ReturnType<typeof stateOf> }>();
  // The checks started for each channel: one that a later check overtook is not told, whatever it found, as it found the folder before.
  const started = new Map<string, number>();
  return {
    usage() {
      const cache = deps.usage();
      if (!cache) return null;
      const current = cache.current;
      // The cache holds the limits and their date together; an account with no limit has nothing to say of them.
      const limits =
        current && cache.readAt !== null && (current.session || current.week) ? current : null;
      const cost = cache.cost;
      if (!limits && !cost) return null;
      return {
        // The limits' date; a cost alone is as new as the turn that carried it, as in the footer.
        at: limits ? (cache.readAt as number) : (cost as { at: number }).at,
        session: limits?.session ?? null,
        week: limits?.week ?? null,
        ...(cost && { cost: cost.value }),
      };
    },
    channels: () => state.channels(),
    async channel(channel, check, take) {
      let fresh: { folder: string; word: ReturnType<typeof stateOf> } | undefined;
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
            defaults: record.defaults ?? DEFAULT_CHOICE,
            working: sessions
              .sessionsOf(channel)
              .filter((session) => session.workingAside)
              .map((session) => session.threadId),
          });
          return;
        }
        const mine = (started.get(channel) ?? 0) + 1;
        started.set(channel, mine);
        try {
          fresh = {
            folder: record.last,
            word: stateOf(await sessions.unavailable(record.last)),
          };
          if (started.get(channel) !== mine) return;
        } catch (error) {
          if (!isCancelled(error))
            logger.warning(
              `could not check the bound folder for the bot's state: ${errorName(error)}`,
            );
          return;
        }
      }
    },
  };
}
