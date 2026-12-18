/**
 * A channel as a conversation, oldest at the top: the fault line, then the list of the channel's own
 * messages with a separator at each day, under a row that asks the older ones. A spinner stands for the list until the channel's first go
 * ends, over what is being sent to the channel. Every message is in the document: nothing is drawn lazily
 * or virtualised. How the list scrolls is `shared/column/scroller.tsx`'s, what its rows offer on a right
 * click `shared/column/context-menu.ts`'s.
 */
import { Fragment, type MouseEvent, type ReactNode, useSyncExternalStore } from "react";
import type { Openers } from "../panels/viewer/openers.ts";
import { type Menus, popRowMenu } from "../shared/column/context-menu.ts";
import { useFirstGo } from "../shared/column/first-go.ts";
import { OlderRow } from "../shared/column/older.tsx";
import type { Reveal } from "../shared/column/reveal.ts";
import { Scroller } from "../shared/column/scroller.tsx";
import { useToday } from "../shared/column/today.ts";
import "../shared/components/spinner.css";
import type { FileStore } from "../shared/files/store.ts";
import { type BotsPresence, runsAway } from "../shared/presence.ts";
import type { Channel } from "../shared/reading/channel.ts";
import { messageAt } from "../shared/reading/derived.ts";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { dayLabels } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { channelJoins, opensThread } from "../shared/rows/grouping.ts";
import { offlineBot } from "../shared/rows/sender.ts";
import { type BlockProps, MessageBlock } from "./block.tsx";
import { promptQueued, sendersOf } from "./model.ts";
import "./conversation.css";

export interface ConversationProps {
  reading: ReadingStore;
  channel: Hex;
  /** The key of the open thread, whose message stands on the selected band. */
  open: string | undefined;
  /** The keys of the threads with a reply not read, none when absent. */
  unread?: ReadonlySet<string> | undefined;
  presence: BotsPresence;
  /** The link stopped sending in this channel. */
  faulted: boolean;
  files: FileStore;
  /** What opens a file in the viewer; without it no file and no path is clickable. */
  opens?: Openers | undefined;
  onOpenThread: BlockProps["onOpenThread"];
  onOpenReply?: BlockProps["onOpenReply"];
  /** What asks the older history; without it no row asks. */
  pages?: History | undefined;
  /** The requests to bring a thread's message to the top. */
  reveal?: Reveal | undefined;
  menus: Menus;
  /** What is being sent to the channel, under its messages. */
  pending?: ReactNode;
}

function Messages({
  channel,
  reading,
  open,
  unread,
  presence,
  files,
  opens,
  onOpenThread,
  onOpenReply,
  pages,
  reveal,
  pending,
  older,
  onContextMenu,
}: Omit<ConversationProps, "reading" | "channel" | "faulted" | "menus"> & {
  onContextMenu(event: MouseEvent): void;
  channel: Channel;
  reading: ReadingState;
  /** Where the channel's older messages stand: `first` once its first one is held. */
  older: "first" | "asking" | "more";
}) {
  const day = useToday();
  const messages = channel.timeline.flatMap((position) => messageAt(channel, position) ?? []);
  const days = dayLabels(
    messages.map((message) => message.time),
    Date.now(),
  );
  const joins = channelJoins(channel, open);
  return (
    <Scroller
      channel={channel.id}
      keys={messages.map((message) => message.key)}
      reveal={reveal}
      onContextMenu={onContextMenu}
    >
      {pages && older !== "first" && (
        <OlderRow
          pages={pages}
          channel={channel.id}
          rows={channel.timeline.length}
          asking={older === "asking"}
        />
      )}
      {messages.map((message, at) => {
        const thread = channel.threads.get(message.key);
        const bot = thread?.bot;
        return (
          <Fragment key={message.key}>
            {days[at] !== undefined && <div className="pd-day">{days[at]}</div>}
            <MessageBlock
              channel={channel.id}
              message={message}
              thread={thread}
              senders={sendersOf(message, thread, reading)}
              joins={joins.has(message.position)}
              selected={opensThread(message, channel, open)}
              queued={promptQueued(message, thread)}
              unread={unread?.has(message.key) ?? false}
              offline={offlineBot(message, thread, presence, reading)}
              away={thread !== undefined && runsAway(thread, presence)}
              folder={bot === undefined ? undefined : channel.bound.get(bot)?.bind.folder}
              today={day}
              files={files}
              opens={opens}
              onOpenThread={onOpenThread}
              onOpenReply={onOpenReply}
            />
          </Fragment>
        );
      })}
      {pending}
    </Scroller>
  );
}

/** The column of the channel `channel`: its messages, a spinner while they are first read (over the rows on their way), or nothing while the reading does not hold it. */
export function Conversation({
  reading: store,
  channel: id,
  faulted,
  menus,
  ...rest
}: ConversationProps) {
  const reading = useSyncExternalStore(store.subscribe, () => store.snapshot().reading);
  const channel = reading.channels.get(id);
  const older = useSyncExternalStore(store.subscribe, () => {
    const { done, asking } = store.snapshot().history;
    return done.has(id) ? "first" : asking.has(id) ? "asking" : "more";
  });
  const loaded = useSyncExternalStore(store.subscribe, () => store.snapshot().history.loaded);
  // No go is left to wait for: it ended, its first message is held, or none will end.
  const ended = useSyncExternalStore(store.subscribe, () => {
    const { stopped, opened, done } = store.snapshot().history;
    return stopped || opened.has(id) || done.has(id);
  });
  const loading = useFirstGo(id, {
    loaded,
    online: rest.presence.light === "connected",
    ended: ended || rest.pages === undefined,
  });
  const popMenu = (event: MouseEvent) =>
    void popRowMenu(event.target as Element, id, () => store.snapshot().reading, menus);
  return (
    <>
      {faulted && (
        <p className="pd-fault">
          Pardner stopped sending in this channel: the relay answered what it should not.
        </p>
      )}
      {/* A list of its own for each channel: where one was scrolled and which folds were open do not pass to the next. */}
      {channel &&
        (loading ? (
          <>
            <div className="pd-channel-loading">
              <span className="pd-spinner" role="img" aria-label="Loading messages" />
            </div>
            {/* What is being sent, and what failed, does not wait for the reading. */}
            <div className="pd-list-rows pd-channel-sending scroll">{rest.pending}</div>
          </>
        ) : (
          <Messages
            key={id}
            {...rest}
            channel={channel}
            reading={reading}
            older={older}
            onContextMenu={popMenu}
          />
        ))}
    </>
  );
}
