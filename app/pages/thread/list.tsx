/**
 * The thread column's list (the `list` of `ThreadPanel`), oldest at the top: the opening message,
 * the count of replies, then the rows of `buildRows` with a word at each change of day. Every row is in the document: nothing is drawn
 * lazily or virtualised. How the list scrolls is `shared/column/scroller.tsx`'s, what its rows offer on a right click
 * `shared/column/context-menu.ts`'s. The panel mounts one list for the thread it has open.
 */
import {
  Fragment,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useState,
} from "react";
import type { OpenAgent } from "../panels/agent/content.ts";
import type { Openers } from "../panels/viewer/openers.ts";
import { type Menus, popRowMenu } from "../shared/column/context-menu.ts";
import type { Reveal, RevealTarget } from "../shared/column/reveal.ts";
import { Scroller } from "../shared/column/scroller.tsx";
import { useToday } from "../shared/column/today.ts";
import type { FileStore } from "../shared/files/store.ts";
import { useOpened } from "../shared/markdown/fold.ts";
import type { BotsPresence } from "../shared/presence.ts";
import { boundFolder, type Channel } from "../shared/reading/channel.ts";
import { queued } from "../shared/reading/derived.ts";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import type { Message } from "../shared/reading/message.ts";
import { dayLabels, dividerWords, mention, replies } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import {
  isRunLine,
  lineState,
  type RequestStatus,
  type Thread,
  type WorkLine,
} from "../shared/reading/thread.ts";
import { useReadingState } from "../shared/reading/use-reading.ts";
import { HeadAbove } from "../shared/rows/above.ts";
import type { Found } from "../shared/rows/found.ts";
import { isSystemEvent } from "../shared/rows/grouping.ts";
import { callKey, callKeys, type Reply, stepHides } from "../shared/rows/line.ts";
import { NotDeleted } from "../shared/rows/not-deleted.ts";
import { offlineBot, removedBot, senderOf, updateNote } from "../shared/rows/sender.ts";
import {
  buildRows,
  type CallFold,
  isFoldOpen,
  isStepOpen,
  notDeletedRows,
  rowId,
  type ThreadRow,
  toggleFold,
  toggleStep,
} from "../shared/rows/thread-rows.ts";
import { ReplyRow } from "./rows.tsx";
import "./list.css";

export interface ThreadListProps {
  reading: ReadingStore;
  channel: Hex;
  /** The key of the thread. */
  thread: string;
  presence: BotsPresence;
  files: FileStore;
  /** What opens a file in the viewer, one object until the device list changes; without it no file and no path is clickable. */
  opens?: Openers | undefined;
  /** The requests to bring a row to the top, each by the row's id (`buildRows`): a `Reveal` of this list's own. */
  reveal?: Reveal | undefined;
  /**
   * The panel's target: the fold of the call it names (`unfold`) is opened once for each `n`, so that the reveal finds the call's row
   * drawn; with the words searched, the step that holds them opens and marks them.
   */
  target?: RevealTarget | undefined;
  menus: Menus;
  /** Shows a failed hook's words whole. One function for the list's life, or every row renders again. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
  /** Shows the agent of a step in the replies' place, one function as above. */
  onOpenAgent?: OpenAgent | undefined;
  /** The card that answers a request; one that gives none leaves the line that says where it stands. One function, as above:
   * a row renders again only for what it is given, so a card reads anything else of its request from the reading itself. */
  card?: ((request: Message) => ReactNode) | undefined;
  /** What is being sent to the thread, under its replies. */
  pending?: ReactNode;
  /** Another list takes the panel's place for a while: this one stays, with no height and out of sight, and is where it was left when it comes back. */
  kept?: boolean | undefined;
}

// A request the thread keeps no status of, which one object stands for so that its row is kept.
const OPEN: RequestStatus = { is: "open" };

type RepliesProps = Omit<ThreadListProps, "reading" | "channel" | "thread" | "menus"> & {
  reading: ReadingState;
  channel: Channel;
  thread: Thread;
  onContextMenu(event: MouseEvent): void;
};

/** The line a target's search hit is, with the words searched; none for a row that is no line, or a request with no words. */
function hitOf(target: RevealTarget | undefined, thread: Thread) {
  const { words, unfold, root } = target?.request ?? {};
  if (words === undefined) return undefined;
  const line = thread.items.find(
    (item): item is WorkLine => item.item === "line" && rowId(item) === (unfold ?? root),
  );
  return line && { line, found: { line: callKey(line), words } satisfies Found };
}

/**
 * What a target opens: the call it names, which opens the fold that holds it, and the step of its hit when the closed step hides the
 * words. A hit in the head alone is marked where it stands.
 */
const openedBy = (target: RevealTarget | undefined, thread: Thread): string[] => {
  const hit = hitOf(target, thread);
  return [
    ...(target?.request.unfold === undefined ? [] : [target.request.unfold]),
    ...(hit && stepHides(hit.line.fields, hit.found.words) ? [hit.found.line] : []),
  ];
};

