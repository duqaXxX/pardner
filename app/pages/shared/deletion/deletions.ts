/**
 * The one deletion model of a window (deletion design 3.8): a menu opens a question with `request`, the
 * alerts show it (`alerts.tsx`), and `Delete` hands the messages to the link. What is deleted leaves the screens when the link tells the
 * reading, so nothing here shows progress.
 */
import type { Device, HostApi, Sent } from "../../../host-interface.ts";
import type { History } from "../reading/history.ts";
import type { Ask } from "./ask.ts";

/** Why a deletion was not taken: a refusal that can pass, one that cannot, and a write that did not hold. */
export type Failure = "later" | "never" | "not-saved";

/** The title of the alert that says a deletion was not taken. */
export const failureTitle = (failure: Failure): string =>
  failure === "not-saved" ? "Deletion not saved" : "Could not delete";

const FAILURES: Record<Failure, string> = {
  later: "Pardner could not delete it. Try again in a moment.",
  never: "Pardner cannot delete it.",
  "not-saved": "It is gone from this {device} for now, but may come back after Pardner restarts.",
};

/** The text of that alert, on `device`. */
export const failureText = (failure: Failure, device: Device = "Mac"): string =>
  FAILURES[failure].replace("{device}", device);

export interface DeletionState {
  /** The deletion that waits for the person's answer. */
  readonly ask: Ask | undefined;
  /** The last deletion that was not taken: told once, then forgotten. */
  readonly failure: Failure | undefined;
}

/** Every member works detached, as `useSyncExternalStore` takes them. */
export interface Deletions {
  /** The same object until something changes. */
  snapshot(): DeletionState;
  subscribe(listener: () => void): () => void;
  /** Opens the question, in place of one already open. */
  request(ask: Ask): void;
  /** Esc, or Cancel: nothing is deleted. */
  cancel(): void;
  /** `Delete`, with the question that was shown. */
  confirm(ask: Ask): void;
  /** The alert that says the deletion was not taken is answered. */
  acknowledge(): void;
}

export interface DeletionDoor {
  readonly host: Pick<HostApi, "deleteMessages" | "deleteChannel">;
  /** The history of the window's reading (`store.pages.loadThread`). */
  readonly loadThread: History["loadThread"];
}

const failureOf = (sent: Sent): Failure | undefined => {
  switch (sent.is) {
    case "queued":
      return undefined;
    case "not-saved":
      return "not-saved";
    case "refused":
      return sent.why === "not-ready" ? "later" : "never";
    case "ended":
      return "later";
  }
};

/** The deletion model of one pairing: one question and one failure at a time. */
export function createDeletions({ host, loadThread }: DeletionDoor): Deletions {
  let state: DeletionState = { ask: undefined, failure: undefined };
  const listeners = new Set<() => void>();

  function put(change: Partial<DeletionState>): void {
    const next = { ...state, ...change };
    if (next.ask === state.ask && next.failure === state.failure) return;
    state = next;
    for (const listener of [...listeners]) listener();
  }

  /** Why the deletion was not taken, if it was not. */
  async function send({ subject, channel, targets }: Ask): Promise<Failure | undefined> {
    try {
      // A thread not held whole is loaded first: a deletion lists the members the link holds. One that cannot be loaded is not sent.
      const root = subject === "thread" ? targets[0] : undefined;
      if (root && !(await loadThread(channel, root))) return "later";
      return failureOf(
        subject === "channel"
          ? await host.deleteChannel({ channel })
          : await host.deleteMessages({
              channel,
              // The contract takes a reference's two fields and no other.
              targets: targets.map(({ device, name }) => ({ device, name })),
            }),
      );
    } catch {
      return "later";
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    request: (ask) => put({ ask }),
    cancel: () => put({ ask: undefined }),
    confirm(ask) {
      put({ ask: undefined });
      void send(ask).then((failure) => {
        // A deletion that was taken says nothing: another one's failure still on screen stays.
        if (failure) put({ failure });
      });
    },
    acknowledge: () => put({ failure: undefined }),
  };
}
