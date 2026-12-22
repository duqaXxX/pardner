/**
 * What the New issue window knows of the repository's issue templates: the bot's answers to `issue-templates`
 * and `issue` decoded, the rules of an issue form's answers (what the window sends by element index, and when Create may be on), and the
 * page a locked template leads to. Plain values, no DOM. Names, descriptions, labels and options are the repository's text.
 */
import { address, repositoryPage } from "../github/list.ts";

export type FieldKind = "markdown" | "input" | "textarea" | "dropdown" | "checkboxes";

/** An element of an issue form as the bot sends it: `index` is its place in the template's `body`, which the answers are keyed by. */
export interface IssueField {
  readonly index: number;
  readonly kind: FieldKind;
  /** "" for a note. */
  readonly label: string;
  readonly description: string;
  readonly placeholder?: string;
  /** What the field starts with; a note's text. */
  readonly value?: string;
  /** A dropdown's values. */
  readonly options: readonly string[];
  /** The options of checkboxes. */
  readonly boxes: readonly { readonly label: string; readonly required: boolean }[];
  readonly multiple: boolean;
  /** The option a dropdown starts on. */
  readonly preselected?: number;
  readonly required: boolean;
}

/** An optional field of a form the window has no control for: its place and its label alone. */
export interface UnfilledField {
  readonly index: number;
  readonly label: string;
  /** None, which tells it from an `IssueField`. */
  readonly kind?: never;
}

export interface IssueTemplate {
  readonly file: string;
  /** The file's git object id: the request names it, and the bot refuses a template that changed since. */
  readonly oid: string;
  readonly kind: "markdown" | "form";
  readonly name: string;
  readonly description: string;
  readonly title?: string;
  /** A Markdown template's text, which the owner edits. */
  readonly body?: string;
  /** Why the window cannot fill it: the type of a required field it has no control for, or `size`. */
  readonly locked?: string;
  readonly fields?: readonly IssueField[];
  /** The optional fields the window has no control for, which the issue's body says are left empty; a bot of before them sends none. */
  readonly unfilled?: readonly UnfilledField[];
}

/** What the bot answers to `issue-templates` (`IssueTemplates` of `src/chat/seam.ts`): the templates in GitHub's order, the blank issue and the contact links. */
export interface IssueTemplates {
  readonly blank: { readonly allowed: boolean; readonly maintainersOnly: boolean };
  readonly contacts: readonly {
    readonly name: string;
    readonly url: string;
    readonly about: string;
  }[];
  readonly templates: readonly IssueTemplate[];
  /** `owner/name`; none when the bot found none. */
  readonly repository?: string;
}

/** What the bot answers to `issue` (`CreatedIssue`): the new issue's number and address. */
export interface IssueOpened {
  readonly number: number;
  readonly url: string;
}

const KINDS: readonly FieldKind[] = ["markdown", "input", "textarea", "dropdown", "checkboxes"];

/** A value that is no answer: the whole answer is then none. */
class Unread extends Error {}

type Fields = Record<string, unknown>;

const record = (value: unknown): Fields => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Unread();
  return value as Fields;
};
const words = (value: unknown): string => {
  if (typeof value !== "string") throw new Unread();
  return value;
};
const yes = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw new Unread();
  return value;
};
const whole = (value: unknown): number => {
  if (!Number.isSafeInteger(value)) throw new Unread();
  return value as number;
};
const array = <T>(value: unknown, item: (value: unknown) => T): T[] => {
  if (!Array.isArray(value)) throw new Unread();
  return value.map(item);
};
/** A field that may be absent or `null`, as `decodeIfPresent` reads it. */
const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined =>
  value === undefined || value === null ? undefined : read(value);

