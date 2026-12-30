/**
 * A word of the daemon's own: what each does, and where it is answered. Typed in the channel (or
 * in a thread that holds no session) it is answered by a normal post in the channel; typed
 * inside a session's thread it is answered for the owner alone under the owner's message, or by
 * a mark on it, so nothing rings a phone; `/stop` is answered by a post that stays in the
 * thread, and `/open` shares its file there. A word that only answers with a text can also be
 * asked by the app for the owner alone (`panelWord`), which posts nothing.
 */
import type { ChatInbound, MessageId, ThreadRef } from "../../chat/seam.ts";
import {
  type Command,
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
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanJustApproved,
  PlanNotSet,
  PlanUnavailable,
} from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { shareFile } from "../sessions/share.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { OtherFlows } from "./contract.ts";
import type { InFlight } from "./in-flight.ts";
import { touchedBy } from "./open.ts";
import { channelStatus, channelWaits } from "./status.ts";
import type { FlowDeps, Talk } from "./talk.ts";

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
 * `ChatInbound.panelWord`: the text the channel's path would post for the word `line`, at the
 * place `about` names. It posts nothing and opens no session. Undefined for any other line, which
 * does nothing, and once the daemon has stopped.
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
  return async ({ channel, thread }, line) => {
    const command = parseCommand(line);
    if (command === null || !answersText(command) || talk.stopped) return undefined;
    const session = thread === undefined ? null : deps.sessions.get(channel, thread);
    let markdown: string | undefined;
    // A failure is the answer, in the words the thread would be told.
    await talk.replyOnFailure(
      { channel, thread: thread ?? "" },
      async () => {
        markdown = await text(command, channel, session);
      },
      async (told) => {
        markdown = told;
      },
    );
    return markdown === undefined || talk.stopped ? undefined : { markdown };
  };
}

export function wordFlow(deps: FlowDeps, talk: Talk, others: OtherFlows): WordFlow {
  const { chat, agent, sessions, state, names } = deps;
  const say = wordTexts(deps, talk, others);
  const stopThread = threadStop(deps, talk);
  const { unserved } = say;

  // `/open <path>` shares the file by the rule of a click on a call's line.
  const shareTyped = async (ref: ThreadRef, session: ThreadSession, target: string) => {
    const thread = chat.thread(ref);
    const limit = chat.fileLimit;
    if (thread.share === undefined || limit === undefined) {
      await talk.tell(ref, named(texts.OPEN_UNAVAILABLE, names));
    } else if (target === "") {
      await talk.tell(ref, texts.OPEN_NEEDS_PATH);
    } else {
      const said = await shareFile(
        session.directory,
        session.workingDirectory ?? session.directory,
        { share: thread.share.bind(thread), written: () => thread.written() },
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
  const pardner = others.pardner;

  return async (ref, message, command, { session, outside, aborted, answers }) => {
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
        let switched: boolean;
        try {
          switched = await session.switchBypass(command.on);
        } catch (error) {
          const refusal =
            error instanceof BypassUnavailable
              ? named(texts.BYPASS_UNAVAILABLE, names)
              : error instanceof BypassWaitsForPlan
                ? texts.BYPASS_WAITS_FOR_PLAN
                : error instanceof PlanJustApproved
                  ? texts.PLAN_JUST_APPROVED
                  : null;
          if (refusal === null) throw error;
          await talk.tell(ref, refusal, { answers: message });
          return;
        }
        if (!switched) {
          // The start writes its own choice over the switch (`applyChoice`): one flipped before
          // it would not hold, so the word changed nothing.
          await talk.tell(ref, texts.BYPASS_BEFORE_START, { answers: message });
        } else if (session.planning) {
          // The word said what follows the plan's approval: plan stays on.
          await talk.acknowledge(ref, message);
          await talk.tell(
            ref,
            named(command.on ? texts.BYPASS_ON_PLANNING : texts.BYPASS_OFF_PLANNING, names),
            { settings: session.knownSettings(), answers: message },
          );
        } else if (session.bypassInForce !== command.on) {
          // The choice is stored, but the agent answered another mode: no mark, since nothing
          // took effect, and the line names the mode the session is in.
          await talk.tell(
            ref,
            texts.fill(named(texts.BYPASS_KEPT_MODE, names), { mode: session.mode }),
            { settings: session.knownSettings(), answers: message },
          );
        } else {
          // Both: the line says what changed and is gone on reload, the mark stays.
          await talk.acknowledge(ref, message);
          await talk.tell(
            ref,
            command.on ? texts.BYPASS_ON_THREAD : named(texts.BYPASS_OFF_THREAD, names),
            { settings: session.knownSettings(), answers: message },
          );
        }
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
        let switched: boolean;
        try {
          switched = await session.switchPlan(command.on);
        } catch (error) {
          const refusal =
            error instanceof PlanUnavailable
              ? named(texts.PLAN_UNAVAILABLE, names)
              : error instanceof PlanNotSet
                ? named(texts.PLAN_ON_LOST, names)
                : error instanceof PlanJustApproved
                  ? texts.PLAN_JUST_APPROVED
                  : null;
          if (refusal === null) throw error;
          await talk.tell(ref, refusal, { answers: message });
          return;
        }
        if (!switched) {
          await talk.tell(ref, texts.PLAN_BEFORE_START, { answers: message });
        } else if (command.on && !session.planning) {
          // The agent answered another mode: plan is not on, and the switch is as it was.
          await talk.tell(ref, fill(named(texts.PLAN_KEPT_MODE, names), { mode: session.mode }), {
            settings: session.knownSettings(),
            answers: message,
          });
        } else {
          await talk.acknowledge(ref, message);
          const line = command.on
            ? named(
                session.bypassAfterPlan ? texts.PLAN_ON_THREAD_BYPASS : texts.PLAN_ON_THREAD,
                names,
              )
            : session.bypassInForce
              ? named(texts.PLAN_OFF_TO_BYPASS, names)
              : texts.PLAN_OFF_THREAD;
          await talk.tell(ref, line, {
            settings: session.knownSettings(),
            answers: message,
          });
        }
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
          await others.terminal.move(ref, session);
        }
        return;
      case "open":
        if (session === null) {
          await talk.inChannel(channel, texts.OPEN_TOP_LEVEL, answers);
        } else {
          await shareTyped(ref, session, command.target);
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
