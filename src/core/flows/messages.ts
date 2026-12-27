/**
 * A message the owner wrote: read as a word of the daemon's, a command of the agent's or a
 * prompt, and sent to its thread's session after its start and the hold when either is due.
 *
 * Ordering. Prompts, messages with files and commands enter a thread's queue in the order they
 * were sent although files take a while to read. That holds by construction: from the moment a
 * provider hands over a message (`message` is called) to the moment its place in line is taken
 * (`Mutex.acquire` inside `arrival`), nothing is awaited except a call to the chat (the
 * old-folder notice). The stretches are marked `(sync)`; the provider keeps its side of it: it
 * hands the messages of a thread over in the order its listeners were called, whatever its
 * checks take, with nothing awaited between its last check and the call.
 */

import type { CommandInfo, PromptContent } from "../../agent/seam.ts";
import type { InboundMessage, MessageId, ShellRequest, ThreadRef } from "../../chat/seam.ts";
import { strip } from "../../text.ts";
import {
  COMMAND_PREFIX,
  type Command,
  commandPool,
  commandWord,
  hostOnly,
  isPrefixAlone,
  notOfferedAnswer,
  type Passthrough,
  parseCommand,
  rankCandidates,
  refusedInThread,
  type Shell,
} from "../commands.ts";
import { SessionClosed, SessionGone, StoppedByOwner } from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { Mutex } from "../sessions/tasks.ts";
import type { Turn } from "../sessions/turn.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import { afterRestart } from "./after-restart.ts";
import { askOwner } from "./ask-owner.ts";
import type { MessagesFlow, OtherFlows } from "./contract.ts";
import { defaultsWord } from "./defaults.ts";
import { forkFlow } from "./fork.ts";
import type { InFlight, Ticket } from "./in-flight.ts";
import { nextFlow } from "./next.ts";
import { startSession } from "./start.ts";
import { type FlowDeps, logger, type Report, type Resumption, type Talk } from "./talk.ts";
import { unservedWords, wordFlow } from "./words.ts";

/**
 * What a prompt sent to a session needs of a message: an `InboundMessage` has all of it, and a
 * prompt the daemon sends itself (`sendPrompt`) has no message of the chat, so no `id`.
 */
type Submission = Pick<InboundMessage, "ref" | "text" | "plain" | "content" | "beside"> & {
  readonly id?: InboundMessage["id"];
  /** As `ThreadSession.submit`'s `own`: set for a prompt `sendPrompt` sends. */
  readonly own?: { readonly restart?: readonly MessageId[] };
};

/**
 * What `deliver` sends to a session: a message (a prompt, files, a command for the agent), or a
 * `!command`, which the owner confirms once every other guard has passed.
 */
type Outgoing =
  | {
      readonly kind: "message";
      readonly message: Submission;
      readonly command: Passthrough | null;
      readonly inThread: boolean;
      readonly typed: string;
    }
  | {
      readonly kind: "shell";
      readonly command: Shell;
      readonly id: string;
      readonly beside?: true;
    };

/** The first word of a passthrough, as typed. */
function firstWord(command: Passthrough): string {
  return commandWord(command.text);
}

/**
 * Whether a passthrough starts a new session under any of the agent's names (`refusedInThread`,
 * given its `newSession` names and the session's `commands`): refused inside a thread (one thread
 * is one session), left as an ordinary passthrough everywhere else.
 */
export function isClear(
  command: Passthrough,
  commands: readonly CommandInfo[] | null,
  newSession: readonly string[],
  agentCommands = true,
): boolean {
  return refusedInThread(commands, newSession, agentCommands).has(firstWord(command).toLowerCase());
}

