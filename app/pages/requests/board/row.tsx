/**
 * A session's row of the board: the title and the detail, between the state's icon and the pill, the buttons and the time. Under a
 * channel's heading those are its two lines; the menu bar panel, which has no headings, draws one more between them, the sections,
 * `#channel` and bot. The icon's place of a session that ended holds nothing but the dot of an unread reply, which stands before the
 * title of a row with a mark of its own. The note of a refused status pick has a line over the detail while it is said; with an answer to give, the buttons stand on a line
 * of their own under the detail (`row.css`). The whole row opens the thread; the detail of an approval
 * opens the request's card (in a popover, or in the row for the menu bar panel, whose window can draw nothing outside itself), and
 * the panel's `#channel` the channel. The words of a row are an agent's, so each is drawn as text on one line (`white-space: nowrap` in `row.css`:
 * a line break in a tool's name cannot take what follows it off the line). In the menu bar panel a row that cuts its title
 * shows it whole in a popover after a moment's hover (`peek.tsx`).
 *
 * A press on any of the row's buttons focuses nothing, and the list takes the keyboard (`onKeys`): a press dragged away from `Allow`
 * would otherwise leave it focused for a Return to press.
 */
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Chip, detailWords } from "../../../../src/notification/request-detail.ts";
import type { Stopper } from "../../composer/view/composers.ts";
import { StopButton } from "../../composer/view/stop-button.tsx";
import { Arc } from "../../shared/components/arc.tsx";
import { Dot } from "../../shared/components/dot.tsx";
import { Clock, Close, Dash } from "../../shared/icons.tsx";
import { cardState } from "../cards/state.ts";
import type { Answers } from "../cards/store.ts";
import { RequestCard, useCardWorld } from "../cards/view.tsx";
import { DetailWords } from "./detail.tsx";
import { Peeked, usePeek } from "./peek.tsx";
import "./row.css";
import { RowBot } from "./heading.tsx";
import { isAtRest, isPill, type Row, workOf } from "./rows.ts";
import { useTimeWords } from "./sessions.ts";

/** What the page names of a row: the channel's `#name`, the bot's name and the sections the channel sits in. */
export interface RowLook {
  readonly channel: string;
  readonly bot: string;
  readonly path: readonly string[];
}

/**
 * Where a row stands: under a channel's heading, which names the channel and its bot, or alone, with a line of its own for them.
 */
export type RowPlace =
  | {
      grouped: true;
      /** The row's bot, said beside its time where the heading names none. */
      bot?: string | undefined;
    }
  | {
      grouped?: false;
      look: RowLook;
      /** `#channel`. */
      onChannel(): void;
    };

/** What a row draws and what a press on its parts does. */
export interface RowProps {
  row: Row;
  place: RowPlace;
  /** The thread panel is open beside the board, or the row is the menu bar panel's: the room is short. */
  compact: boolean;
  /** The whole request opens in the row, and a second press closes it, in place of the popover. */
  inline?: boolean;
  /** The band: the row the arrows moved to, else the panel's thread. */
  selected: boolean;
  answers: Answers;
  /** What Stop sends through (the composer's part); without it Stop is drawn off. */
  stop?: Stopper | undefined;
  /** The note of a status pick the link or the relay refused (`Not saved.`), on a line of its own under the place and over the detail; none in the menu bar panel. */
  note?: ReactNode;
  /** A right click on the row; none in the menu bar panel. */
  onMenu?(): void;
  onOpen(): void;
  /** The list takes the keyboard. */
  onKeys(): void;
  /** The list's rows just changed: its answers are off (`useHold`). */
  held: boolean;
}

/** The pill's colours, by the group of colours. */
const TONE: Record<Chip, "wait" | "brand" | "plain" | "bad" | "quiet"> = {
  "Needs approval": "wait",
  "Asked you": "wait",
  "Asks to send": "wait",
  "Asks to take over": "wait",
  "Waiting for you": "wait",
  Running: "brand",
  "Bot offline": "quiet",
  Queued: "brand",
  Ended: "plain",
  Interrupted: "bad",
  "Not run": "quiet",
};

