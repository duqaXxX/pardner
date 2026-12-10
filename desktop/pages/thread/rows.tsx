/**
 * One row of a thread's list (`entry`, `AnswerRow`, `HeadedLine`, `SystemEvent` and `RequestRow` of the Swift app): a message, a segment
 * of an answer, a call, a fold or a row of a preview's body, a bot's notice or a request, under the head the row model gives it. A row
 * names what it draws (`data-message`, `data-answer`, `data-line`, `data-notice`, `data-request`) for its context menu, and carries its
 * id in `data-row` for the scroll; an open fold gives that to each of its calls. A row is memoised on everything it draws, so that a
 * streamed part renders its own row alone.
 */

import type { ReactNode } from "react";
import { createContext, memo, Profiler, type ProfilerOnRenderCallback, useContext } from "react";
import { imageOpens, messageOpens, type Openers, pathOpens } from "../panels/viewer/openers.ts";
import { CallImages, messageFiles } from "../shared/files/files.tsx";
import type { FileStore } from "../shared/files/store.ts";
import { shownInProse } from "../shared/markdown/marks.ts";
import { Markdown } from "../shared/markdown/view.tsx";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import type { FileInfo, Message } from "../shared/reading/message.ts";
import { requestWords, shownText } from "../shared/reading/naming.ts";
import type { LineState, RequestStatus, WorkLine } from "../shared/reading/thread.ts";
import { FoldRow, LineBody, LineRow, RunLine } from "../shared/rows/call.tsx";
import type { Reply } from "../shared/rows/line.ts";
import { AnswerSegment, Block, MessageRow, Note, UnreadableRow } from "../shared/rows/message.tsx";
import { OFFLINE_WORDS, type Sender, sameSender } from "../shared/rows/sender.ts";
import {
  type CallFold,
  type RowContent,
  rowId,
  type ThreadRow,
} from "../shared/rows/thread-rows.ts";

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
  /** The row's line, or the lines of its fold. */
  calls: readonly Call[];
  /** What a message of the daemon's own is drawn as. */
  as: "run" | "notice" | undefined;
  /** Where a request stands. */
  request: RequestStatus | undefined;
  queued: boolean;
  /** The name of the bot whose offline line stands under the prompt. */
  offline: string | undefined;
  /** The folder the channel is bound to, which a call's path is written from. */
  folder: string | undefined;
  /** The row's fold is open. */
  open: boolean;
  /** The day and the time zone its times are written in: either changed, they are written again. */
  today: string;
  files: FileStore;
  opens: Openers | undefined;
  onToggle(fold: CallFold): void;
  onOpenReply: ((reply: Reply) => void) | undefined;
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
      <svg viewBox="0 0 16 16" data-icon={stopped ? "stop" : "info"} aria-hidden="true">
        {stopped ? (
          <rect x="4" y="4" width="8" height="8" rx="1" />
        ) : (
          <path d="M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5M8 7.25v4M8 4.75v.1" />
        )}
      </svg>
      <div className="pd-msg-body">
        <Markdown text={text} foldKey={`${message.key}:${text.length}`} />
      </div>
    </div>
  );
}

const Indented = ({ children }: { children: ReactNode }) => (
  <div className="pd-thread-indent">{children}</div>
);

/** What a row draws under its names. */
function drawn(props: ReplyRowProps): ReactNode {
  const { channel, thread, row, sender, calls, files, opens, onOpenReply } = props;
  const { content, duration, showsHead } = row;
  const who = sender as Sender;
  const call = ({ line, state, images }: Call) => (
    <LineRow
      line={line}
      state={state}
      folder={props.folder}
      onOpenReply={onOpenReply}
      onOpenFile={pathOpens(opens, channel, thread, line)}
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
      <Block {...who} thread time={row.head.time} duration={duration}>
        {child}
      </Block>
    ) : (
      <Indented>{child}</Indented>
    );
  switch (content.is) {
    case "message": {
      const { message } = content;
      if (props.as === "run")
        return (
          message.sessionText?.is === "run" && (
            <Indented>
              <RunLine at={message.sessionText.at} />
            </Indented>
          )
        );
      if (props.as === "notice")
        return (
          <Indented>
            <Notice message={message} />
          </Indented>
        );
      if (message.body.is === "request" && props.request)
        return (
          <Indented>
            {props.card?.(message) ?? <Request title={message.body.title} status={props.request} />}
          </Indented>
        );
      return (
        <MessageRow
          {...who}
          message={message}
          thread
          joins={row.joins}
          duration={duration}
          files={messageFiles(message, who.bot, {
            store: files,
            channel,
            ...messageOpens(opens, channel, thread, message),
          })}
          note={
            props.offline !== undefined ? (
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
          count={content.count}
          thread
          joins={row.joins}
          duration={duration}
        />
      );
    case "segment": {
      const { answer } = content;
      const writing = !answer.done && answer.last;
      return (
        <Block
          {...who}
          thread
          time={answer.time}
          duration={duration}
          joins={!showsHead}
          writing={writing}
        >
          <AnswerSegment answer={answer} />
          {writing && !showsHead && <Note>Writing…</Note>}
        </Block>
      );
    }
    case "line":
      return headed(call(calls[0] as Call));
    case "fold": {
      const of = new Map(calls.map((one) => [one.line, one]));
      return headed(
        <FoldRow
          fold={content.fold}
          open={props.open}
          onToggle={() => props.onToggle(content.fold)}
          renderCall={(line) => (
            <div data-row={rowId(line)} data-line={refKey(line.ref)}>
              {call(of.get(line) as Call)}
            </div>
          )}
        />,
      );
    }
    case "body":
      return (
        <Indented>
          <LineBody
            line={content.line}
            index={content.index}
            onOpenFile={pathOpens(opens, channel, thread, content.line)}
          />
        </Indented>
      );
  }
}

/** What names a row's content for its menu. A scheduled run's line and a count of unreadable messages have none. */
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
  a.duration === b.duration &&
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
  const { row, opening, open } = props;
  return (
    <Profiler id={row.id} onRender={useContext(ReplyRenders)}>
      <div
        className={opening ? "pd-thread-row pd-thread-root" : "pd-thread-row"}
        data-row={opening || open ? undefined : row.id}
        data-gap={opening ? undefined : row.gap}
        data-body={row.content.is === "body" || undefined}
        {...named(props)}
      >
        {drawn(props)}
      </div>
    </Profiler>
  );
}, sameProps);
