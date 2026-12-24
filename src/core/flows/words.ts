/**
 * A word of the daemon's own: what each does, and where it is answered. Typed in the channel (or
 * in a thread that holds no session) it is answered by a normal post in the channel; typed
 * inside a session's thread it is answered for the owner alone under the owner's message, or by
 * a mark on it, so nothing rings a phone; `/stop` is answered by a post that stays in the
 * thread, and `/open` shows its files there.
 */
import { ChatError, type MessageId, type StopOptions, type ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { helpText, type Shell, WORD, type Word, wordHelpLine } from "../commands.ts";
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
import type { ForkFlow, NextFlow, OtherFlows } from "./contract.ts";
import type { InFlight, Ticket } from "./in-flight.ts";
import { touchedBy } from "./open.ts";
import { channelStatus } from "./status.ts";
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
  /** The word's own ticket, taken by `/fork` only: a stop of its thread ends the wait. */
  readonly ticket: Ticket | null;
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
  if (!agent.capabilities.sessionForks || !chat.capabilities.threadOpen) unserved.add(WORD.fork);
  if (!chat.capabilities.fileUpload) unserved.add(WORD.open);
  // The daemon's git runs only in a repository the agent's record of trust names.
  if (
    !chat.capabilities.fileUpload ||
    !chat.capabilities.threadLists ||
    !agent.capabilities.folderTrust
  ) {
    unserved.add(WORD.diff);
  }
  // The prompts are listed in the thread; the agent restores files or cuts the conversation.
  if (
    !chat.capabilities.threadLists ||
    (!agent.capabilities.fileRestore && !agent.capabilities.conversationRewind)
  ) {
    unserved.add(WORD.rewind);
  }
  if (!chat.capabilities.threadLists || !agent.capabilities.nextPrompts) {
    unserved.add(WORD.next);
  }
  if (!chat.capabilities.threadTags) {
    unserved.add(WORD.tag);
    unserved.add(WORD.untag);
  }
  if (!chat.capabilities.threadPins) {
    unserved.add(WORD.pin);
    unserved.add(WORD.unpin);
  }
  if (!chat.capabilities.threadDelete) unserved.add(WORD["delete-thread"]);
  if (!chat.capabilities.channelClean) unserved.add(WORD["clean-channel"]);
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
): (ref: ThreadRef, session: ThreadSession, aborted: number, quiet?: boolean) => Promise<boolean> {
  return async (ref, session, aborted, quiet = false) => {
    let stopped = folded(await session.stop(), aborted);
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
  return async (ref, { quiet = false, close = false } = {}) => {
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
          stopped = await stopThread(ref, session, aborted, quiet);
        },
        (told) => talk.tell(ref, told),
      );
    } finally {
      if (close) await session.close(texts.ENDED_IDLE, false, true, false);
    }
    return stopped;
  };
}

