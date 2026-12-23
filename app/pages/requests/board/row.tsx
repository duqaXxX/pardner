/**
 * A session's row of the board in three lines: the title with the dot of an unread reply, the sections, `#channel` and bot, and the detail,
 * between the state's icon and the pill, the buttons and the time; the note of a refused status pick has a line between the
 * sections and the detail while it is said; with an answer to give, the buttons stand on a line
 * of their own under the detail (`row.css`). The whole row opens the thread; the detail of an approval
 * opens the request's card (in a popover, or in the row for the menu bar panel, whose window can draw nothing outside itself), and
 * `#channel` the channel. The words of a row are an agent's, so each is drawn as text on one line (`white-space: nowrap` in `row.css`:
 * a line break in a tool's name cannot take what follows it off the line). In the menu bar panel a row that cuts its title
 * shows it whole in a popover after a moment's hover (`peek.tsx`).
 *
 * A press on any of the row's buttons focuses nothing, and the list takes the keyboard (`onKeys`): a press dragged away from `Allow`
 * would otherwise leave it focused for a Return to press.
 */
import {
  type CSSProperties,
  Fragment,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Stopper } from "../../composer/view/composers.ts";
import { StopButton } from "../../composer/view/stop-button.tsx";
import { Dot } from "../../shared/components/dot.tsx";
import { cardState } from "../cards/state.ts";
import type { Answers } from "../cards/store.ts";
import { RequestCard, useCardWorld } from "../cards/view.tsx";
import { useClock } from "./clock.ts";
import { Peeked, usePeek } from "./peek.tsx";
import "./row.css";
import {
  type Chip,
  detailParts,
  detailWords,
  isAtRest,
  isPill,
  type Row,
  timeWords,
} from "./rows.ts";

/** What the page names of a row: the channel's `#name`, the bot's name and the sections the channel sits in. */
export interface RowLook {
  readonly channel: string;
  readonly bot: string;
  readonly path: readonly string[];
}

/** What a row draws and what a press on its parts does. */
export interface RowProps {
  row: Row;
  /** The thread panel is open beside the board, or the row is the menu bar panel's: the room is short. */
  compact: boolean;
  /** The whole request opens in the row, and a second press closes it, in place of the popover. */
  inline?: boolean;
  /** The band: the row the arrows moved to, else the panel's thread. */
  selected: boolean;
  look: RowLook;
  answers: Answers;
  /** What Stop sends through (the composer's part); without it Stop is drawn off. */
  stop?: Stopper | undefined;
  /** The note of a status pick the link or the relay refused (`Not saved.`), on a line of its own under the place and over the detail; none in the menu bar panel. */
  note?: ReactNode;
  /** A right click on the row; none in the menu bar panel. */
  onMenu?(): void;
  onOpen(): void;
  onChannel(): void;
  /** The list takes the keyboard. */
  onKeys(): void;
  /** The list's rows just changed: its answers are off (`useHold`). */
  held: boolean;
}

/** The pill's colours, by the group of colours. */
const TONE: Record<Chip, "agent" | "brand" | "plain" | "bad" | "quiet"> = {
  "Needs approval": "agent",
  "Asked you": "agent",
  "Needs setup": "agent",
  "Asks to send": "agent",
  "Asks to take over": "agent",
  "Waiting for you": "agent",
  Running: "brand",
  "Bot offline": "quiet",
  Queued: "brand",
  Ended: "plain",
  Interrupted: "bad",
  "Not run": "quiet",
};

