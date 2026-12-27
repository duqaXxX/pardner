/**
 * A channel as a conversation, oldest at the top: the fault line, then the list of the channel's own
 * messages with a separator at each day, under a row that asks the older ones. A spinner stands for the list until the channel's first go
 * ends, over what is being sent to the channel. Every message the list draws is in the document, none lazily or virtualised: it draws no
 * thread the state filter hides, and an old thread below the floor only while something asks for it, above that row. How the list scrolls is `shared/column/scroller.tsx`'s, what its rows offer on a right
 * click `shared/column/context-menu.ts`'s.
 */
import { Fragment, type MouseEvent, type ReactNode, useMemo, useSyncExternalStore } from "react";
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { OutboxItem } from "../../host-interface.ts";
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
import { boundFolder, type Channel } from "../shared/reading/channel.ts";
import { messageAt } from "../shared/reading/derived.ts";
import { drawnPositions, reached } from "../shared/reading/drawn.ts";
import { type History, keyOf, viewOf } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { dayLabels } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { isSession } from "../shared/reading/thread.ts";
import { useReadingState } from "../shared/reading/use-reading.ts";
import { HeadAbove } from "../shared/rows/above.ts";
import { channelJoins, headAfter, opensThread } from "../shared/rows/grouping.ts";
import { offlineBot } from "../shared/rows/sender.ts";
import type { StateSources } from "../shared/state/control.tsx";
import { stateView } from "../shared/state/state.ts";
import { unheard } from "../shared/store.ts";
import { type BlockProps, MessageBlock } from "./block.tsx";
import { promptQueued, sendersOf } from "./model.ts";
import { hiddenByState } from "./state-filter.ts";
import "./conversation.css";

export interface ConversationProps {
  reading: ReadingStore;
  channel: Hex;
  /** The key of the open thread, whose message stands on the selected band. */
  open: string | undefined;
  /** The keys of the threads with a reply not read, none when absent. */
  unread?: ReadonlySet<string> | undefined;
  /** The keys of the threads that have their own window, none when absent. */
  detached?: ReadonlySet<string> | undefined;
  presence: BotsPresence;
  /** The link stopped sending in this channel. */
  faulted: boolean;
  /** The link could not read this channel: a message in it is one it cannot handle. Sends go on. */
  unreadable: boolean;
  files: FileStore;
  /** What opens a file in the viewer; without it no file and no path is clickable. */
  opens?: Openers | undefined;
  onOpenThread: BlockProps["onOpenThread"];
  onOpenTask?: BlockProps["onOpenTask"];
  onOpenReply?: BlockProps["onOpenReply"];
  /** What asks the older history; without it no row asks. */
  pages?: History | undefined;
  /** The requests to bring a thread's message to the top. */
  reveal?: Reveal | undefined;
  menus: Menus;
  /** What a session's status is shown and written through under its message; without it no status tag. */
  states?: StateSources | undefined;
  /** What is being sent to the channel, under its messages. */
  pending?: ReactNode;
  /** The thread states the channel shows; every thread when absent. */
  shown?: readonly WorkState[] | undefined;
}