/** A type this app does not know fails the whole answer: a field it cannot draw may be one the bot's issue needs. */
function field(value: unknown): IssueField {
  const o = record(value);
  const kind = words(o.type) as FieldKind;
  if (!KINDS.includes(kind)) throw new Unread();
  const placeholder = optional(o.placeholder, words);
  const start = optional(o.value, words);
  const preselected = optional(o.default, whole);
  return {
    index: whole(o.index),
    kind,
    label: words(o.label),
    description: words(o.description),
    ...(placeholder !== undefined && { placeholder }),
    ...(start !== undefined && { value: start }),
    options: kind === "dropdown" ? (optional(o.options, (v) => array(v, words)) ?? []) : [],
    boxes:
      kind === "checkboxes"
        ? (optional(o.options, (v) =>
            array(v, (box) => {
              const b = record(box);
              return { label: words(b.label), required: yes(b.required) };
            }),
          ) ?? [])
        : [],
    multiple: optional(o.multiple, yes) ?? false,
    ...(preselected !== undefined && { preselected }),
    required: yes(o.required),
  };
}

function template(value: unknown): IssueTemplate {
  const o = record(value);
  const kind = words(o.kind);
  if (kind !== "markdown" && kind !== "form") throw new Unread();
  const title = optional(o.title, words);
  const body = optional(o.body, words);
  const locked = optional(o.locked, words);
  const fields = optional(o.fields, (v) => array(v, field));
  const unfilled = optional(o.unfilled, (v) =>
    array(v, (one) => {
      const u = record(one);
      return { index: whole(u.index), label: words(u.label) };
    }),
  );
  return {
    file: words(o.file),
    oid: words(o.oid),
    kind,
    name: words(o.name),
    description: words(o.description),
    ...(title !== undefined && { title }),
    ...(body !== undefined && { body }),
    ...(locked !== undefined && { locked }),
    ...(fields !== undefined && { fields }),
    ...(unfilled !== undefined && { unfilled }),
  };
}

/** The JSON value of a blob, or `Unread`. */
function json(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Unread();
  }
}

/** The templates from the blob's bytes; none for bytes of another shape. */
export function readTemplates(bytes: Uint8Array): IssueTemplates | undefined {
  try {
    const o = record(json(bytes));
    const blank = record(o.blank);
    const repository = optional(o.repository, words);
    return {
      blank: { allowed: yes(blank.allowed), maintainersOnly: yes(blank.maintainersOnly) },
      contacts: array(o.contacts, (v) => {
        const c = record(v);
        return { name: words(c.name), url: words(c.url), about: words(c.about) };
      }),
      templates: array(o.templates, template),
      ...(repository !== undefined && { repository }),
    };
  } catch {
    return undefined;
  }
}

/** The new issue from the blob's bytes; none for bytes of another shape. */
export function readOpened(bytes: Uint8Array): IssueOpened | undefined {
  try {
    const o = record(json(bytes));
    return { number: whole(o.number), url: words(o.url) };
  } catch {
    return undefined;
  }
}

/** Whether the window opens on a chooser: with nothing to choose from it is the plain form, which the bot takes as a blank issue. */
export const offers = (list: IssueTemplates): boolean =>
  list.templates.length > 0 || list.contacts.length > 0;

/** The fields the owner answers: every one but a note. */
export const questions = (template: IssueTemplate): readonly IssueField[] =>
  (template.fields ?? []).filter((one) => one.kind !== "markdown");

