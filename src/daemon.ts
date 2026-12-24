/**
 * The daemon and the command's wiring: `start` runs the daemon (normally from the LaunchAgent in
 * docs/setup.md), or answers one of the arguments of `cli.ts` and ends. The one module that may
 * import all three layers. `main.ts` loads it once the Node is known to be new enough.
 *
 * How the process behaves under Node:
 *
 * - Signals. `SIGTERM` and `SIGINT` are caught with `process.on`, from the start of `run` up to
 *   the end of the shutdown. Node's signal watchers do not keep the event loop alive, and a
 *   listener removed at the end puts the default disposition back.
 * - What keeps the process running. A pending promise holds nothing. While the daemon waits for
 *   a signal, the chat's connection and the cleanup's timer are what the libraries and the
 *   clock happen to keep alive, so `run` holds one timer of its own until the shutdown ends. On
 *   a stop it clears that timer and closes everything else it made (the cleanup's sleep and the
 *   drain's limit are aborted, never left to run out).
 * - Errors nobody handles. A rejected promise or a thrown exception that nobody handles would
 *   end a Node process at once, without the shutdown below, with open replies and a Claude Code
 *   process per session. `installProcessHandlers` logs each by its name (the message and the
 *   stack can quote a request). After a rejected promise nobody handled the daemon goes on: it
 *   is a piece of work that failed with nobody waiting for it, and with a listener set Node
 *   leaves the process running (`--unhandled-rejections`, default `throw`).
 *   An uncaught exception stops the daemon as a SIGINT would (the shutdown without a drain:
 *   sessions closed, lock released) and ends the process with status 1, so that launchd starts
 *   a clean daemon and the crash repair runs: Node's documentation of the event says it is not
 *   safe to resume normal operation after it (read 2026-10-10, v22).
 * - The update. `run` gives the core a way to update the daemon from the chat:
 *   `updatesHost` over the machine (`RunOptions.machine`: npm, the service manager, the entry
 *   file), a check for a newer version at start and every 6 hours (`checkEvery`, stopped by the
 *   same signal as the cleanup), and the stop the click asks for (`StopSignals.request`, which
 *   the service answers by starting the new copy). Both ask npm through a signal that sends it
 *   SIGTERM (`RunAsync`). The shutdown ends a check at its start, so that a hung `npm view` does
 *   not hold it. An install under way is work the drain waits for; a stop with no drain
 *   (SIGINT, a failure), or a drain that was cut short, sends npm SIGTERM, which makes it finish
 *   its step and put the old folder back (measured 2026-10-17, npm 11.17.0), and the shutdown
 *   goes on once npm has ended (`endInstall`: it reports progress while it waits, and gives up
 *   after `ROLLBACK_LIMIT_SECONDS`). A SIGKILL of npm would leave a half copy for every instance.
 * - The end of the process. `main` ends it with the code `run` gave as soon as `run` returns.
 *   Node would otherwise stay alive for as long as anything holds its event loop, and a
 *   connection the chat's library leaves open after a stop does. In that time the lock is
 *   already free, and launchd, which sees a live job, starts nothing.
 *   A shutdown that completes no step for `SHUTDOWN_LIMIT_SECONDS` ends the process with 1 on
 *   a timer that does not keep it alive (`deferred`): a shutdown stuck on a connection, or on a
 *   start of the agent that never answers (one a word of the daemon made, `/status` or the
 *   setup of a thread, or one the session's own worker gave up: `ThreadSession.close` waits for
 *   both), would leave the daemon deaf, still
 *   holding the single-instance lock, with nobody to Ctrl-C it. For a stop that a signal asked
 *   for, the limit starts once the drain is over (the drain's own wait is
 *   `DRAIN_LIMIT_SECONDS`, never shortened) and runs from the last step that completed: each
 *   step of the shutdown, and each session `SessionManager.closeAll` has closed, reports through
 *   `RunOptions.shutdownProgress`, since a shutdown with many replies to end takes longer than
 *   the limit and is not stuck. For a stop that a failure asked for, one deadline runs from the
 *   failure and no step moves it, but the wait for the click of an update to end (npm's rollback
 *   of an install is what it is for): while it lasts the deadline is `ROLLBACK_LIMIT_SECONDS`
 *   plus the limit, and the rest of the stop gets the limit from its end
 *   (`RunOptions.waitingForInstall`). A failure during a signal's shutdown replaces the deadline
 *   of progress with that one. What an end by the limit leaves is ended by the next start's
 *   repair: the replies still open, the status of the threads. The note that lists the prompts
 *   that were not sent lives in memory only and is not written.
 */
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { AgentConfigError, type AgentEntry } from "./agent/seam.ts";
import type { ChatProvider } from "./chat/seam.ts";
import { answerCommand, answerSetup, parseArguments } from "./cli.ts";
import { type Clock, monotonicClock, systemClock } from "./clock.ts";
import { botStateSource } from "./core/bot-state.ts";
import { CLEAN_EVERY_SECONDS, Cleanups, clean } from "./core/cleanup.ts";
import { ConfigError, loadConfig, privateConfigDir } from "./core/config.ts";
import { buildFlows } from "./core/flows/flows.ts";
import { rewriteRestartNotice } from "./core/flows/notices.ts";
import { repair } from "./core/flows/repair.ts";
import { FolderWatch } from "./core/folder-watch.ts";
import { Holds } from "./core/hold.ts";
import {
  configDirOf,
  DEFAULT_INSTANCE,
  INSTANCE_VARIABLE,
  type Instance,
  scratchDirOf,
} from "./core/instance.ts";
import {
  AlreadyRunning,
  chatIdentityLocks,
  type InstanceLock,
  singleInstance,
} from "./core/lock.ts";
import { LoginState } from "./core/login-state.ts";
import { ModelWatch } from "./core/model-watch.ts";
import type { ChatContext, CorePort } from "./core/port.ts";
import { Approvals } from "./core/requests.ts";
import { trustedBy } from "./core/sessions/directory.ts";
import { SessionManager } from "./core/sessions/manager.ts";
import { publishTitles } from "./core/sessions/title.ts";
import { StateError, type StateModules, StateStore } from "./core/state.ts";
import { namesOf } from "./core/texts.ts";
import { UsageCache } from "./core/turn-end.ts";
import { checkEvery, UPDATE_CHECK_SECONDS, UPDATE_RETRY_SECONDS, Updates } from "./core/updates.ts";
import { getLogger } from "./log.ts";
import { REGISTRY, type Registry } from "./registry.ts";
import { realMachine, type UpdateMachine, updatesHost } from "./updates-host.ts";
import { errorName } from "./values.ts";
import { installedBuild, installedVersion } from "./version.ts";

