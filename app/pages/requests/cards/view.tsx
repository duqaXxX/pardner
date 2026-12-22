/**
 * A request's card: the bot's own words, drawn as text, and the controls of its type. What it shows and
 * what its buttons send is the card model's (`card.ts`, `state.ts`) and what the owner chose is the answer store's; this draws them and passes
 * the keys of a focused card. It takes the focus only when the owner gives it.
 */
import {
  type DOMAttributes,
  type KeyboardEvent,
  type MouseEvent,
  useRef,
  useSyncExternalStore,
} from "react";
import { selectedText } from "../../shared/column/selection.ts";
import { Button } from "../../shared/components/button.tsx";
import { Pill } from "../../shared/components/pill.tsx";
import { ownerRequest } from "../../shared/reading/derived.ts";
import type { Message } from "../../shared/reading/message.ts";
import { Cut, Mark } from "../../shared/rows/call.tsx";
import { type CardBody, type Controls, cardBody, cardHeading } from "./card.ts";
import {
  chooseModel,
  pickOption,
  questionChoice,
  type SetupSelection,
  setupSelection,
  withChoice,
} from "./entry.ts";
import { type CardState, type CardWorld, cardState } from "./state.ts";
import type { Answers } from "./store.ts";
import "./card.css";

/** What the card of `request` is drawn from, drawn again at each change of the reading, of the link and of its entry. */
export function useCardWorld(answers: Answers, request: Message): CardWorld {
  const reading = useSyncExternalStore(
    answers.reading.subscribe,
    () => answers.reading.snapshot().reading,
  );
  const devices = useSyncExternalStore(answers.link.subscribe, () => answers.link.get().devices);
  const channels = useSyncExternalStore(answers.link.subscribe, () => answers.link.get().channels);
  const entry = useSyncExternalStore(answers.subscribe, () => answers.entry(request));
  return { reading, request, devices, channels, entry };
}

// The controls that act on Return themselves. A question's option does not: Return passes it to the card.
const OWN_RETURN = 'select, button:not([role="radio"], [role="checkbox"])';
const CONTROL = "button, input, select";
// The buttons that answer: a press on one gives nothing the focus, so that a press dragged away from
// `Allow` leaves no button for a Return to press. The card's other buttons (`Show full command`, an option) keep what their press gives.
const ANSWER = ".pd-card-actions button:enabled";
// A held one too: its press was for what stood there before, and gives the card no keyboard either.
const HELD_ANSWER = ".pd-card-actions button";

/** The keys of a focused card (plan 4, "Keys"): Return is the first button and Escape the second. */
function keyed(
  event: KeyboardEvent<HTMLDivElement>,
  state: CardState,
  press: (button: Controls["primary"] | undefined) => void,
) {
  // The input method's own key, in the Other field.
  if (event.nativeEvent.isComposing) return;
  const target = event.target as HTMLElement;
  const field = target.matches(".pd-card-other");
  const controls = state.is === "ended" ? undefined : state.controls;
  if (event.key === "Escape") {
    if (field) {
      event.preventDefault();
      target.blur();
      return;
    }
    const button = controls?.secondary ?? (controls?.wait ? controls.primary : undefined);
    // Taken only by a button that answers: otherwise the key goes on, and the column's panel closes.
    if (state.is !== "open" || !button?.answer) return;
    event.preventDefault();
    press(button);
  } else if (event.key === "Enter" && !field) {
    // A held key presses nothing, and Return never drops what a wait holds.
    const nothing = event.repeat || controls?.wait;
    if (!nothing && target.matches(OWN_RETURN)) return;
    // Or Chromium clicks the focused button or option after this.
    event.preventDefault();
    if (!nothing) press(controls?.primary);
  }
}

/**
 * What the mouse does to the card's keyboard: a plain click alone gives it, so that no Return answers after a
 * menu or a selection. A primary press focuses the card by itself, and cancelling that would stop a drag's selection: the card lets go of it
 * once the press has done its work, and takes it at the click.
 */
