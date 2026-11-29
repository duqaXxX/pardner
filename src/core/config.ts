/** Load the daemon's configuration from the `.env` of its instance's configuration folder. */
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  statSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { parseEnv } from "node:util";
import { shellQuote, strip } from "../text.ts";
import { errorCode } from "../values.ts";
import { SETUP_SECTIONS, setupGuide } from "../version.ts";
import { expandUser, resolvePath } from "./paths.ts";

/** The variables that select a module; absent, the registry's default holds. */
export const SELECTORS = ["PARDNER_AGENT"] as const;
const [AGENT_VARIABLE] = SELECTORS;

/** The variables the core itself requires; each module names its own. */
export const REQUIRED = ["ALLOWED_ROOT"] as const;

/** `on` or `off`: whether `!` runs the owner's shell commands; absent, on. */
export const SHELL_VARIABLE = "PARDNER_SHELL";

/** The configuration is missing, unsafe or invalid; the message says what to fix. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** A module's variables: a lookup gives the value, and printing, spreading or `JSON.stringify` show nothing. */
export type Variables = Readonly<Record<string, string>>;

/** The variables one module reads. */
export interface ModuleVariables {
  /** The daemon does not start without these. */
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

/**
 * What `loadConfig` needs of the registry: the agents a variable may select, the default agent, the
 * one chat, and the variables each module reads. `Registry` satisfies it; the core does not import the registry.
 */
export interface Modules {
  readonly agents: Readonly<Record<string, ModuleVariables>>;
  readonly chat: ModuleVariables;
  readonly defaults: { readonly agent: string };
}

/**
 * The two modules' variables are non-enumerable, so `util.inspect`, `JSON.stringify` and a log
 * line that prints the object never show them (they hold the tokens). A spread copy of a `Config`
 * drops them.
 */
export interface Config {
  /** The name of the selected agent: a key of `Modules.agents`. */
  readonly agent: string;
  readonly allowedRoot: string;
  readonly configDir: string;
  /** `!` runs the owner's shell commands (`PARDNER_SHELL`). */
  readonly shellCommands: boolean;
  /** The values of the agent's `required` and `optional` variables the file sets. */
  readonly agentVariables: Variables;
  /** The values of the chat's `required` and `optional` variables the file sets. */
  readonly chatVariables: Variables;
}

/** The variables a `${NAME}` may name besides the file's own; the process environment by default. */
export type Env = Readonly<Record<string, string | undefined>>;

// python-dotenv's own pattern (`dotenv/variables.py`, 1.2.4): `${NAME}` and `${NAME:-default}`.
// `$NAME` without braces, a lone `$` and `${NAME:other}` stay as they are.
const VARIABLE = /\$\{([^}:]*)(?::-([^}]*))?\}/g;

/**
 * The key names of `text` in the order the file defines them. `util.parseEnv` returns its keys
 * sorted, which loses the order python-dotenv resolves in: a name defined later in the file does
 * not exist yet for the values before it. A key `parseEnv` read that no line start names (should
 * a syntax differ) goes last, so no key is dropped.
 */