export const logger = getLogger("pardner.main");

// How long a stop waits for running turns before it ends them itself. It holds after
// `launchctl kill TERM`, which only sends the signal; a stop launchd makes itself (`bootout`,
// `kickstart -k`) kills the process after ExitTimeOut, which launchd caps at 60 seconds.
export const DRAIN_LIMIT_SECONDS = 1740;

// How long a shutdown may go without completing a step before `main` ends the process with 1: one
// that hangs on a connection, a child or a start of the agent leaves the daemon deaf, with nobody
// to Ctrl-C it. For a failure's stop it is the whole stop, from the failure.
export const SHUTDOWN_LIMIT_SECONDS = 30;

// How long a stop waits for npm to put the old folder back after it was sent SIGTERM (measured
// 2026-10-17, npm 11.17.0: it finishes the step it is in, a few seconds). Past it the stop goes on
// and npm ends on its own.
export const ROLLBACK_LIMIT_SECONDS = 120;

/** `action` after `seconds`, on a timer that does not keep the process alive. */
export function deferred(seconds: number, action: () => void): NodeJS.Timeout {
  return setTimeout(action, seconds * 1000).unref();
}

/** The two signals a stop is asked with. */
export type Stop = "SIGTERM" | "SIGINT";

/** Where the signals come from: the process, or an emitter in a test. */
export interface SignalSource {
  on(signal: Stop, listener: () => void): unknown;
  off(signal: Stop, listener: () => void): unknown;
}

/** The two events of the process that `installProcessHandlers` listens to. */
export interface ProcessEvents {
  on(event: "unhandledRejection", listener: (reason: unknown) => void): unknown;
  on(event: "uncaughtException", listener: (error: Error) => void): unknown;
}

