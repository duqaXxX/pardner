/**
 * The texts of the session's bot that carry no words of their own: a work's end, the session's title, a scheduled run's line and the guess at
 * the owner's next prompt (step D2 design, 3.1 and 3.2; step E1 design, 3.1 and 3.2), and the account's usage line.
 */
import { isRecord, jsonNumber } from "./ids.ts";

/** A limit window of the agent's login: the share used, and when it resets (epoch milliseconds), when that is known. */
export interface UsageWindow {
  readonly percent: number;
  readonly resetsAt?: number;
}

/** The account's values at a work's end: `at` is the bot's clock (epoch milliseconds), which orders them. */
export interface SessionUsage {
  readonly at: number;
  readonly session?: UsageWindow;
  readonly week?: UsageWindow;
  /** The session's estimated cost in US dollars, which the bot writes only for an account with no plan. */
  readonly cost?: number;
}

// Bounds a bot's numbers must keep, so that no value drawn later overflows: a share up to a million percent, a moment before the year 10000,
// a cost of no more than a billion dollars.
const MOST_PERCENT = 1_000_000;
const LAST_MOMENT = 253_402_300_800_000;
const MOST_COST = 1_000_000_000;
const moment = (time: number) => time >= 0 && time <= LAST_MOMENT;

/** `{ percent, resetsAt }` with a number or null reset; `undefined` for anything else. */
export function readUsageWindow(value: unknown): UsageWindow | undefined {
  if (!isRecord(value)) return undefined;
  const percent = jsonNumber(value.percent);
  const reset = value.resetsAt;
  if (percent === undefined || percent < 0 || percent > MOST_PERCENT) return undefined;
  if (reset === null) return { percent };
  const at = jsonNumber(reset);
  return at !== undefined && moment(at) ? { percent, resetsAt: at } : undefined;
}

/** A usage with a numeric `at`, each window and the cost null, absent or well formed, and at least one of the three present; `undefined` otherwise. */
export function readSessionUsage(value: unknown): SessionUsage | undefined {
  if (!isRecord(value)) return undefined;
  const at = jsonNumber(value.at);
  if (at === undefined || !moment(at)) return undefined;
  const none = (v: unknown) => v === undefined || v === null;
  const session = none(value.session) ? undefined : readUsageWindow(value.session);
  const week = none(value.week) ? undefined : readUsageWindow(value.week);
  const money = none(value.cost) ? undefined : jsonNumber(value.cost);
  if (!none(value.session) && !session) return undefined;
  if (!none(value.week) && !week) return undefined;
  if (!none(value.cost) && (money === undefined || money < 0 || money > MOST_COST))
    return undefined;
  if (!session && !week && money === undefined) return undefined;
  return {
    at,
    ...(session && { session }),
    ...(week && { week }),
    ...(money !== undefined && { cost: money === 0 ? 0 : money }), // -0 reads as 0, never `$-0.00`
  };
}

/** Whether the usage carries a 5-hour or a weekly window. */
export const hasWindow = (usage: SessionUsage): boolean => !!usage.session || !!usage.week;

/** What the app takes from a kind 1 of the session's bot with `say` `turn-end` (or `footer`, the word a bot of an earlier release writes for the same message), `title`, `run` or `next`; whether it counts is the thread's to decide. */
export type SessionText =
  /** A work's end: its length, the session's line and the usage, each absent when absent or not of its shape. */
  | {
      readonly is: "turn-end";
      readonly duration?: string;
      readonly session?: string;
      readonly usage?: SessionUsage;
    }
  /** The session's title; absent when empty. */
  | { readonly is: "title"; readonly title?: string }
  /** A scheduled run's start, on the bot's clock (epoch milliseconds). The line's words are the app's own. */
  | { readonly is: "run"; readonly at: number }
  /** The bot's guess at the owner's next prompt, which has no `markdown`. */
  | { readonly is: "next"; readonly guess: string };

/** The session text of a kind 1's content, or `undefined` for any other. */
export function readSessionText(o: Record<string, unknown>): SessionText | undefined {
  const markdown = typeof o.markdown === "string" ? o.markdown : undefined;
  switch (o.say) {
    case "footer":
    case "turn-end": {
      if (markdown === undefined) return undefined;
      const usage = readSessionUsage(o.usage);
      return {
        is: "turn-end",
        ...(markdown !== "" && { duration: markdown }),
        ...(typeof o.session === "string" && { session: o.session }),
        ...(usage && { usage }),
      };
    }
    case "title":
      return markdown === undefined
        ? undefined
        : { is: "title", ...(markdown !== "" && { title: markdown }) };
    case "run": {
      const at = jsonNumber(o.at);
      return at !== undefined && moment(at) ? { is: "run", at } : undefined;
    }
    case "next":
      return typeof o.next === "string" && o.next !== ""
        ? { is: "next", guess: o.next }
        : undefined;
    default:
      return undefined;
  }
}

