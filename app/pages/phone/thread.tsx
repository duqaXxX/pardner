/**
 * A thread's screen: the desktop's rows, which a tap opens in place, the activity row with its Stop,
 * and the composer. A tap on an agent's step puts the desktop's view of the agent (#617) in the rows' place.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { MenuItem } from "../../host-interface.ts";
import type { AgentContent } from "../panels/agent/content.ts";
import {
  AgentBody,
  AgentData,
  AgentName,
  useAgentStack,
  useReplyUnread,
} from "../panels/agent/view.tsx";
import type { Openers } from "../panels/viewer/openers.ts";
import { RequestCard } from "../requests/cards/view.tsx";
import { createReveal } from "../shared/column/reveal.ts";
import type { Deletions } from "../shared/deletion/deletions.ts";
import { linkDevices } from "../shared/deletion/offer.ts";
import { Ellipsis, Info, TickPhone } from "../shared/icons.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import type { Message } from "../shared/reading/message.ts";
import { channelName, senderName, shownTitle } from "../shared/reading/naming.ts";
import { useReadingState } from "../shared/reading/use-reading.ts";
import type { Reply } from "../shared/rows/line.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { StateTag } from "../shared/state/control.tsx";
import { usePresence } from "../shared/use-presence.ts";
import { ThreadActivity } from "../thread/activity.tsx";
import { SessionData, sessionData, threadMenu } from "../thread/head.tsx";
import { ThreadList } from "../thread/list.tsx";
import { ReadsDrawn } from "../thread/wiring.tsx";
import { closeWhenDeleted } from "../thread-window/state.ts";
import { menusOf, Sending, Writing } from "./channel.tsx";
import { NavBar, ReplySheet, Sheet } from "./parts.tsx";
import type { Phone } from "./state.ts";

/**
 * A thread's bar: its title, where it is and its status, with the buttons of its session's data and of its actions, the
 * entries of the desktop's `…` menu in a sheet.
 */
function ThreadBar({
  phone,
  channel,
  root,
  deletions,
}: {
  phone: Phone;
  channel: Hex;
  root: string;
  deletions: Deletions;
}) {
  const reading = useReadingState(phone.reading);
  // The menu follows the person's devices and the status picks on their way, which the link holds.
  useSyncExternalStore(phone.link.subscribe, phone.link.get);
  const [sheet, setSheet] = useState<"session" | "actions">();
  const thread = reading.channels.get(channel)?.threads.get(root);
  const bot = thread?.bot;
  const profile = bot === undefined ? undefined : reading.profiles.get(bot);
  const menu = threadMenu({
    store: phone.reading,
    channel,
    thread: root,
    menus: { devices: () => linkDevices(phone.link.get()), onDelete: deletions.request },
    notes: phone.states,
  });
  const close = () => setSheet(undefined);
  const entry = (item: MenuItem) =>
    item.is === "item" && (
      <button
        key={item.id}
        type="button"
        className="phone-action"
        data-destructive={item.id === "delete" ? "" : undefined}
        aria-pressed={item.checked}
        disabled={item.enabled === false}
        onClick={() => {
          close();
          menu.choose(item.id);
        }}
      >
        {item.label}
        {item.checked && <TickPhone className="phone-glyph" size={16} />}
      </button>
    );
  return (
    <>
      <NavBar
        title={thread && <bdi>{shownTitle(thread)}</bdi>}
        sub={
          <>
            <bdi>
              {channelName(channel, reading)}
              {bot !== undefined && ` \u00b7 ${senderName(bot, reading)}`}
            </bdi>
            <StateTag
              store={phone.reading}
              sources={phone.states}
              channel={channel}
              thread={root}
            />
          </>
        }
        onBack={phone.back}
      >
        {thread && sessionData(thread, profile) && (
          <button
            type="button"
            className="phone-round"
            aria-label="Session info"
            onClick={() => setSheet("session")}
          >
            <Info size={20} />
          </button>
        )}
        {menu.items.length > 0 && (
          <button
            type="button"
            className="phone-round"
            aria-label="Thread actions"
            onClick={() => setSheet("actions")}
          >
            <Ellipsis size={20} />
          </button>
        )}
      </NavBar>
      {sheet === "session" && thread && (
        <Sheet title="Session info" onClose={close}>
          <div className="phone-session-info">
            <SessionData thread={thread} profile={profile} />
          </div>
        </Sheet>
      )}
      {sheet === "actions" && (
        <Sheet title="Thread actions" onClose={close}>
          {menu.items.map((item) =>
            item.is === "submenu" ? (
              <section key={item.label}>
                <h3 className="phone-heading">{item.label}</h3>
                {item.items.map((leaf) =>
                  entry(item.enabled === false ? { ...leaf, ...{ enabled: false } } : leaf),
                )}
              </section>
            ) : (
              entry(item)
            ),
          )}
        </Sheet>
      )}
    </>
  );
}