/** Every outside thing `run` uses, with the real one as the default. */
export interface RunOptions {
  /** The default instance. A named one has folders of its own (`core/instance.ts`). */
  readonly instance?: Instance;
  /** `configDirOf(instance, homedir())`: `~/.config/pardner` for the default instance. */
  readonly configDir?: string;
  /** `scratchDirOf(instance, tmpdir())`: the folder handed to the chat for the files it saves. */
  readonly scratchDir?: string;
  /**
   * `homedir()`: the owner's home, under which the lock of the chat's identity lives
   * (`.config/pardner_identities`), shared by every instance.
   */
  readonly home?: string;
  /**
   * `process.env`: the environment the daemon writes the instance's name into
   * (`PARDNER_INSTANCE`, removed for the default instance). Sessions build their own from
   * `process.env`, so with the default a `pardner` command a session runs is about the instance
   * that session belongs to; a test passes a detached object and leaves the runner's alone.
   */
  readonly environment?: NodeJS.ProcessEnv;
  /**
   * The agents the configuration may select and the one chat: `REGISTRY`. What a test replaces of a
   * module is an option of that module's entry (`relayChat({ ... })`), never of `run`.
   */
  readonly registry?: Registry;
  /**
   * Aborts when the process met what it cannot go on from (see the header): the daemon stops as
   * a SIGINT does, and `run` answers 1.
   */
  readonly failure?: AbortSignal;
  /**
   * Called when the shutdown begins (after the drain of a signal's stop, if it had one) and each
   * time a step of it completes: a step of the shutdown, a session closed.
   */
  readonly shutdownProgress?: () => void;
  /**
   * Called with true when the shutdown starts to wait for the click of an update to end (npm
   * putting an install back, or any other call the click is at), and with false once it stops
   * waiting (the click ended, or `ROLLBACK_LIMIT_SECONDS` passed).
   */
  readonly waitingForInstall?: (waiting: boolean) => void;
  /** Every wait of the daemon; the system clock for wall time and the monotonic one for pauses. */
  readonly clock?: Clock;
  /** `process`. */
  readonly signals?: SignalSource;
  /**
   * `realMachine()`: what the update of the daemon from the chat asks of the machine (npm, the
   * service manager, the entry file). A test replaces it, so that no npm runs and no service is
   * signalled.
   */
  readonly machine?: UpdateMachine;
  /** `new StateStore(path, { modules })`. */
  readonly openState?: (path: string, modules: StateModules) => StateStore;
}

export interface MainOptions extends RunOptions {
  /** `process.exit`. */
  readonly exit?: (code: number) => void;
  /** `process`. */
  readonly process?: ProcessEvents;
  /**
   * Runs an action after the seconds given, on a timer that does not keep the process alive.
   * Returns what cancels it.
   */
  readonly later?: (seconds: number, action: () => void) => () => void;
}

/**
 * The scheduled cleanup of `state.json`: a pass every `seconds`, none once a stop has begun (the
 * sessions are closing, and the next start cleans anyway). Ends when `signal` aborts; a pass in
 * flight is finished first, since a call to the chat cannot be cut short, though it asks about no
 * further thread once the stop has begun (`CleanOptions.stopping`).
 */
export async function cleanEvery(options: {
  readonly seconds: number;
  readonly clean: () => Promise<void>;
  readonly sessions: { readonly draining: boolean };
  readonly clock: Clock;
  readonly signal: AbortSignal;
}): Promise<void> {
  for (;;) {
    try {
      await options.clock.sleep(options.seconds, options.signal);
    } catch {
      return; // the stop: the only thing that ends a sleep
    }
    if (options.sessions.draining) return;
    await options.clean();
  }
}

/**
 * The signals of a stop. The first one starts it: `SIGTERM` lets running turns finish
 * (`drain`), `SIGINT` does not, since a Ctrl-C in a terminal reaches the Claude Code processes
 * too, which share the daemon's process group. A signal that arrives while the drain runs ends
 * the wait, and a second one that arrives before the drain starts (during a long repair, say)
 * ends it as it starts.
 */
export class StopSignals {
  readonly received: Stop[] = [];
  /** Whether the stop was asked for by a failure, not by a signal (`fail`). */
  failed = false;
  /** Settles on the first signal. */
  readonly requested: Promise<void>;
  readonly #source: SignalSource;
  readonly #listeners: Array<readonly [Stop, () => void]> = [];
  #requested: () => void = () => {};
  #draining: AbortController | null = null;

