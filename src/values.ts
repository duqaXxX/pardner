/**
 * Values nobody typed: what a parser returned and what a `catch` caught. Read by what they are
 * at run time, never by a cast. And a list, or the count of checks, put in words. Any layer imports this.
 */

/** Whether `value` is a JSON object: not null, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** U+FEFF, which a JSON text may start with: `JSON.parse` refuses it and the system's reader skips it. */
const BYTE_ORDER_MARK = "\uFEFF";

/** The deepest a non-empty list or object may sit in a body: the system's JSON reader refuses a body that nests further, and so does this one. */
const MOST_LEVELS = 512;

/** Whether a list or object that holds something sits deeper than `MOST_LEVELS` in `body`, walked without recursion so that a body nested a million levels deep cannot end the page. */
function nestsTooDeep(body: unknown): boolean {
  const pending: { value: unknown; level: number }[] = [{ value: body, level: 1 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, level } = next;
    const children = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : [];
    if (children.length === 0) continue;
    if (level > MOST_LEVELS) return true;
    for (const child of children)
      if (Array.isArray(child) || isRecord(child)) pending.push({ value: child, level: level + 1 });
  }
  return false;
}

/** The object a JSON text holds, as the system's JSON reader gives it (a byte order mark skipped, a body nested past `MOST_LEVELS` refused); `undefined` for any other text, and for a value that is no object. */
export function parseObject(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== "string") return undefined;
  try {
    const json: unknown = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);
    return isRecord(json) && !nestsTooDeep(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `value` is a whole number above zero, one a `number` holds exactly. */
export function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

/** `value` when it is a string, else null. */
export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Whether `value` is a list of strings alone, an empty one too. */
export function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** The JSON objects of a list; none for anything that is no list. */
export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** The errno code of a system error (`ENOENT`, `EACCES`); undefined for anything else. */
export function errorCode(error: unknown): string | undefined {
  return error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code !== ""
    ? error.code
    : undefined;
}

/**
 * The name of a failure, all a log line or a reply may say of it, never its words: the code of
 * a system error (`EACCES`), else the name the error gives itself (a `ChatError` is named by
 * the chat's code). Never its class: a bundled library's is a minified name that changes with
 * each release, so the daemon's own error classes set `name`.
 */
export function errorName(error: unknown): string {
  return error instanceof Error ? (errorCode(error) ?? error.name) : typeof error;
}

/** `a`, `a and b`, `a, b and c`. */
export function joined(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * The state of a pull request's checks as a short state: `none`, `passed`, `failing <n>`, or
 * `pending <done>/<total>` (a failure wins over the pending ones, so a pending count has no failed
 * run in it). The bot's lists say it, and the app's Git view as they do.
 */
export function checksWords({
  failing,
  pending,
  all,
}: {
  readonly failing: number;
  readonly pending: number;
  readonly all: number;
}): string {
  if (all === 0) return "none";
  if (failing > 0) return `failing ${failing}`;
  return pending > 0 ? `pending ${all - pending}/${all}` : "passed";
}
