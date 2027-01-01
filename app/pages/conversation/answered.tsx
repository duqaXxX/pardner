/**
 * What stands under a typed word or a refused prompt: the thread's rows 8 apart, each message with its own
 * head, then the turn's length and what became of the prompt. Each row names what it draws (`data-message`, `data-answer`, `data-line`),
 * for its context menu.
 */
import { useContext, useId, useState } from "react";
import { imageOpens, messageOpens, type Openers, pathOpens } from "../panels/viewer/openers.ts";
import { CallImages, messageFiles } from "../shared/files/files.tsx";
import type { FileStore } from "../shared/files/store.ts";
import { useOpened } from "../shared/markdown/fold.ts";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import { isRunLine, lineState, type Thread, type WorkLine } from "../shared/reading/thread.ts";
import { LineRow, RunLine, StepRow } from "../shared/rows/call.tsx";
import { callKeys, type Reply } from "../shared/rows/line.ts";
import { AnswerSegment, MessageRow, Note, UnreadableRow } from "../shared/rows/message.tsx";
import { NotDeleted } from "../shared/rows/not-deleted.ts";
import type { Sender } from "../shared/rows/sender.ts";
import {
  answered,
  isStepOpen,
  notDeletedRows,
  stepElementId,
  type ThreadRow,
  toggleStep,
} from "../shared/rows/thread-rows.ts";
import type { Senders } from "./model.ts";

/** What names a row's content: a message by its key, an answer and a call by their references. */
function named(content: ThreadRow["content"]) {
  switch (content.is) {
    case "message":
      return { "data-message": content.message.key };
    case "unreadable":
      return { "data-message": content.first.key };
    case "segment":
      return { "data-answer": refKey(content.answer.ref) };
    case "line":
    case "body":
      return { "data-line": refKey(content.line.ref) };
    case "fold":
      return { "data-line": content.fold.lines[0] && refKey(content.fold.lines[0].ref) };
  }
}

export function Answered({
  channel,
  thread,
  prompt,
  senders,
  folder,
  files,
  opens,
  onOpenReply,
}: {
  channel: Hex;
  thread: Thread;
  /** The key of the word or the refused prompt. */
  prompt: string;
  senders: Senders;
  /** The folder the channel is bound to, which a call's path is written from. */
  folder: string | undefined;
  files: FileStore;
  /** What opens a file in the viewer. */
  opens?: Openers | undefined;
  /** Shows a failed hook's words whole. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
}) {
  const blocks = useOpened(callKeys(thread.items));
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const ids = useId();
  const { rows, worked, state, reason } = answered(thread, prompt, (key) => blocks.has(key), folds);
  const noted = notDeletedRows(thread, rows, useContext(NotDeleted));
  const call = (line: WorkLine, folded?: boolean) => {
    const images = thread.images.get(refKey(line.ref));
    return (
      <LineRow
        line={line}
        state={lineState(thread, line)}
        folder={folder}
        // No column stands beside these rows, as one does in a thread.
        spins
        onOpenReply={onOpenReply}
        onOpenFile={pathOpens(opens, channel, thread.key, line)}
        open={isStepOpen(line, folds)}
        onToggle={() => setFolds((now) => toggleStep(line, now, folded))}
        thumbnails={
          images && (
            <CallImages
              store={files}
              channel={channel}
              files={images}
              path={line.fields.path}
              onOpen={imageOpens(opens, channel, thread.key, line)}
            />
          )
        }
      />
    );
  };
  const drawn = ({ content, duration }: ThreadRow) => {
    switch (content.is) {
      case "message":
      case "unreadable": {
        const message = content.is === "message" ? content.message : content.first;
        if (isRunLine(thread, message))
          return message.body.is === "run" && <RunLine at={message.body.at} />;
        const sender = senders.by.get(message.key) as Sender;
        const { bot } = sender;
        const row = { message, ...sender, duration };
        return content.is === "unreadable" ? (
          <UnreadableRow {...row} count={content.count} />
        ) : (
          <MessageRow
            {...row}
            files={messageFiles(message, bot, {
              store: files,
              channel,
              ...messageOpens(opens, channel, thread.key, message),
            })}
          />
        );
      }
      case "segment":
        return <AnswerSegment answer={content.answer} />;
      case "line":
      case "fold":
      case "body":
        return (
          <StepRow
            content={content}
            folds={folds}
            setFolds={setFolds}
            ids={ids}
            call={call}
            onOpenFile={(line) => pathOpens(opens, channel, thread.key, line)}
          />
        );
    }
  };
  return (
    <div className="pd-answered">
      {rows.map((row) => (
        <div
          key={row.id}
          id={stepElementId(ids, row.content)}
          className="pd-answered-row"
          {...named(row.content)}
        >
          {drawn(row)}
          {noted.has(row.id) && <Note>{noted.get(row.id)}</Note>}
        </div>
      ))}
      {worked !== undefined && <Note>{worked}</Note>}
      {state !== undefined && <Note>{reason ?? state}</Note>}
    </div>
  );
}