function Icon({ chip, unread }: { chip: Chip; unread: boolean }) {
  switch (chip) {
    case "Running":
    case "Bot offline":
    case "Queued":
      return <Arc work={workOf(chip)} />;
    case "Ended":
      // The dot alone: the words are the title button's, which is where a screen reader goes.
      return <span className="pd-board-icon">{unread && <Dot />}</span>;
    case "Interrupted":
      return <Close className="pd-board-icon" data-tone="bad" />;
    case "Not run":
      return <Dash className="pd-board-icon" data-tone="quiet" />;
    default:
      return <Clock className="pd-board-icon" data-tone="wait" />;
  }
}

function Time({ row, bot }: { row: Row; bot: string | undefined }) {
  const words = useTimeWords(row);
  return (
    <span className="pd-board-time">
      {bot !== undefined && <RowBot bot={bot} className="pd-board-by" />}
      {words}
    </span>
  );
}

/**
 * Allow and Deny (Run and Don’t run) as the card has them, on the card's own state: one press anywhere sends once. The second press of a
 * double click answers nothing: the first one may have moved another row under the pointer.
 */
function RowAnswers({
  answers,
  request,
  held,
}: {
  answers: Answers;
  request: NonNullable<Row["request"]>;
  held: boolean;
}) {
  const world = useCardWorld(answers, request);
  const state = cardState(world);
  const controls = state.is === "ended" ? undefined : state.controls;
  if (!controls) return null;
  const off = held || state.is === "sending";
  return (
    <>
      <button
        type="button"
        className="pd-board-act"
        data-primary
        data-held={held || undefined}
        title={controls.primary.title}
        disabled={off || !controls.primary.answer}
        onClick={(event) => event.detail < 2 && answers.press(request, controls.primary.answer)}
      >
        {controls.primary.title}
      </button>
      {controls.secondary && (
        <button
          type="button"
          className="pd-board-act"
          data-held={held || undefined}
          title={controls.secondary.title}
          disabled={off || !controls.secondary.answer}
          onClick={(event) =>
            event.detail < 2 && answers.press(request, controls.secondary?.answer)
          }
        >
          {controls.secondary.title}
        </button>
      )}
    </>
  );
}

/** The request's own card in a popover under the detail. It takes no keyboard of its own, as the card does in the thread. */
function Whole({
  answers,
  request,
  onClose,
}: {
  answers: Answers;
  request: NonNullable<Row["request"]>;
  onClose(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current as HTMLDivElement;
    element.showPopover();
    // The popover takes the keyboard, so that keys leave the control that opened it; the card takes it only by a click or Tab.
    element.focus({ preventScroll: true });
    return () => {
      if (element.matches(":popover-open")) element.hidePopover();
    };
  }, []);
  return (
    <div
      ref={box}
      popover="auto"
      className="pd-board-whole scroll"
      tabIndex={-1}
      onToggle={(event) => event.newState === "closed" && onClose()}
    >
      <RequestCard answers={answers} request={request} />
    </div>
  );
}

/** The request's own card under the row's line, which closes when the window loses the keyboard, as a popover over it would. */
function Opened({
  answers,
  request,
  held,
  onClose,
}: {
  answers: Answers;
  request: NonNullable<Row["request"]>;
  held: boolean;
  onClose(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // In braces: `scrollIntoView` answers a promise, which React would take for the effect's cleanup.
  useLayoutEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    window.addEventListener("blur", onClose);
    return () => window.removeEventListener("blur", onClose);
  }, [onClose]);
  return (
    <div ref={box} className="pd-board-open">
      {/* It moves with its row, so it takes the row's guards. */}
      <RequestCard answers={answers} request={request} held={held} />
    </div>
  );
}

let anchors = 0;

