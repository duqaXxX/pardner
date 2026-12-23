/**
 * A turn's calls as a thread and the answer under a typed word draw them:
 * the head on one line, what stands under it and, once a click opens the row, its detail (`detail.tsx`), the summary of a stretch of finished steps and a row of a preview's body. What each says is `line.ts`'s;
 * the words of a tool, a path or a diff reach the page as React children and attribute values.
 */
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useReducer,
  useRef,
} from "react";
import "../components/spinner.css";
import { openBlocks, toggle, useOpen } from "../markdown/fold.ts";
import { characters } from "../markdown/marks.ts";
import type { LineKind } from "../reading/message.ts";
import { runLine } from "../reading/naming.ts";
import type { LineState, WorkLine } from "../reading/thread.ts";
import { Detail } from "./detail.tsx";
import { diffLines, numberedLine } from "./diff.ts";
import { type Found, useFound, useOpening } from "./found.ts";
import { KindIcon } from "./kind-icon.tsx";
import {
  backgroundWords,
  bodyRow,
  callCount,
  callKey,
  canOpen,
  type HookRow,
  type LineForm,
  type LineMark,
  lineForm,
  lineMark,
  lineStateWords,
  numbersLines,
  opensAgent,
  previewCutHolds,
  type Reply,
  recordWords,
  rowWords,
  type Stands,
  shownTitle,
  stepParts,
  tooltip,
} from "./line.ts";
import { Note } from "./message.tsx";
import {
  type CallFold,
  failedCount,
  foldControls,
  foldKinds,
  foldWords,
  hookFailedCount,
  isFoldOpen,
  type RowContent,
  toggleFold,
} from "./thread-rows.ts";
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

