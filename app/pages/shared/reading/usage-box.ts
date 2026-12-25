/**
 * The sidebar's usage boxes (visual pass, #174): the listed bots grouped by the login they run under, one box per account, each with its
 * 5-hour and 7-day windows. The words are the app's own; the numbers are the newest `usage` the bots of the account wrote.
 */

import { formatUntil } from "../../../../src/text.ts";
import type { Hex } from "./ids.ts";
import { loginEnd, type SessionUsage } from "./session-text.ts";

/** One box of the sidebar: an account, or a bot that has no login to share. */
export interface UsageBox {
  /** What the bots are grouped by, the login or a bot on its own: no two boxes share it, and it stays while bots join or leave the box. */
  readonly id: string;
  /** The login's email, or the bot's name when the box is the bot's own. */
  readonly title: string;
  /** The account's plan; `API` for a bot with no plan. */
  readonly plan: string;
  /** The box of a bot with no plan: it has no window and no plan of its own to show. */
  readonly api?: true;
  /** The listed bots the box stands for, in their order: what this Mac keeps the box open or closed by. */
  readonly bots: readonly Hex[];
  /** The newest usage of the account that carries a window; absent for an API box and for a plan whose windows are not read yet. */
  readonly usage?: SessionUsage;
  /** The names of the bots of the account that hold no valid login; absent when none does. */
  readonly signedOut?: readonly string[];
  /** The bot of the account whose login ends first, within 5 days, and how many days (rounded up); absent when none does, and for a bot that is signed out. */
  readonly endsSoon?: { readonly bot: string; readonly days: number };
  /** The bot of the account whose login date has passed: the login may have ended. */
  readonly ended?: { readonly bot: string };
}

/** One window's line: its words, its short words (beside a closed box's donut), its share and when it resets, when that is ahead. */
export interface UsageRow {
  readonly label: string;
  readonly short: string;
  readonly percent: number;
  readonly resets?: string;
}

/** A listed bot, with what its profile says of its login (`BotProfile` has both fields); no profile when it is not read. */
export interface UsageBot {
  readonly id: Hex;
  readonly name: string;
  readonly profile?: {
    readonly account?: string | undefined;
    readonly plan?: string | undefined;
    readonly login?: "signed-out" | undefined;
    readonly loginEndsAt?: number | undefined;
  };
}

/**
 * The boxes of `bots` in their order: those with a plan grouped by account (a bot with no account on its own, titled by its name), a bot with no
 * plan that wrote a cost (`apiBots`) as an `API` box, a bot whose profile is not read, or has neither, in none. A box names the bots of
 * its account that are signed out; its windows stay while one bot of the account is signed in, and are left out when none is (they are the last read).
 * It also names the bot whose login ends first among those that are signed in, when that is within 5 days or past (`now`, epoch milliseconds).
 */
export function usageBoxes(
  bots: readonly UsageBot[],
  windows: ReadonlyMap<Hex, SessionUsage>,
  apiBots: ReadonlySet<Hex>,
  now: number = Date.now(),
): UsageBox[] {
  const found = new Map<string, Omit<UsageBox, "id" | "bots">>();
  const ids = new Map<string, Hex[]>();
  // The earliest login end among the bots that are signed in: a revoked login keeps its date and would hide another bot's.
  const members = new Map<
    string,
    { total: number; out: string[]; first?: { bot: string; at: number } }
  >();
  for (const bot of bots) {
    const { profile } = bot;
    if (!profile) continue;
    let key: string;
    let box: Omit<UsageBox, "id" | "bots">;
    if (profile.plan !== undefined) {
      // The id keeps two bots with no login apart from each other, and from a login named like a bot.
      key = profile.account !== undefined ? `account:${profile.account}` : `bot:${bot.id}`;
      // The plan is that of the bot whose usage the box draws, the newest by `at`; with no usage yet, the first bot listed.
      const mine = windows.get(bot.id);
      const kept = found.get(key);
      const group = members.get(key) ?? { total: 0, out: [] };
      group.total += 1;
      if (profile.login === "signed-out") group.out.push(bot.name);
      else if (
        profile.loginEndsAt !== undefined &&
        (group.first === undefined || profile.loginEndsAt < group.first.at)
      ) {
        group.first = { bot: bot.name, at: profile.loginEndsAt };
      }
      members.set(key, group);
      box =
        kept && !(mine && mine.at > (kept.usage?.at ?? Number.NEGATIVE_INFINITY))
          ? kept
          : {
              title: profile.account ?? bot.name,
              plan: profile.plan,
              ...(mine && { usage: mine }),
            };
    } else if (apiBots.has(bot.id)) {
      key = `bot:${bot.id}`;
      box = { title: bot.name, plan: "API", api: true };
    } else {
      continue;
    }
    found.set(key, box);
    ids.set(key, [...(ids.get(key) ?? []), bot.id]);
  }
  return [...found].map(([key, kept]) => {
    const box = { ...kept, id: key, bots: ids.get(key) ?? [] };
    const group = members.get(key);
    if (!group) return box;
    const end = loginEnd(group.first?.at, now);
    const named = {
      ...box,
      ...(group.first &&
        end !== undefined &&
        (end === "ended"
          ? { ended: { bot: group.first.bot } }
          : { endsSoon: { bot: group.first.bot, days: end.days } })),
    };
    if (group.out.length === 0) return named;
    const { usage: _last, ...bare } = named;
    return { ...(group.out.length === group.total ? bare : named), signedOut: group.out };
  });
}

/** A row for each window the usage knows, the 5-hour one first; the reset is left out when it has passed or is unknown. `now` is epoch milliseconds. */
export function usageRows(box: UsageBox, now: number): UsageRow[] {
  const rows: UsageRow[] = [];
  for (const [name, short, window] of [
    ["5 hours", "5h", box.usage?.session],
    ["7 days", "7d", box.usage?.week],
  ] as const) {
    if (!window) continue;
    const ahead = window.resetsAt !== undefined && window.resetsAt > now;
    rows.push({
      label: `${name} · ${Math.round(window.percent)}%`,
      short: `${short} ${Math.round(window.percent)}%`,
      percent: window.percent,
      ...(ahead && { resets: `Resets in ${formatUntil((window.resetsAt as number) - now)}` }),
    });
  }
  return rows;
}