export function messages(
  deps: FlowDeps,
  talk: Talk,
  others: OtherFlows,
  inFlight: InFlight,
): MessagesFlow {
  const { chat, agent, sessions, state, names } = deps;
  const next = nextFlow(deps, talk, sendPrompt, inFlight);
  const word = wordFlow(deps, talk, others, forkFlow(deps, talk, sendPrompt, inFlight), next);
  const unserved = unservedWords(deps, others);
  // One lock per thread, alive only while someone holds or waits on it (a channel keeps
  // opening new threads for as long as it runs; a lock kept forever would leak).
  const arrivalOrder = new Map<string, Mutex>();
  const arrivalWaiters = new Map<string, number>();
  // The turn each prompt's ticket made, for `handled`.
  const turns = new WeakMap<Ticket, Turn>();
  // Each message's ticket, for `handled`.
  const ticketOf = new WeakMap<InboundMessage, Ticket | null>();
  // The prompts that failed before a session could queue them, to be told as ended work.
  const unqueued = new WeakMap<Ticket, () => void>();
  // The tickets of restart prompts: a stop of one says nothing was "not sent" of the owner's.
  const ofRestart = new WeakMap<Ticket, Resumption>();

  /**
   * Tells `Not sent.` under a prompt its ticket says the owner stopped, before it holds anything
   * a drop must put back. False, with nothing awaited, while the ticket stands.
   */
  async function dropped(ticket: Ticket, answers?: MessageId): Promise<boolean> {
    if (!ticket.signal.aborted) return false;
    if (talk.stopped) return true;
    if (answers === undefined) await talk.notSent(ticket.ref, ofRestart.get(ticket));
    else await talk.inChannel(ticket.ref.channel, texts.NOT_SENT, answers);
    return true;
  }

  /**
   * The top-level prompt a refusal answers through a channel line, which the app draws under it:
   * `message` itself while no session holds its thread, else undefined, and the refusal is a line of
   * that session's thread. Asked where the refusal is written, since the same one is written on
   * both sides of `sessions.open`.
   */
  function answering(message: InboundMessage): MessageId | undefined {
    const { channel, thread } = message.ref;
    return message.topLevel && !sessions.holds(channel, thread) ? message.id : undefined;
  }

  /**
   * `work` in its turn among the messages of one thread: the turns are taken in call order. A
   * prompt stopped while it waits for its turn leaves the line at once.
   */
  async function arrival(ref: ThreadRef, ticket: Ticket, work: () => Promise<void>): Promise<void> {
    const key = `${ref.channel}\n${ref.thread}`;
    // (sync) The place in line is taken inside this call, before its first await.
    arrivalWaiters.set(key, (arrivalWaiters.get(key) ?? 0) + 1);
    let lock = arrivalOrder.get(key);
    if (lock === undefined) {
      lock = new Mutex();
      arrivalOrder.set(key, lock);
    }
    const turn = lock.acquire(ticket.signal);
    try {
      let release: () => void;
      try {
        release = await turn;
      } catch (error) {
        if (!(error instanceof StoppedByOwner)) throw error;
        await dropped(ticket);
        return;
      }
      try {
        await work();
      } finally {
        release();
      }
    } finally {
      const left = (arrivalWaiters.get(key) ?? 1) - 1;
      if (left === 0) {
        arrivalWaiters.delete(key);
        arrivalOrder.delete(key);
      } else {
        arrivalWaiters.set(key, left);
      }
    }
  }

  /** What the old-folder notice says of this thread, or null when its folder is the channel's. */
  function oldFolderText(channel: string, session: ThreadSession): string | null {
    const record = state.channel(channel);
    if (record?.directory == null || session.directory === record.directory) return null;
    return fill(named(texts.OLD_THREAD_FOLDER, names), {
      old: chat.code(session.directory, "notice"),
      new: chat.code(record.directory, "notice"),
    });
  }

  /**
   * Whether a message for `session` must be refused now: the daemon is draining, or an install
   * is replacing its copy and the message would start an agent process (a session already
   * connected goes on).
   */
  function refusing(session: ThreadSession): boolean {
    return sessions.draining || (sessions.startsBlocked && !session.connected);
  }

  /**
   * A `/word` typed in a session's thread that the session does not list: when the chat suggests
   * commands, shows the owner the ones it could mean, or says that none looks like it, and sends
   * nothing to the agent. `typed` is what the owner wrote, exactly. The session is connected, so
   * that it lists its commands. False when the chat does not suggest, or when `command` is a name
   * or alias the session lists: the caller then sends it as it always did.
   */
  async function suggest(
    message: Submission,
    session: ThreadSession,
    command: Passthrough,
    typed: string,
  ): Promise<boolean> {
    const { ref } = message;
    if (!chat.capabilities.commandSuggestions || chat.suggestCommands === undefined) return false;
    if (!agent.capabilities.commands) return false;
    // A prompt the daemon sends itself has no message of the chat to hang a suggestion on.
    if (message.id === undefined) return false;
    const word = firstWord(command);
    const listed = session.commands.some(
      (offered) => offered.name === word || offered.aliases.includes(word),
    );
    if (listed) return false;
    const pool = commandPool(session.commands, strip(command.text.slice(word.length)), names, {
      unserved,
      folderTrust: agent.capabilities.folderTrust,
    });
    const all = word === "";
    const candidates = all ? pool : rankCandidates(word, pool);
    if (candidates.length === 0) {
      await talk.tell(
        ref,
        fill(texts.NO_SUCH_COMMAND, { word: chat.escape(`${COMMAND_PREFIX}${word}`, "notice") }),
      );
      return true;
    }
    await chat.suggestCommands(ref, {
      typed,
      message: message.id,
      all,
      candidates: candidates.map(({ aliases: _aliases, ...shown }) => shown),
    });
    return true;
  }

  /**
   * A prompt the daemon sends on the owner's word (`/fork`'s), in a thread that holds a session:
   * it takes the path of a message they wrote there, the same-folder hold and the terminal's
   * check included, and a failure is told in that thread. Its id is the thread's root, which
   * nothing reads for a message that is no command. `restart`: set for the prompt that takes up
   * work a restart cut, the messages it answers.
   */
  async function sendPrompt(
    ref: ThreadRef,
    prompt: string,
    ticket: Ticket,
    restart?: readonly MessageId[],
  ): Promise<void> {
    const session = sessions.get(ref.channel, ref.thread);
    if (session === null) throw new SessionGone(names);
    const message: Submission = {
      ref,
      text: prompt,
      // A restart's prompt names no session: no words of the owner's are in it.
      plain: restart === undefined ? prompt : "",
      content: async () => prompt,
      own: restart === undefined ? {} : { restart },
      // Its session was at work beside the others already: the owner is not asked again.
      ...(restart !== undefined && { beside: true as const }),
    };
    if (restart !== undefined) ofRestart.set(ticket, {});
    // `ticket` is the copy's, taken by the fork as soon as the copy's thread existed and released
    // by it: a stop of the copy's thread or of the channel drops this prompt.
    await talk.replyOnFailure(ref, () =>
      submitToSession(message, session, null, { inThread: true, typed: prompt }, ticket),
    );
    // No `message` of the owner's ends it. A restart's prompt that fails leaves its work cut.
    if (restart === undefined) unqueued.get(ticket)?.();
  }

  /**
   * Send a prompt, a message with files or a command to its thread's session, in the order the
   * thread's messages were sent, after the session's start and the same-folder hold when either
   * is due.
   */
  async function submitToSession(
    message: Submission,
    opened: ThreadSession,
    command: Passthrough | null,
    options: { readonly inThread: boolean; readonly typed: string },
    ticket: Ticket,
  ): Promise<void> {
    const { ref } = message;
    const { inThread } = options;
    if (talk.stopped) return;
    if (
      inThread &&
      command !== null &&
      isClear(command, opened.commands, agent.words.newSession, agent.capabilities.commands)
    ) {
      await talk.tell(ref, texts.CLEAR_IN_THREAD);
      return;
    }
    // Prompts and commands for the agent enter the queue in the order they were sent, although
    // files take a while to read. Every reply goes to the thread.
    await arrival(ref, ticket, () =>
      deliver(ref, opened, ticket, {
        kind: "message",
        message,
        command,
        inThread,
        typed: options.typed,
      }),
    );
  }

  /**
   * The body of a send, run inside the thread's arrival lock, which its caller holds (`arrival`
   * cannot be taken twice): the start when due, the restart refusal, the same-folder hold, the
   * terminal that holds the session, a `!command`'s confirmation, then `submit`. A typed message
   * and a `!command` both pass here, so neither can wake a session the other could not.
   */
  async function deliver(
    ref: ThreadRef,
    opened: ThreadSession,
    ticket: Ticket,
    outgoing: Outgoing,
  ): Promise<void> {
    // The thread's first message went while this prompt waited behind another, or while its
    // session started (#221), or the thread is being deleted: nothing is sent and nothing is
    // posted (`rootGone` or the delete is forgetting the thread).
    const forgotten = (): boolean => {
      if (!sessions.gone(ref.channel, ref.thread) && !sessions.held(ref.channel, ref.thread)) {
        return false;
      }
      logger.info(
        `dropped a message in ${ref.channel}/${ref.thread}: its thread is being forgotten`,
      );
      return true;
    };
    if (forgotten()) return;
    const message = outgoing.kind === "message" ? outgoing : null;
    const resumption = ofRestart.get(ticket);
    const command = message?.command ?? null;
    // A `!command` is only ever typed in a session's thread.
    const inThread = message?.inThread ?? true;
    let session = opened;
    // `held` is the object a Continue's mark was left standing on (`holdEnd({ continued: true })`
    // bets on the `submit()` below to replace it with the working one): kept apart from
    // `session`, which a `SessionClosed` retry below can reassign, so a non-submit exit always
    // restores the mark on the object that actually shows it.
    let held: ThreadSession | null = null;
    let started = false;
    let submitted = false;
    let failed = false;
    // A stop interrupts the agent's model command, which then fails: the stop's own, not an error
    // to tell.
    const startOrStopped = async (from: ThreadSession): Promise<ThreadSession> => {
      try {
        return await startSession(deps, ref, from, ticket.signal);
      } catch (error) {
        ticket.signal.throwIfAborted();
        throw error;
      }
    };
    // Every checkpoint below throws `StoppedByOwner` once the owner stopped this prompt, and the
    // one catch at the end tells `Not sent.`, forgets the start this prompt made and, in the
    // finally, puts back the mark a Continue, Send here or Run left. `askOwner` tells it
    // itself when it refuses to open, and answers null: that return is the same exit.
    // What `submit` is given, built once: a session that could not queue it is told the same.
    let prompt: PromptContent = outgoing.kind === "shell" ? `!${outgoing.command.command}` : "";
    try {
      if (message !== null) {
        const read = await message.message.content();
        if (read === null) return;
        prompt = read;
      }
      // What a word the agent does not offer is sent as: the content, which can hold more than
      // the text (what a chat read from the message's other parts), and is kept for a retry.
      const content = prompt;
      const prefixed = command === null ? content : `${agent.words.commandPrefix}${command.text}`;
      // A failed start says whether this was work from `prompt`, and `content` holds a command as
      // typed, not behind the agent's prefix. The session's list corrects it below.
      prompt = prefixed;
      if (talk.stopped) return;
      // Before the restart refusal: a stopped message says `Not sent.`, never the refusal.
      ticket.signal.throwIfAborted();
      // Checked before the hold too: a drain already cancelled every hold open when it
      // started (`SessionManager.drain`) and will never cancel one opened after, so a message
      // that arrives once draining has begun must never open a new one (it would wait
      // forever).
      if (refusing(session)) {
        await talk.refuseRestarting(ref, undefined, resumption);
        return;
      }
      // A word the session does not list is suggested for before the start and the hold run
      // anything: a typo starts nothing, and they run once, for the text sent on Enter. Only
      // where learning the list wakes nothing the hold guards: a session already connected, or
      // one that never ran, which its start connects before the hold anyway (an undone start's
      // choices forgotten first, as the start does). A session that ran and was closed is asked
      // the hold first, and suggested for once it is connected below.
      const early =
        message !== null && inThread && command !== null && (session.connected || session.neverRan);
      if (early) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await session.forgetSetup();
            await session.ensureConnected();
            ticket.signal.throwIfAborted();
            if (await suggest(message.message, session, command, message.typed)) return;
            break;
          } catch (error) {
            if (!(error instanceof SessionClosed) || attempt > 0) throw error;
            const fresh = sessions.get(ref.channel, ref.thread);
            if (fresh === null) throw new SessionGone(names);
            session = fresh;
          }
        }
        // The connect may have outlasted a drain or an install.
        ticket.signal.throwIfAborted();
        if (refusing(session)) {
          await talk.refuseRestarting(ref, undefined, resumption);
          return;
        }
      }
      // The same-folder hold: this message would wake `session` (busy just queues behind what
      // is already running); ask first when another live session, of any channel, is already
      // busy in the same resolved folder. Later messages of this thread queue behind the wait,
      // since it runs inside the arrival lock.
      if (!inThread || session.neverRan) {
        // A session's first prompt: its start comes before anything else, the hold's question
        // included. A reply in a thread whose start was undone (a stop, a hold's Cancel) is a
        // first prompt too: nothing was ever sent in it, and the choice the thread kept applies.
        session = await startOrStopped(session);
        started = true;
        ticket.signal.throwIfAborted();
        if (forgotten()) return;
      }
      // The busy neighbour the owner already chose to send beside (Continue): a second look after
      // the owner's Run asks only about a session that started working since.
      let besideOf: ThreadSession | null = null;
      // The same-folder hold, then the terminal: true when nothing stands between the message and
      // the session, false when the owner cancelled (each question tells it itself).
      const beside = outgoing.kind === "shell" ? outgoing.beside : outgoing.message.beside;
      const besideOthers = async (): Promise<boolean> => {
        // `beside`: the owner chose not to be asked about another thread of the folder (#575).
        if (!session.busy && !beside) {
          const other = sessions.workingIn({ besides: session });
          if (other !== null && other !== besideOf) {
            if (!(await others.hold.beforeSending(ref, session, other, ticket.signal))) {
              // the start that nothing was sent for
              if (started && !talk.stopped) await session.forgetSetup();
              return false;
            }
            besideOf = other;
            held = session;
            ticket.signal.throwIfAborted();
          }
        }
        // A terminal on the host that holds the same session: its turn waited out, the owner
        // asked once whether to write here beside it, and what it wrote shown before the reply.
        if (!session.neverRan) {
          // Set before the call: a Send here leaves the waiting mark for the submit below, as a
          // Continue does, and a stop that lands before the call returns must still restore it
          // (`reactAfterHold` recomputes the mark, harmless on an exit that left none).
          held = session;
          if (!(await others.terminal.beforeSending(ref, session, ticket.signal, resumption))) {
            return false;
          }
          ticket.signal.throwIfAborted();
        }
        return true;
      };
      if (!(await besideOthers())) {
        // Only the owner's no to writing beside a terminal refuses a restart's prompt for good: a
        // stop, or a question that could not be asked, leaves the mark.
        if (resumption?.refused && (await session.dropMark())) {
          await talk.tell(ref, texts.NOT_RESUMED, { stays: true });
        }
        return;
      }
      // A `!command` is confirmed once nothing else stands between it and the session: Run
      // leaves the waiting mark for the submit to replace (`holdEnd`), and any other way out puts
      // back the mark the thread had, in the finally.
      if (outgoing.kind === "shell") {
        held = session;
        const asked = session;
        const answer = await askOwner(deps, talk, ref, asked, {
          kind: "shell",
          title: texts.SHELL_TITLE,
          signal: ticket.signal,
          request: (requestId): ShellRequest => ({
            type: "shell",
            requestId,
            command: outgoing.command.command,
            folder: asked.directory,
          }),
        });
        if (answer === null) return;
        // The confirmation waited on the owner, maybe for minutes: a terminal turn or another
        // session of the folder may have started meanwhile, so both are looked at again. Each
        // asks nothing when nothing changed (a terminal already allowed is not asked again).
        ticket.signal.throwIfAborted();
        if (!(await besideOthers())) return;
      }
      // Retried once against a freshly looked-up session: the one this call was handed can
      // still close under it (most likely the idle close, though `touch()` at the lookup
      // already guards the common case) during the read above or the steps below.
      let asCommand = false;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          if (message !== null && command !== null) {
            await session.ensureConnected();
            ticket.signal.throwIfAborted();
            if (
              inThread &&
              !early &&
              (await suggest(message.message, session, command, message.typed))
            )
              return;
            const known = new Set(session.commands.map((offered) => offered.name));
            asCommand = known.has(firstWord(command));
            prompt = asCommand ? prefixed : content;
          }
          // (sync) Checked last, with no await before the submit: a stop can start while the
          // files are read. The daemon's words still work meanwhile (`/stop` shortens the
          // wait); a new turn would not finish, and the chat does not send this message
          // again. A stop that ended meanwhile (the daemon is gone) sends nothing and says
          // nothing.
          if (talk.stopped) return;
          ticket.signal.throwIfAborted();
          if (refusing(session)) {
            await talk.refuseRestarting(ref, undefined, resumption);
            return;
          }
          if (outgoing.kind === "shell") {
            const typed = outgoing.command.command;
            turns.set(
              ticket,
              await session.submit(prompt, typed, ticket.signal, null, null, outgoing.id),
            );
          } else {
            // The title is what the owner typed, as the chat's plain text, for a prompt alone: a
            // word sent as the agent's command, a file with no text or a spoken clip names
            // nothing.
            const title = asCommand ? null : outgoing.message.plain.trim() || null;
            sessions.suggestions.clear(ref);
            turns.set(
              ticket,
              await session.submit(
                prompt,
                null,
                ticket.signal,
                title,
                outgoing.message.id ?? null,
                undefined,
                outgoing.message.own ?? null,
              ),
            );
          }
          submitted = true;
          return;
        } catch (error) {
          if (!(error instanceof SessionClosed) || attempt > 0) throw error;
          const fresh = sessions.get(ref.channel, ref.thread);
          // Null once the thread's entry is gone. A refused resume keeps it: the retry then
          // gets a rebuilt session, whose own refusal throws `SessionGone` (one retry only).
          if (fresh === null) throw new SessionGone(names);
          session = fresh;
          // The start went with the session that closed: the fresh one is started again, with
          // the choice the closed one kept, so the first turn runs as chosen.
          if (started && session.neverRan) {
            session = await startOrStopped(session);
            ticket.signal.throwIfAborted();
          }
        }
      }
    } catch (error) {
      if (error instanceof StoppedByOwner) {
        await dropped(ticket);
        if (started && !talk.stopped) await session.forgetSetup();
        return;
      }
      // The failure of a thread being forgotten (its start cut by the forget, a session closed
      // under it) is the forget's own: nothing is told in a thread that goes.
      if (forgotten()) return;
      failed = true;
      if (!submitted) {
        const at = session;
        unqueued.set(ticket, () => at.promptFailed(prompt));
      }
      throw error;
    } finally {
      // `submitted` alone, not a fixed set of error types: `ensureConnected` can also reject
      // with the agent's own failure (a logged-out CLI, most likely) or anything a stray bug
      // throws; none of them may ever leave a Continue's mark standing forever. A failure
      // gets the mark a turn that reached the queue and then failed gets; a plain return (the
      // drain notice posted fine) restores a Cancel's own mark instead.
      if (held !== null && !submitted) await held.reactHoldAbandoned({ error: failed });
    }
  }

  /**
   * Where a word's failure is told, asked when it is written: into the thread while a session holds
   * it (a word typed there, or one that opened the session before it failed), else a channel line,
   * which names the prompt when the word is a top-level one. A line in the thread names the word's
   * message (`answers`), as the word's own lines do: the app draws a refusal and hides none.
   */
  function wordReport(ref: ThreadRef, message: InboundMessage): Report {
    return async (told) => {
      if (sessions.holds(ref.channel, ref.thread))
        await talk.tell(ref, told, { answers: message.id });
      else await talk.inChannel(ref.channel, told, answering(message));
    };
  }

  /**
   * Where a top-level prompt's failure is told: a channel line under it while no session holds
   * its thread, else the turn's own push in the thread (`Talk.replyOnFailure`'s default).
   */
  function failureReport(message: InboundMessage): Report {
    return async (told) => {
      const answers = answering(message);
      if (answers === undefined) await talk.tell(message.ref, told, { stays: true });
      else await talk.inChannel(message.ref.channel, told, answers);
    };
  }

  /**
   * `!command`: the owner's shell command, run in the session's folder once the owner confirms
   * it, then told to the session, whose answer is the turn's reply. In the thread's arrival
   * order, as a prompt is, so a message sent after it waits for the confirmation, and through the
   * same guards (`deliver`): the same-folder hold and the terminal are asked before the
   * confirmation. Refused where the instance turned it off, for an agent that cannot be told of
   * it, outside a session's thread and in a session that has not started (its start comes first).
   */
  async function shell(
    ref: ThreadRef,
    command: Shell,
    opened: ThreadSession | null,
    ticket: Ticket,
    { id, beside }: Pick<InboundMessage, "id" | "beside">,
    answers: MessageId | undefined,
  ): Promise<void> {
    // Outside a session's thread it is answered in the channel, as the words of one session are.
    if (opened === null) {
      await talk.inChannel(ref.channel, texts.SHELL_OUTSIDE_SESSION, answers);
      return;
    }
    if (!deps.shellCommands) {
      await talk.tell(ref, texts.SHELL_OFF);
      return;
    }
    if (!agent.capabilities.shellCommands || agent.shell === undefined) {
      await talk.tell(ref, named(texts.SHELL_UNAVAILABLE, names));
      return;
    }
    if (opened.neverRan) {
      await talk.tell(ref, texts.SHELL_FIRST_PROMPT);
      return;
    }
    if (talk.stopped) return;
    await arrival(ref, ticket, () =>
      deliver(ref, opened, ticket, { kind: "shell", command, id, beside }),
    );
  }

  /**
   * One message that passed its provider's checks, routed by where it was written: a known
   * session's thread, a thread that holds none, or the channel.
   */
  async function route(message: InboundMessage): Promise<void> {
    const { ref } = message;
    // (sync) A prompt, a command or a `/fork` takes its ticket the moment it is handed over; a
    // `/stop` aborts the tickets of its thread, or of its channel, before anything is awaited.
    const read = classify(message);
    const { command } = read;
    let aborted = 0;
    if (command?.kind === "stop") {
      aborted =
        read.session === null && !read.outside
          ? inFlight.abortChannel(ref.channel)
          : inFlight.abortThread(ref);
    }
    const ticket =
      command === null || ["passthrough", "shell", "fork"].includes(command.kind)
        ? inFlight.take(ref)
        : null;
    // (sync) What reaches the agent outdates its last guess at the next prompt. A word the core
    // answers itself does not; one the session does not list yet is cleared at the submit.
    if (read.session !== null && reachesAgent(command, read.session, message.bare)) {
      sessions.suggestions.clear(ref);
    }
    ticketOf.set(message, ticket);
    try {
      await routeRead(message, read, ticket, aborted);
    } finally {
      ticket?.release();
    }
  }

  /** Tells the provider the core is done with `message`: when its turn ends, or now when no turn took it. */
  function handled(message: InboundMessage): void {
    // Decided when the core is done: whether the prompt's thread holds a session then, which a
    // top-level prompt answered as a word or refused before any session opened does not.
    const session = () =>
      !message.topLevel || sessions.holds(message.ref.channel, message.ref.thread);
    const ticket = ticketOf.get(message) ?? null;
    const turn = ticket === null ? undefined : turns.get(ticket);
    if (turn === undefined) message.handled?.(session());
    else void turn.done.wait().then(() => message.handled?.(session()));
  }

  /**
   * `/model` or `/effort` with a value, and `/advisor` with or without one, which a thread's
   * session takes through its own setters (`defaults.thread`). An agent that cannot change its
   * effort live gets its own `/effort`.
   */
  function threadSetting(command: Command | null, bare: string) {
    if (command?.kind !== "passthrough") return null;
    const setting = defaultsWord(command, agent, bare);
    if (setting === null) return null;
    if (setting.kind === "advisor") return setting;
    if (setting.argument === "") return null;
    return setting.kind === "model" || agent.capabilities.liveEffort ? setting : null;
  }

  /** Whether a message of the owner's, read as `command`, is sent to the agent as it stands. */
  function reachesAgent(command: Command | null, session: ThreadSession, bare: string): boolean {
    if (command === null || command.kind === "shell") return true;
    if (command.kind !== "passthrough" || threadSetting(command, bare) !== null) return false;
    const word = firstWord(command);
    return session.commands.some((c) => c.name === word || c.aliases.includes(word));
  }

  /** The ticket of a prompt or a command, which `route` takes for every one. */
  function owned(ticket: Ticket | null): Ticket {
    if (ticket === null) throw new TypeError("a prompt reached the session path with no ticket");
    return ticket;
  }

  /** What a message reads as: its thread's session, and the word or command in it. */
  function classify(message: InboundMessage): {
    readonly session: ThreadSession | null;
    readonly command: Command | null;
    readonly written: string;
    readonly outside: boolean;
  } {
    const { ref, topLevel } = message;
    const { channel, thread } = ref;
    // (sync) From here to the turn `submitToSession` takes, unless a call to the chat is due or
    // the message opens a thread: that one first asks whether another process updates pardner
    // (a read of the lock file), so the thread exists a few milliseconds later than the message
    // was routed. An event of that thread cannot arrive sooner: it is written under a message
    // that is already shown. A stop that closes the sessions meanwhile makes `open` throw
    // `SessionClosed`, which `replyOnFailure` tells.
    // A message with files is a prompt: no daemon word or command takes a file. A word is a
    // word however it is formatted: the typed text carries the chat's marks (a backtick before
    // the `/` of a message in inline code), which `plain` has removed. Nor is a message that
    // was spoken: what the chat heard never turns bypass on, stops a session or becomes a
    // command, whatever its first character. Both are `literal`.
    // A known session's thread routes a word to it; anywhere else (truly top-level, or a
    // thread that is not a session) a word acts exactly as a top-level one would.
    const session = topLevel ? null : sessions.get(channel, thread);
    let command: Command | null = null;
    // The text that read as a word: what a suggestion shows back to the owner.
    let written = message.text;
    if (!message.literal) {
      command = parseCommand(message.text, message.bare);
      if (command === null) {
        command = parseCommand(message.plain, message.bare);
        written = message.plain;
      }
      // `/` alone is a prompt unless the chat suggests and a session's thread is where it was
      // typed: then it asks for every command. Suggestions are made nowhere else.
      if (command === null && session !== null && chat.capabilities.commandSuggestions) {
        if (isPrefixAlone(message.text) || isPrefixAlone(message.plain)) {
          command = { kind: "passthrough", text: "" };
        }
      }
    }
    return { session, command, written, outside: !topLevel && session === null };
  }

  /** What follows from a message read by `classify`; `ticket` is null for a word. */
  async function routeRead(
    message: InboundMessage,
    read: ReturnType<typeof classify>,
    ticket: Ticket | null,
    aborted: number,
  ): Promise<void> {
    const { ref, topLevel } = message;
    const { channel, thread } = ref;
    const { session, command, written, outside } = read;
    // One state for a word's lines and its failure: a word that opens the session fails under the
    // same prompt it answered.
    const answers = answering(message);
    if (command !== null && command.kind === "shell") {
      const typed = command;
      await talk.replyOnFailure(
        ref,
        () => shell(ref, typed, session, owned(ticket), message, answers),
        wordReport(ref, message),
      );
      return;
    }
    if (command !== null && command.kind !== "passthrough") {
      const typed = command;
      await talk.replyOnFailure(
        ref,
        () =>
          word(ref, message.id, typed, {
            session,
            outside,
            aborted,
            ticket,
            answers,
          }),
        wordReport(ref, message),
      );
      return;
    }
    // The agent's `/model`, `/effort` and `/advisor` at the top of a channel set its default
    // instead of opening a thread whose session would run them.
    if (command?.kind === "passthrough" && topLevel) {
      const setting = defaultsWord(command, agent, message.bare);
      if (setting !== null) {
        await talk.replyOnFailure(
          ref,
          () => others.defaults.set(channel, setting, answers),
          wordReport(ref, message),
        );
        return;
      }
    }
    // In a thread with a session the same words go to the session's own setters, which
    // check the value and answer with the thread's settings. An agent that cannot change its
    // effort live passes its own `/effort` through as typed.
    const inThread = session === null ? null : threadSetting(command, message.bare);
    if (inThread !== null && session !== null) {
      await talk.replyOnFailure(
        ref,
        () => others.defaults.thread(ref, session, inThread, message.id),
        wordReport(ref, message),
      );
      return;
    }
    if (command !== null) {
      const answer =
        hostOnly(command, names, agent.capabilities.commands) ??
        // A session not connected yet lists nothing: the agent's own list is known once it is.
        notOfferedAnswer(
          command,
          session?.commands ?? [],
          agent.words.notOffered,
          names,
          agent.capabilities.commands,
        );
      if (answer !== null) {
        // Answered where a word is: under the owner's message in a session's thread, for the
        // owner alone, and as a post in the channel anywhere else. No session starts.
        if (session !== null) await talk.tell(ref, answer);
        else await talk.inChannel(channel, answer, answering(message));
        return;
      }
    }
    if (session !== null) {
      // A prompt sent in a thread whose folder differs from the channel's current one is told
      // so, on every prompt: a line for the owner alone can vanish on reload, so a once-only
      // notice could mean never. `tell` never rejects, so a failed notice cannot drop the
      // prompt that follows it.
      const moved = oldFolderText(channel, session);
      if (moved !== null) await talk.tell(ref, moved);
      await submitToSession(
        message,
        session,
        command,
        { inThread: true, typed: written },
        owned(ticket),
      );
      return;
    }
    if (!topLevel) {
      // Anything but a daemon word, in a thread that holds no session: nowhere to send it.
      await talk.tell(ref, texts.NOT_A_SESSION);
      return;
    }
    // Before the thread's entry is written: an install under way starts no process, and a message
    // that would only start one changes nothing.
    if (state.channel(channel) !== null && (await sessions.refusesStarts())) {
      if (await dropped(owned(ticket), answering(message))) return;
      await talk.refuseRestarting(ref, answering(message));
      return;
    }
    // A stop during that wait, with the answer a start allows: no entry is written for it.
    if (await dropped(owned(ticket), answering(message))) return;
    const opened = sessions.open(channel, thread);
    if (opened === null) {
      await talk.unbound(channel, answering(message));
      return;
    }
    // What the owner chose for this thread with its first message (the app's message window), kept
    // beside the thread's entry until its session id is stored: a Cancel, a stop or a restart
    // before the first turn leaves it for his next message. The channel's defaults are not touched.
    if (message.start !== undefined && opened.neverRan && opened.startChoice === null) {
      opened.startChoice = message.start;
      state.setStart(channel, thread, message.start);
    }
    await submitToSession(
      message,
      opened,
      command,
      { inThread: false, typed: written },
      owned(ticket),
    );
  }

  const takeUp = afterRestart(deps, talk, sendPrompt, inFlight);

  return {
    // The read-back of what the chat was told is whole: what differs since is told now.
    caughtUp: async () => {
      sessions.recorder.tellAll();
      await takeUp();
    },
    // A failure of a prompt itself (or of the session it starts) lands in that session's
    // thread: it is the turn's one push. A word answers where it was typed instead.
    // `handled` follows the failure's reply, so that it lands in the thread before the prompt is closed.
    message: async (message) => {
      try {
        await talk.replyOnFailure(
          message.ref,
          () => route(message),
          // A top-level prompt no session holds answers through the channel, as a word does.
          message.topLevel ? failureReport(message) : undefined,
        );
      } finally {
        handled(message);
        // After the error line and the prompt's answer: the end of its work comes last.
        const ticket = ticketOf.get(message) ?? null;
        if (ticket !== null) unqueued.get(ticket)?.();
      }
    },
    suggestionPicked: next.picked,
  };
}
