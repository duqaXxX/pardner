/**
 * The New issue window's content: the chooser of the repository's
 * templates when the bot has any, then the title and the text (or a form's fields), the line of what the last request came to, and Create,
 * which Return presses outside a field of several lines. Names, descriptions, labels, options and the bot's sentences are another device's
 * text, drawn as React children; a link asks before it opens.
 */
import {
  type ReactNode,
  type TextareaHTMLAttributes,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { shownInProse } from "../../../../src/notification/marks.ts";
import type { HostApi } from "../../../host-interface.ts";
import { Field } from "../../form/field.tsx";
import { FormWindow } from "../../form/form-window.tsx";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import type { Hex } from "../../shared/reading/ids.ts";
import { shownBot } from "../../shared/reading/naming.ts";
import { personName } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReading } from "../../shared/reading/use-reading.ts";
import { Sentence } from "../column/sentence.tsx";
import { waitingWords } from "../exchange/exchange.ts";
import { address } from "../github/list.ts";
import { Address } from "../github/rows.tsx";
import { named } from "../github/words.ts";
import { type IssueForm, openedWords, type Phase } from "./form.ts";
import {
  choiceOf,
  type IssueAnswers,
  type IssueField,
  type IssueTemplate,
  type IssueTemplates,
  isTicked,
  templatePage,
  textOf,
  withChoice,
  withText,
  withTick,
} from "./templates.ts";
import "./issue.css";

export const TEMPLATE_WORDS = {
  choose: "Choose a template",
  blank: "Blank issue",
  maintainersOnly: "Maintainers only",
  locked: "This template needs a field that cannot be filled here.",
  openOnGithub: "Open on GitHub",
  required: "Required",
  none: "None",
  unfilled: "Left empty: this field cannot be filled in here.",
} as const;

/** A row's name and the line under it, both the repository's text. */
const Texts = ({ name, about }: { name: string; about: string }) => (
  <>
    <span className="pd-issue-name">{shownInProse(name)}</span>
    {about !== "" && <span className="pd-issue-about">{shownInProse(about)}</span>}
  </>
);

/** The templates, the blank issue and the contact links, as GitHub's New issue page lists them. */
function Chooser({ list, form, web }: { list: IssueTemplates; form: IssueForm; web: boolean }) {
  const ask = useAskToOpen();
  const card = (key: string, name: string, about: string, act: () => void) => (
    <button
      key={key}
      type="button"
      className="pd-issue-card pd-surface"
      aria-label={name}
      onClick={act}
    >
      <Texts name={name} about={about} />
    </button>
  );
  const { blank } = list;
  return (
    <div className="pd-issue-choose">
      <p className="pd-issue-label">{TEMPLATE_WORDS.choose}</p>
      <div className="scroll pd-issue-scroll">
        {list.templates.map((template, at) => {
          if (template.locked === undefined)
            return card(`t${at}`, template.name, template.description, () => form.choose(template));
          const page = web ? templatePage(template, list.repository) : undefined;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place; two templates may have one name
            <div key={`t${at}`} className="pd-issue-card pd-issue-locked pd-surface">
              <Texts name={template.name} about={template.description} />
              <span className="pd-issue-about">{TEMPLATE_WORDS.locked}</span>
              {page !== undefined && <Address url={page}>{TEMPLATE_WORDS.openOnGithub}</Address>}
            </div>
          );
        })}
        {blank.allowed &&
          card(
            "blank",
            TEMPLATE_WORDS.blank,
            blank.maintainersOnly ? TEMPLATE_WORDS.maintainersOnly : "",
            form.chooseBlank,
          )}
        {list.contacts.map((contact, at) => {
          const page = address(contact.url);
          return page && card(`c${at}`, contact.name, contact.about, () => ask(page));
        })}
      </div>
    </div>
  );
}

