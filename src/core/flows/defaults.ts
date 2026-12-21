/**
 * The words that set what a channel's next thread starts with, typed at the top of the channel:
 * the agent's own `/model`, `/effort` and `/advisor`, and `/bypass-permissions` and `/plan`. Each is answered by one
 * notice carrying the defaults as stored; a refusal carries none. A word with no value answers the
 * defaults as they are. A value is checked against the newest model list the daemon's run knows;
 * while there is none, a model is accepted as typed and an effort is checked against the agent's
 * own levels. An advisor is checked as a model is, minus the list's default entry, after the word
 * `off`, which no list is looked up for.
 */
import type { AgentBackend } from "../../agent/seam.ts";
import type { MessageId, ThreadSettings } from "../../chat/seam.ts";
import { bareArgument, COMMAND_PREFIX, type Passthrough } from "../commands.ts";
import { settingName } from "../models.ts";
import { type Choice, DEFAULT, DEFAULT_CHOICE, effortLevels, modelEntry } from "../setup.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { DefaultsFlow } from "./contract.ts";
import type { FlowDeps, Talk } from "./talk.ts";

/**
 * A passthrough that names the agent's model, effort or advisor command, when the agent offers
 * what it sets (a model list, effort levels, an advisor), or null for any other. `bare` is the
 * message with its inline code marks removed, where the value is read.
 */
