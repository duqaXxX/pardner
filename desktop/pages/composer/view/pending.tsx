/**
 * The messages on their way (`PendingRows` of the Swift app), drawn in the list's own `pending` slot at the end of the conversation or of the
 * thread: the person's mark and `You`, the text as the thread reads it, the files by name, and the status. The text is the owner's own; the
 * bot's name and the failure lines reach the page as text nodes. `Dismiss` closes a failed or refused row.
 */
import { useEffect, useMemo } from "react";
import { Avatar } from "../../shared/avatar.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { Markdown } from "../../shared/markdown/view.tsx";
import { senderName } from "../../shared/reading/naming.ts";
import { heldNames, pendingRows, type Row, statusWords } from "../model/rows.ts";
import type { Controller } from "./controller.ts";
import { type Stores, useComposer, useWorld } from "./hooks.ts";
import { Close } from "./icons.tsx";
import "../../shared/rows/message.css";
import "./composer.css";

function PendingRow({
  row,
  thread,
  mention,
  onDismiss,
}: {
  row: Row;
  thread: boolean;
  mention: string | undefined;
  onDismiss(): void;
}) {
  const words = statusWords(row.status);
  const failed = row.status.is === "not-sent" || row.status.is === "not-delivered";
  return (
    <div className="pd-pending" data-status={row.status.is} data-thread={thread || undefined}>
      <div className={thread ? "pd-msg pd-msg-thread" : "pd-msg"}>
        <div className="pd-msg-mark">
          <Avatar name="You" size={thread ? 32 : 36} />
        </div>
        <div className="pd-msg-column">
          <div className="pd-msg-head">
            <bdi className="pd-msg-name">You</bdi>
          </div>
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
        </div>
        {row.dismiss !== undefined && (
          <button
            type="button"
            className="pd-pending-dismiss"
            aria-label="Dismiss"
            title="Dismiss"
            onClick={onDismiss}
          >
            <Close />
          </button>
        )}
      </div>
    </div>
  );
}

/** The rows of `controller`'s place; it asks the store to forget the entries they no longer need. */
export function PendingRows({
  controller,
  stores,
  thread,
}: {
  controller: Controller;
  stores: Stores;
  thread: boolean;
}) {
  const state = useComposer(controller);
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
  return rows.map((row) => (
    <PendingRow
      key={row.id}
      row={row}
      thread={thread}
      mention={row.to === undefined ? undefined : `@${shownInProse(senderName(row.to, reading))}`}
      onDismiss={() => row.dismiss && controller.dismiss(row.dismiss)}
    />
  ));
}