  constructor(source: SignalSource) {
    this.#source = source;
    this.requested = new Promise((resolve) => {
      this.#requested = resolve;
    });
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      const listener = () => this.#stop(signal);
      this.#listeners.push([signal, listener]);
      source.on(signal, listener);
    }
  }

  #stop(signal: Stop): void {
    this.received.push(signal);
    this.#requested();
    this.#draining?.abort();
  }

  /**
   * Asks for the stop a `SIGTERM` asks for (counted as one, so running turns finish first), from
   * inside the process: the update, once the new copy is installed. Nothing happens once a stop
   * was asked, so it never cuts a drain short the way a signal does.
   */
  request(): void {
    if (this.received.length === 0) this.#stop("SIGTERM");
  }

  /**
   * `Restart now` (#632): asks the stop as `request` does and ends its wait at once, as a second
   * signal does, so that what it cuts is resumed at the next start.
   */
  restartNow(): void {
    this.request();
    this.#stop("SIGTERM");
  }

  /**
   * Asks for a stop the process cannot go without (an uncaught exception, a connection that is
   * gone for good): counted as a SIGINT, so no drain starts and one under way is cut short.
   */
  fail(): void {
    this.failed = true;
    this.received.push("SIGINT");
    this.#requested();
    this.#draining?.abort();
  }

  /**
   * Runs `drain` until it ends, `limitSeconds` pass, or another signal arrives, the last two
   * through the signal `drain` is given; at once when a second signal came before it started.
   * Leaves no timer behind.
   */
  async drain(
    drain: (cutShort: AbortSignal) => Promise<void>,
    clock: Clock,
    limitSeconds: number,
  ): Promise<void> {
    const cut = new AbortController();
    this.#draining = cut;
    if (this.received.length > 1) cut.abort();
    const limit = clock.sleep(limitSeconds, cut.signal).then(
      () => cut.abort(),
      () => undefined, // ended by the drain
    );
    try {
      await drain(cut.signal);
    } finally {
      cut.abort();
      this.#draining = null;
      await limit;
    }
  }

  /** Stops listening: the default disposition of the signals returns. */
  dispose(): void {
    for (const [signal, listener] of this.#listeners.splice(0)) this.#source.off(signal, listener);
  }
}

/** How long a stop waits, in all, for the lines on a plan mode that ends with it to reach the chat. */
const PLAN_LOST_WAIT_SECONDS = 5;

/**
 * Tells each thread whose plan mode ends with this process, and waits for the chat to take the
 * lines: what a session posts from its close comes after the chat stopped, and reaches the owner
 * only at the next start.
 */
async function tellPlanLosses(
  sessions: SessionManager,
  chat: ChatProvider,
  clock: Clock,
): Promise<void> {
  const over = new AbortController();
  const late = clock.sleep(PLAN_LOST_WAIT_SECONDS, over.signal).then(
    () => over.abort(),
    () => {}, // the lines were taken first
  );
  const told = async () => {
    if (await sessions.tellPlanLosses()) await chat.flushed?.(over.signal);
  };
  try {
    await Promise.race([told(), late]);
  } finally {
    over.abort();
  }
}

/**
 * Runs one step of the shutdown, then reports it done; a step that fails is logged by its name,
 * never skips the rest.
 */
async function step(name: string, work: () => unknown, done: () => void): Promise<void> {
  try {
    await work();
  } catch (error) {
    logger.error(`shutdown: could not ${name}: ${errorName(error)}`);
  }
  done();
}

/**
 * Ends the install of a click: npm under way gets SIGTERM, and this returns once the click has
 * ended, or after `ROLLBACK_LIMIT_SECONDS`. It reports progress every second it waits, since a
 * rollback of a few seconds is work and not a shutdown stuck on a step (`SHUTDOWN_LIMIT_SECONDS`).
 */
export async function endInstall(
  updates: Updates,
  clock: Clock,
  progress: () => void,
  waiting: (waiting: boolean) => void = () => {},
): Promise<void> {
  if (!updates.working) {
    await updates.cancelInstall();
    return;
  }
  const over = new AbortController();
  void updates.cancelInstall().then(() => over.abort());
  waiting(true);
  try {
    for (let waited = 0; waited < ROLLBACK_LIMIT_SECONDS; waited += 1) {
      try {
        await clock.sleep(1, over.signal);
      } catch {
        return; // the click ended
      }
      progress();
    }
    logger.error("the install did not end after SIGTERM: the stop goes on");
  } finally {
    waiting(false);
  }
}