/** The row of one session: its state, title, line of words, answer buttons and time; the whole row opens the thread. */
export function SessionRow({
  row,
  place,
  compact,
  inline,
  selected,
  answers,
  stop,
  note,
  onMenu,
  onOpen,
  onKeys,
  held,
}: RowProps) {
  const { detail, request, owner } = row;
  const approval = owner?.is === "permission" || owner?.is === "shell";
  const [number] = useState(() => ++anchors);
  // The detail's name, and the title's, which the menu bar panel's popover stands over (`peek.css`).
  const anchor = `--pd-row-${number}`;
  const titleAnchor = `--pd-title-${number}`;
  const [whole, setWhole] = useState<string>();
  // The opened card is for the request it was opened for, so that no answer in it reaches the next one.
  if (whole !== undefined && whole !== request?.key) setWhole(undefined);
  const close = useCallback(() => setWhole(undefined), []);
  const element = useRef<HTMLDivElement>(null);
  const peek = usePeek(element, inline === true, whole !== undefined, () => row.title);
  const atRest = isAtRest(row.group);
  const press = (event: PointerEvent) => {
    const target = event.target as Element;
    if (target.closest("[popover]") || !target.closest("button")) return;
    event.preventDefault();
    onKeys();
  };
  const spoken = detail && detailWords(detail).join(" ");
  const words = detail && <DetailWords detail={detail} block="pd-board" />;
  return (
    <div className="pd-board-item" data-compact={compact || undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the row's title is its button; the right click adds the status menu */}
      <div
        ref={element}
        className="pd-board-row"
        data-place={row.place}
        data-group={row.group}
        data-selected={selected || undefined}
        aria-current={selected ? "true" : undefined}
        style={
          {
            "--pd-anchor": anchor,
            "--pd-title-anchor": inline ? titleAnchor : undefined,
          } as CSSProperties
        }
        onPointerDownCapture={press}
        onContextMenu={(event) => {
          // A request's card in its popover keeps its own right click.
          if (!onMenu || (event.target as Element).closest("[popover]")) return;
          event.preventDefault();
          onMenu();
        }}
      >
        {/* The whole row is a button, behind what only draws; the title is the one a screen reader finds. */}
        <button
          type="button"
          className="pd-board-hit"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onOpen}
        />
        <div className="pd-board-line">
          <Icon chip={row.chip} unread={row.unread} />
          <div className="pd-board-text">
            <button
              type="button"
              className="pd-board-title"
              data-unread={row.unread || undefined}
              aria-label={
                row.unread && row.chip === "Ended" ? `Unread reply ${row.title}` : undefined
              }
              onClick={onOpen}
            >
              {row.unread && row.chip !== "Ended" && <Dot label="Unread reply" />}
              <bdi>{row.title}</bdi>
            </button>
            <div className="pd-board-meta">
              {!place.grouped && (
                <span className="pd-board-where">
                  {place.look.path.length > 0 && (
                    <span className="pd-place-path pd-one-line">
                      <bdi>{place.look.path.map((name) => `${name} › `).join("")}</bdi>
                    </span>
                  )}
                  <button
                    type="button"
                    className="pd-board-channel"
                    title={`Go to ${place.look.channel}`}
                    aria-description="Open the channel at this session"
                    onClick={place.onChannel}
                  >
                    <bdi>{place.look.channel}</bdi>
                  </button>
                  <span className="pd-board-bot">
                    <span aria-hidden="true">{" · "}</span>
                    <bdi>{place.look.bot}</bdi>
                  </span>
                </span>
              )}
              {note}
              {/* The detail's line is always there, empty when the session has no step: a row's height does not change with it. */}
              {approval && request && words ? (
                <button
                  type="button"
                  className="pd-board-detail"
                  title="Show the whole request"
                  aria-label={spoken}
                  aria-description="Show the whole request"
                  aria-haspopup={inline ? undefined : "dialog"}
                  aria-expanded={inline ? whole !== undefined : undefined}
                  onClick={() => setWhole(inline && whole !== undefined ? undefined : request.key)}
                >
                  {words}
                </button>
              ) : (
                <span className="pd-board-detail">{words}</span>
              )}
            </div>
          </div>
          {isPill(row.chip) && (
            <span className="pd-board-pill" data-tone={TONE[row.chip]}>
              {row.chip}
            </span>
          )}
          <div className="pd-board-buttons">
            {approval && request && (
              <RowAnswers key={request.key} answers={answers} request={request} held={held} />
            )}
            {!atRest && row.chip !== "Bot offline" && (
              <StopButton
                stop={stop}
                channel={row.channel}
                thread={row.thread}
                className="pd-board-act pd-board-stop"
              >
                <span className="pd-board-square" aria-hidden="true" />
                <span className="pd-board-stop-word">Stop</span>
              </StopButton>
            )}
          </div>
          <Time row={row} bot={place.grouped ? place.bot : undefined} />
        </div>
        {!inline && whole !== undefined && request && (
          <Whole
            answers={answers}
            request={request}
            onClose={() => {
              setWhole(undefined);
              onKeys();
            }}
          />
        )}
        {peek && <Peeked title={peek} />}
      </div>
      {inline && whole !== undefined && request && (
        <Opened answers={answers} request={request} held={held} onClose={close} />
      )}
    </div>
  );
}
