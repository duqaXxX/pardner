/**
 * The SDK's structured `/usage` answer (`SDKControlGetUsageResponse`) read into the 5-hour and
 * weekly limits. The method is experimental and the wire carries about 30 keys `sdk.d.ts` does not
 * name, so every rule here refuses what it does not recognise: an answer it cannot vouch for is
 * `unreadable`, and the probe then reads the text of `/usage` (design
 * `2026-12-15-structured-usage-read-design.md`, 3.2).
 */
import { isRecord } from "../../values.ts";
import type { Limit } from "./usage.ts";

export type StructuredUsage =
  | { readonly kind: "limits"; readonly session: Limit | null; readonly week: Limit | null }
  /** No plan limits apply: an API key, a third-party provider, or a login without the profile scope. */
  | { readonly kind: "none" }
  | { readonly kind: "unreadable"; readonly reason: string };

/** The SDK has no method for the structured answer: a release removed or renamed it. */
export class StructuredUsageMissingError extends Error {
  override readonly name = "StructuredUsageMissingError";

  constructor() {
    super("the SDK has no structured usage method");
  }
}

// ISO 8601 with a zone: `Date.parse` alone reads `Sat Dec 20` as 2001 and `2026-12-20 17:00` in
// the zone of the machine. The measured answers carry six fraction digits and `+00:00`.
export const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

function failed(reason: string): { readonly ok: false; readonly reason: string } {
  return { ok: false, reason };
}

/** One window: `null` (the plan has none) or a percent in 0 to 100 and a reset that is null or dated. */
function windowOf(name: string, raw: unknown): Reading<Limit | null> {
  if (raw === null) return { ok: true, value: null };
  if (!isRecord(raw)) return failed(`${name} is missing, or neither null nor an object`);
  const { utilization, resets_at: resetsAt } = raw;
  // A null utilization is a declared value (`sdk.d.ts`) and unreadable here on purpose: the text
  // reads the figure, and a later change to this rule is a decision, not an accident.
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) {
    return failed(`${name}.utilization is not a finite number`);
  }
  if (utilization < 0 || utilization > 100) return failed(`${name}.utilization is out of range`);
  if (resetsAt === null) return { ok: true, value: { percent: utilization, resetsAt: null } };
  if (typeof resetsAt !== "string" || !ISO_WITH_ZONE.test(resetsAt)) {
    return failed(`${name}.resets_at is not an ISO 8601 date with a zone`);
  }
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return failed(`${name}.resets_at is not a date`);
  return { ok: true, value: { percent: utilization, resetsAt: at } };
}

/**
 * The limits of an answer of `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`, the
 * percent being `utilization` and the reset the date of `resets_at`; never throws.
 */
export function structuredUsage(answer: unknown): StructuredUsage {
  if (!isRecord(answer)) return { kind: "unreadable", reason: "the answer is not an object" };
  const available = answer.rate_limits_available;
  const limits = answer.rate_limits;
  if (available === false) {
    return limits === null
      ? { kind: "none" }
      : { kind: "unreadable", reason: "rate_limits_available is false but rate_limits is set" };
  }
  if (available !== true) {
    return { kind: "unreadable", reason: "rate_limits_available is not a boolean" };
  }
  if (!isRecord(limits)) {
    return {
      kind: "unreadable",
      reason: "rate_limits_available is true but rate_limits is not an object",
    };
  }
  // A missing key is `undefined`, which `windowOf` refuses: a renamed window never reads as "no window".
  const session = windowOf("five_hour", limits.five_hour);
  if (!session.ok) return { kind: "unreadable", reason: session.reason };
  const week = windowOf("seven_day", limits.seven_day);
  if (!week.ok) return { kind: "unreadable", reason: week.reason };
  return { kind: "limits", session: session.value, week: week.value };
}
