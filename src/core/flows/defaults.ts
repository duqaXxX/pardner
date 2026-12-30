/**
 * The words that set what a channel's next thread starts with, typed at the top of the channel:
 * the agent's own `/model` and `/effort`, and `/bypass-permissions` and `/plan`. Each is answered by one
 * notice carrying the defaults as stored; a refusal carries none. A word with no value answers the
 * defaults as they are. A value is checked against the newest model list the daemon's run knows;
 * while there is none, a model is accepted as typed and an effort is checked against the agent's
 * own levels.
 */
import type { AgentBackend } from "../../agent/seam.ts";
import type { MessageId, ThreadSettings } from "../../chat/seam.ts";
import {
  bareArgument,
  COMMAND_PREFIX,
  commandWord,
  type Passthrough,
  settingWord,
} from "../commands.ts";
import { type Choice, DEFAULT, DEFAULT_CHOICE, effortLevels, modelEntry } from "../setup.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { DefaultsFlow } from "./contract.ts";
import type { FlowDeps, Talk } from "./talk.ts";

/**
 * A passthrough that names the agent's model or effort command, when the agent offers what it
 * sets (a model list, effort levels), or null for any other. `bare` is the
 * message with its inline code marks removed, where the value is read.
 */
export function defaultsWord(
  command: Passthrough,
  agent: Pick<AgentBackend, "capabilities" | "words">,
  bare: string,
): {
  readonly kind: "model" | "effort";
  readonly word: string;
  readonly argument: string;
} | null {
  const typed = commandWord(command.text);
  const { capabilities, words } = agent;
  const kind = settingWord(typed.toLowerCase(), words);
  if (kind === null) return null;
  const offered = {
    model: capabilities.models,
    effort: capabilities.effortLevels.length > 0,
  };
  if (!offered[kind]) return null;
  const argument = bareArgument(bare, typed) ?? command.text.slice(typed.length + 1);
  return { kind, word: `${COMMAND_PREFIX}${typed}`, argument: argument.trim() };
}

