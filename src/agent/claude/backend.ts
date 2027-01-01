/**
 * The Claude back end: what the core asks of an agent, answered over the Agent SDK and over
 * Claude Code's own records on disk. The only module a caller builds; the trust gate for a
 * session's start is the core's (`folderTrusted` is its question to ask), not this class's.
 */
import { homedir } from "node:os";
import {
  type SettingSource,
  getSessionInfo as sdkGetSessionInfo,
} from "@anthropic-ai/claude-agent-sdk";
import type { Clock } from "../../clock.ts";
import { shellQuote } from "../../text.ts";
import type {
  AgentBackend,
  AgentModels,
  AgentRecord,
  AgentWords,
  DaemonActions,
  ForeignTurns,
  ListedSession,
  ModeMoved,
  PlaceOptions,
  Report,
  ReportedSession,
  Repository,
  RequestHandler,
  SavedMessage,
  SessionHolder,
  SessionPlace,
  ShellMode,
  StartOptions,
  UsageLimits,
} from "../seam.ts";
import { agentRecord, watchAgentRecord } from "./agent-record.ts";
import { CAPABILITIES } from "./capabilities.ts";
import { chromeEnabled } from "./chrome.ts";
import { GOAL_CLEAR } from "./goals.ts";
import { type RunOutput, sessionHolders } from "./holders.ts";
import { byLastActivity, directorySessions, projectsDir } from "./listing.ts";
import { ModelProbe } from "./model-probe.ts";
import { newestFolder } from "./place.ts";
import { recordPath } from "./record.ts";
import { CommandReports, serversSettled } from "./reports.ts";
import {
  ClaudeSession,
  type QueryFunction,
  sessionEnvironment,
  THREAD_SETTINGS_SOURCES,
} from "./session.ts";
import { shellMode } from "./shell.ts";
import { type ResolveSettings, shellSettings } from "./shell-variables.ts";
import { TOOLS } from "./tools.ts";
import { type ChangedCache, changedBy, touched } from "./touched.ts";
import { Transcript } from "./transcript.ts";
import {
  trustedFingerprint,
  trustedRepository,
  untrustedRepository,
  workspaceTrusted,
} from "./trust.ts";
import { type GetSessionMessages, turnsAfter } from "./turns.ts";
import { type BareOptions, type BareStart, NO_ANSWERS, UsageProbe } from "./usage-probe.ts";

export const NAME = "Claude Code";
/** The sessions whose MCP server names are kept at most: the ones that listed them last. */
export const SERVERS_KEPT = 200;

/**
 * The shell line that continues a session in a terminal, on the same session id;
 * `environment` is what precedes `claude`.
 */
function terminalWith(environment: string): string {
  return `cd {directory} && ${environment}claude --resume {session}`;
}

/**
 * The same line for a session whose process was closed during a turn: with
 * `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` Claude Code continues "if the previous session ended
 * mid-turn" (environment variables reference, read 2026-10-27), and the terminal does so by
 * itself, running again the call that was cut (measured 2026-10-27, Claude Code 2.1.311; without
 * the variable it waits for a prompt).
 */
function continueWith(environment: string): string {
  return `cd {directory} && ${environment}CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1 claude --resume {session}`;
}

/**
 * The shell line that opens Claude Code in a folder, whose trust dialog records the folder for
 * the login `environment` names (`CLAUDE_CONFIG_DIR`): another login's record does not count.
 */
function trustWith(environment: string): string {
  return `cd {directory} && ${environment}claude`;
}

// The commands `docs/limits.md` lists as not offered, which a session of the SDK refuses with
// `/<name> isn't available in this environment.` (measured on Claude Code 2.1.292 on 2026-10-09
// and 2.1.303 on 2026-10-20; claim P23 sends each to every release). `test/docs.test.ts` holds
// the two lists to the same names (`/plan` is not among them: `/plan` is a word of the daemon's own). What follows a name is what the page says to do instead.
const SETTINGS_APPLY = "The settings you made in the terminal apply: change them there.";
const BOUND_FOLDER = "A thread works in the folder its channel was bound to.";
const NOT_OFFERED: Readonly<Record<string, string | null>> = Object.freeze({
  branch: null,
  subtask: null,
  btw: null,
  background: null,
  bg: null,
  cd: BOUND_FOLDER,
  "add-dir": BOUND_FOLDER,
  export: "Copy the reply from its thread.",
  copy: "Copy the reply from its thread.",
  permissions: SETTINGS_APPLY,
  memory: SETTINGS_APPLY,
  hooks: SETTINGS_APPLY,
  skills: SETTINGS_APPLY,
  tasks: SETTINGS_APPLY,
  sandbox: SETTINGS_APPLY,
  voice: "Send an audio clip instead.",
});

