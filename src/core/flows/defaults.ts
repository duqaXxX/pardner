/**
 * The words that set what a channel's next thread starts with, typed at the top of the channel:
 * the agent's own `/model` and `/effort`, and `/bypass-permissions` and `/plan`. Each is answered by one
 * notice carrying the defaults as stored; a refusal carries none. A word with no value answers the
 * defaults as they are. A value is checked against the newest model list the daemon's run knows;
 * while there is none, a model is accepted as typed and an effort is checked against the agent's
 * own levels.
 */
import type { AgentBackend } from "../../agent/seam.ts";
import type { MessageId, SetValues, ThreadSettings } from "../../chat/seam.ts";
import {
  bareArgument,
  COMMAND_PREFIX,
  commandWord,
  type Passthrough,
  settingWord,
} from "../commands.ts";
import type { ThreadSession } from "../sessions/session.ts";
import {
  type Choice,
  DEFAULT,
  DEFAULT_CHOICE,
  effortLevels,
  modelEntry,
  withModes,
} from "../setup.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { DefaultsFlow } from "./contract.ts";
import type { FlowDeps, Talk } from "./talk.ts";

/** One value a word or a control sets: `word` is the agent's, as the owner types it. */
interface Change {
  readonly kind: "model" | "effort";
  readonly word: string;
  readonly argument: string;
}

