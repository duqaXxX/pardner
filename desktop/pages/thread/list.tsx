/**
 * The thread column's list (the `list` of `ThreadPanel`), oldest at the top: the row that asks the older replies, the opening message,
 * the count of replies, then the rows of `buildRows` with a word at each change of day. Every row is in the document: nothing is drawn
 * lazily or virtualised. How the list scrolls is `shared/column/scroller.tsx`'s, what its rows offer on a right click
 * `shared/column/context-menu.ts`'s. The panel mounts one list for the thread it has open.
 */
import {
  Fragment,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import type { Openers } from "../panels/viewer/openers.ts";
import { type Menus, popRowMenu } from "../shared/column/context-menu.ts";
import { OlderRow } from "../shared/column/older.tsx";
import type { Reveal, RevealTarget } from "../shared/column/reveal.ts";
import { Scroller } from "../shared/column/scroller.tsx";
import { useToday } from "../shared/column/today.ts";
import type { FileStore } from "../shared/files/store.ts";
import { useOpened } from "../shared/markdown/fold.ts";
import type { Presence } from "../shared/presence.ts";
import type { Channel } from "../shared/reading/channel.ts";
import { queued } from "../shared/reading/derived.ts";
import { type History, keyOf } from "../shared/reading/history.ts";
import { type Hex, refKey } from "../shared/reading/ids.ts";
import type { Message } from "../shared/reading/message.ts";
import { dayLabels, dividerWords, mention, replies } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { isRunLine, lineState, type RequestStatus, type Thread } from "../shared/reading/thread.ts";
import { isSystemEvent } from "../shared/rows/grouping.ts";
import { callKeys, type Reply } from "../shared/rows/line.ts";
import { offlineBot, senderOf } from "../shared/rows/sender.ts";
import {
  buildRows,
  type CallFold,
  isFoldOpen,
  type ThreadRow,
  toggleFold,
} from "../shared/rows/thread-rows.ts";
import { ReplyRow } from "./rows.tsx";
import "./list.css";

export interface ThreadListProps {
  reading: ReadingStore;
  channel: Hex;
  /** The key of the thread. */
  thread: string;
  presence: Presence & { readonly activeBots: ReadonlySet<Hex> };
  files: FileStore;
  /** What opens a file in the viewer, one object until the device list changes; without it no file and no path is clickable. */
  opens?: Openers | undefined;
  /** What asks the older history; without it no row asks. */
  pages?: History | undefined;
  /** The requests to bring a row to the top, each by the row's id (`buildRows`): a `Reveal` of this list's own. */
  reveal?: Reveal | undefined;
  /** The panel's target: the fold of the call it names (`unfold`) is opened once for each `n`, so that the reveal finds the call's row drawn. */
  target?: RevealTarget | undefined;
  menus: Menus;
  /** Shows a reply whole. One function for the list's life, or every row renders again. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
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
  /** Where the thread's older replies stand: `first` once all are held. */
  older: "first" | "asking" | "more";
  onContextMenu(event: MouseEvent): void;
};

/** The rows a target opens: the call it names, which opens the fold that holds it. */
const unfolded = (target: RevealTarget | undefined): string[] =>
  target?.request.unfold === undefined ? [] : [target.request.unfold];

function Replies({
  reading,
  channel,
  thread,
  older,
  presence,
  files,
  opens,
  pages,
  reveal,
  target,
  onContextMenu,
  onOpenReply,
  card,
  pending,
  kept,
}: RepliesProps) {
  const today = useToday();
  const blocks = useOpened(callKeys(thread.items));
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set(unfolded(target)));
  // Set while drawing, so that the commit that takes the request already holds the fold open: the scroller lets a row it does not draw go.
  const [opened, setOpened] = useState(target?.n);
  if (target?.n !== undefined && target.n !== opened) {
    setOpened(target.n);
    setFolds((now) => new Set([...now, ...unfolded(target)]));
  }
  const onToggle = useCallback((fold: CallFold) => setFolds((now) => toggleFold(fold, now)), []);
  const rows = buildRows(
    thread,
    (message) => isSystemEvent(message, reading),
    (key) => blocks.has(key),
  );
  const { root, bot } = thread;
  const days = dayLabels([root?.time, ...rows.map((row) => row.time)], Date.now());
  const count = rows.length > 0 ? dividerWords(replies(thread)) : undefined;
  const waiting = queued(thread);
  const folder = bot === undefined ? undefined : channel.bound.get(bot)?.bind.folder;

  const drawn = (row: ThreadRow, opening = false) => {
    const { content } = row;
    const message =
      content.is === "message"
        ? content.message
        : content.is === "unreadable"
          ? content.first
          : undefined;
    const author = message?.sender ?? row.head?.author;
    const lines =
      content.is === "line" ? [content.line] : content.is === "fold" ? content.fold.lines : [];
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
        offline={message && offlineBot(message, thread, presence, reading)}
        folder={folder}
        open={content.is === "fold" && isFoldOpen(content.fold, folds)}
        today={today}
        files={files}
        opens={opens}
        onToggle={onToggle}
        onOpenReply={onOpenReply}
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
        {pages && older !== "first" && (
          <OlderRow
            pages={pages}
            channel={channel.id}
            thread={thread.key}
            rows={rows.length}
            asking={older === "asking"}
          />
        )}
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
        {pending}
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
  const reading = useSyncExternalStore(store.subscribe, () => store.snapshot().reading);
  const older = useSyncExternalStore(store.subscribe, () => {
    const { done, asking } = store.snapshot().history;
    const asked = keyOf({ channel: id, thread: key });
    return done.has(asked) ? "first" : asking.has(asked) ? "asking" : "more";
  });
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
      older={older}
      onContextMenu={(event) =>
        void popRowMenu(event.target as Element, id, () => store.snapshot().reading, menus, key)
      }
    />
  );
}