/** The mark before a head: a failed call's triangle, a stopped one's square, else the icon of the step's kind. */
export const Mark = ({ mark, kind }: { mark: LineMark; kind?: LineKind | undefined }) =>
  mark === "call" ? (
    <KindIcon kind={kind} />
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

/** The mark of what a click opens: it turns down under `[aria-expanded="true"]`. */
export const Chevron = () => (
  <svg className="pd-call-chevron" viewBox="0 0 16 16" aria-hidden="true">
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);

/** How a line stands, after its words: each part behind a dot, the word alone in its colour. */
const Standing = ({ time, word }: Stands) => (
  <span className="pd-call-state">
    {"\u00b7 "}
    {time}
    {time !== undefined && word && " \u00b7 "}
    {word && <span className={`pd-call-word pd-call-${word.tone}`}>{word.text}</span>}
  </span>
);

/** The icon of a line that runs or ran in the background: `words` are its tooltip and its name. */
const Background = ({ words }: { words: string }) => (
  <span className="pd-call-background" role="img" aria-label={words} title={words}>
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2 14.5 5.5 8 9 1.5 5.5zM1.5 9 8 12.5 14.5 9" />
    </svg>
  </span>
);

/**
 * A call's head on one line: the mark, the title, the words after it, how the line stands and, for one in the background, its icon. With
 * `onToggle` the row is one button with a chevron, which opens and closes its step; with `onOpenFile` too the title is a button of its
 * own, which opens the file, and the rest of the row toggles. With `onShowAgent` the row is one button that shows the call's agent.
 */
function CallHead({
  line,
  state,
  form,
  folder,
  open,
  onToggle,
  onOpenFile,
  onShowAgent,
  spins,
}: {
  line: WorkLine;
  state: LineState;
  form: LineForm;
  folder: string | undefined;
  open: boolean;
  onToggle: (() => void) | undefined;
  onOpenFile: (() => void) | undefined;
  onShowAgent: (() => void) | undefined;
  spins: boolean;
}) {
  const { fields } = line;
  const { verb, subject } = shownTitle(fields, form, folder);
  const words = rowWords(fields, form);
  const now = useNow(state.is === "running" && state.since !== undefined);
  const stands = lineStateWords(line, state, now);
  const calls = callCount(fields);
  const background = backgroundWords(line);
  const spinner = spins && state.is === "running";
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
  const stood = (
    <>
      {stands && <Standing {...stands} />}
      {calls !== undefined && <span className="pd-call-count">{calls}</span>}
      {background !== undefined && <Background words={background} />}
      {spinner && <span className="pd-spinner" role="img" aria-label="Running" />}
    </>
  );
  const bare = !stands && calls === undefined && background === undefined && !spinner;
  /** With no words either, nothing follows the title: an empty part would still take a gap of its own. */
  const silent = words === undefined && bare;
  const mark = <Mark mark={lineMark(fields)} kind={fields.kind} />;
  const tip = tooltip(fields, form, onOpenFile && fields.path);
  const whole = onShowAgent ?? (onOpenFile ? undefined : onToggle);
  if (whole)
    return (
      <button
        type="button"
        className="pd-call-head pd-call-toggle"
        title={tip}
        aria-expanded={onShowAgent ? undefined : open}
        // What it opens stands under the row, which the list leaves where it is.
        data-opens={onShowAgent ? undefined : true}
        onClick={whole}
      >
        {mark}
        <span className="pd-call-said">
          {title}
          {after}
          {stood}
        </span>
        <Chevron />
      </button>
    );
  return (
    <div className="pd-call-head" title={tip}>
      {mark}
      <span className="pd-call-said">
        {onOpenFile ? (
          <button type="button" className="pd-call-open" onClick={onOpenFile}>
            {title}
          </button>
        ) : (
          title
        )}
        {!onToggle && after}
        {!onToggle && stood}
      </span>
      {onToggle && (
        <button
          type="button"
          className="pd-call-rest pd-call-toggle"
          aria-expanded={open}
          data-opens
          // With nothing to read in it, the button still has a name.
          aria-label={silent ? "Details" : undefined}
          onClick={onToggle}
        >
          {!silent && (
            <span className="pd-call-said">
              {after}
              {stood}
            </span>
          )}
          <Chevron />
        </button>
      )}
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
  /** Shows a failed hook's words whole. Without it its row is greyed. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
  /** Opens the file the call named (`pathOpens`): its title is then a link, unless the row has a preview to open. */
  onOpenFile?: (() => void) | undefined;
  /** The owner has the step open (`isStepOpen`). */
  open?: boolean | undefined;
  /** A click on a row with something to show (`canOpen`); without it no row opens. */
  onToggle?: (() => void) | undefined;
  /** Shows the line's agent (`opensAgent`): the row is then that button. */
  onOpenAgent?: ((line: WorkLine) => void) | undefined;
  /** The search hit this line is: its words are marked, and the cuts that hide them open. */
  found?: Found | undefined;
  /** Its holder draws nothing beside the row that says it runs: the row does, with a spinner. */
  spins?: boolean | undefined;
}

/** A call or a task: its head, what stands under it and, when open, its detail. A record is its words alone. */
export function LineRow({
  line,
  state,
  folder,
  thumbnails,
  onOpenReply,
  onOpenFile,
  open = false,
  onToggle,
  onOpenAgent,
  found,
  spins = false,
}: LineRowProps) {
  const { fields } = line;
  const node = useRef<HTMLDivElement>(null);
  const key = callKey(line);
  useFound(node, found?.words);
  // The preview's rows are the list's own, so the line opens its cut.
  useOpening(found, true, ({ words }) => {
    if (previewCutHolds(fields.preview, words)) openBlocks([key]);
  });
  const record = recordWords(fields);
  if (record !== undefined) return <div className="pd-call-record">{record}</div>;
  const form = lineForm(fields);
  const agent = onOpenAgent && opensAgent(fields) ? () => onOpenAgent(line) : undefined;
  const toggles = onToggle && !agent && canOpen(fields) ? onToggle : undefined;
  const opened = toggles !== undefined && open;
  // A row whose preview opens keeps its path as words: `Open file` stands under the preview.
  const previews = toggles !== undefined && Boolean(fields.preview?.rows.length);
  const parts = stepParts(fields, opened);
  return (
    <div className="pd-call" ref={node}>
      <CallHead
        line={line}
        state={state}
        form={form}
        folder={folder}
        open={opened}
        onToggle={toggles}
        onOpenFile={previews ? undefined : onOpenFile}
        onShowAgent={agent}
        spins={spins}
      />
      {parts.map((part, at) => {
        if (part.is === "hook")
          // biome-ignore lint/suspicious/noArrayIndexKey: a line's rows keep their places
          return <HookRowView key={at} row={part.row} onOpenReply={onOpenReply} />;
        if (part.is !== "agent" && part.is !== "error") return null;
        return (
          <div key={part.is} className="pd-call-text">
            {part.text}
          </div>
        );
      })}
      <Detail line={line} parts={parts} found={found} />
      {thumbnails}
    </div>
  );
}

// MARK: a fold

/** A row of an open fold's step stands under its guide line; any other row is drawn as it is. */
export const StepGuide = ({ step, children }: { step: true | undefined; children: ReactNode }) =>
  step ? <div className="pd-step">{children}</div> : children;

/** A stretch of finished steps as one line, which a click opens into a row for each (`buildRows`). */
export function FoldRow({
  fold,
  open,
  controls,
  onToggle,
  noEndSteps,
}: {
  fold: CallFold;
  /** `failedCount`'s. */
  noEndSteps?: true | undefined;
  /** `isFoldOpen` of the holder's opened lines. */
  open: boolean;
  /** The `id` of the row of the fold's first step, drawn while it is open. */
  controls: string;
  onToggle: () => void;
}) {
  const failed = failedCount(fold, noEndSteps);
  const hooks = hookFailedCount(fold);
  return (
    <div className="pd-fold">
      <button
        type="button"
        className="pd-fold-row"
        data-opens
        aria-expanded={open}
        aria-controls={open ? controls : undefined}
        onClick={onToggle}
      >
        <span className="pd-fold-icons" aria-hidden="true">
          {foldKinds(fold).map((kind) => (
            <KindIcon key={kind ?? "tool"} kind={kind} />
          ))}
        </span>
        {/* One run of text, so that the failed count follows the last word when the words wrap. */}
        <span className="pd-fold-said">
          <bdi>{foldWords(fold)}</bdi>
          {failed > 0 && <span className="pd-fold-failed">{` \u00b7 ${failed} failed`}</span>}
          {hooks > 0 && (
            <span className="pd-fold-failed">{` \u00b7 ${hooks} ${hooks === 1 ? "hook failure" : "hook failures"}`}</span>
          )}
        </span>
        <svg className="pd-fold-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
      </button>
    </div>
  );
}

// MARK: a list with no column beside its rows

/** A call's head, a fold or a row of a preview's body, as such a list draws it: the answer under a typed word, an agent's view. */
export function StepRow({
  content,
  folds,
  setFolds,
  ids,
  call,
  onOpenFile,
  noEndSteps,
}: {
  content: Extract<RowContent, { is: "line" | "fold" | "body" }>;
  /** `failedCount`'s. */
  noEndSteps?: true;
  /** The folds and the steps the owner has open. */
  folds: ReadonlySet<string>;
  setFolds: Dispatch<SetStateAction<ReadonlySet<string>>>;
  /** What the `id`s of the list's step rows start with. */
  ids: string;
  /** A call's row; `folded` for a step of an open fold. */
  call: (line: WorkLine, folded?: true) => ReactNode;
  /** What opens the file a line's preview is of. */
  onOpenFile?: ((line: WorkLine) => (() => void) | undefined) | undefined;
}) {
  if (content.is === "line")
    return <StepGuide step={content.step}>{call(content.line, content.step)}</StepGuide>;
  if (content.is === "body")
    return (
      <StepGuide step={content.step}>
        <LineBody
          line={content.line}
          index={content.index}
          onOpenFile={onOpenFile?.(content.line)}
        />
      </StepGuide>
    );
  return (
    <FoldRow
      fold={content.fold}
      open={isFoldOpen(content.fold, folds)}
      controls={foldControls(ids, content.fold)}
      onToggle={() => setFolds(toggleFold(content.fold, folds))}
      noEndSteps={noEndSteps}
    />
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
 * A row of a created file's body: each line on its own block, cut at its end, its number a muted column. The number is text, so that a
 * copy is the body as written; `more` is as in `Diff`.
 */
const Numbered = ({ text, more }: { text: string; more: boolean }) => (
  <div className="pd-body-text">
    {text.split("\n").map((line, at, lines) => {
      const { number, text: words } = numberedLine(line);
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: a body's lines keep their places
        <div key={at} className="pd-body-line">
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
 * the last row also offers the call's file. `found` marks the words of a search hit. The holder's gap between rows is `--rows-gap` (8
 * where it sets none), which a body's row takes back so that the preview reads as one block.
 */
export function LineBody({
  line,
  index,
  onOpenFile,
  found,
}: {
  line: WorkLine;
  index: number;
  onOpenFile?: (() => void) | undefined;
  found?: Found | undefined;
}) {
  const key = callKey(line);
  const open = useOpen(key);
  const node = useRef<HTMLDivElement>(null);
  useFound(node, found?.words);
  const { preview } = line.fields;
  const row = preview && bodyRow(preview, index, open);
  if (!row) return null;
  const file = row.last ? onOpenFile : undefined;
  const place = `${row.first ? " pd-body-first" : ""}${row.last ? " pd-body-last" : ""}`;
  // The body goes on past this row: in a row that follows, or folded away under the footer of a closed long body.
  const more = index < preview.rows.length - 1 || (!open && row.footer !== undefined);
  return (
    <div className={`pd-body${place}`} ref={node}>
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
      {(row.footer !== undefined || file) && (
        <div className="pd-body-foot">
          {row.footer !== undefined && (
            <button
              type="button"
              className="pd-body-fold"
              aria-expanded={open}
              data-opens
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
          )}
          {file && (
            <button type="button" className="pd-body-open" onClick={file}>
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