function fileOrder(text: string, keys: readonly string[]): string[] {
  const wanted = new Set(keys);
  const ordered = new Set<string>();
  for (const [, key] of text.matchAll(/^[ \t]*(?:export[ \t]+)?([^\s=#]+)[ \t]*=/gm)) {
    if (key !== undefined && wanted.has(key)) ordered.add(key);
  }
  return [...ordered, ...keys.filter((key) => !ordered.has(key))];
}

/**
 * The values of a `.env` text with `${NAME}` and `${NAME:-default}` expanded as python-dotenv does
 * by default (`interpolate=True`), which is how the Python daemon read this file. A name
 * resolves from the values the file defined above it, else from `env`, else to its default, else
 * to nothing; an `env` entry that is empty counts as set. The expanded value is final: nothing in
 * it is expanded again. Quotes were dropped by `parseEnv` and python-dotenv expands inside single
 * quotes too, so every value is expanded alike. Differences from python-dotenv: a key repeated in
 * the file (the last value is used and expanded once, where python-dotenv expands each
 * occurrence) and a bare `NAME` line with no `=` (python-dotenv records it as unset and
 * `${NAME:-d}` then gives nothing; here `d`).
 *
 * The syntax is Node's. Of 24 cases run through `util.parseEnv` of Node 26.5.1 and python-dotenv
 * 1.2.1 (2026-10-11), 7 read differently: a `#` right after an unquoted
 * value starts a comment (`C=a#b` is `a`; python-dotenv keeps `a#b`), and `A= # note` is empty
 * (python-dotenv: `# note`); inside quotes a backslash is kept as written, `\n` in double quotes
 * aside, so `\t` and `\\` stay two characters and a `\"` ends the value at that quote
 * (python-dotenv decodes them); and three shapes python-dotenv skips as malformed are read: a
 * name with a space (`KEY WITH SPACE=1`), text after a closing quote (`B="p"q` is `p`) and an
 * unclosed quote (the value keeps the quote).
 */
export function expandEnv(text: string, env: Env = process.env): Record<string, string> {
  const raw = new Map(Object.entries(parseEnv(text)));
  const resolved = new Map<string, string>();
  for (const key of fileOrder(text, [...raw.keys()])) {
    const value = raw.get(key);
    if (value === undefined) continue;
    resolved.set(
      key,
      value.replace(VARIABLE, (_match, name: string, fallback: string | undefined) => {
        const defined = resolved.get(name);
        if (defined !== undefined) return defined;
        const inherited = Object.hasOwn(env, name) ? env[name] : undefined;
        return inherited ?? fallback ?? "";
      }),
    );
  }
  return Object.fromEntries(resolved);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

/**
 * Whether `!` is on: `on` gives true and `off` false, in any case, read from `expanded`, the value
 * after `${...}` was expanded. Any other value throws `ConfigError`, since a mistyped `off` must
 * not leave the commands on. `written` is the text the file has for the variable, before the
 * expansion: the commands are on by default only when the file wrote nothing for it, and a
 * written value that expands to nothing (a variable set to nothing counts as set, so `${V:-off}`
 * with `V` empty gives nothing) throws too, naming the written text.
 */
function shellSwitch(expanded: string | undefined, written: string | undefined): boolean {
  if (expanded === undefined) {
    const text = strip(written ?? "");
    if (text !== "") {
      throw new ConfigError(`${SHELL_VARIABLE} must be on or off; "${text}" expands to nothing`);
    }
    return true;
  }
  const value = expanded.toLowerCase();
  if (value === "on" || value === "off") return value === "on";
  throw new ConfigError(`${SHELL_VARIABLE} must be on or off; it is "${expanded}"`);
}

/** `path` as one shell word, a leading `~/` left outside the quotes so that the shell expands it. */
function shellPath(path: string): string {
  return path.startsWith("~/") ? `~/${shellQuote(path.slice(2))}` : shellQuote(path);
}

/**
 * Checks the instance's configuration folder before the lock on it is taken: the lock is open to
 * whoever can open the folder, so one that belongs to another user, is a link or is not a folder
 * throws `ConfigError`, and one of the user's own that grants group or other permissions loses
 * them, which is said with one line to `say`. A folder that does not exist yet is left alone: the
 * daemon's `loadConfig` reports the missing `.env`, and setup makes the folder at 700. The folder
 * is opened once, without following a link, and read and changed through that descriptor, so the
 * check itself cannot be raced. The callers reopen the path afterwards (for the lock and the
 * `.env`), so a swap after the check is not caught. `uid` is the user running pardner, `label`
 * how the folder is named in a message; POSIX only.
 */
export function privateConfigDir(
  directory: string,
  say: (line: string) => void,
  { uid = process.getuid?.(), label = directory }: { uid?: number; label?: string } = {},
): void {
  if (uid === undefined) return;
  const fix = `run: chmod 700 ${shellPath(label)}`;
  let fd: number;
  try {
    fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") return;
    if (code !== "ENOTDIR" && code !== "ELOOP") {
      throw new ConfigError(`${label} cannot be read (${code ?? "unknown error"}); ${fix}`);
    }
    // Neither a folder nor a way in: a link (macOS gives ENOTDIR for one too), another kind of
    // file, or a parent that is a file. The last is left alone here: the daemon then stops with an
    // unexpected error (`loadConfig` throws ENOTDIR) and setup's `mkdir` reports it.
    let st: ReturnType<typeof lstatSync>;
    try {
      st = lstatSync(directory);
    } catch (second) {
      if (errorCode(second) === "ENOENT" || errorCode(second) === "ENOTDIR") return;
      throw second;
    }
    throw new ConfigError(`${label} must be a folder${st.isSymbolicLink() ? ", not a link" : ""}`);
  }
  try {
    const st = fstatSync(fd);
    if (st.uid !== uid) throw new ConfigError(`${label} must belong to the user running pardner`);
    const mode = (bits: number) => bits.toString(8);
    // An owner without read or execute (a 644 folder) could not use the folder, and narrowing it
    // would let it pass here and fail later with a raw error.
    if ((st.mode & 0o500) !== 0o500) {
      throw new ConfigError(`${label} cannot be read (mode ${mode(st.mode & 0o777)}); ${fix}`);
    }
    if (st.mode & 0o077) {
      const now = st.mode & 0o7700;
      try {
        fchmodSync(fd, now);
      } catch (error) {
        throw new ConfigError(
          `${label} grants access to others and its mode cannot be changed (${errorCode(error) ?? "unknown error"}); ${fix}`,
        );
      }
      say(`${label} was mode ${mode(st.mode & 0o777)}; it is now ${mode(now & 0o777)}`);
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * The directory `written` names as `ALLOWED_ROOT`, resolved; throws `ConfigError` when it is not an
 * absolute path (or one starting with `~/`) or does not name a directory. The one rule, for the
 * daemon's start and for `pardner setup`.
 */
export function allowedRootOf(written: string): string {
  const expanded = expandUser(written);
  // A relative path would read from the working directory: the terminal's folder at Checkpoint 2,
  // `/` under launchd.
  if (!isAbsolute(expanded)) {
    throw new ConfigError(
      `ALLOWED_ROOT must be an absolute path, or one starting with ~/; it is "${written}"`,
    );
  }
  const root = resolvePath(expanded);
  if (!isDirectory(root)) {
    throw new ConfigError(`ALLOWED_ROOT is not a directory: ${root}`);
  }
  return root;
}

/** The values of `names` that `values` holds, readable by lookup and shown by nothing. */
function hiddenVariables(
  names: readonly string[],
  values: Readonly<Record<string, string>>,
): Variables {
  const hidden: Record<string, string> = Object.create(null);
  for (const name of names) {
    const value = values[name];
    if (Object.hasOwn(values, name) && value !== undefined) {
      Object.defineProperty(hidden, name, { value, enumerable: false });
    }
  }
  return hidden;
}

/** The module `variable` selects (its default when the file does not set it), or a `ConfigError`. */
function selected(
  variable: string,
  chosen: string | undefined,
  fallback: string,
  held: Readonly<Record<string, ModuleVariables>>,
): readonly [name: string, module: ModuleVariables] {
  const name = chosen ?? fallback;
  const module = Object.hasOwn(held, name) ? held[name] : undefined;
  if (module === undefined) {
    throw new ConfigError(
      `${variable} is "${name}", which this daemon does not hold; the valid names are: ` +
        Object.keys(held).sort().join(", "),
    );
  }
  return [name, module];
}

/**
 * Read and validate `.env` for the modules it selects; throws ConfigError, never touches
 * `process.env`. The values a module's own checks refuse (the shape of a token) are its to
 * judge when it is built.
 */
export function loadConfig(modules: Modules, configDir: string, env: Env = process.env): Config {
  const envPath = join(configDir, ".env");
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(envPath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw new ConfigError(
        `${envPath} does not exist; see ${setupGuide(SETUP_SECTIONS.configuration)}`,
      );
    }
    throw error;
  }
  if (!st.isFile()) {
    throw new ConfigError(`${envPath} must be a regular file, not a link`);
  }
  // Ownership and mode are POSIX facts; the daemon is supported on macOS only.
  if (process.platform !== "win32") {
    if (st.uid !== process.getuid?.()) {
      throw new ConfigError(`${envPath} must belong to the user running pardner`);
    }
    // The tokens drive a shell on this machine: nobody but the owner may read them.
    if (st.mode & 0o077) {
      throw new ConfigError(
        `${envPath} is readable by others; run: chmod 600 ${shellPath(envPath)}`,
      );
    }
  }

  const values: Record<string, string> = {};
  // A byte order mark would become part of the first variable's name.
  const text = readFileSync(envPath, "utf8").replace(/^\ufeff/, "");
  for (const [key, raw] of Object.entries(expandEnv(text, env))) {
    const value = raw === undefined ? "" : strip(raw);
    if (value) values[key] = value;
  }
  const [agent, agentModule] = selected(
    AGENT_VARIABLE,
    values[AGENT_VARIABLE],
    modules.defaults.agent,
    modules.agents,
  );
  const chatModule = modules.chat;
  // The chat's, then the agent's, then the core's own.
  const missing = [...chatModule.required, ...agentModule.required, ...REQUIRED].filter(
    (key) => !Object.hasOwn(values, key),
  );
  if (missing.length > 0) {
    throw new ConfigError(`missing in ${envPath}: ${missing.join(", ")}`);
  }
  const root = allowedRootOf(values.ALLOWED_ROOT as string);
  const shellCommands = shellSwitch(values.PARDNER_SHELL, parseEnv(text)[SHELL_VARIABLE]);
  return Object.defineProperties(
    { agent, allowedRoot: root, configDir, shellCommands },
    {
      agentVariables: {
        value: hiddenVariables([...agentModule.required, ...agentModule.optional], values),
        enumerable: false,
      },
      chatVariables: {
        value: hiddenVariables([...chatModule.required, ...chatModule.optional], values),
        enumerable: false,
      },
    },
  ) as Config;
}
