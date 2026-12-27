/**
 * Strings the way Python's `str` treats them, where JavaScript's `String` differs: what counts
 * as whitespace, and the order of two strings, and the quoting of a word for a shell. The texts the daemon cuts and sorts come out as
 * Python cut and sorted them, and the goldens hold those results. Beside them, what the daemon and the app's screens write one way:
 * a number's decimals, a size, the time to a reset or since a start, a path from a folder, the order of two names, and the trim and the
 * cut of a text. Any layer imports this, a page too.
 */

// What Python's `str.split()`, `str.strip()` and `\s` take for whitespace (`str.isspace`), as
// ranges of code points: JavaScript's `\s` lacks U+001C to U+001F and U+0085, and adds U+FEFF.
const SPACE_RANGES: readonly (readonly [number, number])[] = [
  [0x09, 0x0d],
  [0x1c, 0x20],
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

/** The UTF-16 unit `code` as it is written in a pattern built from codes. */
export function escaped(code: number): string {
  return `\\u${code.toString(16).padStart(4, "0")}`;
}

/** The body of a regular expression class that matches Python's whitespace: `[${PY_SPACE}]`. */
export const PY_SPACE: string = SPACE_RANGES.map(([first, last]) =>
  first === last ? escaped(first) : `${escaped(first)}-${escaped(last)}`,
).join("");

/** Whether the UTF-16 unit `code` is whitespace to Python: every such character is one unit. */
export function isSpace(code: number): boolean {
  return SPACE_RANGES.some(([first, last]) => code >= first && code <= last);
}

/**
 * `text` without the characters `blank` takes at its two ends, each one UTF-16 unit; a pattern given as `blank` has no `g` or `y`
 * flag. By index: a pattern anchored at the end would start again from every run of blanks, which is quadratic on a long text.
 */
export function trimEnds(text: string, blank: Pick<RegExp, "test">): string {
  let start = 0;
  let end = text.length;
  while (start < end && blank.test(text.charAt(start))) start += 1;
  while (end > start && blank.test(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** Python's `text.strip()`. */
export function strip(text: string): string {
  return trimEnds(text, { test: (character) => isSpace(character.charCodeAt(0)) });
}

/** Whether `text` holds nothing but whitespace: Python's `not text.strip()`. */
export function blank(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (!isSpace(text.charCodeAt(i))) return false;
  }
  return true;
}

/** Python's `sorted` on strings: by code point, where `Array.prototype.sort` goes by UTF-16 unit. */
export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i] as string;
    const y = right[i] as string;
    if (x !== y) return (x.codePointAt(0) as number) - (y.codePointAt(0) as number);
  }
  return left.length - right.length;
}

const NAMES = new Intl.Collator("en", { numeric: true });

/** The order of two names as a list shows them, their numbers as numbers: `mac2` before `mac10`. */
export function compareNames(a: string, b: string): number {
  return NAMES.compare(a, b);
}

/**
 * `value` with `digits` decimals as Python's `format` writes it. A tie such as 6.5 or 12.25
 * (exact in binary) goes to the even digit there and to the larger one in `toFixed`.
 */
export function formatFixed(value: number, digits: number): string {
  const rounded = value.toFixed(digits);
  // `toFixed` writes the exact binary value up to 100 digits: a tie is a 5 and then zeros.
  const exact = value.toFixed(digits + 30);
  const tail = exact.slice(exact.length - 30);
  if (!/^50*$/.test(tail)) {
    return rounded;
  }
  const kept = exact.slice(0, exact.length - 30).replace(/\.$/, "");
  return Number(rounded.at(-1)) % 2 === 0 ? rounded : kept;
}

const MEBIBYTE = 1 << 20;

const byteCount = (bytes: number) => `${bytes.toLocaleString("en-US")} bytes`;

/** A size as the owner reads it: `30 MB` or `7.2 MB`, in mebibytes with at most one decimal, and `300 bytes` under one. */
export function sizeText(bytes: number): string {
  return bytes >= MEBIBYTE
    ? `${(bytes / MEBIBYTE).toFixed(1).replace(/\.0$/, "")} MB`
    : byteCount(bytes);
}

/** A size over its `limit`, both as the owner reads them: the two never read the same, so equal words give both in bytes. */
export function sizeOver(size: number, limit: number): { size: string; limit: string } {
  const read = { size: sizeText(size), limit: sizeText(limit) };
  return read.size === read.limit ? { size: byteCount(size), limit: byteCount(limit) } : read;
}