/** Each code point outside `A-Za-z0-9-._~` percent-encoded as its UTF-8 bytes. */
const escaped = (text: string): string =>
  Array.from(new TextEncoder().encode(text), (byte) => {
    const character = String.fromCharCode(byte);
    return /[A-Za-z0-9\-._~]/.test(character)
      ? character
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");

/** GitHub's own page for a template, where a locked one can be filled: built only for a well formed `owner/name`, and offered as a link may be. */
export function templatePage(template: IssueTemplate, repository: string | undefined) {
  const page = repositoryPage(repository);
  return page && address(`${page}/issues/new?template=${escaped(template.file)}`);
}

/**
 * What the owner has answered in an issue form, by element index: text for an input, a textarea and a single dropdown (the chosen value, ""
 * for none), a tick for each option of checkboxes and of a multiple dropdown. A new object at each change.
 */
export interface IssueAnswers {
  readonly texts: Readonly<Record<number, string>>;
  readonly ticks: Readonly<Record<number, readonly boolean[]>>;
}

export const NO_ANSWERS: IssueAnswers = { texts: {}, ticks: {} };

/** The answers a template starts with: a field's `value`, a dropdown's preselected option, nothing ticked. */
export function startAnswers(template: IssueTemplate | undefined): IssueAnswers {
  const texts: Record<number, string> = {};
  const ticks: Record<number, boolean[]> = {};
  for (const one of template ? questions(template) : []) {
    const { index, kind, options, preselected } = one;
    if (kind === "input" || kind === "textarea") texts[index] = one.value ?? "";
    else if (kind === "dropdown" && !one.multiple)
      texts[index] = preselected === undefined ? "" : (options[preselected] ?? "");
    else if (kind === "dropdown") ticks[index] = options.map((_, at) => at === preselected);
    else if (kind === "checkboxes") ticks[index] = one.boxes.map(() => false);
  }
  return { texts, ticks };
}

/** What a field of text holds. */
export const textOf = (answers: IssueAnswers, field: IssueField): string =>
  answers.texts[field.index] ?? "";

/** The answers with one field of text changed. */
export const withText = (answers: IssueAnswers, field: IssueField, text: string): IssueAnswers => ({
  ...answers,
  texts: { ...answers.texts, [field.index]: text },
});

/** A single dropdown's chosen option as its place in `options`, none for none: "" is none, and a repeated value reads as its first place. */
export function choiceOf(answers: IssueAnswers, field: IssueField): number | undefined {
  const chosen = textOf(answers, field);
  const at = chosen === "" ? -1 : field.options.indexOf(chosen);
  return at < 0 ? undefined : at;
}

/** The answers with one single dropdown chosen, or set to none. */
export const withChoice = (answers: IssueAnswers, field: IssueField, option: number | undefined) =>
  withText(answers, field, option === undefined ? "" : (field.options[option] ?? ""));

/** Whether an option of a list of boxes is ticked. */
export const isTicked = (answers: IssueAnswers, field: IssueField, option: number): boolean =>
  answers.ticks[field.index]?.[option] ?? false;

/** A tick outside the options changes nothing. */
export function withTick(
  answers: IssueAnswers,
  field: IssueField,
  option: number,
  on: boolean,
): IssueAnswers {
  const held = answers.ticks[field.index];
  if (held === undefined || option < 0 || option >= held.length) return answers;
  const next = held.map((tick, at) => (at === option ? on : tick));
  return { ...answers, ticks: { ...answers.ticks, [field.index]: next } };
}

/**
 * Whether `field` has what its `required` marks ask for: an answer with a character JavaScript's `trim()` keeps, a value chosen, or a tick;
 * and each required option of checkboxes ticked (the bot's own rule, `issue-body.ts`).
 */
export function isAnswered(answers: IssueAnswers, field: IssueField): boolean {
  const ticked = answers.ticks[field.index] ?? [];
  switch (field.kind) {
    case "markdown":
      return true;
    case "checkboxes":
      return (
        field.boxes.every((box, at) => !box.required || ticked[at] === true) &&
        (!field.required || ticked.includes(true))
      );
    default:
      if (field.kind === "dropdown" && field.multiple)
        return !field.required || ticked.includes(true);
      return !field.required || textOf(answers, field).trim() !== "";
  }
}

/** Whether every required field of the template is answered, which `Create` waits for. */
export const isComplete = (answers: IssueAnswers, template: IssueTemplate): boolean =>
  questions(template).every((one) => isAnswered(answers, one));

/** The request's `answers`: by decimal element index, a string, the chosen values of a multiple dropdown, or a tick for each option of checkboxes. */
export function wireOf(
  answers: IssueAnswers,
  template: IssueTemplate,
): Record<string, string | string[] | boolean[]> {
  const wire: Record<string, string | string[] | boolean[]> = {};
  for (const one of questions(template)) {
    const key = String(one.index);
    if (one.kind === "checkboxes") wire[key] = one.boxes.map((_, at) => isTicked(answers, one, at));
    else if (one.kind === "dropdown" && one.multiple)
      wire[key] = one.options.filter((_, at) => isTicked(answers, one, at));
    else wire[key] = textOf(answers, one);
  }
  return wire;
}
