/**
 * Commands typed as messages: `/word`. A few words are pardner's own; any other
 * `/name args` is a Claude Code command, so a command a new Claude Code release adds works at once.
 * A message that starts with `!` is a shell command.
 *
 * Pardner types commands as the terminal does: `/` for a command, `!` for a shell command. The
 * core holds the product's own prefix (`COMMAND_PREFIX`); the agent's prefix for the passthrough
 * stays `AgentWords.commandPrefix`, so the core still knows no agent.
 */
import type { AgentWords, CommandInfo } from "../agent/seam.ts";
import type { CommandCandidate } from "../chat/seam.ts";
import { compareCodePoints, PY_SPACE, strip } from "../text.ts";
import {
  COMMAND_PREFIX,
  commandWord,
  type Passthrough,
  SHELL_PREFIX,
  WORD,
} from "../typed-command.ts";
import { limitsPage } from "../version.ts";
import { oneLine } from "./reply/words.ts";
import * as texts from "./texts.ts";

export {
  bareArgument,
  COMMAND_PREFIX,
  type Command,
  commandWord,
  type Passthrough,
  parseCommand,
  SHELL_PREFIX,
  type Shell,
  WORD,
  type Word,
} from "../typed-command.ts";

const TRAILING = new RegExp(`[${PY_SPACE}]+$`);

// The most of a command's description `/help` shows on its line: the core's own choice since
// `/help` listed the agent's commands, not a limit of any chat.
export const DESCRIPTION_LIMIT = 100;

/** The setting of a session that the agent's command `word`, in lower case, names; null for any other word. */
export function settingWord(
  word: string,
  words: Pick<AgentWords, "model" | "effort">,
): "model" | "effort" | null {
  if (word === words.model) return "model";
  return word === words.effort ? "effort" : null;
}

/**
 * The own help line of `word` (`/open <path> ...`), the one `/help` lists for it; null for a word
 * with none. `folderTrust` picks the `/bind` line as `helpText` does.
 */
export function wordHelpLine(word: string, names: texts.Names, folderTrust = true): string | null {
  const lines = (folderTrust ? texts.HELP_WORDS : texts.HELP_WORDS_ANY).map((line) =>
    texts.named(line, names),
  );
  return lines.find((line) => opensHelpLine(line, word)) ?? null;
}

/** Whether a help line opens with the usage of `word`: the shell's line with `!`, any other with `/`. */
function opensHelpLine(line: string, word: string): boolean {
  if (word === WORD.shell) return line.startsWith(`\`${SHELL_PREFIX}`);
  const open = `\`${COMMAND_PREFIX}${word}`;
  return line.startsWith(`${open} `) || line.startsWith(`${open}\``);
}

/** Whether `text` is the command prefix and nothing else: the owner asking for every command. */
export function isPrefixAlone(text: string): boolean {
  return strip(text) === COMMAND_PREFIX;
}

/**
 * The daemon's words, then every command the session offers now (null: not bound yet) except
 * those its thread refuses (`refusedInThread`), keeping only the lines whose name or description
 * contains `query`, ignoring case. With no query, the rule that tells a command from a text comes
 * first. `escapeMarkdown` is the chat provider's escape for a markdown block and `code` its code
 * span (`ChatProvider.code`), which writes each usage and the query nothing matched; `names` fill
 * the texts that name the agent and the chat. An agent with no commands of its own
 * (`agentCommands` false) has none listed, and no line about where they are listed. An agent that
 * keeps no record of trust (`folderTrust` false) has a `/bind` line that speaks of none.
 */
export function helpText(
  commands: readonly CommandInfo[] | null,
  query: string,
  escapeMarkdown: (text: string) => string,
  code: (text: string) => string,
  names: texts.Names,
  agentCommands = true,
  unserved: ReadonlySet<string> = new Set(),
  folderTrust = true,
): string {
  const keep = (line: string): boolean => line.toLowerCase().includes(query.toLowerCase());
  // A word the agent or the chat cannot serve is not offered: its line is left out.
  const served = (line: string): boolean =>
    ![...unserved].some((word) => opensHelpLine(line, word));
  const own = (folderTrust ? texts.HELP_WORDS : texts.HELP_WORDS_ANY)
    .map((word) => texts.named(word, names))
    .filter(served)
    .filter(keep);
  const refused = refusedInThread(commands, names.newSession, agentCommands);
  const offered = (commands ?? []).filter((c) => !refused.has(c.name.toLowerCase()));
  const session = offered
    .toSorted((a, b) => compareCodePoints(a.name, b.name))
    .map((command) => commandParts(command, code))
    .filter(([usage, description]) => keep(`${usage} ${description}`))
    .map(([usage, description]) => `${usage} ${escapeMarkdown(description)}`.replace(TRAILING, ""));
  // The rule heads the whole list; a search shows its matches alone.
  const lines = [texts.HELP_OWN, ...(query ? [] : [texts.HELP_RULE]), ...own];
  if (agentCommands && commands === null) {
    lines.push(texts.named(texts.HELP_UNBOUND, names));
  } else if (agentCommands) {
    lines.push(texts.named(texts.HELP_AGENT, names), ...session);
  }
  if (query && own.length === 0 && session.length === 0) {
    lines.push(texts.fill(texts.HELP_NO_MATCH, { query: code(query) }));
  }
  return lines.join("\n");
}

