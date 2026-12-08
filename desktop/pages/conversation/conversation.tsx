/**
 * A channel as a conversation (`ChannelView` of the Swift app), oldest at the top: the fault line, then the list of the channel's own
 * messages with a separator at each day, under a row that asks the older ones. Every message is in the document: nothing is drawn lazily
 * or virtualised. How the list scrolls is `scroller.tsx`'s, what its rows offer on a right click `context-menu.ts`'s.
 */
import { Fragment, type MouseEvent, useSyncExternalStore } from "react";
import type { FileStore } from "../shared/files/store.ts";
import type { Presence } from "../shared/presence.ts";
import type { Channel } from "../shared/reading/channel.ts";
import { messageAt } from "../shared/reading/derived.ts";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { dayLabels } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { channelJoins, opensThread } from "../shared/rows/grouping.ts";
import { type BlockProps, MessageBlock } from "./block.tsx";
import { type Menus, popRowMenu } from "./context-menu.ts";
import { offlineBot, promptQueued, sendersOf } from "./model.ts";
import { OlderRow } from "./older.tsx";
import type { Reveal } from "./reveal.ts";
import { Scroller } from "./scroller.tsx";
import "./conversation.css";

export interface ConversationProps {
  reading: ReadingStore;
  channel: Hex;
  /** The key of the open thread, whose message stands on the selected band. */
  open: string | undefined;
  presence: Presence & { readonly activeBots: ReadonlySet<Hex> };
  /** The link stopped sending in this channel. */
  faulted: boolean;
  files: FileStore;
  onOpenThread: BlockProps["onOpenThread"];
  /** What asks the older history; without it no row asks. */
  pages?: History | undefined;
  /** The requests to bring a thread's message to the top. */
  reveal?: Reveal | undefined;
  menus: Menus;
}

// A page hears no change of the day or of the time zone: both are read each minute and when the window is seen again.
const today = () =>
  `${new Date().toDateString()} ${new Intl.DateTimeFormat().resolvedOptions().timeZone}`;

function watchToday(read: () => void) {
  const timer = setInterval(read, 60_000);
  document.addEventListener("visibilitychange", read);
  window.addEventListener("focus", read);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", read);
    window.removeEventListener("focus", read);
  };
}

function Messages({
  channel,
  reading,
  open,
  presence,
  files,
  onOpenThread,
  pages,
  reveal,
  older,
  onContextMenu,
}: Omit<ConversationProps, "reading" | "channel" | "faulted" | "menus"> & {
  onContextMenu(event: MouseEvent): void;
  channel: Channel;
  reading: ReadingState;
  /** Where the channel's older messages stand: `first` once its first one is held. */
  older: "first" | "asking" | "more";
}) {
  const day = useSyncExternalStore(watchToday, today);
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
              offline={offlineBot(message, thread, presence, reading)}
              folder={bot === undefined ? undefined : channel.bound.get(bot)?.bind.folder}
              today={day}
              files={files}
              onOpenThread={onOpenThread}
            />
          </Fragment>
        );
      })}
    </Scroller>
  );
}

/** The column of the channel `channel`: its messages, or nothing while the reading does not hold it. */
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
      {channel && (
        <Messages
          key={id}
          {...rest}
          channel={channel}
          reading={reading}
          older={older}
          onContextMenu={popMenu}
        />
      )}
    </>
  );
}
