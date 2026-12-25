/** What the main window's lists mark: the unread channels and threads, and the threads that have a window of their own. */
import { useMemo, useSyncExternalStore } from "react";
import { unreadChannels, unreadThreads } from "../requests/board/board.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { joined } from "../shared/store.ts";
import type { Shell } from "./state.ts";

/** The marks of the sidebar and of the `shown` channel's list; `drawnPlace` is the key of the thread on screen, which is not unread. */
export function useUnread(shell: Shell, shown: Hex | undefined, drawnPlace: string | undefined) {
  const { reading, threadWindows } = shell;
  // The channels the sidebar marks unread and the threads the shown channel's list marks, by the same reading of the marks as the
  // board's rows. Each is read as one string, so that a delivery that changes neither renders nothing.
  const readOrDelivered = useMemo(() => joined(reading, shell.marks), [reading, shell.marks]);
  const unreadIds = useSyncExternalStore(readOrDelivered, () =>
    unreadChannels(reading.snapshot().reading, shell.marks, drawnPlace),
  );
  const unreadKeys = useSyncExternalStore(readOrDelivered, () =>
    shown === undefined
      ? ""
      : unreadThreads(reading.snapshot().reading, shown, shell.marks, drawnPlace),
  );
  const unread = useMemo(() => new Set(unreadIds.split(",") as Hex[]), [unreadIds]);
  const unreadInList = useMemo(() => new Set(unreadKeys.split(",")), [unreadKeys]);
  const windowKeys = useSyncExternalStore(threadWindows.subscribe, () =>
    shown === undefined ? "" : threadWindows.rootsIn(shown).join(),
  );
  const detached = useMemo(() => new Set(windowKeys.split(",")), [windowKeys]);
  return { unread, unreadInList, detached };
}
