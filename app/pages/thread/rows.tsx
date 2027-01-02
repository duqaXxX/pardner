/**
 * One row of a thread's list: a message, a segment
 * of an answer, a call, a fold or a row of a preview's body, a bot's notice or a request, under the head the row model gives it. A row
 * names what it draws (`data-message`, `data-answer`, `data-line`, `data-notice`, `data-request`) for its context menu, and carries its
 * id in `data-row` for the scroll; the rows of an open fold's steps stand indented under its summary. Beside what it draws, a row holds
 * its part of the column under the bot's avatar (`turn-column.tsx`). A row is memoised on everything it draws, so that a streamed part
 * renders its own row alone.
 */

import type { ReactNode } from "react";
import { createContext, memo, Profiler, type ProfilerOnRenderCallback, useContext } from "react";
import { shownInProse } from "../../../src/notification/marks.ts";
import type { OpenAgent } from "../panels/agent/content.ts";
import {
  agentOpens,
  imageOpens,
  messageOpens,
  type Openers,
  pathOpens,
} from "../panels/viewer/openers.ts";
import { CallImages, messageFiles } from "../shared/files/files.tsx";
import type { FileStore } from "../shared/files/store.ts";
import { Note as NoteMark, Stopped } from "../shared/icons.tsx";
import { Markdown } from "../shared/markdown/view.tsx";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import type { FileInfo, Message } from "../shared/reading/message.ts";
import { requestWords, shownText, worked } from "../shared/reading/naming.ts";
import {
  type LineState,
  type RequestStatus,
  shownOf,
  type WorkLine,
} from "../shared/reading/thread.ts";
import { FoldRow, LineBody, LineRow, RunLine, StepGuide } from "../shared/rows/call.tsx";
import type { Found } from "../shared/rows/found.ts";
import type { Reply } from "../shared/rows/line.ts";
import { AnswerSegment, Block, MessageRow, Note, UnreadableRow } from "../shared/rows/message.tsx";
import { OFFLINE_WORDS, type Sender, sameSender } from "../shared/rows/sender.ts";
import {
  type CallFold,
  failedCount,
  foldControls,
  type RowContent,
  stepElementId,
  type ThreadRow,
} from "../shared/rows/thread-rows.ts";
import { TurnMark, TurnText } from "./turn-column.tsx";

/** Told of each row that renders, by its id. Only React's profiling build calls it, which the app is not built with. */
export const ReplyRenders = createContext<ProfilerOnRenderCallback>(() => {});

/** A call as its row draws it. */
export interface Call {
  readonly line: WorkLine;
  readonly state: LineState;
  /** The images it returned. */
  readonly images: readonly FileInfo[] | undefined;
}

export interface ReplyRowProps {
  channel: Hex;
  /** The key of the thread. */
  thread: string;
  row: ThreadRow;
  /** The thread's opening message, which the scroll never holds. */
  opening: boolean;
  /** Who wrote the message, or the bot whose head stands over the call or the answer. */
  sender: Sender | undefined;
  /** The row's line; none for any other content. */
  calls: readonly Call[];
  /** What a message of the daemon's own is drawn as. */
  as: "run" | "notice" | undefined;
  /** Where a request stands. */
  request: RequestStatus | undefined;
  queued: boolean;
  /** Why a deletion of what the row draws was refused, on the one row that says it (`notDeletedRows`). */
  refused: string | undefined;
  /** The name of the bot whose offline line stands under the prompt. */
  offline: string | undefined;
  /** The name of the removed bot the prompt went to: it ended. */
  removed: string | undefined;
  /** The line of a prompt its bot was too old to read (`updateNote`). */
  update: string | undefined;
  /** The folder the channel is bound to, which a call's path is written from. */
  folder: string | undefined;
  /** The row's fold, or its line's step, is open. */
  open: boolean;
  /** The search hit the row's line is. */
  found: Found | undefined;
  /** What the `id`s of the list's step rows start with: a fold names its first one. */
  ids: string;
  /** The day and the time zone its times are written in: either changed, they are written again. */
  today: string;
  files: FileStore;
  opens: Openers | undefined;
  onToggle(fold: CallFold): void;
  /** `folded` for a step of an open fold (`toggleStep`). */
  onToggleStep(line: WorkLine, folded?: boolean): void;
  onOpenReply: ((reply: Reply) => void) | undefined;
  onOpenAgent: OpenAgent | undefined;
  card: ((request: Message) => ReactNode) | undefined;
}