/** Sets or shows what a channel's next thread starts with, answered by one notice or a refusal. */
export function defaultsFlow(deps: FlowDeps, talk: Talk): DefaultsFlow {
  const { agent, chat, names, sessions, state } = deps;
  const inNotice = (text: string): string => chat.escape(text, "notice");
  const code = (text: string): string => chat.code(text, "notice");
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

  /**
   * The defaults with `model` chosen. Once a list is known, an effort the new model does not take
   * reads as `Default`, as a thread's start does (`choiceOf`).
   */
  function withModel(current: Choice, model: string): Choice {
    const { models } = sessions;
    const kept =
      models.length === 0 || effortLevels(models, model).includes(current.effort)
        ? current.effort
        : DEFAULT;
    return { ...current, model, effort: kept };
  }

  /** The defaults with the model or effort word applied, or the sentence that refuses it. */
  function valued(
    current: Choice,
    kind: "model" | "effort",
    word: string,
    argument: string,
    kept: string,
    modelKnown = true,
  ): Choice | string {
    // The agent's own word, as the template's backticks hold it.
    if (/\s/.test(argument)) return fill(texts.DEFAULTS_ONE_VALUE, { word });
    const { models } = sessions;
    const typed = code(argument);
    if (kind === "model") {
      if (same(argument, DEFAULT)) return withModel(current, DEFAULT);
      if (models.length === 0) return { ...current, model: argument };
      const entry = models.find((model) => same(model.value, argument));
      if (entry !== undefined) return withModel(current, entry.value);
      const known = [DEFAULT, ...models.map((model) => model.value)].map(inNotice).join(", ");
      return fill(named(texts.DEFAULTS_UNKNOWN_MODEL, names), { model: typed, known, kept });
    }
    const auto = agent.capabilities.effortDefault; // the agent's own word for the model's default
    if (same(argument, DEFAULT) || (auto !== null && same(argument, auto))) {
      return { ...current, effort: DEFAULT };
    }
    // A thread whose model is not known (`modelKnown`) reads `default`, which is no entry's say.
    const entry =
      models.length === 0 || !modelKnown ? undefined : modelEntry(models, current.model);
    if (entry !== undefined && !entry.supportsEffort) {
      return fill(texts.DEFAULTS_NO_EFFORT, { model: inNotice(entry.displayName), kept });
    }
    // Without a list, or with a model it does not hold, the agent's own levels are what is known.
    const offered =
      entry === undefined ? agent.capabilities.effortLevels : entry.supportedEffortLevels;
    const level = offered.find((one) => same(one, argument));
    if (level !== undefined) return { ...current, effort: level };
    const levels = [DEFAULT, ...offered].map(inNotice).join(", ");
    return fill(texts.DEFAULTS_UNKNOWN_EFFORT, { effort: typed, levels, kept });
  }

  /**
   * The defaults with a mode word applied: plan and bypass are two switches, each word moves its
   * own and leaves the other. Both on is plan with bypass after the approval.
   */
  function moded(current: Choice, kind: "bypass" | "plan", on: boolean): Choice | string {
    const have = agent.capabilities.permissionModes[kind];
    if (have === null) {
      return named(kind === "bypass" ? texts.BYPASS_UNAVAILABLE : texts.PLAN_UNAVAILABLE, names);
    }
    const plan = kind === "plan" ? on : current.mode === "plan";
    const bypass = kind === "bypass" ? on : current.mode === "bypass" || current.bypass === true;
    const { bypass: _was, ...rest } = current;
    if (plan) return { ...rest, mode: "plan", ...(bypass && { bypass: true as const }) };
    return { ...rest, mode: bypass ? "bypass" : "normal" };
  }

  /** The mode as a line says it: plan with bypass after it in one phrase. */
  const modeWord = (mode: Choice["mode"], bypassAfter: boolean): string =>
    mode === "plan" && bypassAfter ? texts.DEFAULTS_PLAN_THEN_BYPASS : mode;

  /**
   * `line` filled with the model by its display name when the list holds it, the effort and the
   * mode.
   */
  function summary(choice: Pick<Choice, "model" | "effort">, mode: string, line: string): string {
    const model =
      choice.model === DEFAULT
        ? texts.DEFAULTS_MODEL_DEFAULT
        : (modelEntry(sessions.models, choice.model)?.displayName ?? choice.model);
    return fill(line, { model: inNotice(model), effort: inNotice(choice.effort), mode });
  }
  const channelSummary = (choice: Choice) =>
    summary(choice, modeWord(choice.mode, choice.bypass === true), texts.DEFAULTS_SET);
  const threadSummary = (settings: ThreadSettings) =>
    summary(settings, modeWord(settings.mode, settings.bypass), texts.THREAD_SET);

  return {
    async set(channel, change, answers?: MessageId) {
      const record = state.channel(channel);
      if (record === null) return talk.unbound(channel, answers);
      const current = record.defaults ?? DEFAULT_CHOICE;
      // A word with no value asks: the answer is what the channel has now, and nothing is stored.
      if ("argument" in change && change.argument === "") {
        return talk.inChannel(channel, channelSummary(current), answers, undefined, current);
      }
      const next =
        "on" in change
          ? moded(current, change.kind, change.on)
          : valued(current, change.kind, change.word, change.argument, texts.DEFAULTS_KEPT);
      if (typeof next === "string") return talk.inChannel(channel, next, answers);
      state.setDefaults(channel, next);
      chat.botState?.channelChanged(channel, false); // the chat's bot state for the channel carries them (paged-history design 4.8)
      return talk.inChannel(channel, channelSummary(next), answers, undefined, next);
    },

    async thread(ref, session, change, message) {
      // Judged inside the session, once it is idle: a word typed behind another sees what it left.
      const done = await session.changeSettings(change.kind, (current, known) =>
        valued(current, change.kind, change.word, change.argument, texts.THREAD_KEPT, known),
      );
      if (typeof done === "object") return talk.tell(ref, done.refused, { answers: message });
      if (done === "stopped") return talk.tell(ref, texts.THREAD_SET_STOPPED, { answers: message });
      if (done === "before-start") {
        const { model, effort } = agent.words;
        // The owner types the product's prefix: the agent's own is for what reaches the agent.
        const words = [model, effort]
          .filter((word) => word !== null)
          .map((word) => `\`${COMMAND_PREFIX}${word}\``);
        const list =
          words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
        return talk.tell(ref, fill(texts.THREAD_SET_BEFORE_START, { words: list }), {
          answers: message,
        });
      }
      await talk.acknowledge(ref, message);
      const settings = session.knownSettings();
      const now = session.settings();
      const line =
        settings === undefined
          ? fill(texts.THREAD_SET_NO_MODEL, {
              effort: inNotice(now.effort),
              mode: modeWord(now.mode, now.bypass),
            })
          : threadSummary(settings);
      await talk.tell(ref, line, { settings, answers: message });
    },
  };
}