/** A field of a form with its label, `Required` and its description. */
function Question({ field, children }: { field: IssueField; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="pd-field-block">
      <div className="pd-issue-head">
        <label htmlFor={id} id={`${id}-label`} className="pd-field-title">
          {shownInProse(field.label)}
        </label>
        {field.required && <span className="pd-issue-muted">{TEMPLATE_WORDS.required}</span>}
      </div>
      {children(id)}
      {field.description !== "" && (
        <p className="pd-field-hint">{shownInProse(field.description)}</p>
      )}
    </div>
  );
}

/** The controls of an issue form, in the template's order; a note is muted text, and one of blank lines alone draws nothing. */
function Fields({
  template,
  answers,
  set,
}: {
  template: IssueTemplate;
  answers: IssueAnswers;
  set(answers: IssueAnswers): void;
}) {
  const boxes = (
    field: IssueField,
    id: string,
    labels: readonly string[],
    required?: readonly boolean[],
  ) => (
    <fieldset aria-labelledby={`${id}-label`} className="pd-issue-boxes">
      {labels.map((label, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an option is its place; two may have one label
        <label key={at} className="pd-issue-box">
          <input
            type="checkbox"
            checked={isTicked(answers, field, at)}
            onChange={(event) => set(withTick(answers, field, at, event.target.checked))}
          />
          {shownInProse(label)}
          {required?.[at] && <span className="pd-issue-muted">{TEMPLATE_WORDS.required}</span>}
        </label>
      ))}
    </fieldset>
  );
  const control = (field: IssueField, id: string) => {
    const typed = {
      id,
      className: "pd-input pd-field-input",
      placeholder: shownInProse(field.placeholder ?? ""),
      value: textOf(answers, field),
      spellCheck: false,
    };
    switch (field.kind) {
      case "input":
        return (
          <input
            {...typed}
            type="text"
            autoComplete="off"
            onChange={(e) => set(withText(answers, field, e.target.value))}
          />
        );
      case "textarea":
        return (
          <Area
            {...typed}
            rows={4}
            className="pd-input pd-field-input pd-issue-area pd-issue-few"
            onChange={(e) => set(withText(answers, field, e.target.value))}
          />
        );
      case "checkboxes":
        return boxes(
          field,
          id,
          field.boxes.map((box) => box.label),
          field.boxes.map((box) => box.required),
        );
      default:
        if (field.multiple) return boxes(field, id, field.options);
        return (
          <select
            id={id}
            value={choiceOf(answers, field) ?? ""}
            onChange={(e) =>
              set(
                withChoice(
                  answers,
                  field,
                  e.target.value === "" ? undefined : Number(e.target.value),
                ),
              )
            }
          >
            <option value="">{TEMPLATE_WORDS.none}</option>
            {field.options.map((option, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an option is its place; two may have one value
              <option key={at} value={at}>
                {shownInProse(option)}
              </option>
            ))}
          </select>
        );
    }
  };
  // A field with no control stands in its place, with the label the issue's body gives it.
  const rows = [...(template.fields ?? []), ...(template.unfilled ?? [])].sort(
    (a, b) => a.index - b.index,
  );
  return (
    <div className="scroll pd-issue-scroll pd-issue-fields">
      {rows.map((field, at) => {
        if (field.kind === undefined)
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: as the fields
            <div key={at} className="pd-field-block pd-issue-unfilled">
              {field.label !== "" && <p className="pd-field-title">{shownInProse(field.label)}</p>}
              <p className="pd-field-hint">{TEMPLATE_WORDS.unfilled}</p>
            </div>
          );
        if (field.kind !== "markdown")
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a field is its place; the bot's indexes may repeat
            <Question key={at} field={field}>
              {(id) => control(field, id)}
            </Question>
          );
        const note = (field.value ?? "").trim();
        return (
          note !== "" && (
            // biome-ignore lint/suspicious/noArrayIndexKey: as above
            <p key={at} className="pd-issue-note">
              {shownInProse(note)}
            </p>
          )
        );
      })}
    </div>
  );
}