/** A request with where it stands, while no card answers it. */
function Request({ title, status }: { title: string; status: RequestStatus }) {
  return (
    <div className="pd-request" data-open={status.is === "open" || undefined}>
      <div className="pd-request-title">{shownInProse(title)}</div>
      <div className="pd-request-state">{shownInProse(requestWords(status))}</div>
    </div>
  );
}

/** The daemon's own line of an event (`Stopped.`): an icon and its words, compact, with no avatar. */
function Notice({ message }: { message: Message }) {
  const text = shownText(message);
  const stopped = text.startsWith("Stopped");
  return (
    <div className="pd-notice">
      {stopped ? <Stopped data-icon="stop" /> : <NoteMark data-icon="info" />}
      <div className="pd-msg-body">
        <Markdown text={text} foldKey={`${message.key}:${text.length}`} />
      </div>
    </div>
  );
}

/** What hangs on the text's column. */
export const Indented = ({ children }: { children: ReactNode }) => (
  <div className="pd-thread-indent">{children}</div>
);

/** A step of an open fold hangs there under its guide line. */
const Held = ({ step, children }: { step: true | undefined; children: ReactNode }) => (
  <Indented>
    <StepGuide step={step}>{children}</StepGuide>
  </Indented>
);

/** What a row draws under its names. */
function drawn(props: ReplyRowProps): ReactNode {
  const { channel, thread, row, sender, calls, files, opens, onOpenReply, onOpenAgent } = props;
  const { content, showsHead } = row;
  const who = sender as Sender;
  const call = ({ line, state, images }: Call) => (
    <LineRow
      line={line}
      state={state}
      folder={props.folder}
      onOpenReply={onOpenReply}
      onOpenAgent={agentOpens(opens, onOpenAgent, line)}
      onOpenFile={pathOpens(opens, channel, thread, line)}
      open={props.open}
      onToggle={() => props.onToggleStep(line, content.is === "line" && content.step)}
      found={props.found}
      thumbnails={
        images && (
          <CallImages
            store={files}
            channel={channel}
            files={images}
            path={line.fields.path}
            onOpen={imageOpens(opens, channel, thread, line)}
          />
        )
      }
    />
  );
  // A call or a fold that opens the bot's reply stands under the bot's head; any other hangs on the text's column.
  const headed = (child: ReactNode) =>
    showsHead && row.head ? (
      <Block {...who} thread time={row.head.time}>
        {child}
      </Block>
    ) : (
      <Indented>{child}</Indented>
    );
  // A message's row and an answer's segment put the words of a refused deletion in their own block; any other row, under it.
  const noted = (drawnRow: ReactNode) =>
    props.refused === undefined ? (
      drawnRow
    ) : (
      <>
        {drawnRow}
        <Indented>
          <Note>{props.refused}</Note>
        </Indented>
      </>
    );
  switch (content.is) {
    case "message": {
      const { message } = content;
      if (props.as === "run")
        return (
          message.body.is === "run" &&
          noted(
            <Indented>
              <RunLine at={message.body.at} />
            </Indented>,
          )
        );
      if (props.as === "notice")
        return noted(
          <Indented>
            <Notice message={message} />
          </Indented>,
        );
      if (message.body.is === "request" && props.request)
        return noted(
          <Indented>
            {props.card?.(message) ?? <Request title={message.body.title} status={props.request} />}
          </Indented>,
        );
      return (
        <MessageRow
          {...who}
          message={message}
          thread
          joins={row.joins}
          refused={props.refused}
          files={messageFiles(message, who.bot, {
            store: files,
            channel,
            ...messageOpens(opens, channel, thread, message),
          })}
          note={
            props.removed !== undefined ? (
              <>
                <bdi>{props.removed}</bdi> was removed
              </>
            ) : props.update !== undefined ? (
              props.update
            ) : props.offline !== undefined ? (
              <>
                <bdi>{props.offline}</bdi> {OFFLINE_WORDS}
              </>
            ) : props.queued ? (
              "Queued"
            ) : undefined
          }
        />
      );
    }
    case "unreadable":
      return (
        <UnreadableRow
          {...who}
          message={content.first}
          refused={props.refused}
          count={content.count}
          thread
          joins={row.joins}
        />
      );
    case "segment": {
      const { answer } = content;
      return (
        <Block {...who} thread time={answer.time} joins={!showsHead}>
          <AnswerSegment answer={answer} refused={props.refused} />
        </Block>
      );
    }
    case "line": {
      const drawnCall = call(calls[0] as Call);
      return noted(content.step ? <Held step>{drawnCall}</Held> : headed(drawnCall));
    }
    case "fold":
      return noted(
        headed(
          <FoldRow
            fold={content.fold}
            open={props.open}
            controls={foldControls(props.ids, content.fold)}
            onToggle={() => props.onToggle(content.fold)}
          />,
        ),
      );
    case "worked":
      return (
        <Indented>
          <Note>{worked(content.duration, true)}</Note>
        </Indented>
      );
    case "body":
      return (
        <Held step={content.step}>
          <LineBody
            line={content.line}
            index={content.index}
            onOpenFile={pathOpens(opens, channel, thread, content.line)}
            found={props.found}
          />
        </Held>
      );
  }
}