/** The bar over a shown agent: Back to what launched it, marked when the thread holds a reply not read, and the agent. */
function AgentBar({
  phone,
  content,
  onBack,
}: {
  phone: Phone;
  content: AgentContent;
  onBack(): void;
}) {
  const unread = useReplyUnread(phone.reading, phone, content.about);
  return <NavBar title={<AgentName content={content} />} unread={unread} onBack={onBack} />;
}

/** One thread: its rows and its composer, with the sheet of a failed hook's words over them. */
export function ThreadScreen({
  phone,
  channel,
  root,
  deletions,
}: {
  phone: Phone;
  channel: Hex;
  root: string;
  deletions: Deletions;
}) {
  const presence = usePresence(phone.link);
  const menus = useMemo(() => menusOf(phone), [phone]);
  const [reveal] = useState(createReveal);
  const card = useCallback(
    (request: Message) => (
      <RequestCard answers={phone.answers} request={request} quiet="phone-link" />
    ),
    [phone],
  );
  /** A failed hook's words, whole in a sheet. */
  const [reply, setReply] = useState<Reply>();
  // The phone has no viewer, so no `open`: an agent's step opens, and no file or path does.
  const { activeBots } = presence;
  const opens = useMemo<Openers>(() => ({ bots: activeBots, devices: new Set() }), [activeBots]);
  const agent = useAgentStack({
    agents: phone.agents,
    reading: phone.reading,
    channel,
    thread: root,
  });
  const shown = agent.top !== undefined;
  const { clear } = agent;
  useEffect(
    () => (shown ? phone.cover({ is: "thread", channel, root }, clear) : undefined),
    [phone, channel, root, shown, clear],
  );
  useEffect(
    () =>
      closeWhenDeleted(phone.reading, { channel, thread: root }, () =>
        phone.drop(
          (view) => view.is === "thread" && view.channel === channel && view.root === root,
        ),
      ),
    [phone, channel, root],
  );
  return (
    <>
      {agent.top ? (
        <AgentBar phone={phone} content={agent.top} onBack={agent.back} />
      ) : (
        <ThreadBar phone={phone} channel={channel} root={root} deletions={deletions} />
      )}
      {agent.top && agent.model && (
        <AgentData key={agent.level} content={agent.top} model={agent.model} />
      )}
      <div className="phone-thread">
        {agent.top && agent.model && (
          <AgentBody
            key={agent.level}
            content={agent.top}
            model={agent.model}
            reading={phone.reading}
            agents={phone.agents}
            onOpenAgent={agent.push}
            onThread={agent.clear}
          />
        )}
        {/* Kept while an agent shows: its place and its open folds are what Back returns to. */}
        <ThreadList
          reading={phone.reading}
          channel={channel}
          thread={root}
          presence={presence}
          files={phone.files}
          opens={opens}
          menus={menus}
          reveal={reveal}
          card={card}
          pending={<Sending phone={phone} channel={channel} thread={root} />}
          onOpenReply={setReply}
          onOpenAgent={agent.open}
          kept={shown}
        />
      </div>
      {!shown && (
        <>
          <ThreadActivity
            phone
            store={phone.reading}
            channel={channel}
            thread={root}
            presence={presence}
            stop={phone.composers.stop}
            onTask={(line) => reveal.to({ channel, root: rowId(line) })}
          />
          <Writing phone={phone} channel={channel} thread={root} />
          {/* Not while an agent shows: the thread's replies are then not on screen. */}
          <ReadsDrawn store={phone.reading} marks={phone.marks} channel={channel} thread={root} />
        </>
      )}
      {reply && <ReplySheet reply={reply} onClose={() => setReply(undefined)} />}
    </>
  );
}
