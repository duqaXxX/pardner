/**
 * `ChatInbound.set` (messages design 9): the settings a control of the chat changes, through the
 * same functions as the words the owner types. A set is all or nothing: every value is checked
 * before anything is stored or applied. In a thread, a model or an effort waits for the session to
 * be idle: bypass off and plan on hold at once, as their words do, and bypass on and plan off come
 * after the values, unless the switch changed again meanwhile (`ThreadSession.ask`). Once its
 * signal is aborted (its sender's device removed, or it deleted) nothing more is stored or applied,
 * and its answer is read by nobody.
 */
import type {
  ChannelBind,
  ChatInbound,
  SetAnswer,
  SetValues,
  ThreadRef,
  ThreadSettings,
} from "../../chat/seam.ts";
import { WORD } from "../commands.ts";
import {
  BypassUnavailable,
  BypassWaitsForPlan,
  PlanNotSet,
  PlanUnavailable,
  SenderRemoved,
} from "../sessions/errors.ts";
import type { Asked, ModeValues } from "../sessions/permission-modes.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { type Choice, DEFAULT_CHOICE } from "../setup.ts";
import * as texts from "../texts.ts";
import { fill, type Names, named } from "../texts.ts";
import type { BindFlow, DefaultsFlow, Tell } from "./contract.ts";
import { offersSetting } from "./defaults.ts";
import type { FlowDeps, Talk } from "./talk.ts";

/** The sentence that refuses a switch of plan or bypass; null for an error that is no refusal. */
function modeRefusal(error: unknown, names: Names): string | null {
  if (error instanceof BypassUnavailable) return named(texts.BYPASS_UNAVAILABLE, names);
  if (error instanceof PlanUnavailable) return named(texts.PLAN_UNAVAILABLE, names);
  if (error instanceof BypassWaitsForPlan) return texts.BYPASS_WAITS_FOR_PLAN;
  if (error instanceof PlanNotSet) return named(texts.PLAN_ON_LOST, names);
  return null;
}

/**
 * The line that says what a switch of plan, of bypass or of both came to on `session`, and whether
 * it took (the typed word's mark). With both, plan's line covers bypass.
 */
function modeLine(
  session: ThreadSession,
  { plan, bypass }: ModeValues,
  names: Names,
): { line: string; took: boolean } {
  const kept = (template: texts.Named) => ({
    line: fill(named(template, names), { mode: session.mode }),
    took: false,
  });
  if (plan === undefined) {
    const on = bypass === true;
    // The word said what follows the plan's approval: plan stays on.
    if (session.planning) {
      const line = named(on ? texts.BYPASS_ON_PLANNING : texts.BYPASS_OFF_PLANNING, names);
      return { line, took: true };
    }
    // The choice is stored, but the agent answered another mode: no mark, since nothing
    // took effect, and the line names the mode the session is in.
    if (session.bypassInForce !== on) return kept(texts.BYPASS_KEPT_MODE);
    const line = on ? texts.BYPASS_ON_THREAD : named(texts.BYPASS_OFF_THREAD, names);
    return { line, took: true };
  }
  // Bypass asked with plan off that the agent did not take: the line about plan alone would hide it.
  if (!plan && bypass === true && !session.bypassInForce) return kept(texts.BYPASS_KEPT_MODE);
  // The agent answered another mode: plan is not on, and the switch is as it was.
  if (plan && !session.planning) return kept(texts.PLAN_KEPT_MODE);
  const line = plan
    ? named(session.bypassAfterPlan ? texts.PLAN_ON_THREAD_BYPASS : texts.PLAN_ON_THREAD, names)
    : session.bypassInForce
      ? named(texts.PLAN_OFF_TO_BYPASS, names)
      : texts.PLAN_OFF_THREAD;
  return { line, took: true };
}

