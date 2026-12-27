/**
 * The live sessions, one per open thread, and what spans them: `/bind`, `/resume`, a thread's
 * release for its delete, and the drain of a stop. How its waits are made is the header of
 * `session.ts`.
 */

import type { ListedSession, ModelInfo, Repository, SavedMessage } from "../../agent/seam.ts";
import type { ThreadChat, ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { bindableFolders } from "../folders.ts";
import type { Choice } from "../setup.ts";
import { Suggestions } from "../suggestions.ts";
import * as texts from "../texts.ts";
import { ThreadMarks } from "../work/marks.ts";
import { WorkRecorder } from "../work/recorder.ts";
import type { AgentRuns } from "./agent-runs.ts";
import { DRAIN_POLL_SECONDS } from "./constants.ts";
import type { SessionDeps } from "./deps.ts";
import { checkDirectory, repositoryBy, trustedBy } from "./directory.ts";
import { DirectoryUnavailable, SessionClosed } from "./errors.ts";
import { logger } from "./place.ts";
import type { RestartHeld } from "./restart-marks.ts";
import type { RewindMemory } from "./rewind-memory.ts";
import { ThreadSession } from "./session.ts";
import { Cancelled, type Event } from "./tasks.ts";

function keyOf(channelId: string, threadId: string): string {
  return `${channelId}\n${threadId}`;
}

/** What `/rewind` remembers of a thread whose session object is gone, and the thread it is for. */
interface Kept {
  readonly ref: ThreadRef;
  readonly memory: RewindMemory;
}

export class SessionManager {
  private readonly deps: SessionDeps;
  private readonly names: texts.Names;
  private readonly sessions = new Map<string, ThreadSession>();
  private readonly restartsHeld = new Map<string, RestartHeld>();
  /** Set by `markCut`: the stop under way resumes what it cuts. */
  private cutResumes = false;
  readonly suggestions = new Suggestions();
  /** The newest model list any session of this run connected with; empty until one did (`/model` at the top of a channel checks against it). */
  models: readonly ModelInfo[] = [];
  // The goal of a thread whose session object closed and left: the agent keeps a goal across a
  // close and the resume that follows, and says nothing of it until its next check, so the
  // object built next is handed it.
  private readonly goals = new Map<string, string>();
  // The start choice of a thread whose session object closed before its first prompt was queued,
  // handed to the object built next as the goal is: a hold's Cancel or a stop keeps the choice,
  // and so must the idle close that follows.
  private readonly startChoices = new Map<string, Choice>();
  /** What `/rewind` remembers of a thread whose session object was dropped, until it is rebuilt. */
  private readonly rewinds = new Map<string, Kept>();
  /** The threads being deleted (`holdDeleted`, `holdGone`): none is given or builds a session. */
  private readonly heldThreads = new Set<string>();
  /** The held threads whose first message is gone (`holdGone`). */
  private readonly goneThreads = new Set<string>();
  /**
   * Set at the top of `closeAll`: a listener still in flight when a stop ends must not build a
   * session nobody will close, nor write `state.json` after the lock was released (Node's
   * listeners keep running after a stop).
   */
  private closed = false;
  draining = false;
  /** Whether an install is replacing pardner's own copy: no session starts an agent process. */
  startsBlocked = false;
  /** What every thread's shell commands did on git, read and recorded. */
  readonly recorder: WorkRecorder;

  constructor(deps: SessionDeps) {
    this.deps = deps;
    this.names = texts.namesOf(deps.agent, deps.chat);
    const marks = deps.stateDir === undefined ? null : new ThreadMarks({ stateDir: deps.stateDir });
    this.recorder = new WorkRecorder({ ...deps, marks });
  }

  /**
   * The models the agent listed with no thread (`ModelWatch`), kept as a session's list is. A
   * session's own list is the newer and is never replaced by this one.
   */
  modelsRead(models: readonly ModelInfo[]): void {
    if (this.models.length === 0) this.models = models;
  }

  /**
   * A top-level owner message: creates the thread's entry, in the channel's current folder,
   * and its live session. Null when the channel is unbound or its folder was removed;
   * `SessionClosed` once a stop closed the sessions, before anything is written.
   */
  open(channelId: string, threadId: string): ThreadSession | null {
    this.refuseWhenClosed();
    if (this.deps.state.channel(channelId)?.directory == null) return null;
    const thread = this.deps.state.openThread(channelId, threadId);
    return this.session(channelId, threadId, thread.directory);
  }

  /**
   * The repository holding `directory` when the daemon's git may run in it: the trusted
   * half of the turn-end message's own lookup (`verdictBy`, built on `repositoryBy`), so what runs git for
   * `/diff` is what runs it for the turn-end message.
   */
  repository(directory: string): Promise<Repository | null> {
    return repositoryBy(this.deps.agent)(directory);
  }

  /**
   * Something of the app's was posted in this thread outside its session (the answer to a
   * word, a notice): the live session's activity line, which that post cleared, is set again.
   * Nothing for a thread with no live session: it shows none.
   */
  wrote(channelId: string, threadId: string): void {
    this.sessions.get(keyOf(channelId, threadId))?.threadWritten();
  }

  /**
   * The thread as a flow answers in it: the live session's own, so that what is posted there
   * sets its activity line again, or the chat's for a thread with no live session.
   */
  chatOf(channelId: string, threadId: string): ThreadChat {
    return (
      this.sessions.get(keyOf(channelId, threadId))?.threadChat ??
      this.deps.chat.thread({ channel: channelId, thread: threadId })
    );
  }

  /**
   * The live session of a thread, or one rebuilt from its stored entry (after a restart, the
   * idle close, or a refused resume, whose entry stays); null when the thread is not a
   * session. A closed session (`close()` has started: shutdown, an idle close, or the
   * SessionGone branch of `ensureConnected`) is never handed back here: it is discarded and
   * replaced, so a message never reaches a client that is going, or gone. The session handed
   * back has just been touched: its idle-close timer cannot fire before the caller's own next
   * await, however slow (a download, a slow call to the chat). Null for every thread once a stop
   * closed the sessions.
   */
  get(channelId: string, threadId: string): ThreadSession | null {
    if (this.closed) return null;
    const thread = this.deps.state.thread(channelId, threadId);
    if (thread === null || this.heldThreads.has(keyOf(channelId, threadId))) return null;
    return this.session(channelId, threadId, thread.directory);
  }

  /** Whether the thread's live session runs in plan mode. Asked with no effect. */
  planning(channelId: string, threadId: string): boolean {
    const session = this.sessions.get(keyOf(channelId, threadId));
    return session !== undefined && !session.closed && session.planning;
  }

  /** The subagent runs of the thread's live session; null with none. Asked with no effect. */
  agentRuns(channelId: string, threadId: string): AgentRuns | null {
    const session = this.sessions.get(keyOf(channelId, threadId));
    return session !== undefined && !session.closed ? session.agentRuns : null;
  }

  /**
   * The folder the live session of a thread works in, as its hooks last reported it; null with no
   * live session or before the first report. Asked with no effect: nothing is touched or rebuilt.
   */
  workingFolder(channelId: string, threadId: string): string | null {
    return this.sessions.get(keyOf(channelId, threadId))?.workingDirectory ?? null;
  }

  /**
   * Whether `get` would give the thread a session, asked with no effect: nothing is touched,
   * rebuilt or registered, so a closed session stays closed and its idle timer runs on.
   */
  holds(channelId: string, threadId: string): boolean {
    return (
      !this.closed &&
      this.deps.state.thread(channelId, threadId) !== null &&
      !this.heldThreads.has(keyOf(channelId, threadId))
    );
  }

  private refuseWhenClosed(): void {
    if (this.closed) throw new SessionClosed();
  }

  private session(channelId: string, threadId: string, directory: string): ThreadSession {
    const key = keyOf(channelId, threadId);
    let session = this.sessions.get(key) ?? null;
    let predecessor: Event | null = null;
    let goal = this.goals.get(key) ?? null;
    let startChoice = this.startChoices.get(key) ?? null;
    let saved: SavedMessage | null = null;
    let rewinds = this.rewinds.get(key)?.memory ?? null;
    let moved = false;
    if (session?.closed) {
      // Discarded as soon as closing has started, not once it finishes: a message must never
      // reach an object mid-teardown (every operation on it rejects with SessionClosed). The
      // replacement waits on the old session's own `doneClosing` before it connects, so a
      // rebuild never resumes the same id while the old process is still exiting.
      this.sessions.delete(key);
      predecessor = session.doneClosing;
      goal = session.goal;
      startChoice = session.startChoice;
      saved = session.saved;
      session.rewinds.settle();
      rewinds = session.rewinds;
      moved = session.movedMidTurn;
      session = null;
    }
    if (session === null) {
      const built = new ThreadSession(channelId, threadId, directory, this.deps, {
        predecessor,
        stopped: () => this.closed,
        suggestions: this.suggestions,
        held: this.restartHeld(channelId, threadId),
        recorder: this.recorder,
        modelsSeen: (models) => {
          this.models = models;
        },
      });
      built.draining = this.draining;
      built.goal = goal;
      // What the thread's first message chose, kept in its entry until its session id is stored: it outlives a restart.
      built.startChoice = startChoice ?? this.deps.state.thread(channelId, threadId)?.start ?? null;
      built.saved = saved;
      if (rewinds !== null) built.rewinds = rewinds;
      else {
        // A cut a rewind left waiting when the daemon last stopped.
        const pending = this.deps.state.thread(channelId, threadId)?.pendingCut ?? null;
        built.rewinds.cutAt = pending?.at ?? null;
        built.rewinds.token = pending?.token ?? null;
      }
      this.rewinds.delete(key);
      built.movedMidTurn = moved;
      this.goals.delete(key);
      this.startChoices.delete(key);
      built.startsBlocked = this.startsBlocked;
      built.onClosed = () => this.evictIfCurrent(key, built);
      this.sessions.set(key, built);
      session = built;
    }
    // (sync) About to be handed to a caller: never let the idle timer close it out from under
    // whatever slow step (a download, a call to the chat) the caller does before its own
    // submit.
    session.touch();
    return session;
  }

  /**
   * Drop a fully-closed session from the live map, but only if nothing has already replaced it
   * at this key (keeps a long-idle thread's dead object from piling up).
   */
  private evictIfCurrent(key: string, session: ThreadSession): void {
    if (this.sessions.get(key) !== session) return;
    this.sessions.delete(key);
    if (session.goal !== null) this.goals.set(key, session.goal);
    if (session.startChoice !== null) this.startChoices.set(key, session.startChoice);
    // Replies are let go of, their messages kept: a closed session holds no reply's text.
    session.rewinds.settle();
    // Nothing to keep, nothing kept: a thread that never rewound leaves no entry behind.
    if (session.rewinds.empty) this.rewinds.delete(key);
    else
      this.rewinds.set(key, {
        ref: { channel: session.channelId, thread: session.threadId },
        memory: session.rewinds,
      });
  }

  /**
   * Every thread with a session object that is not closed: what the cleanup of `state.json`
   * must not remove under a running session.
   */
  liveThreads(): ThreadRef[] {
    // Asked by each pass of the cleanup: what is remembered for a thread `state.json` forgot goes.
    for (const [key, kept] of this.rewinds) {
      if (this.deps.state.thread(kept.ref.channel, kept.ref.thread) === null) {
        this.rewinds.delete(key);
      }
    }
    // The kept start choice and what a restart mark owes go the same way; their key is the thread's (`keyOf`).
    for (const kept of [this.startChoices, this.restartsHeld]) {
      for (const key of kept.keys()) {
        const cut = key.indexOf("\n");
        if (this.deps.state.thread(key.slice(0, cut), key.slice(cut + 1)) === null) {
          kept.delete(key);
        }
      }
    }
    return [...this.sessions.values()]
      .filter((session) => !session.closed)
      .map((session) => ({ channel: session.channelId, thread: session.threadId }));
  }

  /**
   * The live sessions of a channel, across its threads; a closed one (the idle close, or a
   * gone resume) is left out even before the next lookup evicts it.
   */
  sessionsOf(channelId: string): ThreadSession[] {
    return [...this.sessions.values()].filter(
      (session) => session.channelId === channelId && !session.closed,
    );
  }

  /**
   * Each thread whose work a stop waits for, of any channel, with what it waits for there
   * (`ThreadSession.restartHold`), whether or not a stop is under way.
   */
  restartHolds(): Array<readonly [session: ThreadSession, hold: string]> {
    return [...this.sessions.values()]
      .filter((session) => !session.closed)
      .map((session) => [session, session.restartHold] as const)
      .filter(([, hold]) => hold !== "");
  }

  /** The owner's messages a restart would drop, of every thread (`ThreadSession.unsent`). */
  unsentCount(): number {
    let count = 0;
    for (const session of this.sessions.values()) if (!session.closed) count += session.unsent;
    return count;
  }

  /**
   * A live session of any channel, other than `besides`, whose folder resolves to the same one
   * as `besides`'s own and is not idle (a background task counts as working, same as `idle`
   * already treats it). Each session's own `resolvedDirectory` is kept from its construction:
   * comparing it avoids resolving a path per live session on every message. The first one
   * found is enough: the question links to it.
   */
  workingIn(options: { readonly besides: ThreadSession }): ThreadSession | null {
    const { besides } = options;
    const resolved = besides.resolvedDirectory;
    for (const session of this.sessions.values()) {
      if (
        session !== besides &&
        !session.closed &&
        !session.idle &&
        session.resolvedDirectory === resolved
      ) {
        return session;
      }
    }
    return null;
  }

  /**
   * Bind the channel to `directory`, for the next thread it opens; false, and nothing changed,
   * while any live session of the channel is not idle. A thread already open keeps the folder
   * it started in. `SessionClosed` once a stop closed the sessions.
   */
  async bind(channelId: string, directory: string): Promise<boolean> {
    this.refuseWhenClosed();
    if (this.sessionsOf(channelId).some((session) => !session.idle)) return false;
    this.deps.state.bind(channelId, directory);
    this.recorder.repositoriesChanged(channelId); // the folder is checked again (paged-history design 4.8)
    return true;
  }

  /**
   * Remove the channel's folder: a session at work goes on in its thread's folder, so nothing waits
   * for it (`bind` does). False, and nothing changed, for a channel with no folder.
   * `SessionClosed` once a stop closed the sessions.
   */
  unbind(channelId: string): boolean {
    this.refuseWhenClosed();
    if (!this.deps.state.unbind(channelId)) return false;
    this.recorder.repositoriesChanged(channelId, false); // the state now carries the flag
    return true;
  }

  /**
   * Holds a thread whose first message is gone, in one synchronous step, and says whether it did:
   * false, with nothing held, when the thread is held already, its session is in use (a turn, a
   * rewind or an approval; the owner's question of a same-folder hold, about to be cancelled, does
   * not count) or a stop closed the sessions, since no thread is held for a delete the stop would
   * cut short. A caller that gets true owns the hold, and ends it with `free`: until then `get`
   * answers null for the thread and `held` says so, so a message sent in a thread that is being
   * deleted is told it holds no session. One that gets false took none, and so never ends
   * another's.
   */
  holdGone(channelId: string, threadId: string): boolean {
    const taken = this.take(channelId, threadId, (session) => session.inUseBesidesHold);
    if (taken) this.goneThreads.add(keyOf(channelId, threadId));
    return taken;
  }

  /**
   * Whether the thread is held because its first message is gone (`holdGone`), as against a
   * delete under way (`held`): a message queued meanwhile asks and posts nothing.
   */
  gone(channelId: string, threadId: string): boolean {
    return this.goneThreads.has(keyOf(channelId, threadId));
  }

  /**
   * `holdGone` for a thread the owner deleted: a turn, a rewind or an approval in use do not
   * refuse it, since closing the session ends them. Still false for a thread held already (a delete
   * under way owns it) and once a stop closed the sessions.
   */
  holdDeleted(channelId: string, threadId: string): boolean {
    return this.take(channelId, threadId, () => false);
  }

  private take(
    channelId: string,
    threadId: string,
    busy: (session: ThreadSession) => boolean,
  ): boolean {
    if (this.closed) return false;
    const key = keyOf(channelId, threadId);
    if (this.heldThreads.has(key)) return false;
    const session = this.sessions.get(key);
    if (session !== undefined && !session.closed && busy(session)) return false;
    // (sync) Held before the first await: a message that arrives while the session closes, or
    // while the thread's messages are deleted, must not build a session in it.
    this.heldThreads.add(key);
    return true;
  }

  /**
   * Closes the held thread's session, if any, once `holdGone` or `holdDeleted` took it.
   * `deletion` closes it for a deletion, silently (`Session.close`): `forget` is false for a thread
   * that stays (a deletion only touched it), whose `/rewind` memory stays too.
   */
  async closeHeld(
    channelId: string,
    threadId: string,
    deletion?: { readonly forget: boolean },
  ): Promise<void> {
    const session = this.sessions.get(keyOf(channelId, threadId));
    if (session !== undefined) {
      if (!session.closed) {
        const forgotten = deletion?.forget ?? true;
        await session.close(texts.ENDED_IDLE, false, deletion !== undefined, forgotten);
      }
      await session.doneClosing.wait();
    }
    // The thread is being deleted: nothing of it is remembered after the session let go of it.
    if (deletion?.forget ?? true) {
      this.rewinds.delete(keyOf(channelId, threadId));
      this.startChoices.delete(keyOf(channelId, threadId));
      this.restartsHeld.delete(keyOf(channelId, threadId));
    }
  }

  /**
   * Ends the start of the thread's session under way, if any: its model command is interrupted
   * as a stop does, or never sent when the start is still connecting (the start then fails,
   * silently for a thread being forgotten), and the call returns once it has settled. A forget that closed the session meanwhile would leave the
   * command running on a thread already gone, and one that only waited would hang on a command
   * that never answers.
   */
  async endStart(channelId: string, threadId: string): Promise<void> {
    const session = this.sessions.get(keyOf(channelId, threadId));
    if (session === undefined) return;
    await session.interruptStart();
    await session.startSettled();
  }

  /** How many threads' rewind memory is kept for a session object to come, for a test. */
  get remembered(): number {
    return this.rewinds.size;
  }

  /** Whether the thread is being deleted: it still has its entry, and takes no session. */
  held(channelId: string, threadId: string): boolean {
    return this.heldThreads.has(keyOf(channelId, threadId));
  }

  /** End the hold on a thread: its delete ended, either way. */
  free(channelId: string, threadId: string): void {
    this.heldThreads.delete(keyOf(channelId, threadId));
    this.goneThreads.delete(keyOf(channelId, threadId));
  }

  /**
   * `stop()` on every live session of the channel; true if any stopped something. Null when
   * nothing did except cancel a hold or drop messages not sent yet: the caller adds no further
   * notice of its own then, the same as `ThreadSession.stop`'s own null, since the thread already
   * got `Not sent.` or the note.
   */
  async stopChannel(channelId: string): Promise<boolean | null> {
    // A marked thread with no session yet has work to give up too.
    for (const [channel, thread, stored] of this.deps.state.threads()) {
      if (channel === channelId && stored.restart !== null) this.get(channel, thread);
    }
    // Together: a stop that closes a process takes seconds, and the sessions share nothing.
    const sessions = this.sessionsOf(channelId);
    // Before the first await: a message written during the stops waits for the goal's drop.
    for (const session of sessions) session.oweGoalDrop();
    const results = await Promise.all(
      sessions.map(async (session) => this.giveUp(session, await session.stop())),
    );
    // Before the answer of an idle session: once the owner reads it, no goal resumes with the
    // next message. A session with a turn still to run pays its debt when that turn ends.
    await Promise.all(sessions.map((session) => session.dropGoal()));
    const stopped = results.some((result) => result);
    const heldOnly = results.some((result) => result === null);
    if (stopped) return true;
    return heldOnly ? null : false;
  }

  /**
   * After the owner's stop of `session`, which answered `stopped`: the work a restart cut there is
   * given up too, and said so where nothing else stopped. That counts as work cut with no notice
   * of the caller's (null). `quiet` posts no line.
   */
  async giveUp(
    session: ThreadSession,
    stopped: boolean | null,
    quiet = false,
  ): Promise<boolean | null> {
    if (!(await session.dropMark()) || stopped === true) return stopped;
    if (!quiet) {
      await this.chatOf(session.channelId, session.threadId).tell(texts.RESTART_GIVEN_UP, {
        stays: true,
      });
    }
    return null;
  }

  /**
   * `/resume`: opens a thread at `threadId` (the `/resume` message's own ts) in the channel's
   * folder, already on `sessionId`. Null when the channel is unbound or its folder was removed;
   * `SessionClosed` once a stop closed the sessions.
   */
  async resume(
    channelId: string,
    threadId: string,
    sessionId: string,
  ): Promise<ThreadSession | null> {
    this.refuseWhenClosed();
    if (this.deps.state.channel(channelId)?.directory == null) return null;
    const thread = this.deps.state.openThread(channelId, threadId, sessionId);
    return this.session(channelId, threadId, thread.directory);
  }

  /**
   * Every session of `directory`, the one the caller read for its channel; `dated`, by their
   * last message, newest first, as the terminal's picker shows them. None for an agent that
   * lists none (`sessionListing`).
   */
  async sessionsIn(
    directory: string,
    options: { readonly dated?: boolean } = {},
  ): Promise<readonly ListedSession[]> {
    const { agent } = this.deps;
    if (!agent.capabilities.sessionListing || agent.listSessions === undefined) return [];
    const found = await agent.listSessions(directory);
    return options.dated ? this.dated(directory, found) : found;
  }

  /**
   * `found`, sessions of `directory`, by their last message, newest first. Dating reads files,
   * so a caller that shows only some of a folder's sessions passes those alone.
   */
  async dated(directory: string, found: readonly ListedSession[]): Promise<ListedSession[]> {
    const { agent } = this.deps;
    if (!agent.capabilities.sessionListing || agent.datedSessions === undefined) return [];
    return agent.datedSessions(directory, found);
  }

  /**
   * What the agent lists of `sessions`, by id, each looked up in its own folder; `dated`, with the
   * time of its last message (`dated` above). One with no id yet is not looked up. A folder that
   * cannot be listed is logged and left out; a cancellation passes.
   */
  async listed(
    sessions: readonly { readonly directory: string; readonly sessionId: string | null }[],
    options: { readonly dated?: boolean } = {},
  ): Promise<Map<string, ListedSession>> {
    const byDirectory = new Map<string, Set<string>>();
    for (const { directory, sessionId } of sessions) {
      if (sessionId === null) continue;
      const ids = byDirectory.get(directory) ?? new Set<string>();
      ids.add(sessionId);
      byDirectory.set(directory, ids);
    }
    const known = new Map<string, ListedSession>();
    for (const [directory, ids] of byDirectory) {
      try {
        const found = (await this.sessionsIn(directory)).filter((session) => ids.has(session.id));
        const listed = options.dated ? await this.dated(directory, found) : found;
        for (const session of listed) known.set(session.id, session);
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        logger.warning(`could not list a folder's sessions: ${errorName(error)}`);
      }
    }
    return known;
  }

  /**
   * What would keep a session from starting in `directory`, by the checks a start makes; null
   * when nothing would.
   */
  async unavailable(directory: string): Promise<DirectoryUnavailable | null> {
    try {
      await checkDirectory(directory, trustedBy(this.deps.agent), this.names, (text) =>
        this.deps.chat.code(text, "notice"),
      );
    } catch (error) {
      if (error instanceof DirectoryUnavailable) return error;
      throw error;
    }
    return null;
  }

  /** The folders under `root` where a session can start, as `bindableFolders` finds them. */
  foldersIn(root: string): Promise<string[]> {
    return bindableFolders(root, trustedBy(this.deps.agent));
  }

  /**
   * Blocks every start of an agent process, in the sessions now and in those built later, until
   * the function returned is called: an install replaces the copy the sessions run from
   *. A session already connected goes on. A start under way is not recalled.
   */
  blockStarts(): () => void {
    this.startsBlocked = true;
    for (const session of this.sessions.values()) session.startsBlocked = true;
    return () => {
      this.startsBlocked = false;
      for (const session of this.sessions.values()) session.startsBlocked = false;
    };
  }

  /**
   * Whether an agent process may not start now: this daemon's install blocks it, or another
   * process of the machine is updating pardner (`SessionDeps.updating`).
   */
  async refusesStarts(): Promise<boolean> {
    return this.startsBlocked || ((await this.deps.updating?.()) ?? false);
  }

  /**
   * Let the turns already sent finish and send no other, then return: when every channel is
   * idle, or when `cutShort` aborts. Idle includes the background commands and agents, which
   * die with the agent's process, and the turn the agent starts to report each one, except a
   * background task started after the signal by a session whose turn was running when it came
   * (`ThreadSession.restartReady`). Queued turns end at once, asking to be sent
   * again. An approval or a question stays open: the chat's connection lives until the drain
   * ends, so the owner can still answer it. A hold does not: it asks about a session the
   * restart is about to touch, so it is cancelled here exactly as `/stop` would (its own waiter
   * tells the owner `Not sent.`).
   */
  async drain(cutShort: AbortSignal): Promise<void> {
    this.draining = true;
    const sessions = [...this.sessions.values()];
    // (sync) Every flag before the first await: no worker sends a queued turn in between.
    for (const session of sessions) {
      session.draining = true;
      session.orderedRestart(session.busy);
    }
    for (const session of sessions) {
      await session.cancelHold();
      // A queued turn genuinely dropped by the drain reacts ❌.
      await session.dropQueued({ error: true });
    }
    while (!cutShort.aborted) {
      const waiting = [...this.sessions.values()];
      if (waiting.every((session) => session.restartFree)) return;
      for (const session of waiting) {
        // a failed post must not end the wait
        await session.showRestartWait().catch(() => {});
      }
      // Polled: a turn ends in several places, and a stop needs no finer timing.
      await this.deps.clock.sleep(DRAIN_POLL_SECONDS, cutShort).catch(() => {});
    }
  }

  /**
   * Right after the drain of a stop that resumes (#632): what it cuts of each thread, written in one
   * go, so that a process killed during the closes still leaves every mark. A thread with nothing to
   * cut keeps the mark an earlier stop left it. Never throws: the stop goes on.
   */
  markCut(): void {
    // A chat that cannot take work up again: every thread ends as with no mark.
    if (this.deps.chat.resume === undefined) return;
    this.cutResumes = true;
    for (const session of this.sessions.values()) session.notePlan();
    this.writeMarks();
  }

  /** What the stop cuts of each thread as it stands now (`ThreadSession.cutMark`), in one write. */
  private writeMarks(): void {
    const cut = [...this.sessions.values()].flatMap((session) => {
      const mark = session.cutMark();
      return mark === undefined ? [] : [{ session, mark }];
    });
    let written = true;
    try {
      this.deps.state.setRestartMarks(
        cut.map(({ session, mark }) => [session.channelId, session.threadId, mark] as const),
      );
    } catch (error) {
      written = false;
      logger.error(`could not keep what the stop cuts: ${errorName(error)}`);
    }
    for (const { session, mark } of cut) session.marksWritten(written && mark !== null);
  }

  /** What a thread's restart mark still owes, the same object for as long as the bot runs. */
  restartHeld(channelId: string, threadId: string): RestartHeld {
    const key = keyOf(channelId, threadId);
    let held = this.restartsHeld.get(key);
    if (held === undefined) {
      held = {};
      this.restartsHeld.set(key, held);
    }
    return held;
  }

  /**
   * (sync) Right before the chat stops, after `markCut`: what the stop cuts is judged again, since a
   * turn may have begun meanwhile. From here no turn's end changes what was marked.
   */
  keepMarks(): void {
    if (this.cutResumes) this.writeMarks();
    for (const session of this.sessions.values()) session.marksJudged();
  }

  /**
   * At a stop, before the chat's connection closes: every live session whose plan mode will end
   * with its process tells its thread (`ThreadSession.tellPlanLoss`). True when any posted a line.
   */
  async tellPlanLosses(): Promise<boolean> {
    const live = [...this.sessions.values()].filter((session) => !session.closed);
    const told = await Promise.all(live.map((session) => session.tellPlanLoss()));
    return told.includes(true);
  }

  /**
   * Close every session, together, and wait for each to be fully torn down, including one an
   * idle close already had in flight: `close()` is safe to call again on a session already
   * closing, but returning as soon as this call's own no-op finds the client already gone would
   * not wait for whichever call is actually disconnecting it. From its first line the manager refuses to open,
   * resume or bind, and hands out no session. `closed` is called after each session's close, so
   * a caller can tell a long shutdown that goes on from one that is stuck.
   */
  async closeAll(closed?: () => void): Promise<void> {
    this.closed = true;
    const sessions = [...this.sessions.values()];
    // (sync) Every session is marked closed before the first await: a close takes seconds, and a
    // turn that ended meanwhile would find the chat stopped, its answer never written.
    await Promise.all(
      sessions.map(async (session) => {
        if (session.closed) return;
        try {
          await session.close();
        } catch (error) {
          // one session's failure must not skip the rest
          logger.error(
            `could not close ${session.channelId}/${session.threadId}: ${errorName(error)}`,
          );
        }
        closed?.();
      }),
    );
    for (const session of sessions) await session.doneClosing.wait();
    this.sessions.clear();
    // The commands each process ran are read before the stop releases the state's lock, for as
    // long as a stop may wait: progress is reported first, so that the whole wait is under the
    // daemon's limit for one step (`SHUTDOWN_LIMIT_SECONDS`).
    closed?.();
    await this.recorder.stop();
  }
}
