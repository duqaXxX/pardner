/**
 * What the owner chose on a card and how its answer is going, the entry the answer store keeps by channel and request; and the rules of the
 * choices (a question's). All pure: each change makes a new value.
 */
import type { RequestQuestion } from "../../../../src/notification/owner-request.ts";
import { trimmed } from "./text.ts";

/** The picked labels of one question and what was typed as another answer. */
export interface QuestionChoice {
  readonly picked: readonly string[];
  readonly other: string;
}

/** Where an answer stands between a press and the reading: the call out, its name queued, or why nothing was queued. */
export type Send =
  | { readonly is: "calling" }
  /** `listed`: the outbox has named it, which ends "in flight" for good. */
  | { readonly is: "queued"; readonly name: string; readonly listed: boolean }
  | { readonly is: "failed"; readonly line: string };

export interface AnswerEntry {
  /** The choices of the questions touched, by their index. */
  readonly choices: ReadonlyMap<number, QuestionChoice>;
  /** The folded command and the cut texts are shown whole. */
  readonly showAll: boolean;
  readonly send?: Send;
  /** The names of earlier attempts, whose outbox items say nothing any more. */
  readonly aside: ReadonlySet<string>;
}

export const NEW_ENTRY: AnswerEntry = { choices: new Map(), showAll: false, aside: new Set() };

// MARK: a question

const NO_CHOICE: QuestionChoice = { picked: [], other: "" };

/** What question `index` holds: nothing until it is touched. */
export const questionChoice = (entry: AnswerEntry, index: number): QuestionChoice =>
  entry.choices.get(index) ?? NO_CHOICE;

/** `entry` with `choice` for question `index`. */
export const withChoice = (
  entry: AnswerEntry,
  index: number,
  choice: QuestionChoice,
): AnswerEntry => ({ ...entry, choices: new Map(entry.choices).set(index, choice) });

/** An option pressed: a single choice replaces the pick and Other's text, a multiple one toggles. */
export function pickOption(
  question: RequestQuestion,
  choice: QuestionChoice,
  label: string,
): QuestionChoice {
  if (!question.multiSelect) return { picked: [label], other: "" };
  const picked = choice.picked.includes(label)
    ? choice.picked.filter((l) => l !== label)
    : [...choice.picked, label];
  return { ...choice, picked };
}

/** The answer of a question, or none yet: a single choice is a string, Other's text replacing it; a multiple one is the labels in the question's order, Other's text one more. */
export function questionAnswer(
  question: RequestQuestion,
  choice: QuestionChoice,
): string | string[] | undefined {
  const typed = trimmed(choice.other);
  if (!question.multiSelect) return typed || choice.picked[0];
  const all = question.options.map((o) => o.label).filter((l) => choice.picked.includes(l));
  if (typed) all.push(typed);
  return all.length === 0 ? undefined : all;
}