export const WORDS: AgentWords = Object.freeze({
  author: "Claude",
  command: "claude",
  examples: "`/compact`, `/model opus`",
  commandPrefix: "/",
  // `/clear` starts a new session under any of its names (aliases `/reset` and `/new`: commands
  // reference, code.claude.com/docs/en/commands, read 2026-10-02, and the list SDK 0.2.163
  // reports); `/login` and `/logout` act on the host's own login.
  newSession: ["clear", "reset", "new"],
  login: "login",
  logout: "logout",
  // The Agent SDK's branding guidelines keep "Claude Code" out of a product's or a bot's name.
  brand: ["Claude Code"],
  terminal: terminalWith(""),
  terminalContinue: continueWith(""),
  trust: trustWith(""),
  notOffered: NOT_OFFERED,
  // `cost` and `stats` are other names of `usage` (commands reference,
  // code.claude.com/docs/en/commands).
  upkeep: ["context", "usage", "cost", "stats", "compact"],
  goalClear: GOAL_CLEAR,
  model: "model",
  effort: "effort",
});

/**
 * `WORDS` for a back end whose sessions use the login in `configDir`: the line that continues a
 * session in a terminal names that folder, since a terminal reads `~/.claude` without it. The
 * folder is quoted for a shell as `{directory}` is; a brace in it is kept out of reach of the
 * template's fields, `'"{"'` being the same word to a shell.
 */
function wordsFor(configDir: string | undefined): AgentWords {
  if (configDir === undefined) return WORDS;
  const quoted = shellQuote(configDir);
  // In the `$'...'` form (a folder with a line break) `'"{"'` would end the string; `\x7b` is the brace there.
  const folder = quoted.startsWith("$'")
    ? quoted.replaceAll("{", "\\x7b")
    : quoted.replaceAll("{", `'"{"'`);
  const environment = `CLAUDE_CONFIG_DIR=${folder} `;
  return Object.freeze({
    ...WORDS,
    terminal: terminalWith(environment),
    terminalContinue: continueWith(environment),
    trust: trustWith(environment),
  });
}

export interface ClaudeBackendOptions {
  /** The SDK's `query`; a test passes a fake. */
  readonly query?: QueryFunction;
  /** The owner's home, where Claude Code keeps its record of trust and of Chrome. */
  readonly home?: string;
  /**
   * The folder of a login with its own (`CLAUDE_CONFIG_DIR`), absolute: the records and the
   * transcripts are read there. Absent, the daemon's environment's, else the owner's home. The
   * SDK's listing reads the environment alone, so a caller that gives a folder here has it there
   * too (the module writes it).
   */
  readonly configDir?: string;
  /**
   * Where sessions' transcripts are, when not under `home` or `configDir`: the probe's records of
   * trust are in a home of its own, and its sessions write under the owner's.
   */
  readonly projects?: string;
  /** How the probes get their session: the back end's bare one, unless a test gives another. */
  readonly bareStart?: BareStart;
  /** Every wait of the usage probe; the system clock when absent. */
  readonly clock?: Clock;
  /** The owner's own variables for Claude Code, which a thread's session is started with. */
  readonly variables?: Readonly<Record<string, string>>;
  /** Runs `claude agents --json` and `ps` for `sessionHolders`; a test passes a fake. */
  readonly runOutput?: RunOutput;
  /** The SDK's `getSessionMessages`; a test passes a fake. */
  readonly getSessionMessages?: GetSessionMessages;
  /** The SDK's `getSessionInfo`, which `sessionTitle` and `sessionPlace` read; a test passes a fake. */
  readonly getSessionInfo?: typeof sdkGetSessionInfo;
  /** The SDK's `resolveSettings`, which reads the shell variables' file; a test passes a fake. */
  readonly resolveSettings?: ResolveSettings;
}

