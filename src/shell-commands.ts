/**
 * A shell command line read into its simple commands, split as the shell splits it (POSIX XCU 2.3,
 * "Token Recognition", and 2.7.4, "Here-Document"), far enough to tell which programs a line runs,
 * with which words and with which of its variables. A quoted text, a heredoc's body, a comment and
 * the list of an array are no command; what stands in a substitution is one. Any layer imports this.
 */
import { basename } from "node:path";

/** One word of a command, its quotes removed. */
export interface ShellWord {
  readonly value: string;
  /** False when the shell would expand a part of it: `value` then holds that part as written. */
  readonly literal: boolean;
}

const BLANK = " \t\r";
// The characters that end a word.
const METACHARACTERS = `${BLANK}\n;&|()<>`;
// The operators of two characters that join commands.
const JOINING = ["&&", "||", "|&"];
const REDIRECTIONS = ["<<<", "<<-", "&>>", "<<", "<>", "<&", ">>", ">&", ">|", "&>", "<", ">"];
// The files that are what the command prints on.
const STREAMS = new Set(["/dev/stdout", "/dev/stderr", "/dev/tty"]);
// What a backslash escapes inside double quotes (POSIX XCU 2.2.3).
const ESCAPED_IN_QUOTES = '$`"\\\n';
const ANSI_C: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r" };
// Substitutions read inside one another: past it the rest of the line is left unread.
const DEPTH = 64;
// What the shell expands in an unquoted text: a glob, a brace expansion, a tilde (bash manual 3.5).
// Each part stops at its own opening character, so that a long word is read in linear time.
const EXPANDS =
  /[*?]|\[[^[\]]+\]|\{[^{},]*,[^{}]*\}|\{-?\w+\.\.-?\w+(?:\.\.-?\d+)?\}|^~|^[A-Za-z_]\w*\+?=~/;
// The word before the `(` of an array's list.
const ARRAY = /^[A-Za-z_]\w*\+?=$/;

/** What ends a list of commands: the text's end, or the close of a substitution. */
type End = "" | ")";
interface Heredoc {
  readonly delimiter: string;
  /** `<<-`: tabs before the delimiter's line are no part of it. */
  readonly tabs: boolean;
}

/** The commands of a line in the order they are read. */
interface Commands {
  readonly commands: ShellWord[][];
  /**
   * The runs of commands, from one's index up to another's, that a shell of their own runs: what
   * they set ends with them (POSIX XCU 2.12). They nest, an inner one listed before its outer one.
   */
  readonly subshells: [from: number, to: number][];
  /** The runs of commands a loop runs, each time it goes round. */
  readonly loops: [from: number, to: number][];
  /** The runs of commands whose output goes to the next part of a pipeline, and those that read it. */
  readonly piped: [from: number, to: number][];
  readonly fed: [from: number, to: number][];
  /** The runs of commands whose output goes to a file or into a substitution. */
  readonly kept: [from: number, to: number][];
  /** Each command that stands right of a `||`, with the one before it, whose failure runs it. */
  readonly fallbacks: [failing: number, instead: number][];
}

const nothingRead = (): Commands => ({
  commands: [],
  subshells: [],
  loops: [],
  piped: [],
  fed: [],
  kept: [],
  fallbacks: [],
});

const compounds = (closer: string, ...openers: string[]): [string, string][] =>
  openers.map((opener) => [opener, closer]);
// The words that begin a compound command, each with the one that ends it (POSIX XCU 2.9.4).
const COMPOUNDS = new Map([
  ...compounds("}", "{"),
  ...compounds("fi", "if"),
  ...compounds("done", "for", "while", "until", "select"),
  ...compounds("esac", "case"),
]);
const CLOSERS = new Set(COMPOUNDS.values());
// Words of the shell before a command's program.
const RESERVED = new Set(["!", "{", "}", "if", "then", "elif", "else", "while", "until", "do"]);
// The words after which another may begin or end a compound command.
const LEADING = new Set([...RESERVED, ...CLOSERS, "time"]);