/**
 * Start the daemon and return once it has stopped: 0 for a stop by a signal, 1 for one a failure
 * asked for (`RunOptions.failure`).
 */
export async function run(options: RunOptions = {}): Promise<number> {
  // Read now, not at the first use: an update replaces the copy's `package.json` while this
  // process runs on, and the version it reports is the one it started as.
  const installed = installedVersion();
  const instance = options.instance ?? DEFAULT_INSTANCE;
  const configDir = options.configDir ?? configDirOf(instance, homedir());
  const scratchDir = options.scratchDir ?? scratchDirOf(instance, tmpdir());
  const home = options.home ?? homedir();
  const environment = options.environment ?? process.env;
  if (instance.name === null) delete environment[INSTANCE_VARIABLE];
  else environment[INSTANCE_VARIABLE] = instance.name;
  // Wall time for what is dated (a reply's turn-end message, the page's hours), the monotonic clock for
  // what is paced.
  const wall = options.clock ?? systemClock;
  const steady = options.clock ?? monotonicClock;

  const registry = options.registry ?? REGISTRY;
  privateConfigDir(configDir, (line) => logger.info(line));
  const config = loadConfig(registry, configDir);
  const lock = await singleInstance(configDir);
  let identityLock: InstanceLock | null = null;
  let stop: StopSignals | null = null;
  const onFailure = (): void => stop?.fail();
  try {
    const state = (options.openState ?? ((path, modules) => new StateStore(path, { modules })))(
      join(configDir, "state.json"),
      { agent: config.agent, chat: registry.chat.name },
    );
    // `loadConfig` refused a name the registry does not hold, so the entry exists.
    const agentEntry = registry.agents[config.agent] as AgentEntry;
    const chatEntry = registry.chat;
    const backend = agentEntry.build({ variables: config.agentVariables, clock: steady });
    const limits = backend.usageLimits?.bind(backend);
    // The core exists once the sessions do, and the chat is built before them: it reads the core
    // through `context.core()` when it first needs it.
    let core: CorePort | null = null;
    const context: ChatContext = {
      variables: config.chatVariables,
      allowedRoot: config.allowedRoot,
      scratchDir,
      configDir,
      clock: wall,
      steady,
      ...(instance.name !== null && { instance: instance.name }),
      ...(backend.words.brand && { brand: backend.words.brand }),
      core: () => {
        if (core === null) throw new Error("the core is read before the daemon built it");
        return core;
      },
    };
    const chat = await chatEntry.build(context);
    // After the build, which knows what the daemon connects to in the chat, and before
    // `chat.start`, which is what connects: a second daemon on the same chat identity would be sent
    // half of its events.
    try {
      identityLock = await chatIdentityLocks(chat.identities, home);
    } catch (error) {
      // Nothing is connected yet: what the chat and the agent hold is let go of, as a stop does.
      const none = (): void => {};
      await step("stop the chat", () => chat.stop(), none);
      await step("close the chat", () => chat.close(), none);
      await step("close the agent", () => backend.close(), none);
      throw error;
    }
    const names = namesOf(backend, chat);
    const approvals = new Approvals();
    const holds = new Holds();
    // The update asks the host through the daemon's own stop: `stop` is set below, before the
    // chat connects, and a click only arrives after.
    const host = updatesHost({
      machine: options.machine ?? realMachine(),
      instance,
      home,
      installed,
      restart: () => stop?.request(),
      restartNow: () => stop?.restartNow(),
    });
    const usage =
      limits === undefined
        ? null
        : new UsageCache(limits, {
            changed: () => {
              chat.botState?.usageChanged();
              login.usageRead();
            },
          });
    const login = new LoginState(chat, () => usage);
    const sessions = new SessionManager({
      chat,
      agent: backend,
      state,
      approvals,
      holds,
      login,
      usage,
      clock: steady,
      // No agent process starts while any process of the machine replaces the copy.
      updating: () => host.updateHeld(),
    });
    // The bot's usage and each channel's state, for a chat that tells its app (paged-history design 4.8).
    chat.botState?.source(
      botStateSource({
        state,
        sessions,
        agent: backend,
        clock: steady,
        usage: () => (backend.capabilities.usageLimits ? usage : null),
      }),
    );
    // Aborted once the chat has stopped: a flow still in flight then does nothing more.
    const stopping = new AbortController();
    const updates = new Updates(host, { now: () => wall.time(), build: installedBuild() });
    const { inbound, restartQuestion } = buildFlows({
      chat,
      agent: backend,
      sessions,
      state,
      approvals,
      holds,
      names,
      allowedRoot: config.allowedRoot,
      shellCommands: config.shellCommands,
      stopped: stopping.signal,
      now: () => wall.time(),
      updates,
      ...(usage !== null && { usage }),
    });
    const isStopping = (): boolean => sessions.draining || (stop?.received.length ?? 0) > 0;
    // Every pass goes through `Cleanups`: the start's, the schedule's and the owner's Refresh never
    // overlap, and none begins once a stop has.
    const cleanups = new Cleanups(
      () =>
        clean((channel) => chat.channelState?.(channel) ?? Promise.resolve("no answer"), state, {
          threadLookup: (ref) => chat.threadState?.(ref) ?? Promise.resolve("no answer"),
          lookups: chat.capabilities.lookups,
          stopping: isStopping,
          live: () => sessions.liveThreads(),
          chat: chat.name,
          openedAt: (ref) => chat.openedAt(ref),
        }),
      isStopping,
    );
    core = { sessions, state, approvals, agent: backend, updates, cleanup: cleanups };
    // The folders a new channel may be bound to, for a chat that tells its app (design 3.8).
    const rules = chat.agentFolderRules;
    const watched = backend.capabilities.folderTrust;
    const fingerprint = watched ? backend.trustFingerprint?.bind(backend) : undefined;
    const folders =
      chat.agentFolders && rules
        ? new FolderWatch({
            root: config.allowedRoot,
            record: watched ? (backend.trustRecord?.() ?? null) : null,
            ...(fingerprint ? { fingerprint } : {}),
            trusted: trustedBy(backend),
            ...rules,
            report: (list) => chat.agentFolders?.(list, config.allowedRoot),
            clock: steady,
          })
        : null;
    // The agent's models and account, read once with no thread, so that a bot that restarted tells
    // its app its models before a session connects (bot setup design 3.1).
    const read = backend.capabilities.models ? backend.models?.bind(backend) : undefined;
    const models =
      read && chat.agentModels
        ? new ModelWatch({
            read,
            known: () => sessions.models.length > 0,
            report: (listed) => {
              sessions.modelsRead(listed.models);
              login.reported(listed);
              chat.agentModels?.(listed.models);
            },
            clock: steady,
          })
        : null;

    const cleaning = new AbortController();
    let cleaned: Promise<void> | null = null;
    let checked: Promise<void> | null = null;
    let published: Promise<void> | null = null;
    // Held until the shutdown is done (see the header).
    const keepAlive = setInterval(() => {}, 2 ** 31 - 1);
    try {
      // Installed before the repair, not after, so a SIGTERM that arrives during a long repair
      // (many threads, each call to the chat under the shared rate limiter) is caught and not left to
      // the default disposition, which ends the process at once and skips the shutdown below
      // (the single-instance lock, the chat's connection, every session). The repair still
      // runs to completion either way: the signal is only lost if nothing listens yet.
      const signals = new StopSignals(options.signals ?? process);
      stop = signals;
      // A failure that came earlier is applied now, like a signal that came during the repair.
      if (options.failure?.aborted) signals.fail();
      else options.failure?.addEventListener("abort", onFailure, { once: true });

      // `pardner service restart` and `pardner update` must not send a stop that waits a second
      // SIGTERM, which cuts the work: this id tells them that it waits (#632). The id an earlier
      // process left goes first.
      const waitsAs = (pid: number | null): void => {
        try {
          state.setWaitingPid(pid);
        } catch (error) {
          logger.warning(`could not record whether a stop waits: ${errorName(error)}`);
        }
      };
      waitsAs(null);
      // Written at the signal, not at the drain: one that comes while the daemon still starts
      // waits too, and a second one before the drain cuts it at once.
      void signals.requested.then(() => {
        if (signals.received[0] === "SIGTERM") waitsAs(process.pid);
      });

      // Repaired, then cleaned, before the connection opens: the chat (already built, and so
      // known to its workspace) works without it, and opening it is what starts delivering
      // events. A pruned thread's leftovers must be repaired first.
      await repair(chat, state);
      await cleanups.request();
      cleaned = cleanEvery({
        seconds: CLEAN_EVERY_SECONDS,
        clean: () => cleanups.request(),
        sessions,
        clock: steady,
        signal: cleaning.signal,
      });
      // The session index (the session index the chat shows the owner): written once what the last run left is
      // repaired and pruned, then again whenever state.json's sessions change.
      state.onSessionsChange = (changed) => chat.index?.refresh(changed);
      // The page also shows the update line: a check or a phase of an update redraws it.
      updates.onChange = () => chat.index?.refresh();
      chat.index?.refresh();
      // The registry is asked now and every 6 hours, never while the daemon stops.
      checked = checkEvery({
        seconds: UPDATE_CHECK_SECONDS,
        retrySeconds: UPDATE_RETRY_SECONDS,
        check: () => updates.check(),
        sessions,
        clock: steady,
        signal: cleaning.signal,
      });

      // (sync) Taken before the owner can be heard: a restart asked from now on records a notice
      // of its own, which this start does not rewrite.
      const restartNotice = state.restartNotice;
      // Before the connection: the bot's first profile of the run waits for this scan.
      folders?.start();
      models?.start();
      await chat.start(inbound);
      // The titles of threads titled before the chat held them apart, once each, beside the run.
      published = publishTitles({ agent: backend, chat, state }, cleaning.signal);
      // The message a restart asked from the chat left, now that the daemon is back.
      await rewriteRestartNotice(chat, state, restartNotice, updates.installed, wall.time());
      await signals.requested;
      // A card put before this stop asks about a restart that is under way: it goes (#632). A
      // wait can put another one, which the step before the chat stops takes away.
      void restartQuestion.withdraw();
      // launchd stops and restarts with SIGTERM: the turns already running finish first. Not on
      // SIGINT: see `StopSignals`. A second signal stops without waiting.
      if (signals.received[0] === "SIGTERM") {
        logger.info("stopping: letting running turns finish");
        // An install under way is work the drain waits for: it ends with the turns.
        await signals.drain(
          async (cutShort) => {
            await Promise.all([sessions.drain(cutShort), updates.settled(cutShort)]);
          },
          steady,
          DRAIN_LIMIT_SECONDS,
        );
        // What the stop cuts is resumed at the next start (#632), unless a SIGINT or a failure
        // ended the wait: the process was asked gone, not restarted.
        if (!signals.received.includes("SIGINT")) sessions.markCut();
      }
    } finally {
      logger.info("shutting down");
      const progress = options.shutdownProgress ?? (() => {});
      progress();
      cleaning.abort();
      // No registry question is worth waiting for now.
      updates.endChecks();
      // Past the drain (or with none: a SIGINT, a failure) an install is not waited for: npm is
      // sent SIGTERM and the stop goes on once it has put the old folder back.
      await step(
        "end the install",
        () => endInstall(updates, steady, progress, options.waitingForInstall),
        progress,
      );
      // The schedule, and a pass the owner's Refresh started: neither may ask the chat once the chat
      // has stopped or prune once the sessions have closed.
      await step(
        "stop the cleanup",
        async () => {
          await cleaned;
          await cleanups.settled();
        },
        progress,
      );
      // Before the chat stops: a title given after would not be queued.
      await step("stop publishing titles", async () => published, progress);
      await step("stop the folder watch", async () => folders?.stop(), progress);
      // Before the chat stops, so that no report reaches it after.
      await step("stop the model watch", async () => models?.stop(), progress);
      // Before the chat stops, while it still sends.
      await step(
        "tell the threads plan mode ends",
        () => tellPlanLosses(sessions, chat, steady),
        progress,
      );
      // Before the chat stops, while it still removes: an owner's card about this restart (#632).
      await step("remove the restart card", () => restartQuestion.close(), progress);
      // The connection, and the clips' waits, whose timers would keep the process alive.
      await step(
        "stop the chat",
        async () => {
          sessions.keepMarks();
          try {
            await chat.stop();
          } finally {
            stopping.abort();
          }
        },
        progress,
      );
      await step("close the sessions", () => sessions.closeAll(progress), progress);
      // After the sessions: the page shows them as this stop left them.
      await step("close the chat", () => chat.close(), progress);
      await step("close the agent", () => backend.close(), progress);
      // Last: a check in flight was ended with the stop's start and ends at once.
      if (checked !== null) await step("end the update check", () => checked, progress);
      clearInterval(keepAlive);
    }
  } finally {
    options.failure?.removeEventListener("abort", onFailure);
    try {
      await identityLock?.release();
    } finally {
      try {
        await lock.release();
      } finally {
        stop?.dispose();
      }
    }
  }
  return stop?.failed ? 1 : 0;
}