/** The core's `formatUntil` (`src/core/turn-end.ts`): minutes under 60, hours under 48, then days and hours. */
export function formatUntil(delta: number): string {
  const minutes = Math.max(0, Math.trunc(delta / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.trunc(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return hours % 24 === 0 ? `${hours / 24}d` : `${Math.trunc(hours / 24)}d ${hours % 24}h`;
}

/**
 * `value` in dollars with two decimals as `String(format: "%.2f")` writes it: a tie that is exact in binary (0.125) goes to the even cent, where
 * `toFixed` takes the larger. The rule of `formatFixed` in `src/core/turn-end.ts`, written again because a page imports nothing of `src/core/`.
 */
function dollars(value: number): string {
  const rounded = value.toFixed(2);
  // `toFixed` writes the exact binary value up to 100 digits: a tie is a 5 and then zeros.
  const exact = value.toFixed(32);
  if (!/^50*$/.test(exact.slice(-30))) return rounded;
  return Number(rounded.at(-1)) % 2 === 0 ? rounded : exact.slice(0, -30);
}

/** How far ahead a login's end shows: 5 days or fewer (login-end notice design, 3.4). The bot writes the date, so the app's constant moves it with no protocol change. */
const LOGIN_END_DAYS = 5;
const DAY_MS = 86_400_000;

/**
 * What the app says of a login's end date at `now`: the days left (1 to 5, rounded up) while it is ahead and within the threshold, `ended` once
 * it has passed (the bot's date can be up to 3 days late, and an idle bot sets no signed-out mark), nothing for a date further off or none.
 */
export function loginEnd(
  endsAt: number | undefined,
  now: number,
): { readonly days: number } | "ended" | undefined {
  if (endsAt === undefined) return undefined;
  if (endsAt <= now) return "ended";
  return endsAt - now <= LOGIN_END_DAYS * DAY_MS
    ? { days: Math.ceil((endsAt - now) / DAY_MS) }
    : undefined;
}

/** `1 day` or `N days`. */
export function daysWord(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * The account's line, in the thread's session row (`API` only) and in Settings, Bots (step D3 design, 3.3): `Claude Max · 5h 40% ↻ 2h · 7d 24%`, or
 * `API · $1.84 this session` for an account with no plan. `windows` is the bot's newest usage that carries a window, `cost` the thread's own newest
 * that carries a cost, `apiSeen` whether any usage of the bot carried one, `now` epoch milliseconds. Each part is left out when not known, a `↻` whose
 * reset has passed too; `undefined` for no line. A `signedOut` bot's line is its plan and `Not signed in`, in place of the windows. In Settings, Bots, a
 * login that ends within 5 days adds `Login ends in about N days` after the plan, and one whose date has passed `Login may have ended`.
 */
export function usageLine(input: {
  profileRead: boolean;
  plan?: string | undefined;
  windows?: SessionUsage | undefined;
  cost?: SessionUsage | undefined;
  apiSeen: boolean;
  place: "composer" | "bots";
  now: number;
  signedOut?: boolean | undefined;
  /** When the bot's login ends, in epoch milliseconds. */
  loginEndsAt?: number | undefined;
}): string | undefined {
  const { plan, windows, cost, now } = input;
  if (!input.profileRead) return undefined;
  const parts: string[] = [];
  if (plan !== undefined) {
    parts.push(plan);
    if (input.signedOut) parts.push("Not signed in");
    else {
      const end = input.place === "bots" ? loginEnd(input.loginEndsAt, now) : undefined;
      if (end !== undefined) {
        parts.push(
          end === "ended" ? "Login may have ended" : `Login ends in about ${daysWord(end.days)}`,
        );
      }
      for (const [name, window] of [
        ["5h", windows?.session],
        ["7d", windows?.week],
      ] as const) {
        if (!window) continue;
        const reset =
          window.resetsAt !== undefined && window.resetsAt > now
            ? ` ↻ ${formatUntil(window.resetsAt - now)}`
            : "";
        parts.push(`${name} ${Math.round(window.percent)}%${reset}`);
      }
    }
  } else if (input.signedOut) {
    parts.push("Not signed in");
  } else {
    // A profile is written with no account before the bot knows it: `API` needs a cost seen from that bot.
    if (!input.apiSeen) return undefined;
    parts.push("API");
    if (input.place === "composer" && cost?.cost !== undefined)
      parts.push(`$${dollars(cost.cost)} this session`);
  }
  return parts.join(" · ");
}