/**
 * The answer to a command that is only ever run on the host (the agent's `login` and `logout`
 * names, in `names`), or null for any other, for a name the agent does not have, and for every one
 * when the agent has no commands of its own (`agentCommands` false): the caller sends that answer
 * and nothing to the agent. These commands act on the host's own login, which the daemon and
 * every session run on.
 */
export function hostOnly(
  command: Passthrough,
  names: texts.Names,
  agentCommands = true,
): string | null {
  if (!agentCommands) return null; // no command is the agent's, so none is run on the host
  const word = commandWord(command.text).toLowerCase();
  if (names.login !== null && word === names.login.toLowerCase()) {
    return texts.named(texts.LOGIN_ON_HOST, names);
  }
  if (names.logout !== null && word === names.logout.toLowerCase()) {
    return texts.named(texts.LOGOUT_ON_HOST, names);
  }
  return null;
}

/**
 * The answer to a command of the agent's terminal that a session from the chat does not offer
 * (`notOffered`, the agent's words), with what to do instead, or null: for any other name, for one
 * the session's own list (`offered`) has, and for every one when the agent has no commands of its
 * own (`agentCommands` false). The caller sends that answer and nothing to the agent.
 */
export function notOfferedAnswer(
  command: Passthrough,
  offered: readonly CommandInfo[],
  notOffered: Readonly<Record<string, string | null>>,
  names: texts.Names,
  agentCommands = true,
): string | null {
  if (!agentCommands) return null;
  const word = commandWord(command.text).toLowerCase();
  if (!Object.hasOwn(notOffered, word)) return null;
  if (offered.some((listed) => listed.name.toLowerCase() === word)) return null;
  const instead = notOffered[word] ?? null;
  return [
    texts.fill(texts.named(texts.NOT_OFFERED, names), { command: word }),
    ...(instead === null ? [] : [instead]),
    texts.fill(texts.NOT_OFFERED_SEE, { link: limitsPage() }),
  ].join(" ");
}

/**
 * The command names a thread refuses, lowercase: the agent's `newSession` names (one thread is
 * one session, and a thread is also the only place a session's commands are listed; they are
 * known before a session rebuilt after a restart connects), with every alias the session's own
 * list (`commands`, null or empty before it connects) gives one of them. None for an agent with
 * no commands of its own (`agentCommands` false).
 */
export function refusedInThread(
  commands: readonly CommandInfo[] | null,
  newSession: readonly string[],
  agentCommands = true,
): ReadonlySet<string> {
  if (!agentCommands) return new Set(); // an agent with no commands of its own has none to refuse
  const own = new Set(newSession.map((name) => name.toLowerCase()));
  const aliases = (commands ?? [])
    .filter((command) => own.has(command.name.toLowerCase()))
    .flatMap((command) => command.aliases.map((alias) => alias.toLowerCase()));
  return new Set([...own, ...aliases]);
}

/**
 * `/name hint` written with `code`, the chat's code span (the hint comes from a command file of
 * the repository, so it is shown as typed and whatever it holds stays in the span), and the
 * description as written, cut to one short line; not escaped. The description is third-party
 * text, and a cut can fall inside its own code span: the caller escapes it before showing it
 * (`helpText`).
 */
export function commandParts(
  command: CommandInfo,
  code: (text: string) => string,
): [usage: string, description: string] {
  const plain = `${COMMAND_PREFIX}${command.name} ${command.argumentHint}`.replace(TRAILING, "");
  return [code(plain), oneLine(command.description, DESCRIPTION_LIMIT)];
}

/** A candidate with the other names that run it: they rank the command and are never shown. */
export interface Candidate extends CommandCandidate {
  readonly aliases: readonly string[];
}

/** How many nearest commands a mistyped word is offered. */
export const SUGGESTION_LIMIT = 5;
/** The most an edit distance may be for a command to be offered at all. */
const NEAR = 2;

