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
import { Checkbox, Close, Radio, TickCard } from "../../shared/icons.tsx";
import { ownerRequest } from "../../shared/reading/derived.ts";
import type { Message } from "../../shared/reading/message.ts";
import { busySentence } from "../../shared/reading/naming.ts";
import { useReadingState } from "../../shared/reading/use-reading.ts";
import { Cut, Mark } from "../../shared/rows/call.tsx";
import { type CardBody, type Controls, cardBody, cardHeading } from "./card.ts";
import { pickOption, questionChoice, withChoice } from "./entry.ts";
import { type CardState, type CardWorld, cardState } from "./state.ts";
import type { Answers } from "./store.ts";
import "./card.css";

/** What the card of `request` is drawn from, drawn again at each change of the reading, of the link and of its entry. */
export function useCardWorld(answers: Answers, request: Message): CardWorld {
  const reading = useReadingState(answers.reading);
  const devices = useSyncExternalStore(answers.link.subscribe, () => answers.link.get().devices);
  const channels = useSyncExternalStore(answers.link.subscribe, () => answers.link.get().channels);
  const entry = useSyncExternalStore(answers.subscribe, () => answers.entry(request));
  return { reading, request, devices, channels, entry };
}

// The controls that act on Return themselves. A question's option does not: Return passes it to the card.
const OWN_RETURN = 'button:not([role="radio"], [role="checkbox"])';
const CONTROL = "button, input";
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
 * buttons are off while it holds, and the second press of a double click answers nothing. `quiet` asks for the quiet form of a
 * held message's card (#682), the iPhone's: no frame and no heading, one muted text that names the session at work, and text
 * buttons of the class it names. A card of any other type is drawn the same with it.
 */
export function RequestCard({
  answers,
  request,
  held,
  quiet,
}: {
  answers: Answers;
  request: Message;
  held?: boolean;
  quiet?: string;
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
  const owner = ownerRequest(request);
  // The quiet card's one text: the session at work, then the question, or where the card ended.
  const asked =
    quiet !== undefined && owner?.is === "hold"
      ? busySentence(owner.other, world.reading)
      : undefined;
  const look = asked === undefined ? undefined : quiet;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of the card's own, which takes the keys; a fieldset would be disabled with its controls.
    <div
      className="pd-request pd-card"
      role="group"
      aria-label={heading}
      data-quiet={asked !== undefined || undefined}
      data-open={!ended || undefined}
      tabIndex={ended ? undefined : 0}
      onKeyDown={ended ? undefined : (event) => keyed(event, state, press)}
      {...mouse}
    >
      {state.is === "ended" ? (
        asked === undefined ? (
          <Ended state={state} heading={heading} />
        ) : (
          <div className="pd-card-muted">{`${asked} \u00b7 ${state.words}`}</div>
        )
      ) : (
        <>
          {asked === undefined && <div className="pd-card-heading">{heading}</div>}
          {/* While the answer is on its way the fieldset disables every control in it. */}
          <fieldset className="pd-card-set" disabled={state.is === "sending"}>
            {asked === undefined ? (
              <Body answers={answers} world={world} body={cardBody(world)} />
            ) : (
              <div className="pd-card-muted">{`${asked} ${heading}`}</div>
            )}
            {state.controls && (
              <div className="pd-card-actions">
                <AnswerButton
                  look={look}
                  kind="prominent"
                  disabled={held || !state.controls.primary.answer}
                  onClick={(event) => clicked(state.controls?.primary, event)}
                >
                  {state.controls.primary.title}
                </AnswerButton>
                {state.controls.secondary && (
                  <AnswerButton
                    look={look}
                    disabled={held}
                    onClick={(event) => clicked(state.controls?.secondary, event)}
                  >
                    {state.controls.secondary.title}
                  </AnswerButton>
                )}
              </div>
            )}
          </fieldset>
          {state.line !== undefined && (
            <div
              className="pd-card-line"
              data-waiting={(state.is === "open" && asked === undefined) || undefined}
            >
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

/** An answer of a card: the app's button, or the quiet card's text button of the class `look`. */
function AnswerButton({
  look,
  kind,
  ...button
}: {
  look: string | undefined;
  kind?: "prominent";
  disabled?: boolean;
  onClick(event: MouseEvent): void;
  children: string;
}) {
  if (look === undefined) return <Button kind={kind} {...button} />;
  return <button type="button" className={look} {...button} />;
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
      <bdi className="pd-card-tool pd-one-line">{permission.tool}</bdi>
      {/* A command or a path is drawn in the order it is run; the heading that stands in for one is prose. */}
      <Cut
        className={
          permission.subject === undefined ? "pd-card-subject" : "pd-card-subject pd-card-run"
        }
        text={permission.subject ?? heading}
      />
      <Pill tone={permission.allowed ? "good" : "bad"}>
        {permission.allowed ? <TickCard /> : <Close />}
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
                {question.multiSelect ? (
                  <Checkbox on={option.picked} />
                ) : (
                  <Radio on={option.picked} />
                )}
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