/** Whether the agent offers what the word of `kind` sets: a model list, or effort levels. */
export function offersSetting(
  { models, effortLevels }: AgentBackend["capabilities"],
  kind: "model" | "effort",
): boolean {
  return kind === "model" ? models : effortLevels.length > 0;
}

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
  if (!offersSetting(capabilities, kind)) return null;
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
   * The order in which the choices arrived, and for each channel the one that last stored each mode
   * switch, memory only. A choice that stores nothing takes no other's place.
   */
  let arrivals = 0;
  const storedBy = new Map<string, { plan: number; bypass: number }>();

  function choosing(channel: string, values: SetValues) {
    arrivals += 1;
    const at = arrivals;
    return (store: (kept: SetValues) => boolean): void => {
      const last = storedBy.get(channel) ?? { plan: 0, bypass: 0 };
      const { plan, bypass, ...rest } = values;
      const kept = {
        ...rest,
        ...(plan !== undefined && at > last.plan && { plan }),
        ...(bypass !== undefined && at > last.bypass && { bypass }),
      };
      if (!store(kept)) return;
      storedBy.set(channel, {
        plan: kept.plan === undefined ? last.plan : at,
        bypass: kept.bypass === undefined ? last.bypass : at,
      });
    };
  }

  /** The defaults with a mode word applied (`withModes`), or the sentence that refuses it. */
  function moded(current: Choice, kind: "bypass" | "plan", on: boolean): Choice | string {
    const have = agent.capabilities.permissionModes[kind];
    if (have === null) {
      return named(kind === "bypass" ? texts.BYPASS_UNAVAILABLE : texts.PLAN_UNAVAILABLE, names);
    }
    // A channel's defaults hold no bypass off: a default left unsaid is off.
    const { bypass, ...next } = withModes(current, { [kind]: on });
    return bypass === true ? { ...next, bypass } : next;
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

  /** The agent's own word for a value, under the product's prefix: the owner types that one. */
  const ownWord = (kind: "model" | "effort"): string => `${COMMAND_PREFIX}${agent.words[kind]}`;

  function store(channel: string, next: Choice): void {
    state.setDefaults(channel, next);
    chat.botState?.channelChanged(channel, false); // the chat's bot state for the channel carries them (paged-history design 4.8)
  }

  function threadLine(session: ThreadSession): string {
    const settings = session.knownSettings();
    if (settings !== undefined) return threadSummary(settings);
    const now = session.settings();
    return fill(texts.THREAD_SET_NO_MODEL, {
      effort: inNotice(now.effort),
      mode: modeWord(now.mode, now.bypass),
    });
  }

  function beforeStartLine(): string {
    // The owner types the product's prefix: the agent's own is for what reaches the agent.
    const { model, effort } = agent.words;
    const words = [model, effort]
      .filter((word) => word !== null)
      .map((word) => `\`${COMMAND_PREFIX}${word}\``);
    const list =
      words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
    return fill(texts.THREAD_SET_BEFORE_START, { words: list });
  }

  /**
   * The settings `changes`, the model first, leave `current` with, or the sentence that refuses
   * one, `kept` saying what then stays. `modelKnown`: the session says which model runs.
   */
  function changed(
    current: Choice,
    changes: readonly Change[],
    modelKnown: boolean,
    kept: string,
  ): Choice | string {
    let next: Choice = current;
    let known = modelKnown;
    for (const { kind, word, argument } of changes) {
      const done = valued(next, kind, word, argument, kept, known);
      if (typeof done === "string") return done;
      // With no live setter an effort is set only when a thread starts.
      if (kind === "effort" && !agent.capabilities.liveEffort && done.effort !== next.effort) {
        return fill(named(texts.THREAD_EFFORT_AT_START, names), { kept });
      }
      next = done;
      known ||= kind === "model";
    }
    return next;
  }

  /** The changes a `set` control's values name, the model first. */
  const changesOf = (values: Pick<SetValues, "model" | "effort">): Change[] =>
    (["model", "effort"] as const).flatMap((kind) => {
      const argument = values[kind];
      return argument === undefined ? [] : [{ kind, word: ownWord(kind), argument }];
    });

  /**
   * Sets `changes` on `session` once it is idle: the sentence that says why they were not set, or
   * null. Each value is judged inside the session, so that one typed behind another sees what it
   * left. `switched`: a mode asked with them already holds, so no sentence says nothing changed.
   */
  async function change(
    session: ThreadSession,
    changes: readonly Change[],
    signal?: AbortSignal,
    switched = false,
  ): Promise<string | null> {
    const stopped = switched ? texts.THREAD_SET_STOPPED_MODEL : texts.THREAD_SET_STOPPED;
    const kept = switched ? texts.THREAD_KEPT_MODEL : texts.THREAD_KEPT;
    const done = await session.changeSettings(changes[0]?.kind ?? "model", (current, known) => {
      // Looked at where it would be applied: it may have waited for a turn.
      return signal?.aborted ? stopped : changed(current, changes, known, kept);
    });
    if (typeof done === "object") return done.refused;
    if (done === "stopped") return stopped;
    return done === "before-start" ? beforeStartLine() : null;
  }

  return {
    store,
    choosing,
    summary: channelSummary,
    threadLine,
    beforeStartLine,

    folded(current, { model, effort, plan, bypass }) {
      let next: Choice | string = current;
      for (const [kind, argument] of [
        ["model", model],
        ["effort", effort],
      ] as const) {
        if (argument === undefined || typeof next === "string") continue;
        next = valued(next, kind, ownWord(kind), argument, texts.DEFAULTS_KEPT);
      }
      for (const [kind, on] of [
        ["plan", plan],
        ["bypass", bypass],
      ] as const) {
        if (on === undefined || typeof next === "string") continue;
        next = moded(next, kind, on);
      }
      return next;
    },

    judged(session, values) {
      // As `changeSettings` judges them, against what the session says now.
      const current = session.ownSettings();
      const known = session.knownSettings() !== undefined;
      const next = changed(current, changesOf(values), known, texts.THREAD_KEPT);
      return typeof next === "string" ? next : null;
    },

    changeSession(session, values, signal, switched) {
      return change(session, changesOf(values), signal, switched);
    },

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
      // A typed word stores as it arrives.
      if ("on" in change) choosing(channel, { [change.kind]: change.on })(() => true);
      store(channel, next);
      return talk.inChannel(channel, channelSummary(next), answers, undefined, next);
    },

    async thread(ref, session, word, message) {
      const said = await change(session, [word]);
      if (said !== null) return talk.tell(ref, said, { answers: message });
      await talk.acknowledge(ref, message);
      const settings = session.knownSettings();
      await talk.tell(ref, threadLine(session), { settings, answers: message });
    },
  };
}