/** The line of the bypass off among the takes, where the line about plan does not say it. */
function offLines(session: ThreadSession, takes: ModeValues, names: Names): string[] {
  if (takes.plan !== true || takes.bypass !== false) return [];
  return [modeLine(session, { bypass: false }, names).line];
}

/** The lines of `asked`: one for the switches made, then the one sentence for the rest. */
function givenLines(
  session: ThreadSession,
  asked: ModeValues,
  { skipped }: Asked,
  names: Names,
): string[] {
  const made: ModeValues = {
    ...(asked.plan !== undefined && skipped?.plan === undefined && { plan: asked.plan }),
    ...(asked.bypass !== undefined && skipped?.bypass === undefined && { bypass: asked.bypass }),
  };
  const lines = Object.keys(made).length > 0 ? [modeLine(session, made, names).line] : [];
  if (skipped !== undefined) lines.push(texts.MODE_CHANGED_AGAIN);
  return lines;
}

/**
 * `/plan` or `/bypass-permissions` on `session`: the line that says what came of it, whether it
 * took (the typed word's mark), and the settings the line carries. `signal` is the word's: a
 * removed sender's word is read by nobody, and its line is empty.
 */
export async function switchMode(
  session: ThreadSession,
  kind: "plan" | "bypass",
  on: boolean,
  names: Names,
  signal?: AbortSignal,
): Promise<{ line: string; took: boolean; settings?: ThreadSettings | undefined }> {
  const values: ModeValues = kind === "plan" ? { plan: on } : { bypass: on };
  const nothing = () => ({
    line: signal?.reason instanceof SenderRemoved ? "" : texts.THREAD_SET_STOPPED,
    took: false,
  });
  let asked: Awaited<ReturnType<ThreadSession["ask"]>>;
  try {
    asked = await session.ask(values, { signal });
  } catch (error) {
    if (signal?.aborted) {
      // A bypass off is stored as the word arrives: a stop takes it back no more than a failure.
      if (kind === "plan" || on || signal.reason instanceof SenderRemoved) return nothing();
      return { ...modeLine(session, values, names), settings: session.knownSettings() };
    }
    const refused = modeRefusal(error, names);
    if (refused === null) throw error;
    return { line: refused, took: false };
  }
  if (asked.stopped) return nothing();
  // The start writes its own choice over the switch: one flipped before it would not hold, so
  // the word changed nothing. A bypass off is the exception: it is kept for the start.
  if (asked.beforeStart) {
    if (kind === "bypass" && !on) {
      return { line: named(texts.BYPASS_OFF_THREAD, names), took: true };
    }
    const line = kind === "plan" ? texts.PLAN_BEFORE_START : texts.BYPASS_BEFORE_START;
    return { line, took: false };
  }
  if (asked.skipped !== undefined) return { line: texts.MODE_CHANGED_AGAIN, took: false };
  return { ...modeLine(session, values, names), settings: session.knownSettings() };
}

