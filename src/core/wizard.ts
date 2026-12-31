/**
 * `pardner setup`: the terminal wizard that writes an instance's `.env`. The flow is the core's
 * (refuse a file that exists, take the instance lock, ask, check each answer and ask again when it is
 * refused, run the chat's last step, write the file, start the service); what to ask for the chat is
 * its module's (`ModuleSetup`), and how a line is read from the terminal is the host's (`Prompter`).
 */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join, sep } from "node:path";
import { parseEnv } from "node:util";
import type { Check, ModuleSetup, SetupQuestion, SetupTerminal } from "../module-setup.ts";
import { errorCode } from "../values.ts";
import { allowedRootOf, ConfigError, privateConfigDir, REQUIRED, SELECTORS } from "./config.ts";
import { configDirOf, type Instance } from "./instance.ts";
import { AlreadyRunning, type InstanceLock, singleInstance } from "./lock.ts";

/**
 * Reads from the terminal; null when the owner ends the wizard (Ctrl-C, end of input). Both clear
 * their own question once answered: the wizard prints the answer line.
 */
export interface Prompter {
  ask(message: string, secret: boolean): Promise<string | null>;
  /** One of `names` picked from a list, with no default; the answer is cleared like the others. */
  choose(message: string, names: readonly string[]): Promise<string | null>;
}

/** What one action of the service manager printed and its exit status. */
export interface ServiceReport {
  readonly code: number;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

/** What the wizard needs of the machine. */
export interface WizardHost {
  /** The owner's home: the configuration folder derives from it, and `~` stands for it on screen. */
  readonly home: string;
  /** Whether stdin and stdout are a terminal. */
  readonly interactive: boolean;
  readonly prompter: Prompter;
  /** Installs and starts the instance's service; null where the system has no service manager. */
  readonly installService: (() => ServiceReport) | null;
}

export interface WizardOutput {
  out(text: string): void;
  err(text: string): void;
}

/** The status a shell reports for a process ended by Ctrl-C. */
export const INTERRUPTED = 130;

const [VARIABLE_ALLOWED_ROOT] = REQUIRED;

/** The one chat, the agents by name, and the one setup writes. */
export interface SetupModules {
  readonly chat: {
    readonly name: string;
    readonly setup?: (instance: Instance, brand?: readonly string[]) => ModuleSetup;
  };
  readonly agents: Readonly<
    Record<
      string,
      {
        readonly setupValues?: Readonly<Record<string, string>>;
        readonly executable?: string;
        readonly brand?: readonly string[];
      }
    >
  >;
  readonly defaults: { readonly agent: string };
}

/** One `NAME=value` line, the value quoted when a bare one would not read back as written. */
function envLine(name: string, value: string): string {
  if (/[\r\n]/.test(value) || value.includes("${")) {
    throw new Error(`${name} cannot be written to .env: it holds a line break or "\${"`);
  }
  let written = value;
  if (/[\s#'"`]/.test(value)) {
    const quote = ['"', "'", "`"].find((mark) => !value.includes(mark));
    if (quote === undefined)
      throw new Error(`${name} cannot be written to .env: it holds every quote`);
    written = `${quote}${value}${quote}`;
  }
  return `${name}=${written}`;
}

/**
 * The text of a `.env` that holds `values` and nothing else. Reads it back through `parseEnv`, the
 * parser the daemon uses, and throws when a value does not come back as it went in.
 */
export function envText(values: Readonly<Record<string, string>>): string {
  const text = `${Object.entries(values)
    .map(([name, value]) => envLine(name, value))
    .join("\n")}\n`;
  const back = parseEnv(text);
  for (const [name, value] of Object.entries(values)) {
    if (back[name] !== value) throw new Error(`${name} does not read back from .env as written`);
  }
  return text;
}

/**
 * Creates `file` holding `text`, readable by its owner alone, and fails with `EEXIST` rather than
 * replace one that is there. The text goes to a temporary file in the same folder first and is
 * linked to its name, which is atomic and never overwrites; the temporary name is removed either
 * way. The text is flushed to disk before the link. On Windows Node ignores the modes (as `loadConfig` does not check them there).
 */
export function createPrivateFile(file: string, folder: string, text: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const temporary = join(folder, `.env.${randomBytes(6).toString("hex")}.tmp`);
  try {
    const descriptor = openSync(temporary, "wx", 0o600);
    try {
      writeSync(descriptor, text);
      // On disk before the name exists: a power loss must not leave an empty .env that blocks setup.
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    linkSync(temporary, file);
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      // Never created: the write itself failed, and that error is the one to report.
    }
  }
}

/** Whether `path` exists; throws `Unreadable` for any failure but absence. */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return false;
    throw new Unreadable(error);
  }
}

