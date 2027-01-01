/**
 * What a session starts with: the model, the effort and the mode, and how a raw selection is read
 * against the models the agent listed.
 *
 * Every default means "pass nothing": the model and the effort the agent would pick on its own.
 */
import type { ModelInfo } from "../agent/seam.ts";
import type { SessionMode } from "../chat/seam.ts";

export const DEFAULT = "default";

/** What a session starts with, or a channel's default for it; `DEFAULT` is a model or effort left to the agent. */
export interface Choice {
  readonly model: string;
  readonly effort: string;
  /** `normal` is the mode the owner's own settings give; `plan` and `bypass` are the project's two words. */
  readonly mode: SessionMode;
  /** Only with `mode` plan: bypass follows the plan's approval (the two switches both on). Absent otherwise. */
  readonly bypass?: true;
}

/**
 * What a thread starts with, kept until its session is stored: a `Choice` whose `bypass` is also
 * false once the owner said off, so that a folder that starts in bypass is left.
 */
export type StartChoice = Omit<Choice, "bypass"> & { readonly bypass?: boolean };

/**
 * `choice` with the switches in `values` applied, plan and bypass two switches: one left out stays
 * as it is. Both on is plan with bypass after the approval.
 */
export function withModes(
  choice: StartChoice,
  values: { readonly plan?: boolean | undefined; readonly bypass?: boolean | undefined },
): StartChoice {
  const { mode, bypass: was, ...rest } = choice;
  const plan = values.plan ?? mode === "plan";
  const bypass = values.bypass ?? (mode === "bypass" ? true : was);
  if (plan) return { ...rest, mode: "plan", ...(bypass !== undefined && { bypass }) };
  if (bypass === true) return { ...rest, mode: "bypass" };
  return { ...rest, mode: "normal", ...(bypass === false && { bypass }) };
}

export const DEFAULT_CHOICE: Choice = { model: DEFAULT, effort: DEFAULT, mode: "normal" };

/**
 * The list's entry for a choice's model: the agent's default entry for `DEFAULT`, else the entry
 * with that value. Undefined when the list holds none.
 */
export function modelEntry(models: readonly ModelInfo[], model: string): ModelInfo | undefined {
  return model === DEFAULT
    ? models.find((m) => m.isDefault)
    : models.find((m) => m.value === model);
}

/** The levels `model` accepts, in the agent's order; empty for a model without effort. */
export function effortLevels(models: readonly ModelInfo[], model: string): readonly string[] {
  const entry = modelEntry(models, model);
  return entry === undefined || !entry.supportsEffort ? [] : entry.supportedEffortLevels;
}

/** A model, an effort and bypass as asked for, before they are checked against the models listed. */
export interface Selection {
  /** The model's value, or `DEFAULT` when nothing is selected. */
  readonly model: string;
  readonly effort: string;
  readonly bypass: boolean;
}

/**
 * The owner's choice from a selection. A model the agent did not list reads as its default; an
 * effort the chosen model does not support reads as `Default`.
 */
export function choiceOf(models: readonly ModelInfo[], selection: Selection): Choice {
  const listed = selection.model === DEFAULT || models.some((m) => m.value === selection.model);
  const model = listed ? selection.model : DEFAULT;
  const effort = effortLevels(models, model).includes(selection.effort)
    ? selection.effort
    : DEFAULT;
  return { model, effort, mode: selection.bypass ? "bypass" : "normal" };
}