/** `ChatInbound.set`. */
export function setControl(
  deps: FlowDeps,
  talk: Talk,
  flows: { readonly defaults: DefaultsFlow; readonly bind: BindFlow },
): NonNullable<ChatInbound["set"]> {
  const { agent, names, sessions, state } = deps;
  const { defaults, bind } = flows;

  const ofChannel = async (
    channel: string,
    { folder, ...values }: SetValues,
    signal: AbortSignal | undefined,
  ): Promise<SetAnswer> => {
    const chosen = Object.keys(values).length > 0;
    const record = state.channel(channel);
    // Never bound, and no folder named: there is nothing to keep a value in.
    if (record === null && (folder === undefined || (folder === null && chosen))) {
      return { markdown: talk.unboundText() };
    }
    const current = (): Choice => state.channel(channel)?.defaults ?? DEFAULT_CHOICE;
    if (!chosen && folder === undefined) {
      const now = current();
      return { markdown: defaults.summary(now), defaults: now };
    }
    const said: string[] = [];
    let bound: ChannelBind | undefined;
    const tell: Tell = async (text, at) => {
      said.push(text);
      if (at !== undefined) bound = at;
    };
    const answer = (stored?: Choice): SetAnswer => ({
      markdown: said.join("\n"),
      ...(bound !== undefined && { bind: bound }),
      ...(stored !== undefined && { defaults: stored }),
    });
    // (sync) Noted as it arrives, before the folder's wait: a switch a later set has stored by
    // then is not undone.
    const choice = defaults.choosing(channel, values);
    let directory: string | null = null;
    if (typeof folder === "string") {
      directory = await bind.resolve(channel, folder, tell);
      if (directory === null) return answer();
    }
    const refused = defaults.folded(current(), values);
    if (typeof refused === "string") return { markdown: refused };
    if (signal?.aborted) return answer();
    let stored: Choice | undefined;
    const store = () => {
      // The folder's bind was waited for: the set may be aborted, and the defaults changed.
      if (!chosen || signal?.aborted) return;
      choice((kept) => {
        const next = defaults.folded(current(), kept);
        if (typeof next === "string") {
          said.push(next);
          return false;
        }
        defaults.store(channel, next);
        stored = next;
        return true;
      });
    };
    if (directory !== null) {
      if (!(await bind.take(channel, directory, tell, store))) return answer();
    } else {
      store();
      if (folder === null) await bind.remove(channel, tell);
    }
    if (stored !== undefined) said.push(defaults.summary(stored));
    return answer(stored);
  };

  const ofThread = async (
    ref: ThreadRef,
    { folder, ...values }: SetValues,
    signal: AbortSignal | undefined,
  ): Promise<SetAnswer> => {
    if (folder !== undefined) {
      const word = folder === null ? WORD.unbind : WORD.bind;
      return { markdown: fill(texts.WORD_IN_THREAD, { word }) };
    }
    const session = sessions.get(ref.channel, ref.thread);
    if (session === null) {
      // A set of one mode alone says what its typed word says.
      const only = Object.keys(values).join();
      if (only === "plan") return { markdown: texts.PLAN_NO_SESSION };
      return { markdown: only === "bypass" ? texts.BYPASS_NO_SESSION : texts.NOT_A_SESSION };
    }
    const inForce = () => {
      const settings = session.knownSettings();
      return settings === undefined ? {} : { settings };
    };
    const { model, effort, plan, bypass } = values;
    const valued = model !== undefined || effort !== undefined;
    const moded = plan !== undefined || bypass !== undefined;
    if (!valued && !moded) return { markdown: defaults.threadLine(session), ...inForce() };
    const lines: string[] = [];
    const answer = (): SetAnswer => {
      if (signal?.aborted) return { markdown: "" };
      session.showSettings();
      const said = valued ? [defaults.threadLine(session), ...lines] : lines;
      return { markdown: said.join("\n"), ...inForce() };
    };
    if (!moded) {
      const refused = await defaults.changeSession(session, values, signal, false);
      return refused === null ? answer() : { markdown: refused };
    }
    // What takes something away holds at once; what gives bypass or leaves plan follows the values.
    const first: ModeValues = {
      ...(plan === true && { plan }),
      ...(bypass === false && { bypass }),
    };
    const later: ModeValues = {
      ...(plan === false && { plan }),
      ...(bypass === true && { bypass }),
    };
    const atOnce = Object.keys(first).length > 0;
    if (valued) {
      if (session.beforeStart) return { markdown: defaults.beforeStartLine() };
      // A value that is refused refuses the whole set: judged before the first switch is made.
      const unfit = atOnce ? defaults.judged(session, values) : null;
      if (unfit !== null) return { markdown: unfit };
    }
    if (signal?.aborted) return { markdown: "" };
    // Whether the values were reached, and the sentence that refused them.
    let reached = false;
    let refused: string | null = null;
    const between = async () => {
      reached = true;
      if (signal?.aborted) return false;
      // With no value there is one switch and one line, as its typed word's.
      if (atOnce) {
        lines.push(modeLine(session, first, names).line);
        session.showSettings();
      }
      refused = await defaults.changeSession(session, values, signal, atOnce);
      return refused === null && !signal?.aborted;
    };
    let asked: Awaited<ReturnType<ThreadSession["ask"]>>;
    try {
      asked = await session.ask({ plan, bypass }, { signal, ...(valued && { between }) });
    } catch (error) {
      if (signal?.aborted) return { markdown: "" };
      const said = modeRefusal(error, names);
      if (said === null) throw error;
      // Refused as it arrived: nothing was changed, and the sentence is the whole answer.
      if (!reached && !(error instanceof PlanNotSet)) return { markdown: said };
      lines.push(said);
      if (!reached) lines.push(...offLines(session, first, names));
      if (!reached && valued) lines.push(texts.THREAD_KEPT_MODEL);
      return answer();
    }
    if (asked.beforeStart) {
      if (valued) return { markdown: defaults.beforeStartLine() };
      // The bypass off is kept for the start and said; every other switch is refused.
      const said = bypass === false ? [named(texts.BYPASS_OFF_THREAD, names)] : [];
      if (plan !== undefined) said.push(texts.PLAN_BEFORE_START);
      else if (bypass === true) said.push(texts.BYPASS_BEFORE_START);
      return { markdown: said.join("\n") };
    }
    if (asked.stopped) {
      // What takes something away holds though the stop came; plan only where the agent took it.
      const held: ModeValues = {
        ...(first.plan === true && session.planning && { plan: true }),
        ...(first.bypass === false && { bypass: false }),
      };
      const switched = Object.keys(held).length > 0;
      // With a value, the switch's line was said before the values.
      if (switched && !(valued && reached)) lines.push(modeLine(session, held, names).line);
      const made = switched || (reached && valued && refused === null);
      lines.push(made ? texts.THREAD_SET_STOPPED_AFTER : texts.THREAD_SET_STOPPED);
      return answer();
    }
    // The switch did not hold, so the values are not set without it.
    if (asked.planNotTaken) {
      lines.push(modeLine(session, first, names).line, ...offLines(session, first, names));
      if (valued) lines.push(texts.THREAD_KEPT_MODEL);
      return answer();
    }
    if (refused !== null) {
      if (!atOnce) return { markdown: refused };
      lines.push(refused);
      return answer();
    }
    if (!valued) {
      // One switch, as its typed word: plan's line covers the bypass asked with it.
      lines.push(...givenLines(session, { plan, bypass }, asked, names));
    } else if (Object.keys(later).length > 0) {
      // The bypass after a plan asked for now, or the plan off and what it leads to.
      lines.push(...givenLines(session, later, asked, names));
    }
    return answer();
  };

  return async ({ channel, thread }, values, signal) => {
    for (const kind of ["model", "effort"] as const) {
      // The app offers a value only where the bot declares it: the chat answers this as not run.
      if (values[kind] !== undefined && !offersSetting(agent.capabilities, kind)) {
        throw new Error(`a set of a ${kind}, which the agent does not offer`);
      }
    }
    let answer: SetAnswer = { markdown: "" };
    // A failure is the answer, in the words the thread would be told.
    await talk.replyOnFailure(
      { channel, thread: thread ?? "" },
      async () => {
        answer =
          thread === undefined
            ? await ofChannel(channel, values, signal)
            : await ofThread({ channel, thread }, values, signal);
      },
      async (told) => {
        // What took before the failure holds: the answer carries what is in force, and the
        // thread's head is written with it.
        const session = thread === undefined ? null : sessions.get(channel, thread);
        session?.showSettings();
        const settings = session?.knownSettings();
        answer = { markdown: told, ...(settings !== undefined && { settings }) };
      },
    );
    return answer;
  };
}
