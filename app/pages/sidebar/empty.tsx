/** The window while no channel is read, for the conversation's column. */
import { emptyHint } from "./model/tree.ts";
import "./sidebar.css";

/** `No channels yet`, with what to do next once that is known; `unread`, in its place, while the channels were never read. */
export function EmptyWindow({
  ready,
  hasBot,
  creating,
  unread,
}: {
  /** The device list is read. */
  ready: boolean;
  /** The person has an active bot. */
  hasBot: boolean;
  /** A channel is being made. */
  creating: boolean;
  /** `unreadChannelsLine`. */
  unread?: string | undefined;
}) {
  if (unread !== undefined)
    return (
      <div className="pd-empty">
        <p>{unread}</p>
      </div>
    );
  const hint = emptyHint({ devicesRead: ready, hasBot, creating });
  return (
    <div className="pd-empty">
      <h2>No channels yet</h2>
      {hint !== undefined && <p>{hint}</p>}
    </div>
  );
}
