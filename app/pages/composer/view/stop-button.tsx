/**
 * The one control of Stop (plan 5.8), for the activity row and a board row: it sends `/stop` through the composer's part, once for a press,
 * and is off while the composer cannot command (the session's bot gone, the devices or the thread not read). A part with no `stop` is off.
 */
import { type ReactNode, useSyncExternalStore } from "react";
import { unheard } from "../../shared/store.ts";
import type { Stopper } from "./composers.ts";

export function StopButton({
  stop,
  channel,
  thread,
  className,
  children,
}: {
  stop?: Stopper | undefined;
  channel: string;
  thread: string;
  className: string;
  children: ReactNode;
}) {
  const can = useSyncExternalStore(
    stop?.subscribe ?? unheard,
    () => stop?.can(channel, thread) ?? false,
  );
  return (
    <button
      type="button"
      className={className}
      title="Stop"
      aria-label="Stop the session"
      disabled={!can}
      // A key held down repeats its click: only the first press stops.
      onKeyDown={(event) => event.repeat && event.preventDefault()}
      onClick={() => void stop?.press(channel, thread)}
    >
      {children}
    </button>
  );
}