/**
 * `StartOptions` and the settings layers to read, which only a probe sets: a thread's session
 * reads all three, so the owner's own settings apply (`THREAD_SETTINGS_SOURCES`).
 */
export interface ClaudeStartOptions extends StartOptions {
  readonly settingsSources?: readonly SettingSource[];
}

export class ClaudeBackend implements AgentBackend {
  readonly name = NAME;
  readonly words: AgentWords;
  readonly tools = TOOLS;
  readonly capabilities = CAPABILITIES;
  readonly #query: QueryFunction | undefined;
  readonly #home: string;
  readonly #variables: Readonly<Record<string, string>>;
  readonly #configDir: string | undefined;
  readonly #projects: string;
  readonly #changed: ChangedCache = new Map();
  // The MCP servers of each session started here, by session id, for a subagent's calls read
  // from its record. In memory: after a restart, from the session's next `init`.
  readonly #servers = new Map<string, readonly string[]>();
  readonly #probe: UsageProbe;
  readonly #modelProbe: ModelProbe;
  readonly #reports: CommandReports;
  readonly reports: ReadonlyMap<string, Report>;
  readonly #runOutput: RunOutput | undefined;
  readonly #getSessionMessages: GetSessionMessages | undefined;
  readonly #getSessionInfo: typeof sdkGetSessionInfo;
  readonly #resolveSettings: ResolveSettings | undefined;
  readonly shell: ShellMode;

