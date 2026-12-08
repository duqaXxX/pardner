// The test entry of the shared rows (`shared/rows/`): a column of rows, as a channel and a thread hold them. The test
// calls `showRows(text)` with the rows' data, which the real reading model made in Node; it is built for the tests only,
// the app's `main` does not import it.
import "./problems.ts";
import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import { useOpened } from "../../../../desktop/pages/shared/markdown/fold.ts";
import { refKey } from "../../../../desktop/pages/shared/reading/ids.ts";
import {
  type AnswerGroup,
  isRunLine,
  type LineState,
  lineState,
  type Thread,
  type WorkLine,
} from "../../../../desktop/pages/shared/reading/thread.ts";
import {
  FoldRow,
  LineBody,
  LineRow,
  RunLine,
} from "../../../../desktop/pages/shared/rows/call.tsx";
import { callKeys, type Reply } from "../../../../desktop/pages/shared/rows/line.ts";
import {
  AnswerSegment,
  MessageRow,
  type MessageRowProps,
  Note,
  UnreadableRow,
} from "../../../../desktop/pages/shared/rows/message.tsx";
import {
  buildRows,
  isFoldOpen,
  toggleFold,
} from "../../../../desktop/pages/shared/rows/thread-rows.ts";

/** One row of the column; `files` is a text the slot draws in place of U4's component. */
export type Spec =
  | { is: "message"; row: Omit<MessageRowProps, "files">; files?: string }
  | { is: "unreadable"; count: number; row: Omit<MessageRowProps, "files"> }
  | { is: "segment"; answer: AnswerGroup }
  | { is: "note"; text: string }
  | {
      is: "line";
      line: WorkLine;
      state: LineState;
      folder?: string;
      thumbnails?: string;
      opener?: boolean;
    }
  | { is: "body"; line: WorkLine; index: number }
  /** A thread's calls as a list draws them, from the rows `buildRows` gives. */
  | { is: "thread"; thread: Thread; folder?: string; opener?: boolean };

declare global {
  var showRows: (specs: string) => void;
  var __replies: Reply[];
}

globalThis.__replies = [];
const open = (reply: Reply) => void globalThis.__replies.push(reply);

/** The maps, sets and bytes of the reading's data, which JSON does not carry. */
const revive = (_: string, value: unknown) => {
  const held = value as { $map?: [unknown, unknown][]; $set?: unknown[]; $bytes?: number[] } | null;
  if (held?.$map) return new Map(held.$map);
  if (held?.$set) return new Set(held.$set);
  if (held?.$bytes) return new Uint8Array(held.$bytes);
  return value;
};

const slot = (name: string | undefined): ReactNode =>
  name === undefined ? undefined : <div className="test-slot">{name}</div>;

/** The calls of a thread as a holder composes them: the open folds are its own state, the open bodies the page's. */
function Calls({ thread, folder, opener }: { thread: Thread; folder?: string; opener?: boolean }) {
  const blocks = useOpened(callKeys(thread.items));
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const rows = buildRows(
    thread,
    () => false,
    (key) => blocks.has(key),
  );
  const call = (line: WorkLine) => (
    <LineRow
      line={line}
      state={lineState(thread, line)}
      folder={folder}
      thumbnails={slot(thread.images.has(refKey(line.ref)) ? "thumbnails" : undefined)}
      onOpenReply={opener ? open : undefined}
    />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {rows.map(({ id, content }) => (
        <div key={id} className="test-call">
          {content.is === "line" && call(content.line)}
          {content.is === "fold" && (
            <FoldRow
              fold={content.fold}
              open={isFoldOpen(content.fold, folds)}
              onToggle={() => setFolds(toggleFold(content.fold, folds))}
              renderCall={call}
            />
          )}
          {content.is === "body" && <LineBody line={content.line} index={content.index} />}
          {content.is === "message" &&
            isRunLine(thread, content.message) &&
            content.message.sessionText?.is === "run" && (
              <RunLine at={content.message.sessionText.at} />
            )}
        </div>
      ))}
    </div>
  );
}

function Row({ spec }: { spec: Spec }) {
  switch (spec.is) {
    case "message":
      return <MessageRow {...spec.row} files={slot(spec.files)} />;
    case "unreadable":
      return <UnreadableRow {...spec.row} count={spec.count} />;
    case "segment":
      return <AnswerSegment answer={spec.answer} />;
    case "note":
      return <Note>{spec.text}</Note>;
    case "line":
      return (
        <LineRow
          line={spec.line}
          state={spec.state}
          folder={spec.folder}
          thumbnails={slot(spec.thumbnails)}
          onOpenReply={spec.opener ? open : undefined}
        />
      );
    case "body":
      return <LineBody line={spec.line} index={spec.index} />;
    case "thread":
      return <Calls thread={spec.thread} folder={spec.folder} opener={spec.opener} />;
  }
}

const root = createRoot(document.getElementById("root") as HTMLElement);
globalThis.showRows = (text) => {
  const specs = JSON.parse(text, revive) as Spec[];
  flushSync(() =>
    root.render(
      <div className="test-column" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {specs.map((spec, at) => (
          <div key={at} className="test-row">
            <Row spec={spec} />
          </div>
        ))}
      </div>,
    ),
  );
};
document.documentElement.dataset.ready = "true";