function Messages({
  channel,
  reading,
  open,
  unread,
  detached,
  presence,
  files,
  opens,
  onOpenThread,
  onOpenTask,
  onOpenReply,
  pages,
  reveal,
  pending,
  older,
  floor,
  onContextMenu,
  state,
  shown,
  outbox,
}: Omit<
  ConversationProps,
  "reading" | "channel" | "faulted" | "unreadable" | "menus" | "states"
> & {
  state: BlockProps["state"];
  /** This device's messages on their way in the channel: a state picked here stands before it is read back. */
  outbox: readonly OutboxItem[] | undefined;
  onContextMenu(event: MouseEvent): void;
  channel: Channel;
  reading: ReadingState;
  /** Where the channel's older messages stand: `first` once its first one is held. */
  older: "first" | "asking" | "more";
  /** Where the channel's pages stand (`HistoryState.floors`). */
  floor: number | undefined;
}) {
  const day = useToday();
  const reach = { floor, done: older === "first" };
  // Below the floor, also the threads the person has a reason to find here: unread, open, or in a window of their own (`#channel`).
  const keeps = (key: string) =>
    key === open || (unread?.has(key) ?? false) || (detached?.has(key) ?? false);
  const loaded = drawnPositions(channel, reach, keeps).flatMap(
    (position) => messageAt(channel, position) ?? [],
  );
  const messages = shown
    ? loaded.filter(
        (message) => !hiddenByState(channel.threads.get(message.key), channel, shown, outbox),
      )
    : loaded;
  // The older-messages row stands at the floor: what lies under it has no gap, what stands above it was not reached.
  const below = messages.findIndex((message) => reached(reach, message.position));
  const at = below < 0 ? messages.length : below;
  // Counted over what is loaded, the hidden threads too: a page the filter hides whole still has the row ask the next one.
  const under = loaded.filter((message) => reached(reach, message.position)).length;
  const days = dayLabels(
    messages.map((message) => message.time),
    Date.now(),
  );
  const joins = channelJoins(channel, open, messages);
  const rows = messages.map((message, index) => {
    const thread = channel.threads.get(message.key);
    const bot = thread?.bot;
    return (
      <Fragment key={message.key}>
        {days[index] !== undefined && <div className="pd-day">{days[index]}</div>}
        <MessageBlock
          channel={channel.id}
          message={message}
          thread={thread}
          senders={sendersOf(message, thread, reading)}
          // Under the older-messages row a message keeps its head.
          joins={index !== at && joins.has(message.position)}
          selected={opensThread(message, channel, open)}
          queued={promptQueued(message, thread)}
          unread={unread?.has(message.key) ?? false}
          offline={offlineBot(message, thread, presence, reading)}
          away={thread !== undefined && runsAway(thread, presence)}
          folder={boundFolder(channel, bot)}
          today={day}
          files={files}
          state={state}
          opens={opens}
          onOpenThread={onOpenThread}
          onOpenTask={onOpenTask}
          onOpenReply={onOpenReply}
          done={
            thread !== undefined && isSession(thread) && stateView(thread, outbox).state === "done"
          }
        />
      </Fragment>
    );
  });
  if (pages && older !== "first")
    // Keyed, so that the row stays the one it was where the floor moves it.
    rows.splice(
      at,
      0,
      <OlderRow
        key="older"
        pages={pages}
        channel={channel.id}
        rows={under}
        gap={at > 0}
        asking={older === "asking"}
      />,
    );
  return (
    <Scroller
      channel={channel.id}
      keys={messages.map((message) => message.key)}
      reveal={reveal}
      onContextMenu={onContextMenu}
    >
      {rows}
      <HeadAbove value={headAfter(channel, open, messages.at(-1))}>{pending}</HeadAbove>
    </Scroller>
  );
}

/** The column of the channel `channel`: its messages, a spinner while they are first read (over the rows on their way), or nothing while the reading does not hold it. */
export function Conversation({
  reading: store,
  channel: id,
  faulted,
  unreadable,
  menus,
  states,
  ...rest
}: ConversationProps) {
  const reading = useReadingState(store);
  // One object while what it holds is the same: a block is drawn again when it is another.
  const state = useMemo(() => states && { store, sources: states }, [store, states]);
  const channel = reading.channels.get(id);
  const outbox = useSyncExternalStore(
    states?.link.subscribe ?? unheard,
    () => states?.link.get().channels?.outboxes[id],
  );
  // The pages of a column that hides `Done` are not those of one that shows it (channel view paging design).
  const view = keyOf(viewOf(id, rest.shown?.includes("done") ?? true));
  const older = useSyncExternalStore(store.subscribe, () => {
    const { done, asking } = store.snapshot().history;
    return done.has(view) ? "first" : asking.has(view) ? "asking" : "more";
  });
  const floor = useSyncExternalStore(store.subscribe, () =>
    store.snapshot().history.floors.get(view),
  );
  const loaded = useSyncExternalStore(store.subscribe, () => store.snapshot().history.loaded);
  // No go is left to wait for: it ended, its first message is held, or none will end.
  const ended = useSyncExternalStore(store.subscribe, () => {
    const { stopped, opened, done } = store.snapshot().history;
    return stopped || opened.has(view) || done.has(view);
  });
  const loading = useFirstGo(view, {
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
      {unreadable && (
        <p className="pd-fault">
          Pardner could not read this channel: a message in it is not one Pardner can handle. New
          messages, answers and approvals of its bots are not shown. The other channels are not
          affected.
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
            state={state}
            outbox={outbox}
            channel={channel}
            reading={reading}
            older={older}
            floor={floor}
            onContextMenu={popMenu}
          />
        ))}
    </>
  );
}