/** The time to a reset, `delta` in milliseconds: minutes, then hours, then days and hours. */
export function formatUntil(delta: number): string {
  const minutes = Math.max(0, Math.floor(delta / 60_000));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  let hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h`;
  }
  // Days and hours, as the terminal's weekly reset timer (ccstatusline) counts down a week.
  const days = Math.floor(hours / 24);
  hours %= 24;
  return hours ? `${days}d ${hours}h` : `${days}d`;
}

/** Whether the UTF-16 unit `code` opens a surrogate pair. */
export function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** Whether the UTF-16 unit `code` closes a surrogate pair. */
export function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Python's `len(text)`: the code points of a text. */
export function len(text: string): number {
  let count = text.length;
  for (let i = 0; i < text.length - 1; i += 1) {
    if (isHigh(text.charCodeAt(i)) && isLow(text.charCodeAt(i + 1))) {
      count -= 1;
      i += 1;
    }
  }
  return count;
}

const ANSI_C: Readonly<Record<string, string>> = {
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\\": "\\\\",
  "'": "\\'",
};

/** The length of the longest run of backticks in `text`, which a fence has to outlast; 0 for none. */
export function longestBackticks(text: string): number {
  let longest = 0;
  // A loop: spreading 125,000 runs as arguments overflows the stack.
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  return longest;
}

/**
 * `shlex.quote`: the word as one shell argument, quoted only when it needs to be. A word with a control character or a line
 * break is written in the `$'...'` form (ANSI-C quoting, which bash and zsh read, bash manual 3.1.2.4), so that the line the
 * owner is shown, and copies, never holds a raw line break: a folder named with one cannot start a line of its own.
 */
export function shellQuote(word: string): string {
  if (word === "") return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word;
  if (/[\p{Cc}\u2028\u2029]/u.test(word)) {
    const written = word.replace(/[\p{Cc}\u2028\u2029\\']/gu, (char) => {
      // A character past ASCII is written as its UTF-8 bytes, which every bash reads (bash 3.2, the Mac's own, has no `\u`).
      // `encodeURIComponent` writes each of those bytes as `%XX`: no `TextEncoder`, which the
      // iPhone app's contexts, importing this file for `PY_SPACE`, do not have.
      return ANSI_C[char] ?? encodeURIComponent(char).toLowerCase().replaceAll("%", "\\x");
    });
    return `$'${written}'`;
  }
  return `'${word.replaceAll("'", "'\"'\"'")}'`;
}

/** The largest `n` in `[low, high]` for which `fits(n)`, or `low - 1` when none does. */
function largest(low: number, high: number, fits: (n: number) => boolean): number {
  let best = low - 1;
  for (let a = low, b = high; a <= b; ) {
    const mid = (a + b) >> 1;
    if (fits(mid)) {
      best = mid;
      a = mid + 1;
    } else b = mid - 1;
  }
  return best;
}

/** The first `count` UTF-16 units of `text`, none cut inside a surrogate pair; none for a count of 0 or less. */
export function prefix(text: string, count: number): string {
  return text.slice(0, Math.max(0, isHigh(text.charCodeAt(count - 1)) ? count - 1 : count));
}

/** The last `count` units of `text`, none cut inside a surrogate pair. */
function suffix(text: string, count: number): string {
  const from = text.length - count;
  return text.slice(isLow(text.charCodeAt(from)) ? from + 1 : from);
}

/**
 * `text` within `room`, as `size` measures it (characters when not said), and within `lines` lines:
 * its first whole lines and `… +N lines`, N the lines left out. With `keepEnd`, for a failure, the
 * first line and the last ones with that count between them, since the error is at the end; the
 * first line never takes from the last ones the half of the room they may need. A line with no
 * room is cut between characters with `…` (a last line at its start), and the count then stands for
 * the whole lines left out alone. Lines end at "\n".
 */
