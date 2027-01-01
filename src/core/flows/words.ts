/**
 * A word of the daemon's own: what each does, and where it is answered. Typed in the channel (or
 * in a thread that holds no session) it is answered by a normal post in the channel; typed
 * inside a session's thread it is answered for the owner alone under the owner's message, or by
 * a mark on it, so nothing rings a phone; `/stop` is answered by a post that stays in the
 * thread, and `/open` shares its file there. A word that only answers with a text can also be
 * asked by the app for the owner alone (`panelWord`), which posts nothing.
 */
import { type Report, ResumeRefused } from "../../agent/seam.ts";
import type { ChatInbound, MessageId, ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import {
  type Command,
  commandWord,
  helpText,
  parseCommand,
  type Shell,
  WORD,
  type Word,
  wordHelpLine,
} from "../commands.ts";
import { guideText } from "../guide.ts";
import { memoryText, skillsText } from "../loaded.ts";
import { oneLine, TITLE_LIMIT } from "../reply/words.ts";
import { SessionGone, StartsBlocked } from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { shareFile } from "../sessions/share.ts";
import { DEFAULT } from "../setup.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { OtherFlows } from "./contract.ts";
import type { InFlight } from "./in-flight.ts";
import { touchedBy } from "./open.ts";
import { switchMode } from "./set.ts";
import { channelStatus, channelWaits } from "./status.ts";
import { type FlowDeps, logger, type Talk } from "./talk.ts";

/** Where a word was typed. */
export interface WordPlace {
  /** The live session of the thread it was typed in; null in the channel, or in a thread with none. */
  readonly session: ThreadSession | null;
  /**
   * A thread that holds no session: a word typed there reads as being about that thread, so
   * the ones that act on the whole channel (`/stop`, `/resume`, `/bind` with a folder) say where
   * to send them, for the owner alone, and change nothing.
   */
  readonly outside: boolean;
  /** The prompts this word aborted before they reached a session (a `/stop`); 0 for any other. */
  readonly aborted: number;
  /** A mode word's own in a session's thread: its sender's removal, or a stop, aborts it. */
  readonly signal?: AbortSignal | undefined;
  /** The top-level prompt this word answers, which its channel lines are drawn under; undefined elsewhere. */
  readonly answers: MessageId | undefined;
}

/**
 * The answer to a `/stop` that stopped something: with the goal the session still has, which
 * the stop leaves set and the next message resumes, as the terminal's Esc does (measured
 * 2026-10-20, Claude Code 2.1.303).
 */
function stoppedText(goal: string | null, deps: FlowDeps, ends: readonly string[]): string {
  // The agents the stop ended that no reply was open to say, as the model wrote their tasks.
  const said = [texts.STOPPED_THREAD, ...ends.map((end) => deps.chat.escape(end, "notice"))];
  const head = said.join("\n");
  if (goal === null) return head;
  // The owner's own words: a mention or a mark in them must not act in the notice.
  const condition = deps.chat.escape(oneLine(goal, TITLE_LIMIT), "notice");
  const clear = deps.agent.words.goalClear;
  const line =
    clear === null
      ? fill(texts.GOAL_STILL_ACTIVE, { condition })
      : fill(texts.GOAL_STILL_ACTIVE_CLEAR, { condition, clear });
  return `${head}\n${line}`;
}

/**
 * What a word does. `message` is the word's own message in the chat. A shell command is no word
 * of this flow: it waits in the thread's order, as a prompt does (`messages`).
 */
export type WordFlow = (
  ref: ThreadRef,
  message: MessageId,
  command: Exclude<Word, Shell>,
  place: WordPlace,
) => Promise<void>;

/**
 * The words this agent and this chat cannot serve: each is refused when typed, and neither
 * `/help` nor a suggestion offers it.
 */
export function unservedWords(deps: FlowDeps, others: OtherFlows): ReadonlySet<string> {
  const { chat, agent } = deps;
  const unserved = new Set<string>();
  if (agent.capabilities.permissionModes.bypass === null) unserved.add(WORD.bypass);
  if (agent.capabilities.permissionModes.plan === null) unserved.add(WORD.plan);
  if (!agent.capabilities.sessionListing) unserved.add(WORD.resume);
  if (!agent.capabilities.loadedContext) {
    unserved.add(WORD.memory);
    unserved.add(WORD.skills);
  }
  if (!chat.capabilities.fileUpload) unserved.add(WORD.open);
  if (!agent.capabilities.shellCommands || !deps.shellCommands) unserved.add(WORD.shell);
  // A daemon built without a way to update itself offers no `/pardner`.
  if (others.pardner === undefined) unserved.add(WORD.pardner);
  return unserved;
}

/**
 * A stop's answer given the prompts it aborted on their way: they were told `Not sent.` already,
 * so a session that had nothing running answers null (nothing more to say), not false.
 */
function folded(result: boolean | null, aborted: number): boolean | null {
  return result === false && aborted > 0 ? null : result;
}

/**
 * `/stop` inside a session's thread: either answer is a post that stays (a line for the owner
 * alone is gone on reload). False when nothing was stopped; when only a hold was cancelled or
 * messages not sent were dropped (null from the session, which said `Not sent.` or the note
 * itself) nothing is posted and the work counts as cut. `quiet` posts neither line.
 */
export function threadStop(
  deps: FlowDeps,
  talk: Talk,
): (
  ref: ThreadRef,
  session: ThreadSession,
  aborted: number,
  options?: StopOptions,
) => Promise<boolean> {
  return async (ref, session, aborted, { quiet = false, removal = false } = {}) => {
    let stopped = folded(await session.stop({ removal }), aborted);
    // The answer goes under the ending and turn-end message of the reply the stop cut short.
    if (stopped) await session.stopLanded();
    stopped = await deps.sessions.giveUp(session, stopped, quiet);
    if (stopped !== null && !quiet) {
      const said = stopped
        ? stoppedText(session.goal, deps, session.takeStopEnds())
        : texts.NOTHING_TO_STOP_THREAD;
      await talk.tell(ref, said, { stays: true });
    }
    return stopped !== false;
  };
}

/** How the core asks a stop of its own to run (`removed`), which says nothing and leaves no work. */
export interface StopOptions {
  /**
   * Neither "nothing to stop" nor the stopped line is written; the chat says why it stopped.
   * The line of a scheduled loop that pauses with the session stays: it tells the owner what resumes.
   */
  readonly quiet?: boolean;
  /**
   * After the stop, in every path (a stop that fails included), the session's process ends and its
   * work with it, a scheduled job too. The thread's entry and session id stay: the next message resumes it.
   */
  readonly close?: boolean;
  /** A removal asks it (#771): what the session ends unsent says a device was removed. */
  readonly removal?: boolean;
}

/**
 * `ChatInbound.stop`: the word's stop. A thread being deleted gets no post, which would outlive
 * it. A failure is told in the thread, as the word's is, and counts as stopped: work may be cut.
 * With `close` the session's process ends after the stop, a failed one included, whatever the
 * session was doing: an idle session that believes a scheduled job would keep it open. The close
 * is `Session.close`, silent, the thread kept: `endWithProcess` refuses while the session is busy,
 * which it still is after an interrupt.
 */
export function inboundStop(
  deps: FlowDeps,
  talk: Talk,
  inFlight: InFlight,
): (ref: ThreadRef, options?: StopOptions) => Promise<boolean> {
  const stopThread = threadStop(deps, talk);
  return async (ref, { quiet = false, close = false, removal = false } = {}) => {
    // (sync) First: what was handed over before this stop and has not reached a session.
    const aborted = inFlight.abortThread(ref);
    if (deps.sessions.held(ref.channel, ref.thread)) return aborted > 0;
    const session = deps.sessions.get(ref.channel, ref.thread);
    if (session === null) {
      if (aborted > 0) return true;
      if (!quiet) await talk.tell(ref, texts.NOTHING_TO_STOP_THREAD, { stays: true });
      return false;
    }
    let stopped = true;
    try {
      await talk.replyOnFailure(
        ref,
        async () => {
          stopped = await stopThread(ref, session, aborted, { quiet, removal });
        },
        (told) => talk.tell(ref, told),
      );
    } finally {
      if (close) await session.close(texts.ENDED_IDLE, false, true, false, { removal });
    }
    return stopped;
  };
}

/**
 * The text of each word that only answers with one. The channel's path posts it where the word was
 * typed; `panelWord` hands it to the app's request.
 */
function wordTexts(deps: FlowDeps, talk: Talk, others: OtherFlows) {
  const { chat, agent, names } = deps;
  const unserved = unservedWords(deps, others);
  const help = async (session: ThreadSession | null, query: string): Promise<string> => {
    if (session !== null) await session.ensureConnected();
    return helpText(
      session === null ? null : session.commands,
      query,
      (text) => chat.escape(text, "reference"),
      (text) => chat.code(text, "reference"),
      names,
      agent.capabilities.commands,
      unserved,
      agent.capabilities.folderTrust,
    );
  };
  return {
    unserved,
    help,
    guide(): string {
      const have = agent.capabilities;
      return guideText(names, {
        folderTrust: have.folderTrust,
        bypass: have.permissionModes.bypass !== null,
        plan: have.permissionModes.plan !== null,
        modelWord: have.models ? agent.words.model : null,
        effortWord: have.effortLevels.length > 0 ? agent.words.effort : null,
        commands: have.commands,
        questions: have.questions,
        backgroundTasks: have.backgroundTasks,
        sessionListing: have.sessionListing,
        loadedContext: have.loadedContext,
        fileUpload: chat.capabilities.fileUpload,
        ...(chat.fileLimit !== undefined && { fileLimit: chat.fileLimit }),
        shell: have.shellCommands && deps.shellCommands,
        updates: others.pardner !== undefined,
      });
    },
    /** `/status` outside a session's thread: the channel's, null when it is bound to nothing. */
    channelStatus: channelStatus(deps, talk),
    /** What a stop waits for in that channel, which the status says apart. */
    channelWaits: channelWaits(talk),
    /** `/memory` or `/skills`: the list of the session, or the sentence that says why there is none. */
    async loaded(session: ThreadSession | null, kind: "memory" | "skills"): Promise<string> {
      if (session === null) return texts.LOADED_TOP_LEVEL;
      if (!agent.capabilities.loadedContext) return named(texts.LOADED_UNAVAILABLE, names);
      const loaded = await session.loaded();
      const shown = (text: string) => chat.escape(text, "reference");
      return kind === "memory"
        ? memoryText(loaded, session.directory, shown)
        : skillsText(loaded, session.commands, shown);
    },
    /** Bare `/pardner`: the daemon's state, or the help where it cannot update itself. */
    pardner(session: ThreadSession | null): Promise<string> {
      return others.pardner === undefined ? help(session, "") : others.pardner.show();
    },
  };
}

/** A word that answers with a text and changes nothing: what the app may ask for the owner alone. */
type TextWord = Extract<
  Word,
  { kind: "help" | "guide" | "status" | "memory" | "skills" | "pardner" }
>;

const answersText = (command: Command): command is TextWord =>
  command.kind === "help" ||
  command.kind === "guide" ||
  command.kind === "status" ||
  command.kind === "memory" ||
  command.kind === "skills" ||
  // `/pardner update` and `restart` post their offers in the channel.
  (command.kind === "pardner" && command.action === "show");

/**
 * The text of a report of the agent's (`AgentBackend.reports`): one about a session is asked of
 * the thread's, and refused where there is none. A report starts an agent process, so it passes
 * what a session's start passes and is refused with its words: a session's folder is there,
 * readable and trusted, and no update blocks a start. Once `signal` is aborted nothing is read
 * (the answer is empty), and the read under way is told.
 */
async function reportText(
  deps: FlowDeps,
  report: Report,
  channel: string,
  thread: string | undefined,
  signal?: AbortSignal,
): Promise<string> {
  const { sessions } = deps;
  let read: () => Promise<string>;
  if (report.about === "account") {
    // In no folder of the owner's and with none of their settings, so there is none to check.
    read = () => report.read(signal);
  } else {
    const session = thread === undefined ? null : sessions.get(channel, thread);
    const id =
      thread === undefined ? null : (deps.state.thread(channel, thread)?.sessionId ?? null);
    if (session === null || id === null) return texts.NOT_A_SESSION;
    const unavailable = await sessions.unavailable(session.directory);
    if (unavailable !== null) throw unavailable;
    const model = session.knownSettings()?.model;
    const about = {
      folder: session.directory,
      session: id,
      model: model === undefined || model === DEFAULT ? null : model,
    };
    read = () => report.read(about, signal);
  }
  const blocked = await sessions.startGate();
  // No await between these checks and the read's start: an install may begin meanwhile.
  if (blocked()) throw new StartsBlocked();
  if (signal?.aborted) return "";
  try {
    return await read();
  } catch (error) {
    // The session is gone from the agent's side, said as a thread's next message would say it.
    if (error instanceof ResumeRefused) throw new SessionGone(deps.names, { cause: error });
    if (signal?.aborted) throw error;
    // Every other failure of a read is a report with no answer; its code alone says nothing.
    logger.warning(`a report got no answer in ${channel}/${thread ?? ""}: ${errorName(error)}`);
    const late = error instanceof Error && error.name === "TimeoutError";
    return late ? texts.REPORT_TIMED_OUT : texts.REPORT_UNANSWERED;
  }
}

/**
 * `ChatInbound.panelWord`: the text the channel's path would post for the word `line`, or the
 * agent's report for a command of its own it answers so, at the place `about` names. It posts
 * nothing and opens no session. Undefined for any other line, which does nothing, and once the
 * daemon has stopped.
 */
export function panelWord(
  deps: FlowDeps,
  talk: Talk,
  others: OtherFlows,
): NonNullable<ChatInbound["panelWord"]> {
  const say = wordTexts(deps, talk, others);
  const text = async (command: TextWord, channel: string, session: ThreadSession | null) => {
    switch (command.kind) {
      case "help":
        return say.help(session, command.query);
      case "guide":
        return say.guide();
      case "status": {
        if (session !== null) return session.status();
        const status = await say.channelStatus(channel);
        if (status === null) return talk.unboundText();
        return [status, await say.channelWaits(channel)].filter(Boolean).join("\n\n");
      }
      case "memory":
      case "skills":
        return say.loaded(session, command.kind);
      case "pardner":
        return say.pardner(session);
    }
  };
  // What answers `line`, or undefined for a line that is no word to answer.
  const answerOf = (
    line: string,
    channel: string,
    thread: string | undefined,
    signal: AbortSignal | undefined,
  ) => {
    const command = parseCommand(line);
    if (command === null) return undefined;
    if (answersText(command)) {
      const session = thread === undefined ? null : deps.sessions.get(channel, thread);
      return () => text(command, channel, session);
    }
    // A report takes no argument.
    if (command.kind !== "passthrough" || commandWord(command.text) !== command.text) {
      return undefined;
    }
    const report = deps.agent.reports?.get(command.text.toLowerCase());
    return report && (() => reportText(deps, report, channel, thread, signal));
  };
  return async ({ channel, thread }, line, signal) => {
    const answer = answerOf(line, channel, thread, signal);
    if (answer === undefined || talk.stopped) return undefined;
    let markdown: string | undefined;
    // A failure is the answer, in the words the thread would be told.
    await talk.replyOnFailure(
      { channel, thread: thread ?? "" },
      async () => {
        try {
          markdown = await answer();
        } catch (error) {
          // A read cut short because nobody asks any more is no failure to tell.
          if (!signal?.aborted) throw error;
        }
      },
      async (told) => {
        markdown = told;
      },
    );
    return markdown === undefined || talk.stopped || signal?.aborted ? undefined : { markdown };
  };
}

export function wordFlow(deps: FlowDeps, talk: Talk, others: OtherFlows): WordFlow {
  const { chat, agent, sessions, state, names } = deps;
  const say = wordTexts(deps, talk, others);
  const stopThread = threadStop(deps, talk);
  const { unserved } = say;

  // `/open <path>` shares the file by the rule of a click on a call's line. `message`: the word's own.
  const shareTyped = async (
    ref: ThreadRef,
    session: ThreadSession,
    target: string,
    message: MessageId,
  ) => {
    const thread = chat.thread(ref);
    const limit = chat.fileLimit;
    const share = thread.share?.bind(thread);
    if (share === undefined || limit === undefined) {
      await talk.tell(ref, named(texts.OPEN_UNAVAILABLE, names));
    } else if (target === "") {
      await talk.tell(ref, texts.OPEN_NEEDS_PATH);
    } else {
      const said = await shareFile(
        session.directory,
        session.workingDirectory ?? session.directory,
        {
          share: (file) => share({ ...file, prompt: message }),
          written: () => thread.written(),
        },
        limit,
        target,
        deps.stopped,
        (text) => chat.code(text, "notice"),
        touchedBy(
          deps,
          session.directory,
          state.thread(ref.channel, ref.thread)?.sessionId ?? null,
        ),
        texts.OPEN_NOT_OPENABLE,
      );
      await talk.tell(ref, said);
    }
  };
  /** What a `/plan` or `/bypass-permissions` typed in a thread answers: the line, and the mark when it took. */
  const switched = async (
    ref: ThreadRef,
    message: MessageId,
    done: Awaited<ReturnType<typeof switchMode>>,
  ): Promise<void> => {
    // A removed sender's word is answered by nothing.
    if (done.line === "") return;
    // Both: the line says what changed and is gone on reload, the mark stays.
    if (done.took) await talk.acknowledge(ref, message);
    const carried = "settings" in done ? { settings: done.settings } : {};
    await talk.tell(ref, done.line, { ...carried, answers: message });
  };
  const pardner = others.pardner;

  return async (ref, message, command, { session, outside, aborted, answers, signal }) => {
    const { channel, thread } = ref;
    const where = session === null ? null : thread;
    const quiet = session !== null;
    const showHelp = async (query: string): Promise<void> => {
      await talk.say(channel, where, await say.help(session, query), {
        ownerOnly: quiet,
        answers,
      });
    };
    switch (command.kind) {
      case "help":
        await showHelp(command.query);
        return;
      case "invalid": {
        // A mistyped word gets its own help line and the rule it broke; the full list only when
        // no word was typed.
        const line =
          command.word === null || unserved.has(command.word)
            ? null
            : wordHelpLine(command.word, names, agent.capabilities.folderTrust);
        if (line === null) {
          await showHelp("");
        } else {
          await talk.say(channel, where, [line, command.rule].filter(Boolean).join("\n"), {
            ownerOnly: quiet,
            answers,
          });
        }
        return;
      }
      case "guide":
        await talk.say(channel, where, say.guide(), { ownerOnly: quiet, answers });
        return;
      case "bind":
        if (session !== null || (outside && command.path)) {
          await talk.tell(ref, fill(texts.WORD_IN_THREAD, { word: WORD.bind }));
        } else if (command.path) {
          await others.bind.to(channel, command.path, answers);
        } else {
          await others.bind.list(channel, answers);
        }
        return;
      case "unbind":
        if (session !== null || outside) {
          await talk.tell(ref, fill(texts.WORD_IN_THREAD, { word: WORD.unbind }));
        } else {
          await others.bind.unbind(channel, answers);
        }
        return;
      case "bypass": {
        if (session === null) {
          // At the top of the channel the word sets its default; in a thread with no session it
          // has nothing to switch.
          if (outside) await talk.inChannel(channel, texts.BYPASS_NO_SESSION, answers);
          else await others.defaults.set(channel, { kind: "bypass", on: command.on }, answers);
          return;
        }
        const done = await switchMode(session, "bypass", command.on, names, signal);
        await switched(ref, message, done);
        return;
      }
      case "plan": {
        if (command.on === null) {
          if (session === null) await talk.inChannel(channel, texts.PLAN_TAKES_NO_TEXT, answers);
          else await talk.tell(ref, texts.PLAN_TAKES_NO_TEXT, { answers: message });
          return;
        }
        if (session === null) {
          if (outside) await talk.inChannel(channel, texts.PLAN_NO_SESSION, answers);
          else await others.defaults.set(channel, { kind: "plan", on: command.on }, answers);
          return;
        }
        const done = await switchMode(session, "plan", command.on, names, signal);
        await switched(ref, message, done);
        return;
      }
      case "status": {
        if (session !== null) {
          await talk.say(channel, thread, await session.status(), { ownerOnly: true });
          return;
        }
        const status = await say.channelStatus(channel);
        if (status === null) {
          await talk.unbound(channel, answers);
          return;
        }
        await talk.inChannel(channel, status, answers);
        const waits = await say.channelWaits(channel);
        if (waits !== null) await talk.inChannel(channel, waits, answers);
        return;
      }
      case "stop":
        if (outside) {
          // A new thread whose prompt was still on its way: that prompt was told `Not sent.`
          if (aborted === 0) await talk.tell(ref, texts.STOP_OUTSIDE_SESSION);
        } else if (session === null) {
          const stopped = folded(await sessions.stopChannel(channel), aborted);
          // null: only a hold was cancelled or unsent messages were dropped somewhere in the
          // channel (`Not sent.` or the note, from the session); no second notice, since nothing
          // the agent was doing stopped.
          if (stopped !== null) {
            await talk.inChannel(
              channel,
              stopped ? texts.STOPPED_CHANNEL : texts.NOTHING_TO_STOP,
              answers,
            );
          }
        } else {
          await stopThread(ref, session, aborted);
        }
        return;
      case "memory":
      case "skills": {
        const text = await say.loaded(session, command.kind);
        if (session === null) await talk.inChannel(channel, text, answers);
        else if (!agent.capabilities.loadedContext) await talk.tell(ref, text);
        else await talk.say(channel, thread, text, { ownerOnly: true });
        return;
      }
      case "terminal":
        if (session === null) {
          await talk.inChannel(channel, texts.TERMINAL_TOP_LEVEL, answers);
        } else {
          await others.terminal.move(ref, session, message);
        }
        return;
      case "open":
        if (session === null) {
          await talk.inChannel(channel, texts.OPEN_TOP_LEVEL, answers);
        } else {
          await shareTyped(ref, session, command.target, message);
        }
        return;
      case "pardner":
        if (pardner === undefined) {
          await showHelp("");
        } else if (command.action === "show") {
          await talk.say(channel, where, await say.pardner(session), {
            ownerOnly: quiet,
            answers,
          });
        } else if (session !== null || outside) {
          // The offer lives in the channel, so a word that makes one is refused in a thread.
          const word = `${WORD.pardner} ${command.action}`;
          await talk.tell(ref, fill(texts.WORD_IN_THREAD, { word }));
        } else if (command.action === "update") {
          await pardner.update(channel, answers);
        } else {
          await pardner.restart(ref, answers);
        }
        return;
      case "resume":
        if (session !== null || outside) {
          await talk.tell(ref, fill(texts.WORD_IN_THREAD, { word: WORD.resume }));
        } else {
          await others.resume.word(ref, command.target, answers);
        }
        return;
    }
  };
}