/** A compound command being read: what ends it, where it began, and what stood open around it. */
interface Compound {
  readonly closer: string;
  readonly from: number;
  readonly part: number;
  readonly piped: boolean;
  readonly chain: number;
}

/** Adds what `read` holds from the command `from` on to `runs`. */
function endRun(read: Commands, runs: [number, number][], from: number): void {
  const to = read.commands.length;
  if (from < to) runs.push([from, to]);
}

/** What `read` holds from the command `from` on ran in a shell of its own. */
const endShell = (read: Commands, from: number): void => endRun(read, read.subshells, from);

/** Which commands of one list run in a shell of their own: a pipeline's, a background list's, a `(…)`'s. */
class Shells {
  /** Where the pipeline's part being read begins, and whether a `|` stands before it. */
  #part: number;
  #piped = false;
  /** Where the and-or list being read begins. */
  #chain: number;
  /** A `|`, `&&` or `||` was just read: a newline does not end the list. */
  #joined = false;
  readonly #open: Compound[] = [];
  /** How many of `#open` each closer ends, so that a stray one costs no search. */
  readonly #counts = new Map<string, number>();
  readonly #read: Commands;

  constructor(read: Commands) {
    this.#read = read;
    this.#part = read.commands.length;
    this.#chain = this.#part;
  }