export function cutLines(
  text: string,
  room: number,
  options: {
    readonly size?: (text: string) => number;
    readonly lines?: number;
    readonly keepEnd?: boolean;
  } = {},
): string {
  const { size = len, lines: most = Number.POSITIVE_INFINITY, keepEnd = false } = options;
  const all = text.split("\n");
  if (all.length <= most && size(text) <= room) return text;
  const marker = (dropped: number) => `… +${dropped} ${dropped === 1 ? "line" : "lines"}`;
  const newline = size("\n");
  const first = all[0] as string;
  /** `line` cut to `space` with `…` at its end, or at its start to keep its end. */
  const cut = (line: string, space: number, fromStart = false) => {
    if (size(line) <= space) return line;
    const part = fromStart ? suffix : prefix;
    const spare = space - size("…");
    const units = Math.max(
      0,
      largest(0, line.length, (n) => size(part(line, n)) <= spare),
    );
    return fromStart ? `…${part(line, units)}` : `${part(line, units)}…`;
  };
  /** The sizes of the first `n` of `lines`, each with a newline, at `n`. */
  const sums = (lines: readonly string[]) => {
    const running = [0];
    for (const [i, line] of lines.entries())
      running.push((running[i] as number) + size(line) + newline);
    return running;
  };
  if (keepEnd && all.length > 1) {
    const head = cut(first, Math.floor(room / 2));
    // The half is what the first line is sure of while the last lines are chosen; it then takes what they leave.
    if (all.length <= most) {
      const rest = all.slice(1).join("\n");
      if (size(head) + newline + size(rest) <= room)
        return `${cut(first, room - newline - size(rest))}\n${rest}`;
    }
    const tails = sums(all.slice(1).reverse());
    const kept = largest(
      1,
      Math.min(most - 1, all.length - 2),
      (k) => size(head) + newline + size(marker(all.length - 1 - k)) + (tails[k] as number) <= room,
    );
    if (kept >= 1) {
      const end = `${marker(all.length - 1 - kept)}\n${all.slice(-kept).join("\n")}`;
      return `${cut(first, room - newline - size(end))}\n${end}`;
    }
    // The first line and the last one share the room: a short one whole, else half each.
    const last = all.at(-1) as string;
    const between = all.length > 2 ? `${marker(all.length - 2)}\n` : "";
    const space = room - size(between) - newline;
    const half = Math.floor(space / 2);
    const headRoom =
      size(first) <= half ? size(first) : size(last) <= half ? space - size(last) : space - half;
    return `${cut(first, headRoom)}\n${between}${cut(last, space - headRoom, true)}`;
  }
  const heads = sums(all);
  const kept = largest(
    1,
    Math.min(most, all.length - 1),
    (n) => (heads[n] as number) + size(marker(all.length - n)) <= room,
  );
  if (kept >= 1) return `${all.slice(0, kept).join("\n")}\n${marker(all.length - kept)}`;
  const tail = all.length > 1 ? `\n${marker(all.length - 1)}` : "";
  const space = room - size(tail);
  // Cut even when it fits: with no room for the count after it, the `…` says there is more.
  const units = Math.max(
    0,
    largest(0, first.length, (n) => size(prefix(first, n)) <= space - size("…")),
  );
  return `${prefix(first, units)}…${tail}`;
}

/** The time a line has run, as the terminal counts it: `12s`, `1m 05s`, `1h 02m`. */
export function elapsed(milliseconds: number): string {
  const s = Math.max(0, Math.trunc(milliseconds / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.trunc(s / 60)}m ${two(s % 60)}s`;
  return `${Math.trunc(s / 3600)}h ${two(Math.trunc((s % 3600) / 60))}m`;
}

/** `path` from the channel's bound `folder` when it lies inside it (the folder itself is `.`); any other path, or no bind known (the root of the disk is none), as written. */
export function relativePath(path: string, folder: string | undefined): string {
  // By hand: a regex that cuts the last slashes of a long run backtracks quadratically.
  let end = folder?.length ?? 0;
  while (end > 0 && folder?.[end - 1] === "/") end--;
  const base = folder?.slice(0, end);
  // The slash after the folder is part of the test: `/a/bc` is not inside `/a/b`.
  if (!base || !(path === base || path.startsWith(`${base}/`))) return path;
  return path.slice(base.length).replace(/^\/+/, "") || ".";
}

/**
 * A thread's title when its session has none: the first line of its opening message that holds more than blanks, else empty. A CRLF
 * breaks no line.
 */
export const openingLine = (text: string): string =>
  text.split(/(?<!\r)\n/).find((line) => line.trim() !== "") ?? "";

/**
 * Fills a template's `{name}` fields: every template keeps its `{name}` fields as written,
 * and a caller fills one with this. A field without a value throws.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z_]+)\}/g, (_field, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`no value for the field {${name}}`);
    return String(value);
  });
}

/** `text` as a code block whose fence is longer than any run of backticks inside, so that nothing it holds can close it. */
export function fenced(text: string, language = ""): string {
  const longest = longestBackticks(text);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text}\n${fence}`;
}

/** `first`, then `second` on a line of its own: no break is added where either is empty or `first` ends with one. */
export function onNewLine(first: string, second: string): string {
  const apart = first === "" || second === "" || first.endsWith("\n");
  return `${first}${apart ? "" : "\n"}${second}`;
}