export function defaultsWord(
  command: Passthrough,
  agent: Pick<AgentBackend, "capabilities" | "words">,
  bare: string,
): {
  readonly kind: "model" | "effort" | "advisor";
  readonly word: string;
  readonly argument: string;
} | null {
  const [typed = "", ...rest] = command.text.split(" ");
  const word = typed.toLowerCase();
  const { capabilities, words } = agent;
  const kind =
    capabilities.models && word === words.model
      ? "model"
      : capabilities.effortLevels.length > 0 && word === words.effort
        ? "effort"
        : capabilities.advisor && word === words.advisor
          ? "advisor"
          : null;
  if (kind === null) return null;
  const argument = bareArgument(bare, typed) ?? rest.join(" ");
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

  /** `current` with its advisor set, or with none for `undefined`: an absent key is off. */
  function withAdvisor(current: Choice, advisor: string | undefined): Choice {
    const { advisor: _dropped, ...rest } = current;
    return advisor === undefined ? rest : { ...rest, advisor };
  }

  /** The defaults with the model, effort or advisor word applied, or the sentence that refuses it. */
  function valued(
    current: Choice,
    kind: "model" | "effort" | "advisor",
    word: string,
    argument: string,
    kept: string,
    modelKnown = true,
  ): Choice | string {
    if (/\s/.test(argument)) {
      const hint = kind === "advisor" ? texts.DEFAULTS_ONE_VALUE_ADVISOR : texts.DEFAULTS_ONE_VALUE;
      // The agent's own word, as the template's backticks hold it.
      return fill(hint, { word });
    }
    const { models } = sessions;
    const typed = code(argument);
    if (kind === "advisor") {
      // A question in a thread: its state, nothing set.
      if (argument === "") return current;
      const listed = models.filter((model) => !model.isDefault);
      const unknown = (): string => {
        const known = [texts.ADVISOR_OFF, ...listed.map((model) => model.value)]
          .map(inNotice)
          .join(", ");
        return fill(named(texts.DEFAULTS_UNKNOWN_ADVISOR, names), { advisor: typed, known, kept });
      };
      // Before the list: `off` is never refused as an unknown model, nor stored as a name, and
      // `default` is no advisor (the list's default entry is no choice) however little is known.
      if (same(argument, texts.ADVISOR_OFF)) return withAdvisor(current, undefined);
      if (same(argument, DEFAULT)) return unknown();
      if (models.length === 0) return withAdvisor(current, argument);
      const entry = listed.find((model) => same(model.value, argument));
      return entry === undefined ? unknown() : withAdvisor(current, entry.value);
    }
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

  /** The advisor by its display name when the list holds it, or `off`: the word that says none. */
  const advisorName = (choice: Pick<Choice, "advisor">): string =>
    choice.advisor === undefined
      ? texts.ADVISOR_OFF
      : inNotice(settingName(sessions.models, choice.advisor));

  /**
   * The model by its display name when the list holds it, and the effort, the mode and, for an
   * agent that has one, the advisor, as a line says them: `plain` is the line for an agent with no
   * advisor, `advised` the one that names it. The advisor is named when one is set, and always
   * when the word answered is the advisor's own (`asked`), so `/advisor off` shows what it did.
   */
  function summary(
    choice: Pick<Choice, "model" | "effort" | "advisor">,
    mode: string,
    plain: string,
    advised: string,
    asked: boolean,
  ): string {
    const model =
      choice.model === DEFAULT
        ? texts.DEFAULTS_MODEL_DEFAULT
        : (modelEntry(sessions.models, choice.model)?.displayName ?? choice.model);
    return fill(
      agent.capabilities.advisor && (asked || choice.advisor !== undefined) ? advised : plain,
      {
        model: inNotice(model),
        effort: inNotice(choice.effort),
        mode,
        advisor: advisorName(choice),
      },
    );
  }
  const channelSummary = (choice: Choice, asked: boolean) =>
    summary(
      choice,
      modeWord(choice.mode, choice.bypass === true),
      texts.DEFAULTS_SET,
      texts.DEFAULTS_SET_ADVISOR,
      asked,
    );
  const threadSummary = (settings: ThreadSettings, asked: boolean) =>
    summary(
      settings,
      modeWord(settings.mode, settings.bypass),
      texts.THREAD_SET,
      texts.THREAD_SET_ADVISOR,
      asked,
    );

  return {
    async set(channel, change, answers?: MessageId) {
      const record = state.channel(channel);
      if (record === null) return talk.unbound(channel, answers);
      const current = record.defaults ?? DEFAULT_CHOICE;
      // A word with no value asks: the answer is what the channel has now, and nothing is stored.
      if ("argument" in change && change.argument === "") {
        const asked = change.kind === "advisor";
        return talk.inChannel(channel, channelSummary(current, asked), answers, undefined, current);
      }
      const next =
        "on" in change
          ? moded(current, change.kind, change.on)
          : valued(current, change.kind, change.word, change.argument, texts.DEFAULTS_KEPT);
      if (typeof next === "string") return talk.inChannel(channel, next, answers);
      state.setDefaults(channel, next);
      chat.botState?.channelChanged(channel, false); // the chat's bot state for the channel carries them (paged-history design 4.8)
      const asked = change.kind === "advisor";
      return talk.inChannel(channel, channelSummary(next, asked), answers, undefined, next);
    },

    async thread(ref, session, change, message) {
      // Judged inside the session, once it is idle: a word typed behind another sees what it left.
      const done = await session.changeSettings(change.kind, (current, known) =>
        valued(current, change.kind, change.word, change.argument, texts.THREAD_KEPT, known),
      );
      if (typeof done === "object") return talk.tell(ref, done.refused, { answers: message });
      if (done === "stopped") return talk.tell(ref, texts.THREAD_SET_STOPPED, { answers: message });
      if (done === "before-start") {
        const { model, effort, advisor } = agent.words;
        // The owner types the product's prefix: the agent's own is for what reaches the agent.
        const words = [model, effort, agent.capabilities.advisor ? advisor : null]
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
      const asked = change.kind === "advisor";
      const line =
        settings === undefined
          ? fill(
              agent.capabilities.advisor && (asked || now.advisor !== undefined)
                ? texts.THREAD_SET_NO_MODEL_ADVISOR
                : texts.THREAD_SET_NO_MODEL,
              {
                effort: inNotice(now.effort),
                mode: modeWord(now.mode, now.bypass),
                advisor: advisorName(now),
              },
            )
          : threadSummary(settings, asked);
      await talk.tell(ref, line, { settings, answers: message });
    },
  };
}
