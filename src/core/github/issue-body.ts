/**
 * The body of an issue made from an issue form, as GitHub builds it (issue templates design 3,
 * measured on real issues 2026-12-04), and the checks of the owner's answers against the form.
 * The answers are by the index of the form's elements; what is checked here is what the app's
 * window enforces too, since the bot trusts no one's window.
 */
import type { IssueAnswers } from "../../chat/seam.ts";
import type { Element } from "./issue-templates.ts";

/** Why answers are refused: a required one is missing, or they do not belong to the form. */
export type Refused = { readonly refusal: "required" | "answers" };

const NO_RESPONSE = "_No response_";
const INDEX = /^(?:0|[1-9]\d*)$/;
const answerable = (element: Element) => element.supported && element.type !== "markdown";
/**
 * `text` on one line: each line trimmed, the empty ones dropped (a pattern for the spaces around a
 * newline backtracks on a long run of them). A carriage return alone ends a line in Markdown too.
 */
export const oneLine = (text: string) =>
  text
    .split(/[\r\n]/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");
const choicesOf = (element: Element): string[] =>
  (element.options ?? []).filter((option) => typeof option === "string");
const boxesOf = (element: Element): { label: string; required: boolean }[] =>
  (element.options ?? []).filter((option) => typeof option !== "string");
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const isBooleans = (value: unknown): value is boolean[] =>
  Array.isArray(value) && value.every((item) => typeof item === "boolean");

/** A fenced block, its fence longer than any run of backticks in `value`. */
function fenced(language: string, value: string): string {
  let longest = 2;
  for (const run of value.matchAll(/`+/g)) longest = Math.max(longest, run[0].length); // a loop: spreading 125,000 runs overflows the stack
  const fence = "`".repeat(longest + 1);
  return `${fence}${language.replace(/[\s`]+/g, "")}\n${value}\n${fence}`;
}

/** What the owner gave for `element`, checked against its type: text, chosen values or a tick for each option. */
function answerOf(element: Element, given: unknown): string | string[] | boolean[] | undefined {
  const choices = choicesOf(element);
  if (element.type === "checkboxes") {
    return isBooleans(given) && given.length === boxesOf(element).length ? given : undefined;
  }
  if (element.type === "dropdown" && element.multiple === true) {
    return isStrings(given) && given.every((value) => choices.includes(value))
      ? choices.filter((option) => given.includes(option))
      : undefined;
  }
  if (typeof given !== "string") return undefined;
  return element.type !== "dropdown" || given === "" || choices.includes(given) ? given : undefined;
}

/** Whether `element` has what its `required` marks ask for. */
function filled(element: Element, answer: string | string[] | boolean[]): boolean {
  if (element.type === "checkboxes") {
    const ticks = answer as boolean[];
    return (
      boxesOf(element).every((option, at) => !option.required || ticks[at] === true) &&
      (!element.required || ticks.includes(true))
    );
  }
  if (!element.required) return true;
  return typeof answer === "string" ? answer.trim() !== "" : answer.length > 0;
}

/**
 * The body of the form `elements` for `answers`: a `### label`, a blank line and the answer for each
 * element, `_No response_` for an empty one, a fenced block for a textarea with `render` (empty too),
 * a line for each option of checkboxes. A note adds nothing. Refused when an answer is not for an
 * answerable element of the form, has the wrong type or names no option (`answers`), or a required
 * field has none (`required`); the first check is for all answers before the second.
 */
export function buildBody(
  elements: readonly Element[],
  answers: IssueAnswers | undefined,
): { readonly body: string } | Refused {
  const given = answers ?? {};
  for (const key of Object.keys(given)) {
    const element = INDEX.test(key) ? elements[Number(key)] : undefined;
    if (
      element === undefined ||
      !answerable(element) ||
      answerOf(element, given[key]) === undefined
    ) {
      return { refusal: "answers" };
    }
  }
  const blocks: string[] = [];
  for (const element of elements) {
    if (element.type === "markdown") continue;
    const label = oneLine(element.label);
    const block = (content: string) => (label === "" ? content : `### ${label}\n\n${content}`);
    if (!answerable(element)) {
      blocks.push(block(NO_RESPONSE));
      continue;
    }
    const answer = answerOf(element, given[String(element.index)]);
    // An element with no answer is empty: no text, nothing chosen, no option ticked.
    const value =
      answer ?? (element.type === "checkboxes" ? [] : element.multiple === true ? [] : "");
    const ticks =
      element.type === "checkboxes"
        ? boxesOf(element).map((_, at) => (value as boolean[])[at] === true)
        : [];
    if (!filled(element, element.type === "checkboxes" ? ticks : (value as string | string[]))) {
      return { refusal: "required" };
    }
    if (element.type === "checkboxes") {
      const lines = boxesOf(element).map(
        (option, at) => `- [${ticks[at] ? "x" : " "}] ${oneLine(option.label)}`,
      );
      blocks.push(block(lines.join("\n")));
    } else {
      // A dropdown's choices are the template's words, as its labels are; an answer typed is the owner's.
      const text = (
        element.type === "dropdown"
          ? ([value].flat() as string[]).map(oneLine).join(", ")
          : element.type === "input"
            ? oneLine(value as string) // a one-line field: a break in a prefilled value would be published, not shown
            : (value as string)
      ).trimEnd();
      if (element.type === "textarea" && element.render !== undefined) {
        blocks.push(block(fenced(element.render, text)));
      } else blocks.push(block(text.trim() === "" ? NO_RESPONSE : text));
    }
  }
  return { body: blocks.join("\n\n") };
}