/** The Levenshtein distance between two strings, over code points. */
function distance(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  let row = Array.from({ length: right.length + 1 }, (_, j) => j);
  for (const [i, from] of left.entries()) {
    const next = [i + 1];
    for (const [j, to] of right.entries()) {
      next.push(
        Math.min(
          (next[j] as number) + 1,
          (row[j + 1] as number) + 1,
          (row[j] as number) + (from === to ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[right.length] as number;
}

// The daemon's words a session's thread refuses (`/bind`, `/unbind`, `/resume`, and `/pardner update` or
// `restart`, which are what `/pardner` is offered for): a suggestion made in a thread leaves
// them out.
export const REFUSED_IN_THREAD: ReadonlySet<string> = new Set([
  WORD.bind,
  WORD.unbind,
  WORD.resume,
  WORD.pardner,
]);

/**
 * The commands a typed `/word` could mean in a session's thread: the daemon's words that a thread
 * takes, then the session's commands (the names `refusedInThread` refuses left out), each as a
 * candidate whose pick puts `rest`, the arguments as typed, after its name; a word whose usage
 * takes no argument is offered bare. `unserved` and `folderTrust` are `helpText`'s. A command
 * the session lists under the name of a daemon word is the daemon's: the word is answered first.
 */
export function commandPool(
  commands: readonly CommandInfo[] | null,
  rest: string,
  names: texts.Names,
  options: {
    readonly unserved?: ReadonlySet<string>;
    readonly folderTrust?: boolean;
  } = {},
): Candidate[] {
  const { unserved = new Set(), folderTrust = true } = options;
  const text = (name: string): string =>
    rest === "" ? `${COMMAND_PREFIX}${name}` : `${COMMAND_PREFIX}${name} ${rest}`;
  const daemon = (folderTrust ? texts.HELP_WORDS : texts.HELP_WORDS_ANY)
    .map((word) => texts.named(word, names))
    .flatMap((line): Candidate[] => {
      // A help line opens with its usage in backticks, then says what the word does.
      const usage = /^`([^`]+)`\s*([\s\S]*)$/.exec(line);
      const name = usage?.[1]?.slice(COMMAND_PREFIX.length).split(" ", 1)[0];
      if (usage === null || name === undefined) return [];
      // `!command` is a syntax of its own, never what a mistyped `/word` meant.
      if (usage[1]?.startsWith(SHELL_PREFIX)) return [];
      if (unserved.has(name) || REFUSED_IN_THREAD.has(name)) return [];
      const bare = !(usage[1] as string).includes(" ");
      const described = (usage[2] as string).split(";", 1)[0] as string;
      return [
        {
          name,
          usage: usage[1] as string,
          description: oneLine(described, DESCRIPTION_LIMIT),
          group: "daemon",
          text: bare ? `${COMMAND_PREFIX}${name}` : text(name),
          aliases: [],
        },
      ];
    });
  const taken = new Set(daemon.map((candidate) => candidate.name));
  const refused = refusedInThread(commands, names.newSession);
  const session = (commands ?? [])
    .filter((c) => !refused.has(c.name.toLowerCase()) && !taken.has(c.name.toLowerCase()))
    .toSorted((a, b) => compareCodePoints(a.name, b.name))
    .map(
      (c): Candidate => ({
        name: c.name,
        usage: `${COMMAND_PREFIX}${c.name} ${c.argumentHint}`.replace(TRAILING, ""),
        description: oneLine(c.description, DESCRIPTION_LIMIT),
        group: "agent",
        text: text(c.name),
        aliases: c.aliases,
      }),
    );
  return [...daemon, ...session];
}

/**
 * At most `SUGGESTION_LIMIT` of `pool` that `word` could mean, ignoring case: the names that
 * start with it, then those that contain it, then those within `NEAR` edits of it, nearest
 * first; a name or an alias counts. Within each rank the pool's order stands. An empty word
 * gives no candidate: the caller lists the whole pool then.
 */
export function rankCandidates(word: string, pool: readonly Candidate[]): Candidate[] {
  const wanted = word.toLowerCase();
  if (wanted === "") return [];
  const length = Array.from(wanted).length;
  const ranked: Array<readonly [rank: number, far: number, Candidate]> = [];
  for (const candidate of pool) {
    const forms = [candidate.name, ...candidate.aliases].map((form) => form.toLowerCase());
    if (forms.some((form) => form.startsWith(wanted))) ranked.push([0, 0, candidate]);
    else if (forms.some((form) => form.includes(wanted))) ranked.push([1, 0, candidate]);
    else {
      // A name whose length differs from the word's by more than `NEAR` is farther than that:
      // the distance is not computed for it.
      const close = forms.filter((form) => Math.abs(Array.from(form).length - length) <= NEAR);
      const near = Math.min(...close.map((form) => distance(wanted, form)));
      if (near <= NEAR) ranked.push([2, near, candidate]);
    }
  }
  // Stable: equal ranks keep the pool's order.
  return ranked
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1])
    .slice(0, SUGGESTION_LIMIT)
    .map(([, , candidate]) => candidate);
}