  /** The operator `operator` stands here, the command before it read. */
  operator(operator: string): void {
    if (operator === "\n" && this.#joined) return;
    const pipe = operator === "|" || operator === "|&";
    const and = operator === "&&" || operator === "||";
    if (pipe || this.#piped) endShell(this.#read, this.#part);
    if (pipe) endRun(this.#read, this.#read.piped, this.#part);
    if (this.#piped) endRun(this.#read, this.#read.fed, this.#part);
    if (operator === "&") endShell(this.#read, this.#chain);
    this.#part = this.#read.commands.length;
    if (!pipe && !and) this.#chain = this.#part;
    this.#piped = pipe;
    this.#joined = pipe || and;
  }

  /** A word that begins a command stands here. */
  word(word: string): void {
    this.#joined = false;
    const closer = COMPOUNDS.get(word);
    if (closer !== undefined) this.open(closer);
    else if (CLOSERS.has(word)) this.close(word);
  }

  open(closer: string): void {
    const from = this.#read.commands.length;
    const outer = { part: this.#part, piped: this.#piped, chain: this.#chain };
    this.#open.push({ closer, from, ...outer });
    this.#counts.set(closer, (this.#counts.get(closer) ?? 0) + 1);
    this.#part = from;
    this.#chain = from;
    this.#piped = false;
    this.#joined = false;
  }

  /** Whether `closer` ends something open. */
  has(closer: string): boolean {
    return (this.#counts.get(closer) ?? 0) > 0;
  }

  /** Whether the innermost thing open is a `case`, where a `)` ends a pattern. */
  get inCase(): boolean {
    return this.#open.at(-1)?.closer === "esac";
  }

  /** Ends what `closer` closes, with all that is open inside it; one that closes nothing is a word. */
  close(closer: string): void {
    if (!this.has(closer)) return;
    let closed: string;
    do {
      this.operator(";");
      const outer = this.#open.pop() as Compound;
      closed = outer.closer;
      this.#counts.set(closed, (this.#counts.get(closed) as number) - 1);
      if (closed === ")") endShell(this.#read, outer.from);
      if (closed === "done") this.#read.loops.push([outer.from, this.#read.commands.length]);
      this.#part = outer.part;
      this.#piped = outer.piped;
      this.#chain = outer.chain;
    } while (closed !== closer);
  }
}

class Reader {
  readonly read: Commands;
  #at = 0;
  #depth: number;
  readonly #text: string;

  /** `read` and `depth` are those of the reader whose backticks held `text`. */
  constructor(text: string, read: Commands = nothingRead(), depth = 0) {
    this.#text = text;
    this.read = read;
    this.#depth = depth;
  }

  /** The commands up to `end`, which is consumed. */
  list(end: End): void {
    let words: ShellWord[] = [];
    // The next word may be one of the shell's own.
    let leading = true;
    const shells = new Shells(this.read);
    const heredocs: Heredoc[] = [];
    // The file descriptor written before a redirection, and whether one sent stdout to a file.
    let descriptor = "";
    let kept = false;
    // The command just read, and the one a `||` stands after until the next one is read.
    let last: number | null = null;
    let failing: number | null = null;
    const close = (): void => {
      if (words.length > 0) {
        last = this.read.commands.push(words) - 1;
        if (failing !== null) this.read.fallbacks.push([failing, last]);
        failing = null;
        if (kept) endRun(this.read, this.read.kept, last);
      }
      words = [];
      leading = true;
      kept = false;
    };
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at] as string;
      const next = this.#text[this.#at + 1];
      if (char === end && !shells.has(")") && !shells.inCase) {
        this.#at += 1;
        break;
      }
      if (BLANK.includes(char)) this.#at += 1;
      else if (char === "\\" && next === "\n") this.#at += 2;
      else if (char === "#") this.#toLineEnd();
      else if (char === "\n") {
        this.#at += 1;
        close();
        shells.operator(char);
        this.#skipBodies(heredocs.splice(0));
      } else if (char === "(" && next === "(" && words.length === 0) {
        last = null;
        this.#skipParentheses();
      } else if ((char === "<" || char === ">") && next === "(") words.push(this.#word());
      else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
        if (this.#redirection(heredocs, descriptor)) kept = true;
        descriptor = "";
      } else if (METACHARACTERS.includes(char)) {
        const operator = JOINING.find((one) => this.#text.startsWith(one, this.#at)) ?? char;
        this.#at += operator.length;
        close();
        if (char === "(") shells.open(")");
        else if (char === ")" && shells.has(")") && !shells.inCase) shells.close(")");
        // A `)` with no `(` ends a `case` pattern.
        else {
          shells.operator(char === ")" ? ";" : operator);
          failing = operator === "||" ? last : null;
          last = null;
        }
      } else {
        const start = this.#at;
        const word = this.#word();
        // The digits before a redirection are its file descriptor.
        const after = this.#text[this.#at];
        const written = this.#text.slice(start, this.#at);
        if (/^\d+$/.test(written) && (after === "<" || after === ">")) {
          descriptor = written;
          continue;
        }
        if (leading) shells.word(written);
        leading &&= LEADING.has(written);
        words.push(word);
      }
    }
    close();
    // What the text's end leaves open ends with it.
    shells.operator(";");
  }

  #toLineEnd(): void {
    const found = this.#text.indexOf("\n", this.#at);
    this.#at = found < 0 ? this.#text.length : found;
  }

  /** Past the redirection here, of `descriptor` when one is written; true when it sends stdout to a file. */
  #redirection(heredocs: Heredoc[], descriptor: string): boolean {
    const operator = REDIRECTIONS.find((one) => this.#text.startsWith(one, this.#at)) as string;
    this.#at += operator.length;
    while (BLANK.includes(this.#text[this.#at] ?? "\n")) this.#at += 1;
    const target = this.#word();
    if (operator === "<<" || operator === "<<-") {
      heredocs.push({ delimiter: target.value, tabs: operator === "<<-" });
    }
    if (!operator.includes(">") || operator === "<>") return false;
    // `>&2` joins it to a stream, which is shown as a terminal's file is. A `>(…)` is a program.
    const stream = /^(?:\d+$|[<>]\()/.test(target.value);
    return !stream && !STREAMS.has(target.value) && ["", "1"].includes(descriptor);
  }

  /** Past the bodies of `heredocs`, which begin here, each ending at its delimiter's line. */
  #skipBodies(heredocs: readonly Heredoc[]): void {
    for (const { delimiter, tabs } of heredocs) {
      while (this.#at < this.#text.length) {
        const start = this.#at;
        this.#toLineEnd();
        const line = this.#text.slice(start, this.#at);
        this.#at += 1;
        if ((tabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
      }
    }
  }

  /** Past the parenthesis here and what it holds: arithmetic, whose `<<` is no heredoc. */
  #skipParentheses(): void {
    let open = 0;
    do {
      if (this.#text[this.#at] === "(") open += 1;
      else if (this.#text[this.#at] === ")") open -= 1;
      this.#at += 1;
    } while (open > 0 && this.#at < this.#text.length);
  }

  #word(): ShellWord {
    let value = "";
    let bare = "";
    let literal = true;
    const expansion = (quoted: boolean): void => {
      const start = this.#at;
      if (this.#expansion(quoted)) literal = false;
      value += this.#text.slice(start, this.#at);
    };
    // `<(` and `>(` are a word of their own: a process substitution.
    if ("<>".includes(this.#text[this.#at] ?? " ") && this.#text[this.#at + 1] === "(") {
      expansion(false);
      return { value, literal };
    }
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at] as string;
      if (char === "(" && ARRAY.test(bare)) {
        const start = this.#at;
        this.#array();
        value += this.#text.slice(start, this.#at);
        literal = false;
        break;
      }
      if (METACHARACTERS.includes(char)) break;
      // A quoted or escaped part stands in `bare` as one character that expands nothing.
      if (char === "\\") {
        const next = this.#text[this.#at + 1] ?? "";
        if (next !== "\n") {
          value += next;
          bare += "\0";
        }
        this.#at += 2;
      } else if (char === "'") {
        const found = this.#text.indexOf("'", this.#at + 1);
        const stop = found < 0 ? this.#text.length : found;
        value += this.#text.slice(this.#at + 1, stop);
        bare += "\0";
        this.#at = stop + 1;
      } else if (char === "$" && this.#text[this.#at + 1] === "'") {
        value += this.#ansiC();
        bare += "\0";
      } else if (char === '"') {
        bare += "\0";
        this.#at += 1;
        while (this.#at < this.#text.length && this.#text[this.#at] !== '"') {
          const inside = this.#text[this.#at] as string;
          const next = this.#text[this.#at + 1] ?? "";
          if (inside === "\\" && next !== "" && ESCAPED_IN_QUOTES.includes(next)) {
            if (next !== "\n") value += next;
            this.#at += 2;
          } else if (inside === "$" || inside === "`") {
            expansion(true);
          } else {
            value += inside;
            this.#at += 1;
          }
        }
        this.#at += 1;
      } else if (char === "$" || char === "`") {
        expansion(false);
        bare += "\0";
      } else {
        value += char;
        bare += char;
        this.#at += 1;
      }
    }
    return { value, literal: literal && !EXPANDS.test(bare) };
  }

  /** Past the list of `a=(…)`, which holds words and no command; a substitution in it runs. */
  #array(): void {
    if (this.#depth >= DEPTH) {
      this.#at = this.#text.length;
      return;
    }
    this.#depth += 1;
    this.#at += 1;
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at] as string;
      const process = (char === "<" || char === ">") && this.#text[this.#at + 1] === "(";
      if (char === ")") {
        this.#at += 1;
        break;
      }
      if (char === "#") this.#toLineEnd();
      else if (METACHARACTERS.includes(char) && !process) this.#at += 1;
      else this.#word();
    }
    this.#depth -= 1;
  }

  /** `$'…'`, whose backslash escapes are read, from its `$` on. */
  #ansiC(): string {
    let value = "";
    this.#at += 2;
    while (this.#at < this.#text.length && this.#text[this.#at] !== "'") {
      if (this.#text[this.#at] === "\\") {
        const next = this.#text[this.#at + 1] ?? "";
        value += ANSI_C[next] ?? next;
        this.#at += 2;
      } else {
        value += this.#text[this.#at];
        this.#at += 1;
      }
    }
    this.#at += 1;
    return value;
  }

  /** Past the `$…`, `` `…` `` or `<(…)` here, its commands read; false for a `$` that stands for itself. */
  #expansion(quoted: boolean): boolean {
    const char = this.#text[this.#at];
    const next = this.#text[this.#at + 1] ?? "";
    if (char === "`") {
      this.#backticks(quoted);
    } else if (next === "(" && this.#text[this.#at + 2] === "(") {
      this.#at += 1;
      this.#skipParentheses();
    } else if (next === "(") {
      this.#at += 2;
      this.#nested(")");
    } else if (next === "{") {
      const found = this.#text.indexOf("}", this.#at);
      this.#at = found < 0 ? this.#text.length : found + 1;
    } else {
      this.#at += 1;
      // The name's characters are read as the word's own.
      return /[\w@*#?$!-]/.test(next);
    }
    return true;
  }

  /**
   * Past the backticks here. The first one with no backslash closes them, whatever stands between,
   * and what they held is then read as a line of its own (POSIX XCU 2.6.3): a parenthesis or a
   * comment in it cannot reach past them.
   */
  #backticks(quoted: boolean): void {
    this.#at += 1;
    const start = this.#at;
    while (this.#at < this.#text.length && this.#text[this.#at] !== "`") {
      this.#at += this.#text[this.#at] === "\\" ? 2 : 1;
    }
    const held = this.#text.slice(start, this.#at);
    this.#at += 1;
    if (this.#depth >= DEPTH) return;
    const escaped = quoted ? /\\([$`\\"])/g : /\\([$`\\])/g;
    const from = this.read.commands.length;
    new Reader(held.replace(escaped, "$1"), this.read, this.#depth + 1).list("");
    endShell(this.read, from);
    endRun(this.read, this.read.kept, from);
  }

  #nested(end: End): void {
    if (this.#depth >= DEPTH) {
      this.#at = this.#text.length;
      return;
    }
    this.#depth += 1;
    const from = this.read.commands.length;
    this.list(end);
    endShell(this.read, from);
    endRun(this.read, this.read.kept, from);
    this.#depth -= 1;
  }
}

function read(line: string): Commands {
  const reader = new Reader(line);
  reader.list("");
  return reader.read;
}

/** The simple commands of `line` as their words, a substitution's before the command that holds it. */
export const shellCommands = (line: string): ShellWord[][] => read(line).commands;

/** The programs that run another: the flags of each that take a value, and its arguments before the program. */
const WRAPPERS = new Map<string, { readonly values: ReadonlySet<string>; readonly skip: number }>([
  ["time", { values: new Set(), skip: 0 }],
  ["command", { values: new Set(), skip: 0 }],
  ["builtin", { values: new Set(), skip: 0 }],
  ["exec", { values: new Set(), skip: 0 }],
  ["nohup", { values: new Set(), skip: 0 }],
  ["nice", { values: new Set(["-n", "--adjustment"]), skip: 0 }],
  ["timeout", { values: new Set(["-k", "--kill-after", "-s", "--signal"]), skip: 1 }],
  // RTK (github.com/rtk-ai/rtk) runs the command it is given and shortens what it prints.
  ["rtk", { values: new Set(), skip: 0 }],
]);
const ASSIGNMENT = /^([A-Za-z_]\w*)(\+?)=(.*)$/s;
// `env`'s flags: letters that take no value, then one that does (env(1) of macOS and of GNU).
const ENV_LETTERS = /^-([0iv]*)(?:([uCPSa])(.*))?$/s;
const ENV_NAMES = /^--(unset|chdir|argv0|split-string)(?:=(.*))?$/s;
const DECLARING = new Set(["export", "declare", "typeset"]);
const LETTERS = /^([-+])([A-Za-z]+)$/;

/** A program a line runs, behind the shell's own words and the programs that run another. */
export interface ShellCall {
  readonly program: ShellWord;
  readonly args: readonly ShellWord[];
  /** The variables asked for that the line gave it: exported before it, or set before its name. */
  readonly env: ReadonlyMap<string, ShellWord>;
  /** A loop holds it, so the line may run it more than once. */
  readonly looped: boolean;
  /**
   * Where what it prints goes: into the line's own output, to the next part of a pipeline, or to a
   * file or a substitution, which keeps it from both.
   */
  readonly output: "shown" | "piped" | "kept";
  /** It reads what the part of a pipeline before it prints. */
  readonly fed: boolean;
  /** The program before the `||` this one stands right of: it runs where that one failed. */
  readonly insteadOf?: ShellCall;
}

/** Where the first word from `at` that is no flag stands; each flag of `values` takes the word after it. */
export function skipFlags(
  words: readonly string[],
  at: number,
  values: ReadonlySet<string>,
): number {
  let next = at;
  while (words[next]?.startsWith("-")) next += values.has(words[next] as string) ? 2 : 1;
  return next;
}

/** Past `env`'s flags from `at`, and the variables they take away; null for all of them. */
function envFlags(
  words: readonly string[],
  at: number,
): { readonly next: number; readonly unset: readonly string[] | null } {
  const unset: string[] = [];
  let all = false;
  let next = at;
  for (; words[next]?.startsWith("-"); next += 1) {
    const word = words[next] as string;
    if (word === "--") {
      next += 1;
      break;
    }
    const letters = ENV_LETTERS.exec(word);
    if (word === "-" || word === "--ignore-environment" || letters?.[1]?.includes("i")) all = true;
    const [, name, value] = ENV_NAMES.exec(word) ?? [undefined, letters?.[2], letters?.[3]];
    if (name === undefined) continue;
    // A letter's value may be the rest of its word, a name's stands after a `=`; else the next word.
    const given = value === undefined || (letters !== null && value === "") ? words[++next] : value;
    if (name === "u" || name === "unset") unset.push(given ?? "");
  }
  return { next, unset: all ? null : unset };
}

/** The variable `word` assigns and its new value, one appended to being unknown; null for no assignment. */
function assignmentOf(word: ShellWord): [name: string, value: ShellWord] | null {
  const found = ASSIGNMENT.exec(word.value);
  if (found === null) return null;
  const [, name = "", appended, value = ""] = found;
  return [name, { value, literal: word.literal && appended === "" }];
}

/** The variables of one shell, those asked for alone, so that a program's or a subshell's copy is small. */
class Variables {
  readonly #wanted: ReadonlySet<string>;
  readonly #values = new Map<string, ShellWord>();
  readonly #exported = new Set<string>();
  /** `set -a`: a variable is exported when it is set. */
  #all = false;

  constructor(wanted: ReadonlySet<string>) {
    this.#wanted = wanted;
  }

  /** Those of a shell this one starts. */
  copy(): Variables {
    const copy = new Variables(this.#wanted);
    for (const [name, value] of this.#values) copy.#values.set(name, value);
    for (const name of this.#exported) copy.#exported.add(name);
    copy.#all = this.#all;
    return copy;
  }

  /** What a program gets of them. */
  given(): Map<string, ShellWord> {
    return new Map([...this.#values].filter(([name]) => this.#exported.has(name)));
  }

  set(name: string, value: ShellWord): void {
    if (!this.#wanted.has(name)) return;
    this.#values.set(name, value);
    if (this.#all) this.#exported.add(name);
  }

  /** What `program`, a builtin of the shell, does to them with `args`. */
  run(program: string, args: readonly ShellWord[]): void {
    if (DECLARING.has(program)) this.#declare(program === "export", args);
    else if (program === "set") this.#options(args.map(({ value }) => value));
    else if (program === "unset") {
      for (const { value } of args) {
        this.#values.delete(value);
        this.#exported.delete(value);
      }
    }
  }

  /** `export`, or `declare` and `typeset`, which export with `-x` alone. */
  #declare(exporting: boolean, args: readonly ShellWord[]): void {
    let exports: boolean | null = exporting ? true : null;
    for (const word of args) {
      const [, sign, letters = ""] = LETTERS.exec(word.value) ?? [];
      if (exporting && letters.includes("n")) exports = false;
      if (!exporting && letters.includes("x")) exports = sign === "-";
      if (sign !== undefined) continue;
      const assigned = assignmentOf(word);
      if (assigned !== null) this.set(...assigned);
      const name = assigned?.[0] ?? word.value;
      if (!this.#wanted.has(name)) continue;
      if (exports === true) this.#exported.add(name);
      else if (exports === false) this.#exported.delete(name);
    }
  }

  /** `set`, of whose options `-a`, by its name `-o allexport`, is of the variables. */
  #options(args: readonly string[]): void {
    for (let at = 0; at < args.length; at += 1) {
      const found = LETTERS.exec(args[at] as string);
      if (found === null) return;
      const [, sign, letters = ""] = found;
      if (letters.includes("a")) this.#all = sign === "-";
      if (letters.includes("o") && args[++at] === "allexport") this.#all = sign === "-";
    }
  }
}

/** How many of `indexes` each index is. */
function countsOf(indexes: readonly number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const index of indexes) counts.set(index, (counts.get(index) ?? 0) + 1);
  return counts;
}

/** For each index below `length`, whether one of `runs` holds it. */
function heldBy(runs: readonly (readonly [from: number, to: number])[], length: number): boolean[] {
  const entered = countsOf(runs.map(([from]) => from));
  const left = countsOf(runs.map(([, to]) => to));
  let open = 0;
  return Array.from({ length }, (_, index) => {
    open += (entered.get(index) ?? 0) - (left.get(index) ?? 0);
    return open > 0;
  });
}

/** The programs `line` runs, in its order, each with what the line set of `variables` for it. */
export function shellCalls(line: string, variables: readonly string[]): ShellCall[] {
  const { commands, subshells, ...runs } = read(line);
  const begun = countsOf(subshells.map(([from]) => from));
  const ended = countsOf(subshells.map(([, to]) => to));
  const looped = heldBy(runs.loops, commands.length);
  const piped = heldBy(runs.piped, commands.length);
  const fed = heldBy(runs.fed, commands.length);
  const kept = heldBy(runs.kept, commands.length);
  let shell = new Variables(new Set(variables));
  // The shells that wait for the one being read to end.
  const outer: Variables[] = [];
  const calls: ShellCall[] = [];
  const failing = new Map(runs.fallbacks.map(([left, right]) => [right, left]));
  // The call of each command that runs a program.
  const called = new Map<number, ShellCall>();
  for (const [index, words] of commands.entries()) {
    for (let to = ended.get(index) ?? 0; to > 0; to -= 1) shell = outer.pop() as Variables;
    for (let from = begun.get(index) ?? 0; from > 0; from -= 1) {
      outer.push(shell);
      shell = shell.copy();
    }
    const texts = words.map(({ value }) => value);
    const env = shell.given();
    const own = new Map<string, ShellWord>();
    let at = 0;
    while (at < words.length) {
      const word = words[at] as ShellWord;
      const assigned = assignmentOf(word);
      const name = basename(word.value);
      const wrapper = WRAPPERS.get(name);
      if (assigned !== null && variables.includes(assigned[0])) own.set(...assigned);
      if (assigned !== null || RESERVED.has(word.value)) at += 1;
      else if (name === "env") {
        const { next, unset } = envFlags(texts, at + 1);
        for (const taken of unset ?? variables) {
          env.delete(taken);
          own.delete(taken);
        }
        at = next;
      } else if (wrapper !== undefined) {
        at = skipFlags(texts, at + 1, wrapper.values) + wrapper.skip;
        if (name === "rtk" && texts[at] === "proxy") at += 1;
      } else break;
    }
    const program = words[at];
    // Assignments with no program are the shell's own.
    if (program === undefined) {
      for (const [name, value] of own) shell.set(name, value);
      continue;
    }
    const args = words.slice(at + 1);
    for (const [name, value] of own) env.set(name, value);
    const insteadOf = called.get(failing.get(index) ?? -1);
    const call: ShellCall = {
      program,
      args,
      env,
      looped: looped[index] === true,
      output: kept[index] ? "kept" : piped[index] ? "piped" : "shown",
      fed: fed[index] === true,
      ...(insteadOf !== undefined && { insteadOf }),
    };
    called.set(index, call);
    calls.push(call);
    shell.run(program.value, args);
  }
  return calls;
}
