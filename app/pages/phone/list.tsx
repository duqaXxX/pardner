/**
 * The channel list, the phone's first screen: what waits, runs and is to verify across the channels,
 * then the sidebar's sections and channels, each with its sessions that wait or run.
 */
import { type ComponentProps, useState, useSyncExternalStore } from "react";
import { unreadChannels } from "../requests/board/board.ts";
import type { Row } from "../requests/board/rows.ts";
import { useBoard, useTimeWords } from "../requests/board/sessions.ts";
import { Counting } from "../shared/components/counting.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Badge } from "../shared/components/pill.tsx";
import { WithCommand } from "../shared/components/with-command.tsx";
import { PhoneFold } from "../shared/icons.tsx";
import { Logo } from "../shared/logo.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { senderName } from "../shared/reading/naming.ts";
import { isComing } from "../shared/reading/store.ts";
import { unreadChannelsLine } from "../shared/sentences.ts";
import { usePresence } from "../shared/use-presence.ts";
import { lightColour, lightWord } from "../sidebar/model/light.ts";
import {
  comingOf,
  countsOf,
  holdsComing,
  holdsUnread,
  rowName,
  showsEmptyRow,
  toggleOpen,
  treeOf,
  visibleSections,
  waitingSum,
} from "../sidebar/model/tree.ts";
import { linkWarning } from "../updates/together.ts";
import { PhonePersons } from "./persons.tsx";
import { Mark } from "./sessions.tsx";
import type { Phone } from "./state.ts";

/** A session under its channel: its title, then its bot and what it does. */
function Under({ row, bot, onOpen }: { row: Row; bot: string; onOpen(): void }) {
  const words = useTimeWords(row);
  const time = row.group === "running" ? words : undefined;
  return (
    <button type="button" className="phone-under" data-thread={row.thread} onClick={onOpen}>
      <Mark row={row} />
      <span className="phone-under-text">
        <bdi className="phone-under-title pd-one-line">{row.title}</bdi>
        <span className="phone-under-state pd-one-line">
          <bdi>{bot}</bdi> {["", row.chip, ...(time ? [time] : [])].join(" \u00b7 ").trim()}
        </span>
      </span>
    </button>
  );
}

/** The first screen: the channels by section, with their running and waiting sessions, and the tiles into the sessions screen. */
export function ChannelList({
  phone,
  actions,
}: {
  phone: Phone;
  /** What the persons' sheet adds and removes with. */
  actions: ComponentProps<typeof PhonePersons>["actions"];
}) {
  const side = useSyncExternalStore(phone.source.subscribe, phone.source.get);
  const board = useBoard(phone, usePresence(phone.link));
  const { reading, history } = useSyncExternalStore(
    phone.reading.subscribe,
    phone.reading.snapshot,
  );
  const { light, relay, channels } = useSyncExternalStore(phone.link.subscribe, phone.link.get);
  const warning = linkWarning(relay);
  const persons = useSyncExternalStore(phone.persons.subscribe, phone.persons.get);
  /** The open sections: closed at each start, as the desktop's sidebar. */
  const [open, setOpen] = useState<readonly string[]>([]);
  const tree = treeOf(side.channels, side.arrangement.sections);
  const counts = countsOf(side.channels);
  const coming = comingOf(side.channels);
  const unread = new Set(unreadChannels(reading, phone.marks, channels?.outboxes).split(","));
  const live = [...board.waiting, ...board.running];
  const counting = isComing(history);
  const notRead = side.channels.length === 0 ? unreadChannelsLine(history) : undefined;

  const channelRow = (id: Hex) => (
    <div key={id}>
      <button
        type="button"
        className="phone-channel"
        data-channel={id}
        data-unread={unread.has(id) || undefined}
        onClick={() => phone.open({ is: "channel", channel: id })}
      >
        <span aria-hidden="true" className="phone-hash">
          #
        </span>
        <bdi className="pd-one-line">{rowName(side.names.channels, id)}</bdi>
        {coming.has(id) ? (
          <Counting />
        ) : (
          (counts.get(id) ?? 0) > 0 && <Badge count={counts.get(id) as number} />
        )}
      </button>
      <div className="phone-unders">
        {live
          .filter((row) => row.channel === id)
          .map((row) => (
            <Under
              key={row.place}
              row={row}
              bot={senderName(row.bot, reading)}
              onOpen={() => phone.open({ is: "thread", channel: id, root: row.thread })}
            />
          ))}
      </div>
    </div>
  );
  const tile = (title: string, count: number) => (
    <button type="button" className="phone-tile" onClick={() => phone.open({ is: "sessions" })}>
      {counting ? (
        <Counting />
      ) : title === "Waiting for you" && count > 0 ? (
        <Badge count={count} />
      ) : (
        <span className="phone-tile-count">{count}</span>
      )}
      <span>{title}</span>
    </button>
  );

  return (
    <div className="phone-list scroll">
      <header className="phone-brand">
        <Logo size={24} />
        Pardner
        <span
          className="phone-light"
          role="img"
          aria-label={lightWord(light)}
          style={{ background: `var(${lightColour(light, warning !== undefined)})` }}
        />
        <PhonePersons rows={persons} host={phone.host} actions={actions} />
      </header>
      {warning !== undefined && (
        <p className="phone-warning" data-value="link-warning">
          <WithCommand sentence={warning.text} />
        </p>
      )}
      {notRead !== undefined ? (
        <p className="phone-empty">{notRead}</p>
      ) : (
        <>
          <div className="phone-tiles">
            {tile("Waiting for you", board.waiting.length)}
            {tile("Running", board.running.length)}
            {tile("To verify", board.verify.length)}
          </div>
          {visibleSections(tree, open).map((group) => {
            const folded = !open.includes(group.id);
            // A folded section marks what it hides, as the desktop's sidebar.
            const waiting = folded ? waitingSum(tree, group.id, counts) : undefined;
            return (
              <section key={group.id} style={{ marginLeft: `${group.depth * 12}px` }}>
                <button
                  type="button"
                  className="phone-fold phone-section"
                  aria-expanded={!folded}
                  onClick={() => setOpen(toggleOpen(open, group.id))}
                >
                  <PhoneFold open={!folded} className="phone-glyph" size={12} />
                  <bdi>{group.name}</bdi>
                  <span className="phone-section-marks">
                    {folded && holdsUnread(tree, group.id, unread) && <Dot label="Unread reply" />}
                    {folded && holdsComing(tree, group.id, coming) ? (
                      <Counting />
                    ) : (
                      waiting !== undefined && <Badge count={waiting} />
                    )}
                  </span>
                </button>
                {!folded && group.channels.map(channelRow)}
                {!folded && showsEmptyRow(tree, group) && (
                  <p className="phone-empty">No channels</p>
                )}
              </section>
            );
          })}
          {tree.rest.length > 0 && (
            <section>
              <h2 className="phone-section">Channels</h2>
              {tree.rest.map(channelRow)}
            </section>
          )}
        </>
      )}
    </div>
  );
}
