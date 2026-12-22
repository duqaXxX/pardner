/**
 * A turn's calls as a thread and the answer under a typed word draw them:
 * the head on one line, what stands under it, the fold of finished calls and a row of a preview's body. What each says is `line.ts`'s;
 * the words of a tool, a path or a diff reach the page as React children and attribute values.
 */
import { Fragment, type ReactNode, useEffect, useId, useReducer } from "react";
import { toggle, useOpen } from "../markdown/fold.ts";
import { characters, shownInProse } from "../markdown/marks.ts";
import { refKey } from "../reading/ids.ts";
import { runLine } from "../reading/naming.ts";
import type { LineState, WorkLine } from "../reading/thread.ts";
import { diffLines, numberedLine } from "./diff.ts";
import {
  agentDetails,
  bodyRow,
  callCount,
  callKey,
  type HookRow,
  headWords,
  hookRows,
  type LineForm,
  type LineMark,
  lineForm,
  lineMark,
  lineStateWords,
  numbersLines,
  type Reply,
  replyContent,
  shownTitle,
  tooltip,
  underHead,
} from "./line.ts";
import { Note } from "./message.tsx";
import { type CallFold, foldWords } from "./thread-rows.ts";
import "./call.css";

// MARK: the head

/** How much of a cut text's end stays in view, in Characters, unless a caller keeps less. */
const KEPT = 24;
/** The end of a text that is read for them: a title is another device's text, of any length. */
const READ = 2_000;
// A text that holds a right to left character is not split, so that it keeps its own base direction: U+200F, and the blocks Unicode gives
// a right to left Bidi_Class or keeps for one (the defaults of DerivedBidiClass.txt; Hebrew, Arabic and U+061C are in the first).
const RIGHT_TO_LEFT =
  /[\u200F\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** `text` on one line, cut in its middle when it does not fit, so that a path keeps the name it is told by. */
export function Cut({
  text,
  className,
  keep = KEPT,
}: {
  text: string;
  className: string;
  keep?: number;
}) {
  const line = text.replace(/[\r\n]/g, " ");
  const last = RIGHT_TO_LEFT.test(line) ? [] : characters(line.slice(-READ));
  const kept = last.length > keep ? Math.min(keep, Math.floor(last.length / 2)) : 0;
  const end = kept ? last.slice(-kept).join("") : "";
  return (
    // The halves stand left to right whatever they hold: `bdi` alone would take their order from the text.
    <bdi className={`pd-cut ${className}`} dir={end === "" ? undefined : "ltr"}>
      <span className="pd-cut-start">{line.slice(0, line.length - end.length)}</span>
      {end !== "" && <span className="pd-cut-end">{end}</span>}
    </bdi>
  );
}

/** The mark before a head: a failed call's triangle, a stopped one's square, else the call's own (the one mark of every tool). */
export const Mark = ({ mark }: { mark: LineMark }) =>
  mark === "call" ? (
    <svg className="pd-call-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 2.5a3.5 3.5 0 0 0-3.2 4.9L2.5 11.7a1.3 1.3 0 0 0 1.8 1.8l4.3-4.3A3.5 3.5 0 0 0 13.4 5l-2 2-2.4-.4L8.6 4.2l2-1.6z" />
    </svg>
  ) : (
    <svg
      className={`pd-call-mark pd-call-mark-${mark}`}
      viewBox="0 0 16 16"
      role="img"
      aria-label={mark === "failed" ? "Failed" : "Stopped"}
    >
      {mark === "failed" ? (
        <path d="M8 2.5 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1" />
      ) : (
        <rect x="4" y="4" width="8" height="8" rx="1" />
      )}
    </svg>
  );

/** The time now, read again each second while `ticking`: a running call's clock, and the task list's. */
export function useNow(ticking: boolean): number {
  const [, tick] = useReducer((beat: number) => beat + 1, 0);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return Date.now();
}

/**
 * A call's head on one line: the mark, the title, the words after it and, at the right, how the line stands. With `onOpen` the title and the
 * words are one button; with `onOpenFile`, and no `onOpen`, the title alone is one. The blank part of the row is never one.
 */
function CallHead({
  line,
  state,
  form,
  folder,
  onOpen,
  onOpenFile,
}: {
  line: WorkLine;
  state: LineState;
  form: LineForm;
  folder: string | undefined;
  onOpen: (() => void) | undefined;
  onOpenFile: (() => void) | undefined;
}) {
  const { fields } = line;
  const { verb, subject } = shownTitle(fields, form, folder);
  const words = headWords(fields, form);
  const now = useNow(state.is === "running" && state.since !== undefined);
  const stands = lineStateWords(line, state, now);
  const calls = callCount(fields);
  const title = (
    <span className="pd-call-title">
      <Cut className="pd-call-verb" text={verb} />
      {subject !== undefined && (
        <>
          <span className="pd-call-paren">(</span>
          <Cut className="pd-call-subject" text={subject} />
          <span className="pd-call-paren">)</span>
        </>
      )}
    </span>
  );
  const after = words !== undefined && <bdi className="pd-call-words">{words}</bdi>;
  const file = onOpen ? undefined : onOpenFile;
  const link = (onClick: () => void, children: ReactNode) => (
    <button type="button" className="pd-call-open" onClick={onClick}>
      {children}
    </button>
  );
  return (
    <div className="pd-call-head" title={tooltip(fields, form, file && fields.path)}>
      <Mark mark={lineMark(fields)} />
      <div className="pd-call-said">
        {onOpen ? (
          link(
            onOpen,
            <>
              {title}
              {after}
            </>,
          )
        ) : (
          <>
            {file ? link(file, title) : title}
            {after}
          </>
        )}
      </div>
      {stands && <span className={`pd-call-state pd-call-${stands.tone}`}>{stands.text}</span>}
      {calls !== undefined && <span className="pd-call-count">{calls}</span>}
    </div>
  );
}

// MARK: a failed hook

/** A failed hook's row under a head: the mark and its words in red on one line, and a click opens all it said. */
function HookRowView({
  row,
  onOpenReply,
}: {
  row: HookRow;
  onOpenReply: ((reply: Reply) => void) | undefined;
}) {
  const { reply } = row;
  const said = (
    <>
      <span className="pd-hook-mark" aria-hidden="true">
        ✗
      </span>
      <bdi className="pd-hook-words">{row.words}</bdi>
    </>
  );
  if (reply === undefined) return <div className="pd-call-hook">{said}</div>;
  return (
    <button
      type="button"
      className="pd-call-hook"
      disabled={!onOpenReply}
      onClick={onOpenReply && (() => onOpenReply(reply))}
    >
      {said}
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m6 3.5 4.5 4.5L6 12.5" />
      </svg>
    </button>
  );
}

// MARK: a call

export interface LineRowProps {
  line: WorkLine;
  /** How the line stands (`lineState` of its thread). */
  state: LineState;
  /** The folder the channel is bound to, which a call's path is written from. */
  folder?: string | undefined;
  /** The images the call returned, drawn under its head. */
  thumbnails?: ReactNode;
  /** Shows a reply whole. Without it a message's `Show` is greyed and an agent's reply head is no link. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
  /** Opens the file the call named (`pathOpens`): its title is then a link. */
  onOpenFile?: (() => void) | undefined;
}

/** A call or a task: its head and what stands under it. A record is its words alone. */
export function LineRow({
  line,
  state,
  folder,
  thumbnails,
  onOpenReply,
  onOpenFile,
}: LineRowProps) {
  const { fields } = line;
  if (fields.preview?.record)
    return <div className="pd-call-record">{shownInProse(fields.preview.body)}</div>;
  const form = lineForm(fields);
  const reply = replyContent(fields);
  const open = reply && onOpenReply ? () => onOpenReply(reply) : undefined;
  const details = agentDetails(fields, form);
  const under = underHead(fields);
  return (
    <div className="pd-call">
      <CallHead
        line={line}
        state={state}
        form={form}
        folder={folder}
        onOpen={form === "agent-replied" ? open : undefined}
        onOpenFile={onOpenFile}
      />
      {details !== undefined && <div className="pd-call-text">{details}</div>}
      {hookRows(fields).map((row, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a line's rows keep their places
        <HookRowView key={at} row={row} onOpenReply={onOpenReply} />
      ))}
      {under?.is === "show" && (
        <button type="button" className="pd-call-show" disabled={!open} onClick={open}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3.5 4.5 4.5L6 12.5" />
          </svg>
          Show
        </button>
      )}
      {under?.is === "output" && <div className="pd-call-text">{under.text}</div>}
      {thumbnails}
    </div>
  );
}

// MARK: a fold

/** A run of finished calls as one line, which a click opens into their own rows (`renderCall`) along a guide line. */
export function FoldRow({
  fold,
  open,
  onToggle,
  renderCall,
}: {
  fold: CallFold;
  /** `isFoldOpen` of the holder's opened lines. */
  open: boolean;
  onToggle: () => void;
  renderCall: (line: WorkLine) => ReactNode;
}) {
  const list = useId();
  return (
    <div className="pd-fold">
      <button
        type="button"
        className="pd-fold-row"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        onClick={onToggle}
      >
        <span className="pd-fold-check" aria-hidden="true">
          ✓
        </span>
        <bdi>{foldWords(fold)}</bdi>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
      </button>
      {open && (
        <div id={list} className="pd-fold-calls">
          {fold.lines.map((line) => (
            <Fragment key={refKey(line.ref)}>{renderCall(line)}</Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

// MARK: a preview's body

/**
 * A row of a diff: each line on its own ground, its sign, number and text; the line ends are text, so that a copy keeps them. `more`
 * says the body goes on past the row: its last line ends too, or an empty one would have no height.
 */
const Diff = ({ text, more }: { text: string; more: boolean }) => (
  <div className="pd-diff">
    {diffLines(text).map((line, at, lines) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a body's lines keep their places
      <div key={at} className={`pd-diff-line pd-diff-${line.tint}`}>
        {line.sign !== "" && (
          <>
            {line.sign} <span className="pd-diff-number">{line.number}</span>{" "}
          </>
        )}
        {line.text}
        {(more || at < lines.length - 1) && "\n"}
      </div>
    ))}
  </div>
);

/**
 * A row of a created file's body: each line on its own block, its number a muted column and its text hung under the text, so that a wrapped
 * line never continues under the number. The number is text, so that a copy is the body as written; `more` is as in `Diff`.
 */
const Numbered = ({ text, more }: { text: string; more: boolean }) => (
  <div className="pd-body-text">
    {text.split("\n").map((line, at, lines) => {
      const { number, text: words } = numberedLine(line);
      // The number is as wide as its padding says, and one space: in a monospace font, as many `ch`.
      const hang = number === "" ? undefined : `${number.length + 1}ch`;
      return (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a body's lines keep their places
          key={at}
          className="pd-body-line"
          style={hang === undefined ? undefined : { paddingLeft: hang, textIndent: `-${hang}` }}
        >
          {number !== "" && <span className="pd-body-number">{number} </span>}
          {words}
          {(more || at < lines.length - 1) && "\n"}
        </div>
      );
    })}
  </div>
);

// The body whose footer was used by keyboard: the footer that takes its place, on another row, takes the focus.
let refocus: string | undefined;

/**
 * The `index`th row of the body of a line's preview, a row of its own in the list under the line's head; none for a row that is not drawn.
 * The footer of a long body opens the block: a list builds its rows from the same state (`useOpened` over `callKeys`). With `onOpenFile`
 * the footer also offers the call's file. The holder's gap between rows is `--rows-gap` (8 where it sets none), which
 * a body's row takes back so that the preview reads as one block.
 */
export function LineBody({
  line,
  index,
  onOpenFile,
}: {
  line: WorkLine;
  index: number;
  onOpenFile?: (() => void) | undefined;
}) {
  const key = callKey(line);
  const open = useOpen(key);
  const { preview } = line.fields;
  const row = preview && bodyRow(preview, index, open);
  if (!row) return null;
  const place = `${row.first ? " pd-body-first" : ""}${row.last ? " pd-body-last" : ""}`;
  // The body goes on past this row: in a row that follows, or folded away under the footer of a closed long body.
  const more = index < preview.rows.length - 1 || (!open && row.footer !== undefined);
  return (
    <div className={`pd-body${place}`}>
      {preview.language === "diff" ? (
        <Diff text={row.text} more={more} />
      ) : numbersLines(preview) ? (
        <Numbered text={row.text} more={more} />
      ) : (
        // A `pre` draws no line for a final line end: where the body goes on, one more keeps an empty last line.
        <pre className="pd-body-text">
          {row.text}
          {more && "\n"}
        </pre>
      )}
      {row.footer !== undefined && (
        <div className="pd-body-foot">
          <button
            type="button"
            className="pd-body-fold"
            aria-expanded={open}
            ref={(button) => {
              if (!button || refocus !== key) return;
              refocus = undefined;
              // The lines being read stay where they are, as after a click.
              button.focus({ preventScroll: true });
            }}
            onClick={(event) => {
              // A click that a key made counts no press of the mouse.
              if (event.detail === 0) refocus = key;
              toggle(key);
            }}
          >
            {row.footer}
          </button>
          {onOpenFile && (
            <button type="button" className="pd-body-open" onClick={onOpenFile}>
              Open file
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// MARK: a run

/** A scheduled run's line (`isRunLine`), at the bot's time `at`. */
export const RunLine = ({ at }: { at: number }) => <Note>{runLine(at)}</Note>;