/** `exists` could not tell: the folder is not readable or the path is broken. */
class Unreadable extends Error {
  readonly reason: unknown;
  constructor(reason: unknown) {
    super("unreadable");
    this.reason = reason;
  }
}

/** `path` with the home written as `~`, keeping the system's separator after it. */
function shown(path: string, home: string): string {
  return path === home || path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

const instanceFlag = (instance: Instance): string =>
  instance.name === null ? "" : ` --instance ${instance.name}`;

/** What a secret answer shows on screen: never its length. */
const HIDDEN = "********";

/** The line that stands for an answered question: `? message shown   verdict`. */
function answerLine(message: string, shown: string, verdict: string): string {
  const head = [`?`, message, shown].filter((part) => part !== "").join(" ");
  return `${head}${verdict === "" ? "" : `   ${verdict}`}\n`;
}

/** Thrown inside the wizard when the owner ends it; never leaves `answerWizard`. */
class Ended extends Error {}

/** Asks `question` until its check accepts the answer, and returns what is written for its variable. Throws `Ended` when the owner ends the wizard. */
async function ask(
  host: WizardHost,
  output: WizardOutput,
  question: SetupQuestion,
): Promise<string> {
  for (;;) {
    const typed = await host.prompter.ask(question.message, question.secret);
    if (typed === null) throw new Ended();
    const value = typed.trim();
    const shown = question.secret ? HIDDEN : value;
    if (value === "") {
      output.out(answerLine(question.message, "", "✖ Nothing was typed; this one is needed."));
      continue;
    }
    const checked = await question.check(value);
    if ("refusal" in checked) {
      output.out(answerLine(question.message, shown, `✖ ${checked.refusal}`));
      continue;
    }
    // Refused here, not at the write step after the rest was done.
    const written = checked.value ?? value;
    try {
      envText({ [question.variable]: written });
    } catch (error) {
      output.out(
        answerLine(
          question.message,
          shown,
          `✖ ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
      continue;
    }
    output.out(answerLine(question.message, shown, "✔"));
    return written;
  }
}

/** The root question: the same rule the daemon applies when it starts. */
const ALLOWED_ROOT_QUESTION: SetupQuestion = {
  variable: VARIABLE_ALLOWED_ROOT,
  message: "Folder your projects live under:",
  secret: false,
  check: async (answer): Promise<Check> => {
    try {
      allowedRootOf(answer);
      return {};
    } catch (error) {
      if (error instanceof ConfigError) return { refusal: error.message };
      throw error;
    }
  },
};

/** Ends the wizard for the owner's Ctrl-C: nothing is written. */
function cancelled(output: WizardOutput): number {
  output.out("\nCancelled: nothing was written.\n");
  return INTERRUPTED;
}

/**
 * Answers `pardner setup` for `instance`: asks what the chat needs and the allowed root, runs the
 * chat's last step, writes `.env` with the default agent's selector and values, and starts the
 * service. Refuses before asking anything when there is no terminal, the file exists, the chat
 * offers no setup or the instance is running. Returns the exit status: 0, 1 for a refusal or a
 * failure, 130 when the owner ended it.
 */
export async function answerWizard(
  instance: Instance,
  modules: SetupModules,
  output: WizardOutput,
  host: WizardHost,
): Promise<number> {
  const refuse = (sentence: string): number => {
    output.err(`pardner setup: ${sentence}\n`);
    return 1;
  };
  const { chat, defaults } = modules;
  if (!host.interactive) return refuse("it needs a terminal to ask on.");
  const folder = configDirOf(instance, host.home);
  const file = join(folder, ".env");
  const name = shown(file, host.home);
  // The folder is named with `~` like every other line of the setup. A failure is a refusal that
  // says what it is, at every place this runs.
  const appeared = `${name} appeared while you answered; it was left as it is.`;
  const guarded = (): void => {
    privateConfigDir(folder, (line) => output.out(`pardner setup: ${line}\n`), {
      label: shown(folder, host.home),
    });
    // A `.env` put back meanwhile is found before the last step replaces the keys of its bot.
    if (exists(file)) throw new ConfigError(appeared);
  };
  const failure = (error: unknown): string =>
    error instanceof ConfigError
      ? error.message
      : `could not write ${name}: ${error instanceof Error ? error.message : String(error)}`;
  try {
    if (exists(file)) {
      return refuse(`${name} exists already. Edit it, or move it away to run setup again.`);
    }
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return refuse(`cannot look at ${name} (${errorCode(error.reason) ?? "unknown error"}).`);
  }
  if (chat.setup === undefined) {
    return refuse(`the chat ${chat.name} offers no setup; write .env by hand (docs/setup.md).`);
  }
  const agent = modules.agents[defaults.agent] as SetupModules["agents"][string];
  const setup = chat.setup(instance, agent.brand);
  // The lock is held from before anything is asked until `.env` is written: a bot still running is
  // said at once, and no daemon starts on the file meanwhile.
  let lock: InstanceLock;
  try {
    // After the refusal for an existing file, so that a refused setup changes nothing. Checked again
    // after the mkdir (which throws ENOENT on a dangling link), before the lock is put in it.
    guarded();
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    guarded();
    lock = await singleInstance(folder);
  } catch (error) {
    return refuse(
      error instanceof AlreadyRunning
        ? "this instance is running, or another setup is: stop it, then run setup again."
        : failure(error),
    );
  }
  let bot = "pardner";
  let stillIn = false;
  try {
    for (const line of setup.intro) output.out(`${line}\n`);
    output.out("\n");
    const [agentSelector] = SELECTORS;
    const values: Record<string, string> = { [agentSelector]: defaults.agent };
    const terminal: SetupTerminal = {
      say: (line) => output.out(`${line}\n`),
      async confirm(question) {
        const picked = await host.prompter.choose(question, ["No", "Yes"]);
        if (picked !== null) output.out(answerLine(question, picked, "✔"));
        // Checked again, since another process may swap the folder meanwhile: it is written next.
        if (picked === "Yes") guarded();
        return picked === "Yes";
      },
    };
    let pending = [...setup.questions, ALLOWED_ROOT_QUESTION];
    for (;;) {
      for (const question of pending) {
        values[question.variable] = await ask(host, output, question);
      }
      guarded();
      const end = await setup.finish?.(folder, terminal);
      if (end === null) return INTERRUPTED;
      if (end !== "again") {
        bot = end?.name ?? bot;
        stillIn = end?.stillIn === true;
        break;
      }
      pending = [...setup.questions];
    }
    Object.assign(values, agent.setupValues);
    guarded();
    try {
      createPrivateFile(file, folder, envText(values));
    } catch (error) {
      return refuse(errorCode(error) === "EEXIST" ? appeared : failure(error));
    }
  } catch (error) {
    return error instanceof Ended
      ? cancelled(output)
      : refuse(error instanceof Error ? error.message : String(error));
  } finally {
    await lock.release();
  }
  if (stillIn) {
    const restart = `, then run pardner service restart${instanceFlag(instance)}`;
    const then = host.installService ? restart : "";
    output.out(`Copy any other setting of your earlier .env into the new one${then}.\n`);
  }
  if (host.installService === null) {
    output.out(`Start it with \`pardner${instanceFlag(instance)}\`.\n`);
    return 0;
  }
  const report = host.installService();
  for (const line of report.code === 0 ? [] : report.out) output.out(`${line}\n`);
  for (const line of report.err) output.err(`${line}\n`);
  if (report.code === 0) output.out(`${bot} is running, and starts again at every login.\n`);
  else
    output.out(
      `${bot} is added and .env is written: pardner service install${instanceFlag(instance)} starts it.\n`,
    );
  return report.code;
}