/**
 * What the process does with a rejection or an exception nobody handled: the name goes to the
 * log, and after an exception `stop` is asked for, which stops the daemon (see the header).
 */
export function installProcessHandlers(events: ProcessEvents, stop: () => void): void {
  events.on("unhandledRejection", (reason) => {
    logger.error(`unhandled rejection: ${errorName(reason)}`);
  });
  events.on("uncaughtException", (error) => {
    logger.error(`uncaught exception: ${errorName(error)}`);
    stop();
  });
}

/** The entry point: runs the daemon, then ends the process: 0 after a stop, 1 after a failure. */
export async function main(options: MainOptions = {}): Promise<void> {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const later =
    options.later ??
    ((seconds, action) => {
      const timer = deferred(seconds, action);
      return () => clearTimeout(timer);
    });
  const failure = new AbortController();
  // One deadline at a time. A failure's is fixed: armed at the failure, replacing any other, and
  // moved only by the wait for the click of an update to end (npm's rollback of an install is what
  // it is for): that wait is given its `ROLLBACK_LIMIT_SECONDS` on top, and the rest of the stop
  // `SHUTDOWN_LIMIT_SECONDS` from its end. A signal's moves at every report of progress, so that it ends only a shutdown that
  // completes no step for `SHUTDOWN_LIMIT_SECONDS`.
  let cancel: (() => void) | null = null;
  let fixed = false;
  let rollingBack = false;
  const arm = (): void => {
    cancel?.();
    const seconds =
      fixed && rollingBack
        ? ROLLBACK_LIMIT_SECONDS + SHUTDOWN_LIMIT_SECONDS
        : SHUTDOWN_LIMIT_SECONDS;
    cancel = later(seconds, () => {
      logger.error("the shutdown did not finish: ending the process");
      exit(1);
    });
  };
  installProcessHandlers(options.process ?? process, () => {
    if (failure.signal.aborted) return;
    failure.abort();
    fixed = true;
    arm();
  });
  const progress = (): void => {
    if (!fixed) arm();
  };
  const waitingForInstall = (waiting: boolean): void => {
    rollingBack = waiting;
    if (fixed) arm();
  };
  try {
    const code = await run({
      ...options,
      failure: failure.signal,
      shutdownProgress: progress,
      waitingForInstall,
    });
    // At once: a connection may outlive the stop (see the header).
    exit(code);
  } catch (error) {
    if (
      error instanceof ConfigError ||
      error instanceof AgentConfigError ||
      error instanceof StateError ||
      error instanceof AlreadyRunning
    ) {
      logger.error(error.message);
    } else {
      logger.error(`stopped by an unexpected error: ${errorName(error)}`);
    }
    exit(1);
  }
}

/**
 * What the command does with its arguments: runs the daemon when they ask for it, else prints the
 * answer of `cli.ts` (`update` asks npm, so it is awaited) and leaves its status in
 * `process.exitCode`.
 */
export async function start(): Promise<void> {
  const invocation = parseArguments(process.argv.slice(2), process.env);
  if (invocation.kind === "run") {
    void main({ instance: invocation.instance });
    return;
  }
  const output = {
    out: (text: string) => process.stdout.write(text),
    err: (text: string) => process.stderr.write(text),
  };
  // An exit code, not `process.exit`: a write to a pipe can still be pending on macOS.
  if (invocation.kind === "setup") {
    const { chat, agents, defaults } = REGISTRY;
    process.exitCode = await answerSetup(invocation, { chat, agents, defaults }, output);
    return;
  }
  process.exitCode = await answerCommand(invocation, output, REGISTRY.agents);
}
