/**
 * The messages on their way, drawn in the list's own `pending` slot at the end of the conversation or of the
 * thread: each as the arrived message is drawn, with the person's name and picture and the time of the press (`You` while no name is
 * known), the text as the thread reads it, the files by name, and the status; the iPhone app's says `You` alone. The text is the owner's
 * own; the names and the failure lines reach the page as text nodes. `Dismiss` closes a failed or refused row.
 */
import { useContext, useEffect, useMemo } from "react";
import { shown, shownInProse } from "../../../../src/notification/marks.ts";
import { Close } from "../../shared/icons.tsx";
import { Markdown } from "../../shared/markdown/view.tsx";
import { thisDevice } from "../../shared/presence.ts";
import { senderName } from "../../shared/reading/naming.ts";
import { personIcon, personName } from "../../shared/reading/reading.ts";
import { HeadAbove } from "../../shared/rows/above.ts";
import { type Head, joins } from "../../shared/rows/grouping.ts";
import { Block } from "../../shared/rows/message.tsx";
import { heldNames, pendingRows, type Row, statusWords } from "../model/rows.ts";
import type { Controller } from "./controller.ts";
import { type Stores, useComposer, useWorld } from "./hooks.ts";
import "./composer.css";

/** Who sent the rows, as their heads say it. */
interface Sender {
  readonly name: string;
  readonly pictures?: readonly Uint8Array[];
}
const YOU: Sender = { name: "You" };

function PendingRow({
  row,
  thread,
  band,
  sender,
  time,
  joined,
  mention,
  onDismiss,
}: {
  row: Row;
  thread: boolean;
  /** It is spaced as the desktop's conversation spaces a message (`conversation.css`). */
  band: boolean;
  sender: Sender;
  time: number | undefined;
  joined: boolean;
  mention: string | undefined;
  onDismiss(): void;
}) {
  const words = statusWords(row.status);
  const failed = ["not-sent", "not-delivered", "not-saved"].includes(row.status.is);
  return (
    <div
      className="pd-pending"
      data-status={row.status.is}
      data-thread={thread || undefined}
      data-joins={joined || undefined}
      data-band={band || undefined}
    >
      <Block
        name={sender.name}
        markName={sender.name}
        pictures={sender.pictures}
        bot={false}
        time={time}
        joins={joined}
        thread={thread}
        aside={
          row.dismiss !== undefined && (
            <button
              type="button"
              className="pd-pending-dismiss"
              aria-label="Dismiss"
              title="Dismiss"
              onClick={onDismiss}
            >
              <Close />
            </button>
          )
        }
      >
        {(row.text !== "" || mention !== undefined) && (
          <div className="pd-msg-body">
            <Markdown
              text={row.text}
              lead={
                mention === undefined ? undefined : <span className="pd-mention">{mention}</span>
              }
            />
          </div>
        )}
        {row.files.map((file, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name, and the list never changes under a row
          <div key={at} className="pd-pending-file">
            <bdi>{shown(file.name)}</bdi>
          </div>
        ))}
        {words !== undefined && (
          <p className="pd-pending-line" data-bad={failed || undefined}>
            {words}
          </p>
        )}
        {row.status.is === "not-sent" && row.status.line !== "" && (
          <p className="pd-pending-line" data-bad>
            {row.status.line}
          </p>
        )}
        {row.status.is === "sending" && row.status.percent !== undefined && (
          // The words above say the share; the bar adds nothing for a screen reader.
          <progress
            className="pd-pending-progress"
            max={100}
            value={row.status.percent}
            aria-hidden="true"
          />
        )}
      </Block>
    </div>
  );
}

/** The rows of `controller`'s place; it asks the store to forget the entries they no longer need. */
export function PendingRows({
  controller,
  stores,
  thread,
  phone = false,
}: {
  controller: Controller;
  stores: Stores;
  thread: boolean;
  /** The iPhone app's rows. */
  phone?: boolean;
}) {
  const state = useComposer(controller);
  const headAbove = useContext(HeadAbove);
  const world = useWorld(stores);
  const { place } = controller;
  const { reading, channels } = world;
  const outbox = channels?.outboxes[place.channel];
  const undelivered = channels?.undelivered[place.channel];
  const rows = useMemo(
    () =>
      pendingRows({
        place,
        entries: [...state.entries, ...state.local],
        outbox: outbox ?? [],
        undelivered: undelivered ?? [],
        held: heldNames(reading, place.channel),
        seen: state.seen,
        dismissed: state.dismissed,
        ...(state.claims && { claims: state.claims }),
        device: phone ? "iPhone" : "Mac",
      }),
    [
      place,
      state.entries,
      state.local,
      state.seen,
      state.dismissed,
      state.claims,
      outbox,
      undelivered,
      reading,
      phone,
    ],
  );
  // An entry no row draws any more (read back, or gone) is the store's to forget; one still calling is never.
  useEffect(() => {
    const drawn = new Set(rows.map((row) => row.id));
    controller.settle(
      state.entries
        .filter((entry) => entry.phase !== "calling" && !drawn.has(entry.id))
        .map((entry) => entry.id),
    );
  }, [controller, rows, state.entries]);
  const icon = personIcon(reading.names);
  const sender = phone
    ? YOU
    : { name: personName(reading.names) ?? YOU.name, ...(icon && { pictures: [icon] }) };
  const mac = phone ? undefined : thisDevice(world.devices);
  let above = phone ? undefined : headAbove;
  return rows.map((row) => {
    const time = phone ? undefined : row.at;
    const head: Head | undefined =
      mac === undefined || time === undefined ? undefined : { author: mac, time };
    // A failed or refused message never arrives.
    const arrives = row.status.is === "sending" || row.status.is === "sent";
    const joined = arrives && head !== undefined && joins(above, head);
    // What follows stands under this head only where it would under the arrived message: outside a thread a prompt opens one of its own.
    above = arrives && (place.thread !== undefined || row.to === undefined) ? head : undefined;
    return (
      <PendingRow
        key={row.id}
        row={row}
        thread={thread}
        band={!thread && !phone}
        sender={sender}
        time={time}
        joined={joined}
        mention={row.to === undefined ? undefined : `@${shownInProse(senderName(row.to, reading))}`}
        onDismiss={() => row.dismiss && controller.dismiss(row.dismiss)}
      />
    );
  });
}