function useClickFocus(
  held: boolean | undefined,
): Pick<DOMAttributes<HTMLDivElement>, "onPointerDown" | "onMouseDown" | "onClick"> {
  // Whether the card itself had the keyboard before the series of presses under way: then it keeps it. A button's, where Return is its own,
  // is not the card's.
  const had = useRef(false);
  // Whether the press under way began on a control: its release elsewhere on the card fires the click on the card, which is no tap on it.
  const onControl = useRef(false);
  return {
    onPointerDown(event) {
      // Here: a disabled control gives no `mousedown`.
      onControl.current = (event.target as Element).closest(CONTROL) !== null;
      // A secondary press focuses nothing; the field takes its own, to be edited. Cancelled here: a disabled control gives no `mousedown`.
      const secondary = event.button !== 0 || event.ctrlKey;
      if (secondary && !(event.target as Element).matches(".pd-card-other:enabled"))
        event.preventDefault();
      // The click still comes after a cancelled press.
      else if ((event.target as Element).closest(held ? HELD_ANSWER : ANSWER)) {
        event.preventDefault();
        // Its `mousedown` does not come: the series of presses it opens starts here.
        had.current = document.activeElement === event.currentTarget;
      }
    },
    onMouseDown({ target, currentTarget: card, detail }) {
      if (detail === 1) had.current = document.activeElement === card;
      if (!had.current && !(target as Element).closest(CONTROL))
        window.setTimeout(() => card.blur());
    },
    onClick({ target, currentTarget: card }) {
      // A control keeps what its own press gave it.
      if (onControl.current || (target as Element).closest(CONTROL)) return;
      // A click on a selected text drops the selection only after it is heard. A timer set after the press's own also runs after it.
      window.setTimeout(() => {
        // A mouse's focus scrolls nothing, and neither does this one.
        if (selectedText(card) === "") card.focus({ preventScroll: true });
        else if (!had.current) card.blur();
      });
    },
  };
}

/**
 * The card that answers `request`. `held` is passed where the card may move under the pointer (opened in a row): its answering
 * buttons are off while it holds, and the second press of a double click answers nothing.
 */
export function RequestCard({
  answers,
  request,
  held,
}: {
  answers: Answers;
  request: Message;
  held?: boolean;
}) {
  const world = useCardWorld(answers, request);
  const state = cardState(world);
  const ended = state.is === "ended";
  const heading = cardHeading(request, ended);
  const press = (button: Controls["primary"] | undefined) => answers.press(request, button?.answer);
  const clicked = (button: Controls["primary"] | undefined, { detail }: MouseEvent) => {
    if (held === undefined || detail < 2) press(button);
  };
  const mouse = useClickFocus(held);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of the card's own, which takes the keys; a fieldset would be disabled with its controls.
    <div
      className="pd-request pd-card"
      role="group"
      aria-label={heading}
      data-open={!ended || undefined}
      tabIndex={ended ? undefined : 0}
      onKeyDown={ended ? undefined : (event) => keyed(event, state, press)}
      {...mouse}
    >
      {state.is === "ended" ? (
        <Ended state={state} heading={heading} />
      ) : (
        <>
          <div className="pd-card-heading">{heading}</div>
          {/* While the answer is on its way the fieldset disables every control in it. */}
          <fieldset className="pd-card-set" disabled={state.is === "sending"}>
            <Body answers={answers} world={world} body={cardBody(world)} />
            {state.controls && (
              <div className="pd-card-actions">
                <Button
                  kind="prominent"
                  disabled={held || !state.controls.primary.answer}
                  onClick={(event) => clicked(state.controls?.primary, event)}
                >
                  {state.controls.primary.title}
                </Button>
                {state.controls.secondary && (
                  <Button
                    disabled={held}
                    onClick={(event) => clicked(state.controls?.secondary, event)}
                  >
                    {state.controls.secondary.title}
                  </Button>
                )}
              </div>
            )}
          </fieldset>
          {state.line !== undefined && (
            <div className="pd-card-line" data-waiting={state.is === "open" || undefined}>
              {state.line}
            </div>
          )}
          {state.is === "open" &&
            state.notes.map((note, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: at most two lines, in a fixed order.
              <div className="pd-card-note" key={at}>
                {note}
              </div>
            ))}
        </>
      )}
    </div>
  );
}

/** An ended permission the owner answered is one row; any other card is its heading and where it ended. */
function Ended({
  state: { words, permission },
  heading,
}: {
  state: Extract<CardState, { is: "ended" }>;
  heading: string;
}) {
  if (!permission)
    return (
      <>
        <div className="pd-card-heading">{heading}</div>
        <div className="pd-card-words">{words}</div>
      </>
    );
  return (
    <div className="pd-card-verdict">
      <Mark mark="call" />
      <bdi className="pd-card-tool">{permission.tool}</bdi>
      {/* A command or a path is drawn in the order it is run; the heading that stands in for one is prose. */}
      <Cut
        className={
          permission.subject === undefined ? "pd-card-subject" : "pd-card-subject pd-card-run"
        }
        text={permission.subject ?? heading}
      />
      <Pill tone={permission.allowed ? "good" : "bad"}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d={permission.allowed ? "m3 8.5 3.2 3.2L13 5" : "M4 4l8 8M12 4l-8 8"} />
        </svg>
        {words}
      </Pill>
    </div>
  );
}