function Icon({ chip }: { chip: Chip }) {
  switch (chip) {
    case "Running":
    case "Bot offline":
    case "Queued":
      return <span className="pd-board-spin" data-still={chip !== "Running" || undefined} />;
    case "Ended":
      return (
        <svg viewBox="0 0 16 16" className="pd-board-icon" data-tone="ok" aria-hidden="true">
          <path d="M3 8.5l3.2 3 6.8-7" />
        </svg>
      );
    case "Interrupted":
      return (
        <svg viewBox="0 0 16 16" className="pd-board-icon" data-tone="bad" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      );
    case "Not run":
      return (
        <svg viewBox="0 0 16 16" className="pd-board-icon" data-tone="quiet" aria-hidden="true">
          <path d="M4 8h8" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" className="pd-board-icon" data-tone="agent" aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.8V8l2 1.5" />
        </svg>
      );
  }
}

/** The row's time: a turn counts seconds, the rest changes by the minute. */
function Time({ row }: { row: Row }) {
  const now = useClock(row.time.is === "turn" ? 1000 : 60_000);
  return <span className="pd-board-time">{timeWords(row.time, now)}</span>;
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
  // The listener below is made once and reads the latest `onClose`.
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const element = box.current as HTMLDivElement;
    element.showPopover();
    // Its own Escape closes it, as a popover does; the card has the keyboard only when it is clicked or reached by Tab.
    element.focus({ preventScroll: true });
    // On the document in the bubble phase: after the card's own (a card with a button for Escape takes it first), before the frame's on
    // the window, which would close the thread's panel too. Not on the popover: after a selection the focus is on the body.
    const keyed = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !element.matches(":popover-open"))
        return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener("keydown", keyed);
    return () => {
      document.removeEventListener("keydown", keyed);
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
  compact,
  inline,
  selected,
  look,
  answers,
  stop,
  note,
  onMenu,
  onOpen,
  onChannel,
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
  const parts = detail ? detailParts(detail) : [];
  const words =
    detail &&
    parts.map((part, at) => {
      if (part.is === "lead") {
        return (
          <bdi key="lead" className="pd-board-lead">
            {`${part.text} `}
          </bdi>
        );
      }
      if (part.is === "notice") {
        const { fixed, names } = part.notice;
        return (
          <Fragment key="notice">
            <bdi className="pd-board-notice">{names === undefined ? fixed : `${fixed}:`}</bdi>
            {names !== undefined && (
              <bdi
                className="pd-board-names"
                dir="ltr"
                style={{ "--pd-names": `${names.length}ch` } as CSSProperties}
              >
                {names}
              </bdi>
            )}
          </Fragment>
        );
      }
      if (part.is === "dot") {
        return (
          <span key="dot" className="pd-board-after" aria-hidden="true">
            ·
          </span>
        );
      }
      return (
        <span
          key="subject"
          className="pd-board-subject"
          data-mono={part.monospaced || undefined}
          // A tool's name that stands alone and is followed by what is left out.
          data-first={(at === 0 && parts.length > 1) || undefined}
        >
          <bdi dir={part.monospaced ? "ltr" : undefined}>{part.text}</bdi>
        </span>
      );
    });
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
          <Icon chip={row.chip} />
          <div className="pd-board-text">
            <button
              type="button"
              className="pd-board-title"
              data-read={(atRest && !row.unread) || undefined}
              onClick={onOpen}
            >
              {row.unread && <Dot label="Unread reply" />}
              <bdi>{row.title}</bdi>
            </button>
            <div className="pd-board-meta">
              <span className="pd-board-where">
                {look.path.length > 0 && (
                  <span className="pd-board-path">
                    <bdi>{look.path.map((name) => `${name} › `).join("")}</bdi>
                  </span>
                )}
                <button
                  type="button"
                  className="pd-board-channel"
                  title={`Go to ${look.channel}`}
                  aria-description="Open the channel at this session"
                  onClick={onChannel}
                >
                  <bdi>{look.channel}</bdi>
                </button>
                <span className="pd-board-bot">
                  <span aria-hidden="true">{" · "}</span>
                  <bdi>{look.bot}</bdi>
                </span>
              </span>
              {note}
              {/* The third line is always there, empty when the session has no step: a row never changes height. */}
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
          <Time row={row} />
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