function Replies({
  reading,
  channel,
  thread,
  presence,
  files,
  opens,
  reveal,
  target,
  onContextMenu,
  onOpenReply,
  onOpenAgent,
  card,
  pending,
  kept,
}: RepliesProps) {
  const today = useToday();
  const blocks = useOpened(callKeys(thread.items));
  const [found, setFound] = useState(() => hitOf(target, thread)?.found);
  // The folds and the steps the owner has open.
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => new Set(openedBy(target, thread)));
  // Set while drawing, so that the commit that takes the request already holds the fold open: the scroller lets a row it does not draw go.
  const [opened, setOpened] = useState(target?.n);
  if (target?.n !== undefined && target.n !== opened) {
    setOpened(target.n);
    setFound(hitOf(target, thread)?.found);
    setFolds((now) => new Set([...now, ...openedBy(target, thread)]));
  }
  // The words stay marked until the owner clicks their step's row or its fold's: what they close is then opened as any other.
  const onToggle = useCallback((fold: CallFold) => {
    setFolds((now) => toggleFold(fold, now));
    setFound((now) => (fold.lines.some((line) => callKey(line) === now?.line) ? undefined : now));
  }, []);
  const onToggleStep = useCallback((line: WorkLine, folded?: boolean) => {
    setFolds((now) => toggleStep(line, now, folded));
    setFound((now) => (now?.line === callKey(line) ? undefined : now));
  }, []);
  const ids = useId();
  const rows = buildRows(
    thread,
    (message) => isSystemEvent(message, reading),
    (key) => blocks.has(key),
    true,
    folds,
  );
  const { root, bot } = thread;
  const days = dayLabels([root?.time, ...rows.map((row) => row.time)], Date.now());
  const count = rows.length > 0 ? dividerWords(replies(thread)) : undefined;
  const waiting = queued(thread);
  const notDeleted = useContext(NotDeleted);
  // The opening message is a row of its own, over `rows`, and says its own words; a turn no prompt opened has none.
  const noted = notDeletedRows(thread, rows, notDeleted);
  const folder = boundFolder(channel, bot);

  const drawn = (row: ThreadRow, opening = false) => {
    const { content } = row;
    const message =
      content.is === "message"
        ? content.message
        : content.is === "unreadable"
          ? content.first
          : undefined;
    const author = message?.sender ?? row.head?.author;
    const lines = content.is === "line" ? [content.line] : [];
    const named = message && mention(message, reading);
    const own = content.is === "message" && !opening ? content.message : undefined;
    return (
      <ReplyRow
        channel={channel.id}
        thread={thread.key}
        row={row}
        opening={opening}
        sender={
          author === undefined
            ? undefined
            : {
                ...senderOf(author, reading),
                ...(named !== undefined && { mention: named }),
                // A row with no message is an answer, a call or a fold, which only a bot writes: its profile may not be here yet.
                ...(message === undefined && { bot: true }),
              }
        }
        calls={lines.map((line) => ({
          line,
          state: lineState(thread, line),
          images: thread.images.get(refKey(line.ref)),
        }))}
        as={
          own && isRunLine(thread, own)
            ? "run"
            : own && isSystemEvent(own, reading)
              ? "notice"
              : undefined
        }
        request={own?.body.is === "request" ? (thread.requests.get(own.key) ?? OPEN) : undefined}
        queued={message !== undefined && waiting.has(message.key)}
        refused={opening ? notDeleted.get(row.id) : noted.get(row.id)}
        offline={message && offlineBot(message, thread, presence, reading)}
        removed={message && removedBot(message, thread, reading)}
        update={message && updateNote(message, thread, reading)}
        folder={folder}
        open={
          content.is === "fold"
            ? isFoldOpen(content.fold, folds)
            : content.is === "line" && isStepOpen(content.line, folds)
        }
        found={
          found &&
          (content.is === "line" || content.is === "body") &&
          callKey(content.line) === found.line
            ? found
            : undefined
        }
        ids={ids}
        today={today}
        files={files}
        opens={opens}
        onToggle={onToggle}
        onToggleStep={onToggleStep}
        onOpenReply={onOpenReply}
        onOpenAgent={onOpenAgent}
        card={card}
      />
    );
  };

  return (
    <Scroller
      channel={channel.id}
      keys={rows.map((row) => row.id)}
      reveal={reveal}
      // An older page's calls can join the top fold and take its key: the next rows in view stand in for it.
      holds={3}
      kept={kept}
      onContextMenu={onContextMenu}
    >
      <div className="pd-thread-rows">
        {days[0] !== undefined && <div className="pd-day">{days[0]}</div>}
        {root &&
          drawn(
            {
              id: root.key,
              content: { is: "message", message: root },
              joins: false,
              showsHead: true,
              gap: "message",
            },
            true,
          )}
        {root && count !== undefined && <div className="pd-thread-count">{count}</div>}
        {rows.map((row, at) => (
          <Fragment key={row.id}>
            {days[at + 1] !== undefined && <div className="pd-day">{days[at + 1]}</div>}
            {drawn(row)}
          </Fragment>
        ))}
        <HeadAbove value={rows.at(-1)?.head}>{pending}</HeadAbove>
      </div>
    </Scroller>
  );
}

/** The list of the thread `thread` of `channel`, or nothing while the reading does not hold it. */
export function ThreadList({
  reading: store,
  channel: id,
  thread: key,
  menus,
  ...rest
}: ThreadListProps) {
  const reading = useReadingState(store);
  const channel = reading.channels.get(id);
  const thread = channel?.threads.get(key);
  if (!channel || !thread) return null;
  return (
    // A list of its own for each thread: where one was scrolled and which folds were open do not pass to the next.
    <Replies
      key={`${id}${key}`}
      {...rest}
      reading={reading}
      channel={channel}
      thread={thread}
      onContextMenu={(event) =>
        void popRowMenu(event.target as Element, id, () => store.snapshot().reading, menus, key)
      }
    />
  );
}
