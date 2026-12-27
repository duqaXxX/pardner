/**
 * The notifications of requests the system still shows, judged against what the page holds: the Mac's notifier judges them
 * once its history is read, the iPhone's page while it runs (iPhone push design 10).
 */
import { readNoteId } from "../../../src/notification/note-id.ts";
import { judgeDelivered } from "../../../src/notification/notes.ts";
import type { HostApi } from "../../host-interface.ts";

/** A delivered notification of a request: its place and the request's key, as its name says them. */
export type ShownRequest = {
  readonly id: string;
  readonly place: { readonly channel: string; readonly thread: string };
  readonly request: string;
};

/**
 * Reads what the system shows and removes the notifications of requests that `isOpen` no longer holds (`judgeDelivered`);
 * `open` is told of those that stay, and `still` says at the answer whether it is still to be judged. Settles once judged, also
 * when the system cannot be asked.
 */
export function judgeShown(
  host: Pick<HostApi, "deliveredNotifications" | "removeNotifications">,
  {
    isOpen,
    open,
    still = () => true,
  }: {
    isOpen(note: ShownRequest): boolean;
    open?(notes: readonly ShownRequest[]): void;
    still?(): boolean;
  },
): Promise<void> {
  return host.deliveredNotifications().then(
    (ids) => {
      if (!still()) return;
      const notes = ids.flatMap((id) => {
        const read = readNoteId(id);
        return read ? [{ id, ...read }] : [];
      });
      const judged = judgeDelivered(notes, isOpen);
      open?.(judged.open);
      // One call each: the contract bounds how many ids one call takes.
      for (const { id } of judged.stale)
        void host.removeNotifications({ ids: [id] }).catch(() => {});
    },
    () => {},
  );
}
