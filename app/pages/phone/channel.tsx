/**
 * A channel's screen: its conversation, filtered by the threads' statuses as on the desktop, and the composer, where a
 * mention starts a thread.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import { PlaceComposer, PlacePending } from "../composer/view/place.tsx";
import { Conversation } from "../conversation/conversation.tsx";
import { shownStates } from "../conversation/state-filter.ts";
import { StatusFilter } from "../conversation/status-filter.tsx";
import { unreadThreads } from "../requests/board/board.ts";
import { channelFacts } from "../settings/channel-model.ts";
import type { Menus } from "../shared/column/context-menu.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { channelName } from "../shared/reading/naming.ts";
import type { Reply } from "../shared/rows/line.ts";
import { FactsLine } from "../shared/usage/fact-values.tsx";
import { usePresence } from "../shared/use-presence.ts";
import { Glyph, NavBar, ReplySheet } from "./parts.tsx";
import type { Phone } from "./state.ts";

/** What a list's rows are offered on a phone: no menu, so nothing to delete either. */
export const menusOf = (phone: Phone): Menus => ({
  host: phone.host,
  devices: () => new Set(),
  onDelete: () => {},
});

/** The composer of a place, under the screen's list. */
export function Writing({ phone, channel, thread }: PlaceOf) {
  const stores = useMemo(() => ({ reading: phone.reading, link: phone.link }), [phone]);
  const place = { channel, ...(thread !== undefined && { thread }) };
  return (
    <div className="phone-composer" data-thread={thread === undefined ? undefined : ""}>
      <PlaceComposer composers={phone.composers} stores={stores} place={place} />
    </div>
  );
}

interface PlaceOf {
  phone: Phone;
  channel: Hex;
  thread?: string;
}

/** What is being sent from a place, under its list. */
export function Sending({ phone, channel, thread }: PlaceOf) {
  const stores = useMemo(() => ({ reading: phone.reading, link: phone.link }), [phone]);
  const place = { channel, ...(thread !== undefined && { thread }) };
  return <PlacePending composers={phone.composers} stores={stores} place={place} />;
}

/** A channel: its conversation with the composer, under a bar with its status filter and settings. */
export function ChannelScreen({ phone, channel }: { phone: Phone; channel: Hex }) {
  const reading = useSyncExternalStore(
    phone.reading.subscribe,
    () => phone.reading.snapshot().reading,
  );
  const facts = channelFacts(reading, channel);
  const faulted = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().channels?.faulted.includes(channel) ?? false,
  );
  const unreadable = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().channels?.unreadable.includes(channel) ?? false,
  );
  useSyncExternalStore(phone.marks.subscribe, phone.marks.get);
  // A status picked here is followed before it is read back.
  const outbox = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().channels?.outboxes[channel],
  );
  const keys = unreadThreads(reading, channel, phone.marks);
  const unread = useMemo(() => new Set(keys.split(",")), [keys]);
  const filters = useSyncExternalStore(phone.filters.subscribe, phone.filters.get);
  const shown = shownStates(filters, channel);
  const presence = usePresence(phone.link);
  const menus = useMemo(() => menusOf(phone), [phone]);
  /** The reply whose sheet is open. */
  const [reply, setReply] = useState<Reply>();
  return (
    <>
      <NavBar
        title={<bdi>{channelName(channel, reading)}</bdi>}
        sub={
          facts && (
            <FactsLine text={facts.text} lead={<bdi>{facts.lead}</bdi>} values={facts.values} />
          )
        }
        onBack={phone.back}
      >
        <StatusFilter
          channel={channel}
          reading={phone.reading}
          filter={{
            shown,
            unread,
            outbox,
            onToggle: (state) => phone.toggleState(channel, state),
          }}
        />
        <button
          type="button"
          className="phone-round"
          aria-label="Channel Settings"
          onClick={() => phone.open({ is: "settings", channel })}
        >
          <Glyph d="M2 5h6M12 5h2M2 11h2M8 11h6M10 3v4M6 9v4" />
        </button>
      </NavBar>
      <Conversation
        reading={phone.reading}
        channel={channel}
        open={undefined}
        unread={unread}
        presence={presence}
        faulted={faulted}
        unreadable={unreadable}
        files={phone.files}
        onOpenThread={({ channel: in_, root }) => phone.open({ is: "thread", channel: in_, root })}
        pages={phone.reading.pages}
        menus={menus}
        states={phone.states}
        pending={<Sending phone={phone} channel={channel} />}
        // A thread coming up would cover the sheet's screen, and its modal dialog would hold every touch.
        onOpenReply={(opened) => {
          phone.stay();
          setReply(opened);
        }}
        shown={shown}
      />
      <Writing phone={phone} channel={channel} />
      {reply && <ReplySheet reply={reply} onClose={() => setReply(undefined)} />}
    </>
  );
}