function Body({ answers, world, body }: { answers: Answers; world: CardWorld; body: CardBody }) {
  const { request, entry } = world;
  const owner = ownerRequest(request);
  const showAll = (to: boolean) => answers.change(request, (held) => ({ ...held, showAll: to }));
  const more = (cut: boolean) =>
    cut && (
      <button type="button" className="pd-card-more" onClick={() => showAll(true)}>
        Show all
      </button>
    );
  const tool = (name: string, description: string | undefined) => (
    <>
      <div className="pd-card-muted">{name}</div>
      {description !== undefined && <div className="pd-card-text">{description}</div>}
    </>
  );
  switch (body.is) {
    case "setup": {
      if (owner?.is !== "setup") return null;
      const setup = (to: (selection: SetupSelection) => SetupSelection) =>
        answers.change(request, (held) => ({ ...held, setup: to(setupSelection(owner, held)) }));
      // The words beside a control are no `<label>`: that one would be clickable under the arrow, the hand being the base stylesheet's alone.
      return (
        <>
          {body.models.length > 0 && (
            <div className="pd-card-pick">
              <span>Model</span>
              <select
                aria-label="Model"
                className="pd-card-model"
                value={body.model}
                onChange={({ target: { value } }) => setup((s) => chooseModel(owner, s, value))}
              >
                {body.models.map(({ value, name }) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {body.efforts.length > 0 && (
            <div className="pd-card-pick">
              <span>Effort</span>
              <select
                aria-label="Effort"
                className="pd-card-effort"
                value={body.effort}
                onChange={({ target: { value } }) => setup((s) => ({ ...s, effort: value }))}
              >
                {body.efforts.map(({ value, name }) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {body.bypass !== undefined && (
            <div className="pd-card-pick">
              <input
                type="checkbox"
                role="switch"
                aria-label="Bypass permissions"
                aria-checked={body.bypass}
                checked={body.bypass}
                onChange={({ target: { checked } }) => setup((s) => ({ ...s, bypass: checked }))}
              />
              <span>Bypass permissions</span>
            </div>
          )}
        </>
      );
    }
    case "command": {
      const folded = body.folds && !entry.showAll;
      return (
        <>
          {tool(body.tool, body.description)}
          <div className="pd-card-mono">
            <div className="pd-card-lines" data-folded={folded || undefined}>
              {body.command}
            </div>
          </div>
          {body.folds && (
            <button
              type="button"
              className="pd-card-more"
              aria-label={folded ? "Show full command" : "Hide full command"}
              onClick={() => showAll(folded)}
            >
              {folded ? "Show full command ▾" : "Hide ▴"}
            </button>
          )}
          {body.rest && (
            <>
              <div className="pd-card-mono">{body.rest.text}</div>
              {more(body.rest.cut)}
            </>
          )}
        </>
      );
    }
    case "input":
      return (
        <>
          {tool(body.tool, body.description)}
          <div className="pd-card-mono">{body.input.text}</div>
          {more(body.input.cut)}
        </>
      );
    case "question":
      if (owner?.is !== "question") return null;
      return body.questions.map((question, index) => {
        const asked = owner.questions[index];
        if (!asked) return null;
        const choose = (label: string) =>
          answers.change(request, (held) =>
            withChoice(held, index, pickOption(asked, questionChoice(held, index), label)),
          );
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a request's questions never change.
          <div className="pd-card-question" key={index}>
            {question.header !== undefined && (
              <div className="pd-card-muted">{question.header}</div>
            )}
            <div className="pd-card-asked">{question.text}</div>
            {question.options.map((option, at) => (
              // biome-ignore lint/a11y/useAriaPropsSupportedByRole: its role, radio or checkbox, takes `aria-checked`; a button, so that Return passes it to the card.
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: a question's options never change.
                key={at}
                type="button"
                className="pd-card-option"
                role={question.multiSelect ? "checkbox" : "radio"}
                aria-checked={option.picked}
                onClick={() => choose(option.label)}
              >
                <Tick multi={question.multiSelect} picked={option.picked} />
                <span>
                  <span className="pd-card-label">{option.shown}</span>
                  {option.description !== undefined && (
                    <span className="pd-card-muted">{option.description}</span>
                  )}
                </span>
              </button>
            ))}
            <input
              type="text"
              className="pd-card-other"
              aria-label="Other"
              placeholder="Other"
              value={question.other}
              onChange={({ target: { value } }) =>
                answers.change(request, (held) =>
                  withChoice(held, index, { ...questionChoice(held, index), other: value }),
                )
              }
            />
          </div>
        );
      });
    case "shell":
      return (
        <>
          <div className="pd-card-mono">{body.command}</div>
          <div className="pd-card-muted">{body.folder}</div>
        </>
      );
    case "hold":
      return <div className="pd-card-text">{body.busy}</div>;
    default:
      return null;
  }
}

/** The mark of an option: a radio for one choice, a box for several. */
const Tick = ({ multi, picked }: { multi: boolean; picked: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {multi ? (
      <>
        <rect x="2" y="2" width="12" height="12" rx="2.5" />
        {picked && <path d="m4.8 8.3 2.2 2.2 4.2-4.6" />}
      </>
    ) : (
      <>
        <circle cx="8" cy="8" r="6.2" />
        {picked && <circle className="pd-card-dot" cx="8" cy="8" r="3" />}
      </>
    )}
  </svg>
);