  constructor(options: ClaudeBackendOptions = {}) {
    this.#query = options.query;
    this.#home = options.home ?? homedir();
    this.#variables = options.variables ?? {};
    // An empty variable is no folder, as Claude Code reads it.
    this.#configDir = options.configDir ?? (process.env.CLAUDE_CONFIG_DIR || undefined);
    this.#projects = options.projects ?? projectsDir(this.#configDir, this.#home);
    this.words = wordsFor(this.#configDir);
    this.shell = shellMode(this.#variables);
    this.#runOutput = options.runOutput;
    this.#getSessionMessages = options.getSessionMessages;
    this.#getSessionInfo = options.getSessionInfo ?? sdkGetSessionInfo;
    this.#resolveSettings = options.resolveSettings;
    const bare =
      options.bareStart ??
      ((folder, requests, bareOptions) => this.#openBare(folder, requests, bareOptions));
    this.#probe = new UsageProbe(this.#home, bare, { clock: options.clock });
    this.#modelProbe = new ModelProbe(this.#home, bare, { clock: options.clock });
    this.#reports = new CommandReports(options.clock);
    const usage: Report = {
      about: "account",
      read: (signal) =>
        this.#reports.read("usage", () => bare(this.#home, NO_ANSWERS), undefined, signal),
    };
    this.reports = new Map<string, Report>([
      ["usage", usage],
      // `/usage` under its other names (commands reference, read 2027-01-01).
      ["cost", usage],
      ["stats", usage],
      [
        "context",
        {
          about: "session",
          read: (about, signal) =>
            this.#reports.read("context", () => this.#copyOf(about), serversSettled, signal),
        },
      ],
    ]);
  }

  /**
   * A copy of a thread's session, as that session starts, with its hooks off and nothing of the
   * session's left to run: it keeps nothing and the session gets nothing.
   */
  async #copyOf({ folder, session, model }: ReportedSession): Promise<ClaudeSession> {
    return new ClaudeSession(
      {
        folder,
        resume: session,
        fork: true,
        settingsSources: THREAD_SETTINGS_SOURCES,
        disableHooks: true,
        model,
        effort: null,
        chrome: await chromeEnabled(this.#home, this.#configDir),
        variables: this.#variables,
      },
      NO_ANSWERS,
      this.#query,
    );
  }

  /**
   * Starts Claude Code and returns once it answered. Rejects with `ResumeRefused` when it
   * refuses to resume `options.resume`, and with the failure itself when it cannot start.
   * Whether the owner trusted the folder is the caller's to check first (`folderTrusted`).
   */
  async start(
    options: ClaudeStartOptions,
    requests: RequestHandler,
    actions?: DaemonActions,
    moved?: ModeMoved,
  ): Promise<ClaudeSession> {
    // Read at every start, so a change in `/chrome` holds from a session's next start.
    const chrome = await chromeEnabled(this.#home, this.#configDir);
    const marked =
      options.shellVariables === undefined
        ? null
        : await shellSettings(
            options.folder,
            options.settingsSources ?? THREAD_SETTINGS_SOURCES,
            options.shellVariables,
            sessionEnvironment(this.#variables),
            this.#resolveSettings,
          );
    // Before the process starts: what the transcript holds by then was not written by it.
    const transcript = await Transcript.open(this.#projects, options.folder, options.resume);
    const session = new ClaudeSession(
      {
        ...options,
        transcript,
        settingsSources: options.settingsSources ?? THREAD_SETTINGS_SOURCES,
        chrome,
        variables: this.#variables,
        ...(marked !== null && { shellSettings: marked }),
        ...(actions !== undefined && { actions }),
        ...(moved !== undefined && { moved }),
        serversListed: (id, servers) => this.#keepServers(id, servers),
      },
      requests,
      this.#query,
    );
    await session.ready();
    return session;
  }

  /**
   * Starts a session for the daemon's own use, a probe's: the folder and no setting source unless
   * `options` names some, without the permission to bypass and without the Chrome flag, which
   * only a thread's session is given. Fails as `start` does.
   */
  async startBare(
    folder: string,
    requests: RequestHandler,
    options: BareOptions = {},
  ): Promise<ClaudeSession> {
    const session = this.#openBare(folder, requests, options);
    await session.ready();
    return session;
  }

  /** `startBare`'s session, without waiting for the answer to its start. */
  #openBare(folder: string, requests: RequestHandler, options: BareOptions = {}): ClaudeSession {
    return new ClaudeSession(
      {
        folder,
        resume: null,
        settingsSources: options.settingsSources ?? [],
        ...(options.disableHooks === true && { disableHooks: true }),
        ...(options.strictMcp === true && { strictMcp: true }),
        model: null,
        effort: null,
        chrome: false,
        bare: true,
      },
      requests,
      this.#query,
    );
  }

  /** The sessions of `folder` alone, newest first by their files' times. */
  listSessions(folder: string): Promise<readonly ListedSession[]> {
    return directorySessions(folder);
  }

  /**
   * `sessions` of `folder` by their last message, newest first, as the terminal's picker shows
   * them. Dating reads files, so a caller that shows only some of a folder's sessions passes
   * those alone.
   */
  datedSessions(folder: string, sessions: readonly ListedSession[]): Promise<ListedSession[]> {
    return byLastActivity(folder, sessions, { projects: this.#projects });
  }

  folderTrusted(folder: string): Promise<boolean> {
    return workspaceTrusted(folder, this.#home, this.#configDir);
  }

  trustRecord(): string {
    return recordPath(this.#home, this.#configDir);
  }

  trustFingerprint(): Promise<string> {
    return trustedFingerprint(this.#home, this.#configDir);
  }

  trustedRepository(folder: string): Promise<Repository | null> {
    return trustedRepository(folder, this.#home, this.#configDir);
  }

  untrustedRepository(folder: string): Promise<Repository | null> {
    return untrustedRepository(folder, this.#home, this.#configDir);
  }

  /** The limits the account has now: the SDK's structured call, `/usage` as its fallback, read by a session of the back end's own. */
  usageLimits(): Promise<UsageLimits> {
    return this.#probe.read();
  }

  /** The models and the account the login lists now, read by a session of the back end's own. */
  models(): Promise<AgentModels> {
    return this.#modelProbe.read();
  }

  /**
   * The title Claude Code shows for a session of `folder`: `customTitle`, which holds the one
   * Claude Code generated and the owner's `/rename` alike (the declaration says "/rename only";
   * measured on 2026-10-20, SDK 0.3.302, CLI 2.1.302: a generated title is there at the `result`
   * of the turn that wrote it, usually the first, sometimes the third or later). `summary` is not
   * read: it falls back to the first prompt while there is no title. Reads the session's file
   * through `getSessionInfo` alone, since it runs after every turn and, until it answers a title,
   * after each message. The title can be there long before the turn ends (measured on 2026-12-19,
   * CLI 2.1.352, Haiku: 1.5 s after the prompt of a 43 s turn, 3 of 3).
   */
  async sessionTitle(folder: string, session: string): Promise<string | null> {
    const info = await this.#getSessionInfo(session, { dir: folder });
    return info?.customTitle?.trim() || null;
  }

  /**
   * The processes that hold `session` open, from Claude Code's list of active sessions, read
   * for this back end's login: the terminal's `claude` on the host, which the service's `PATH`
   * finds, with `CLAUDE_CONFIG_DIR` when the login has a folder of its own.
   */
  sessionHolders(session: string): Promise<SessionHolder[] | null> {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (this.#configDir !== undefined) env.CLAUDE_CONFIG_DIR = this.#configDir;
    return sessionHolders(session, {
      command: WORDS.command,
      env,
      self: process.pid,
      ...(this.#runOutput !== undefined && { run: this.#runOutput }),
    });
  }

  /** What another process wrote to a session of `folder` after `after` (`turns.turnsAfter`). */
  turnsAfter(folder: string, session: string, after: SavedMessage): Promise<ForeignTurns> {
    return turnsAfter(folder, session, after, {
      projects: this.#projects,
      ...(this.#getSessionMessages !== undefined && {
        getSessionMessages: this.#getSessionMessages,
      }),
    });
  }

  /** `touched.touched`. */
  touched(folder: string, session: string, path: string): Promise<boolean> {
    return touched(this.#projects, TOOLS.files, folder, session, path);
  }

  /** `touched.changedBy`. */
  changedBy(folder: string, session: string): Promise<ReadonlySet<string> | null> {
    return changedBy(this.#projects, TOOLS.writes, folder, session, this.#changed);
  }

  #keepServers(session: string, servers: readonly string[]): void {
    this.#servers.delete(session); // the latest listing is the newest entry
    this.#servers.set(session, servers);
    for (const known of this.#servers.keys()) {
      if (this.#servers.size <= SERVERS_KEPT) break;
      this.#servers.delete(known);
    }
  }

  /** `agent-record.agentRecord`. */
  agentRecord(folder: string, run: string): Promise<AgentRecord | null> {
    return agentRecord(this.#projects, folder, run, this.#servers);
  }

  /** `agent-record.watchAgentRecord`. */
  watchAgentRecord(folder: string, run: string, changed: () => void): Promise<(() => void) | null> {
    return watchAgentRecord(this.#projects, folder, run, changed);
  }

  /**
   * Where the session works now (`place.newestFolder`) and when it began: `createdAt` of
   * `getSessionInfo`, "creation time in integer milliseconds since epoch, extracted from the first
   * entry's timestamp" (`sdk.d.ts`, SDK 0.3.334; the transcript's first record carries no
   * `timestamp` of its own: 0 of the 20 newest on the owner's machine, 2026-12-03). A start the SDK
   * rejects is `startRead: false`, not the null of a session with no start.
   */
  async sessionPlace(
    folder: string,
    session: string,
    options?: PlaceOptions,
  ): Promise<SessionPlace> {
    let startRead = true;
    const [where, info] = await Promise.all([
      newestFolder(this.#projects, folder, session),
      // A start the SDK cannot read must not drop the folder found: it is null, and `startRead` says it was not told.
      options?.startedAt === false
        ? undefined
        : this.#getSessionInfo(session, { dir: folder }).catch(() => {
            startRead = false;
            return undefined;
          }),
    ]);
    const created = info?.createdAt;
    return {
      folder: where,
      startedAt: typeof created === "number" && Number.isSafeInteger(created) ? created : null,
      ...(startRead ? {} : { startRead: false as const }),
    };
  }

  /** Stops the probes and the reports: their sessions are closed and no read starts another. */
  async close(): Promise<void> {
    await Promise.all([this.#probe.stop(), this.#modelProbe.stop(), this.#reports.stop()]);
  }
}