/** The line under the fields: the wait, why nothing came of Create (the bot's own sentence as the view's alert draws it), or the issue. */
function Note({ phase, bot }: { phase: Phase; bot: string }) {
  if (phase.is === "waiting") return <p className="pd-issue-muted">{waitingWords(bot)}</p>;
  if (phase.is === "refused")
    return (
      <p className="pd-issue-refused">
        <Sentence words={named(phase.sentence, bot)} />
      </p>
    );
  if (phase.is !== "opened") return null;
  const page = address(phase.url);
  const words = openedWords(phase.number);
  return <p className="pd-issue-opened">{page ? <Address url={page}>{words}</Address> : words}</p>;
}

/**
 * The New issue window over its form: `repository` is the one on GitHub the lists were of when it was opened, none for another host,
 * and `code` the name of the code host they were of.
 */
export function IssueWindow({
  host,
  form,
  reading,
  bot,
  repository,
  code,
}: {
  host: Pick<HostApi, "openLink">;
  form: IssueForm;
  reading: ReadingStore;
  bot: Hex;
  repository: string | undefined;
  code: string | undefined;
}) {
  const view = useSyncExternalStore(form.subscribe, form.get);
  // A bot names itself: its hidden code points are made visible before the name joins a sentence.
  const name = useReading(reading, (snapshot) => shownInProse(shownBot(bot, snapshot.reading)));
  const person = useReading(reading, (snapshot) => personName(snapshot.reading.names));
  const { step, phase, chosenForm } = view;
  const credentials = code === undefined ? "credentials" : `${shownInProse(code)} credentials`;
  const signature = person
    ? `Opened from Pardner by ${shownInProse(person)}`
    : "Opened from Pardner";
  const creates = step === "writing" && phase.is !== "opened";
  return (
    <LinkQuestion host={host}>
      <FormWindow
        windowTitle="New issue"
        title="New issue"
        className="pd-issue"
        {...(creates && { button: "Create", buttonLabel: "Create the issue" })}
        disabled={!view.canCreate}
        onSubmit={form.create}
      >
        {step === "loading" && <p className="pd-issue-muted">{waitingWords(name)}</p>}
        {step === "choosing" && view.templates && (
          <Chooser list={view.templates} form={form} web={repository !== undefined} />
        )}
        {step === "writing" && (
          <>
            {view.canChooseAgain && (
              <button type="button" className="pd-issue-again" onClick={form.chooseAgain}>
                Choose another template
              </button>
            )}
            <Field
              title="Title"
              hint={`Opened in ${repository === undefined ? "the channel's repository" : shownInProse(repository)} with ${name}'s ${credentials}.`}
              aria-label="Issue title"
              opens={view.title === ""}
              value={view.title}
              onChange={(event) => form.setTitle(event.target.value)}
            />
            {chosenForm ? (
              <>
                <Fields template={chosenForm} answers={view.answers} set={form.setAnswers} />
                <p className="pd-field-hint">The last line says: {signature}.</p>
              </>
            ) : (
              <TextField
                text={view.text}
                hint={`Markdown. The last line says: ${signature}.`}
                set={form.setText}
              />
            )}
            <Note phase={phase} bot={name} />
          </>
        )}
      </FormWindow>
    </LinkQuestion>
  );
}

/** The issue's text, of 6 to 12 lines. */
function TextField({ text, hint, set }: { text: string; hint: string; set(text: string): void }) {
  const id = useId();
  return (
    <div className="pd-field-block">
      <label htmlFor={id} className="pd-field-title">
        Text
      </label>
      <Area
        id={id}
        className="pd-input pd-field-input pd-issue-area"
        aria-label="Issue text"
        aria-describedby={`${id}-hint`}
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(event) => set(event.target.value)}
      />
      <p id={`${id}-hint`} className="pd-field-hint">
        {hint}
      </p>
    </div>
  );
}

/** A field of several lines that grows with its text between the heights its class gives. */
function Area(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const area = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height is measured again each time the text changes
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null) return;
    element.style.height = "auto";
    // The box's height holds its two borders beside what scrolls.
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [props.value]);
  return <textarea ref={area} {...props} />;
}
