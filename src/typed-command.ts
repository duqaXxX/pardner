/**
 * A typed line as the bot reads it: `/word` for a command, `!command` for a shell command. The daemon parses with it
 * (`core/commands.ts`), and the app's composer too, to refuse a word typed in the wrong place or with a wrong value
 * (messages design 9). It reads nothing of the machine, so a page may load it.
 */
import { PY_SPACE, strip } from "./text.ts";

// The sentence that follows a mistyped word's own help line, on the rule its arguments broke.
export const RULE_NO_ARGUMENT = "This word takes nothing after it.";
export const RULE_BYPASS = "Say `on` or `off` after it.";
export const RULE_PARDNER = "Say `update` or `restart` after it, or nothing.";

export interface Help {
  readonly kind: "help";
  /** Lowercase; empty lists everything. */
  readonly query: string;
}

export interface Bind {
  readonly kind: "bind";
  readonly path: string;
}

export interface Unbind {
  readonly kind: "unbind";
}

export interface Bypass {
  readonly kind: "bypass";
  readonly on: boolean;
}

export interface Plan {
  readonly kind: "plan";
  /** Null when the word came with a request, which it does not take. */
  readonly on: boolean | null;
}

export interface Status {
  readonly kind: "status";
}

export interface Stop {
  readonly kind: "stop";
}

/** `/memory`: the memory files the thread's session loaded, as the terminal's `/memory` lists them. */
export interface Memory {
  readonly kind: "memory";
}

/** `/skills`: the skills the thread's session can use, as the terminal's `/skills` lists them. */
export interface Skills {
  readonly kind: "skills";
}

/** `/terminal`: the session moves to a terminal on the host, a running turn with it. */
export interface Terminal {
  readonly kind: "terminal";
}

export interface Resume {
  readonly kind: "resume";
  /** A session id or name; empty lists the sessions. */
  readonly target: string;
}

export interface Open {
  readonly kind: "open";
  /** A path, as typed; empty is answered with how the word is used. */
  readonly target: string;
}

export interface Guide {
  readonly kind: "guide";
}

/** `!command`: the terminal's `!` bash mode, run by the daemon once the owner confirms it. */
export interface Shell {
  readonly kind: "shell";
  /** As typed, line breaks kept; never empty. */
  readonly command: string;
}

export interface Pardner {
  readonly kind: "pardner";
  /** `show`: the version that runs and the latest; `update` offers the latest; `restart` restarts. */
  readonly action: "show" | "update" | "restart";
}

export interface Passthrough {
  readonly kind: "passthrough";
  readonly text: string;
}

export interface Invalid {
  readonly kind: "invalid";
  /** The word that was mistyped, whose own help line answers; null when no word was typed. */
  readonly word: string | null;
  /** One sentence on the rule the arguments broke; null where there is none to state. */
  readonly rule: string | null;
}

// The daemon's own words, answered without Claude Code; a Passthrough goes to the session.
// `WORD` names each one, and test/core/commands.test.ts checks that the guide (`/guide`) and
// `/help` explain every one: a new word cannot ship without its line in both.
export type Word =
  | Help
  | Guide
  | Bind
  | Unbind
  | Bypass
  | Plan
  | Status
  | Stop
  | Memory
  | Skills
  | Terminal
  | Resume
  | Open
  | Pardner
  | Shell
  | Invalid;
export type Command = Word | Passthrough;

/** The prefix of the daemon's words and of the agent's commands; a message starting with it is a command. */
export const COMMAND_PREFIX = "/";

/** The prefix of a shell command, as the terminal's bash mode. */
export const SHELL_PREFIX = "!";

/** The word each of the daemon's own commands is typed as; a new kind of `Word` fails to compile here. */
export const WORD = {
  help: "help",
  guide: "guide",
  bind: "bind",
  unbind: "unbind",
  bypass: "bypass-permissions",
  plan: "plan",
  status: "status",
  stop: "stop",
  memory: "memory",
  skills: "skills",
  terminal: "terminal",
  resume: "resume",
  open: "open",
  pardner: "pardner",
  // Typed `!command`: pardner types commands as the terminal does, and the terminal's `!` is its bash mode.
  shell: SHELL_PREFIX,
} as const satisfies Record<Exclude<Word["kind"], "invalid">, string>;