export function wordFlow(
  deps: FlowDeps,
  talk: Talk,
  others: OtherFlows,
  fork: ForkFlow,
  next: NextFlow,
): WordFlow {
  const { chat, agent, sessions, state, names } = deps;
  const status = channelStatus(deps, talk);
  const stopThread = threadStop(deps, talk);
  const unserved = unservedWords(deps, others);

  // `/open <path>` in a chat with no picker shares the file by the rule of a click on a call's line.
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

  /**
   * The agent's own tag for the session, once the chat shows the change. A thread whose session
   * has no id yet has nothing to tag, and an agent that declares no `sessionTags` keeps none; a
   * failure leaves the chat's change standing and is told to the owner alone.
   */
  async function mirrorTag(ref: ThreadRef, session: ThreadSession, tag: string | null) {
    if (!agent.capabilities.sessionTags || agent.tagSession === undefined) return;
    const id = state.thread(ref.channel, ref.thread)?.sessionId;
    if (id === null || id === undefined) return;
    try {
      await agent.tagSession(session.directory, id, tag);
    } catch (error) {
      logger.warning(
        `could not tag the agent's session of ${ref.channel}/${ref.thread}: ${errorName(error)}`,
      );
      await talk.tell(ref, named(texts.TAG_AGENT_FAILED, names));
    }
  }

  return async (ref, message, command, { session, outside, aborted, ticket, answers }) => {
    const { channel, thread } = ref;
    const where = session === null ? null : thread;
    const quiet = session !== null;
    const showHelp = async (query: string): Promise<void> => {
      if (session !== null) await session.ensureConnected();
      const commands = session === null ? null : session.commands;
      await talk.say(
        channel,
        where,
        helpText(
          commands,
          query,
          (text) => chat.escape(text, "reference"),
          (text) => chat.code(text, "reference"),
          names,
          agent.capabilities.commands,
          unserved,
          agent.capabilities.folderTrust,
        ),
        { ownerOnly: quiet, answers },
      );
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
      case "guide": {
        const have = agent.capabilities;
        const offered = {
          folderTrust: have.folderTrust,
          bypass: have.permissionModes.bypass !== null,
          plan: have.permissionModes.plan !== null,
          modelWord: have.models ? agent.words.model : null,
          effortWord: have.effortLevels.length > 0 ? agent.words.effort : null,
          advisorWord: have.advisor ? agent.words.advisor : null,
          commands: have.commands,
          questions: have.questions,
          backgroundTasks: have.backgroundTasks,
          sessionListing: have.sessionListing,
          loadedContext: have.loadedContext,
          forks: !unserved.has(WORD.fork),
          fileUpload: chat.capabilities.fileUpload,
          filePicker: chat.openFile !== undefined,
          ...(chat.fileLimit !== undefined && { fileLimit: chat.fileLimit }),
          diff: !unserved.has(WORD.diff),
          rewind: !unserved.has(WORD.rewind),
          next: !unserved.has(WORD.next),
          threadTags: chat.capabilities.threadTags,
          threadPins: chat.capabilities.threadPins,
          threadDelete: chat.capabilities.threadDelete,
          channelClean: chat.capabilities.channelClean,
          shell: have.shellCommands && deps.shellCommands,
          updates: pardner !== undefined,
        };
        await talk.say(channel, where, guideText(names, offered), {
          ownerOnly: quiet,
          answers,
        });
        return;
      }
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
      case "status":
        if (session === null) await status(channel, answers);
        else await talk.say(channel, thread, await session.status(), { ownerOnly: true });
        return;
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
      case "skills":
        if (session === null) {
          await talk.inChannel(channel, texts.LOADED_TOP_LEVEL, answers);
        } else if (!agent.capabilities.loadedContext) {
          await talk.tell(ref, named(texts.LOADED_UNAVAILABLE, names));
        } else {
          const loaded = await session.loaded();
          const shown = (text: string) => chat.escape(text, "reference");
          const text =
            command.kind === "memory"
              ? memoryText(loaded, session.directory, shown)
              : skillsText(loaded, session.commands, shown);
          await talk.say(channel, thread, text, { ownerOnly: true });
        }
        return;
      case "fork":
        if (session === null) {
          await talk.inChannel(channel, texts.FORK_TOP_LEVEL, answers);
        } else {
          if (ticket === null) throw new TypeError("a /fork reached its flow with no ticket");
          await fork.word(ref, message, session, command.prompt, ticket);
        }
        return;
      case "diff":
        if (session === null) {
          await talk.inChannel(channel, texts.DIFF_TOP_LEVEL, answers);
        } else {
          await others.diff.word(ref, session);
        }
        return;
      case "rewind":
        if (session === null) {
          await talk.inChannel(channel, texts.REWIND_TOP_LEVEL, answers);
        } else {
          await others.rewind.word(ref, session);
        }
        return;
      case "next":
        if (session === null) {
          await talk.inChannel(channel, texts.NEXT_TOP_LEVEL, answers);
        } else {
          await next.word(ref, session);
        }
        return;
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
        } else if (!chat.capabilities.fileUpload) {
          await talk.tell(ref, named(texts.OPEN_UNAVAILABLE, names));
        } else if (chat.openFile === undefined) {
          await shareTyped(ref, session, command.target);
        } else {
          await chat.openFile(ref, session.directory, command.target);
        }
        return;
      case "tag":
      case "untag": {
        if (session === null) {
          await talk.inChannel(channel, texts.TAG_TOP_LEVEL, answers);
          return;
        }
        if (!chat.capabilities.threadTags || chat.tagThread === undefined) {
          await talk.tell(ref, named(texts.TAG_UNAVAILABLE, names));
          return;
        }
        const tag = command.kind === "tag" ? command.name : null;
        // The chat first, since it is what the owner sees. Its refusal is the chat's, not the
        // agent's, which the reply to any other failure of a word would name.
        try {
          await chat.tagThread(ref, tag);
        } catch (error) {
          if (!(error instanceof ChatError)) throw error;
          await talk.tell(ref, fill(named(texts.TAG_FAILED, names), { error: error.name }));
          return;
        }
        await mirrorTag(ref, session, tag);
        await talk.acknowledge(ref, message);
        return;
      }
      case "pin":
      case "unpin": {
        if (session === null) {
          await talk.inChannel(channel, texts.PIN_TOP_LEVEL, answers);
          return;
        }
        if (!chat.capabilities.threadPins || chat.pinThread === undefined) {
          await talk.tell(ref, named(texts.PIN_UNAVAILABLE, names));
          return;
        }
        try {
          await chat.pinThread(ref, command.kind === "pin");
        } catch (error) {
          if (!(error instanceof ChatError)) throw error;
          await talk.tell(ref, fill(named(texts.PIN_FAILED, names), { error: error.name }));
          return;
        }
        await talk.acknowledge(ref, message);
        return;
      }
      case "delete-thread":
        if (session === null && !outside) {
          await talk.inChannel(channel, texts.DELETE_THREAD_TOP_LEVEL, answers);
        } else if (!chat.capabilities.threadDelete || chat.deleteThread === undefined) {
          await talk.tell(ref, named(texts.DELETE_THREAD_UNAVAILABLE, names));
        } else if (outside && sessions.held(channel, thread)) {
          // A delete of the thread already runs.
          await talk.tell(ref, texts.DELETE_THREAD_BUSY);
        } else if (outside && !state.channels().includes(channel)) {
          await talk.tell(ref, texts.DELETE_THREAD_UNBOUND);
        } else if (session?.inUse) {
          // Refused before the owner is asked; the delete checks again on their yes, since the
          // thread may have started working meanwhile.
          await talk.tell(ref, texts.DELETE_THREAD_BUSY);
        } else {
          // A thread with no session is the chat's to judge: it deletes one `state.json` no
          // longer holds only when it can tell the thread is the daemon's.
          await chat.deleteThread(ref);
        }
        return;
      case "clean-channel":
        if (session !== null || outside) {
          await talk.tell(ref, fill(texts.WORD_IN_THREAD, { word: WORD["clean-channel"] }));
        } else if (!chat.capabilities.channelClean || chat.cleanChannel === undefined) {
          await talk.inChannel(channel, named(texts.CLEAN_UNAVAILABLE, names), answers);
        } else {
          // The deleter cleans only a bound channel: nothing is asked of what it would not touch.
          if (state.channels().includes(channel)) await chat.cleanChannel(channel);
          else await talk.inChannel(channel, texts.CLEAN_UNBOUND, answers);
        }
        return;
      case "pardner":
        if (pardner === undefined) {
          await showHelp("");
        } else if (command.action === "show") {
          await talk.say(channel, where, await pardner.show(), {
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