/**
 * What the column under the bot's avatar holds beside the row: the mark of a stretch with a failed step, of a request that waits or of
 * the running step, and the time of a text of the bot.
 */
function column({ row, calls, request, sender, as }: ReplyRowProps): ReactNode {
  const { content } = row;
  switch (content.is) {
    case "fold":
      return failedCount(content.fold) > 0 && <TurnMark mark="failed" />;
    case "line":
      return calls[0]?.state.is === "running" && <TurnMark mark="running" />;
    case "segment":
      return <TurnText at={content.answer.time} text={shownOf(content.answer)} />;
    case "message": {
      const { message } = content;
      if (request?.is === "open") return <TurnMark mark="waiting" />;
      // A notice and a run's line are events, not texts; a file is its card.
      if (!sender?.bot || as !== undefined || message.body.is !== "text") return null;
      return <TurnText at={message.time} text={shownText(message)} />;
    }
    default:
      return null;
  }
}

/** What names a row's content for its menu. A scheduled run's line, the turn's length and a count of unreadable messages have none. */
function named({ row, as, request }: ReplyRowProps) {
  const { content } = row;
  switch (content.is) {
    case "message": {
      if (as === "run") return {};
      const { key } = content.message;
      if (as === "notice") return { "data-notice": key };
      return request ? { "data-request": key } : { "data-message": key };
    }
    case "unreadable":
      return content.count === 1 ? { "data-message": content.first.key } : {};
    case "segment":
      return { "data-answer": refKey(content.answer.ref) };
    case "line":
    case "body":
      return { "data-line": refKey(content.line.ref) };
    case "fold":
      return { "data-line": content.fold.lines[0] && refKey(content.fold.lines[0].ref) };
    case "worked":
      return {};
  }
}

// What a row draws of its content: the reading keeps an unchanged message, answer and line the same object, a fold is built anew.
function parts(content: RowContent): readonly unknown[] {
  switch (content.is) {
    case "message":
      return [content.message];
    case "unreadable":
      return [content.count, content.first];
    case "segment":
      return [content.answer];
    case "line":
      return [content.line];
    case "fold":
      return content.fold.lines;
    case "worked":
      return [content.duration];
    case "body":
      return [content.line, content.index];
  }
}

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((part, at) => Object.is(part, b[at]));

const sameRow = (a: ThreadRow, b: ThreadRow): boolean =>
  a.id === b.id &&
  a.joins === b.joins &&
  a.showsHead === b.showsHead &&
  a.gap === b.gap &&
  a.turn === b.turn &&
  a.head?.time === b.head?.time &&
  a.content.is === b.content.is &&
  sameList(parts(a.content), parts(b.content));

const sameCalls = (a: readonly Call[], b: readonly Call[]): boolean =>
  a.length === b.length &&
  a.every((call, at) => {
    const other = b[at] as Call;
    return (
      call.line === other.line &&
      call.images === other.images &&
      call.state.is === other.state.is &&
      (call.state as { since?: number }).since === (other.state as { since?: number }).since
    );
  });

const sameProps = (a: ReplyRowProps, b: ReplyRowProps): boolean =>
  (Object.keys(b) as (keyof ReplyRowProps)[]).every((key) => {
    if (key === "row") return sameRow(a.row, b.row);
    if (key === "sender") return sameSender(a.sender, b.sender);
    if (key === "calls") return sameCalls(a.calls, b.calls);
    return Object.is(a[key], b[key]);
  });

export const ReplyRow = memo(function ReplyRow(props: ReplyRowProps) {
  const { row, opening, ids } = props;
  const { content } = row;
  return (
    <Profiler id={row.id} onRender={useContext(ReplyRenders)}>
      <div
        className={opening ? "pd-thread-row pd-thread-root" : "pd-thread-row"}
        id={stepElementId(ids, content)}
        data-row={opening ? undefined : row.id}
        data-gap={opening ? undefined : row.gap}
        data-body={row.content.is === "body" || undefined}
        data-turn={row.turn}
        data-head={row.showsHead || undefined}
        {...named(props)}
      >
        {drawn(props)}
        {column(props)}
      </div>
    </Profiler>
  );
}, sameProps);