// Python's whitespace, which `strip` and `split` follow, is not JavaScript's `\s` (`text.ts`).
const STARTS_WITH_SPACE = new RegExp(`^[${PY_SPACE}]`);
const WORD_AND_REST = new RegExp(`^([^${PY_SPACE}]+)(?:[${PY_SPACE}]+([\\s\\S]*))?$`);

/** A mistyped `word` (typed in any case, as `parseCommand` reads it), with the rule it broke. */
function invalid(word: string, rule: string | null = RULE_NO_ARGUMENT): Invalid {
  return { kind: "invalid", word: word.toLowerCase(), rule };
}

/**
 * The word `body` opens with, as typed: a command without its prefix, up to the first whitespace;
 * empty when `body` opens with one.
 */
export function commandWord(body: string): string {
  return WORD_AND_REST.exec(body)?.[1] ?? "";
}

/**
 * Map a `/word` message to the daemon's own command or a Claude Code passthrough; null when the
 * message is not a command at all.
 */
export function parseCommand(text: string, bare: string = text): Command | null {
  const stripped = strip(text);
  if (stripped.startsWith(SHELL_PREFIX)) {
    // Whitespace after the prefix is allowed, as the terminal's bash mode takes it; a bare `!` has
    // no command.
    const command = strip(stripped.slice(SHELL_PREFIX.length));
    if (command === "") return { kind: "invalid", word: null, rule: null };
    return { kind: "shell", command };
  }
  if (!stripped.startsWith(COMMAND_PREFIX)) return null;
  const body = stripped.slice(COMMAND_PREFIX.length);
  if (body === "" || STARTS_WITH_SPACE.test(body)) return null;
  // The word ends at any whitespace: a line break after it (a code block that follows the
  // word, a second line) separates it from its arguments as a space does.
  const split = WORD_AND_REST.exec(body);
  const word = split?.[1] ?? "";
  const rest = strip(split?.[2] ?? "");
  // A name, an id or a path is read from `bare`, the message with its inline code marks removed;
  // content (a prompt, text for the agent) stays as typed in `rest`.
  const named = bareArgument(bare, word) ?? rest;
  switch (word.toLowerCase()) {
    case "help":
      return { kind: "help", query: named.toLowerCase() };
    case "guide":
      if (rest === "") return { kind: "guide" };
      break;
    case "bind":
      return { kind: "bind", path: named }; // alone, it lists the folders a session can start in
    case "unbind":
      return rest === "" ? { kind: "unbind" } : invalid(word);
    // `bypass` stays as an alias: an owner types it, and every earlier release took it.
    case "bypass-permissions":
    case "bypass":
      switch (named.toLowerCase()) {
        case "on":
          return { kind: "bypass", on: true };
        case "off":
          return { kind: "bypass", on: false };
        default:
          return invalid(WORD.bypass, RULE_BYPASS);
      }
    case "plan":
      switch (named.toLowerCase()) {
        case "":
        case "on":
          return { kind: "plan", on: true };
        case "off":
          return { kind: "plan", on: false };
        default:
          // A request sent with the word: the owner is told how plan mode is set, not the help.
          return { kind: "plan", on: null };
      }
    case "status":
      if (rest === "") return { kind: "status" };
      break;
    case "stop":
      if (rest === "") return { kind: "stop" };
      break;
    case "memory":
      if (rest === "") return { kind: "memory" };
      break;
    case "skills":
      if (rest === "") return { kind: "skills" };
      break;
    case "terminal":
      if (rest === "") return { kind: "terminal" };
      break;
    case "resume":
      return { kind: "resume", target: named };
    case "open":
      return { kind: "open", target: named };
    case "pardner":
      switch (named.toLowerCase()) {
        case "":
          return { kind: "pardner", action: "show" };
        case "update":
          return { kind: "pardner", action: "update" };
        case "restart":
          return { kind: "pardner", action: "restart" };
        default:
          return invalid(word, RULE_PARDNER);
      }
  }
  return { kind: "passthrough", text: strip(`${word} ${rest}`) };
}

/**
 * What follows `word` in `bare`, when `bare` is a `/` message of the same word; null otherwise,
 * so the caller keeps the argument as typed.
 */
export function bareArgument(bare: string, word: string): string | null {
  const stripped = strip(bare);
  if (!stripped.startsWith(COMMAND_PREFIX)) return null;
  const split = WORD_AND_REST.exec(stripped.slice(COMMAND_PREFIX.length));
  if (split?.[1]?.toLowerCase() !== word.toLowerCase()) return null;
  return strip(split[2] ?? "");
}
