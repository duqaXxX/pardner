/**
 * The notifications the app posts and the objects that hear their presses (P10 design 4.4). The menu panel's page says
 * what is shown and removed. Electron finds a notification by its id and keeps its object until `close`, so:
 * - each object is kept by id until it is dismissed, pressed or removed, and then closed;
 * - an id is shown again only once the old object is closed, whose end would remove the new notification;
 * - a removal waits for the `show` or the `failed` of an add that is in flight;
 * - a removal takes the id off the screen and closes the object: either alone leaves one of the two behind.
 *
 * A quit needs nothing here: Electron removes what its run posted.
 */
import type { NotificationConstructorOptions } from "electron";
import type { ArgOf, Events, Results } from "../../../app/host-interface.ts";
import { readNoteId } from "../../../app/note-id.ts";
import { UPDATES_NOTICE } from "../versions.ts";

export type PostedOptions = NotificationConstructorOptions & { id: string };

/** What the app asks of one notification of Electron's. */
export interface Posted {
  readonly id: string;
  show(): void;
  close(): void;
  on(event: "show", listener: () => void): unknown;
  on(event: "click", listener: () => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "failed", listener: () => void): unknown;
  on(event: "action", listener: (details: { actionIndex: number }) => void): unknown;
}

/** What the app asks of Electron's `Notification`: a test run gives one that reaches nothing of macOS. */
export interface NotificationMaker {
  make(options: PostedOptions): Posted;
  history(): Promise<Posted[]>;
  remove(ids: string[]): void;
}

/** The words of the two buttons of each kind that has them, as the card's. */
const BUTTONS = {
  permission: ["Allow", "Deny"],
  shell: ["Run", "Don’t run"],
  hold: ["Send anyway", "Don’t send"],
} as const;

interface Held {
  readonly id: string;
  readonly object: Posted;
  /** Shown, with no `show` or `failed` yet. */
  inFlight: boolean;
  /** A removal waits for one of them. */
  removing: boolean;
}

export type Notifications = ReturnType<typeof createNotifications>;

export function createNotifications(deps: {
  maker: NotificationMaker;
  /**
   * The `Notifications` switch at the app's start: with it on, what macOS still shows is held then, and the permission
   * asked. With it off, both wait for the first `show`.
   */
  enabled: Promise<boolean>;
  /** A press on the body of the notification `id`. */
  open(id: string): void;
  /** A press on one of its buttons. */
  press(id: string, button: Events["notify:press"]["button"]): void;
}) {
  const { maker } = deps;
  const held = new Map<string, Held>();
  // Whether the module was asked anything: its first use asks macOS for the permission.
  let used = false;
  let access: Results["notifications:access"] = "undecided";

  /** Forgets the object and closes it: one left open would answer for its id when that is shown again. */
  const drop = (id: string) => {
    const one = held.get(id);
    held.delete(id);
    one?.object.close();
  };
  const takeAway = (ids: string[]) => {
    if (ids.length === 0) return;
    maker.remove(ids);
    for (const id of ids) drop(id);
  };

  function hold(id: string, object: Posted, inFlight: boolean): void {
    const one: Held = { id, object, inFlight, removing: false };
    held.set(id, one);
    // On a turn of its own, since `close` may take away the native object that is telling the event; and nothing
    // once the id is another object's.
    const later = (then: (id: string) => void) =>
      setImmediate(() => {
        if (held.get(id) === one) then(id);
      });
    const remove = (id: string) => takeAway([id]);
    const settled = () => {
      one.inFlight = false;
      if (one.removing) later(remove);
    };
    object.on("show", () => {
      access = "allowed";
      settled();
    });
    object.on("failed", () => {
      access = "refused";
      settled();
      if (!one.removing) later(drop);
    });
    object.on("close", () => later(drop));
    // macOS takes a pressed notification off the screen: so does the app, for one whose `close` would not.
    object.on("click", () => {
      deps.open(id);
      later(remove);
    });
    object.on("action", ({ actionIndex }) => {
      if (actionIndex === 0 || actionIndex === 1)
        deps.press(id, actionIndex === 0 ? "first" : "second");
      later(remove);
    });
  }

  // What macOS still shows from a run that ended without shutting down: held, so that a press finds its object and a
  // removal takes it away.
  const adopt = async () => {
    for (const object of await maker.history()) {
      const { id } = object;
      // What is not ours is left, and one shown while the history was read is the newer.
      if (!readNoteId(id) && id !== UPDATES_NOTICE) continue;
      if (held.has(id)) object.close();
      else hold(id, object, false);
    }
  };
  let history: Promise<void> | undefined;
  /** Reads it at the module's first use, once. When it is refused nothing of it is held. */
  const read = () => {
    used = true;
    history ??= adopt().catch(() => {});
    return history;
  };
  const atStart = deps.enabled
    .then((on) => {
      if (on) read();
    })
    .catch(() => {});

  return {
    show({ id, group, title, subtitle, body, buttons }: ArgOf<"notify:show">): void {
      drop(id);
      // Asked before the new one is shown, so that it is not among what is read.
      void read();
      const object = maker.make({
        id,
        groupId: group,
        title,
        subtitle,
        body,
        ...(buttons && {
          actions: BUTTONS[buttons].map((text) => ({ type: "button" as const, text })),
        }),
      });
      hold(id, object, true);
      object.show();
    },
    remove(ids: readonly string[]): void {
      // Nothing was shown or read: there is nothing to remove.
      if (!used) return;
      takeAway(
        ids.filter((id) => {
          const one = held.get(id);
          if (!one?.inFlight) return true;
          one.removing = true;
          return false;
        }),
      );
    },
    /** The ids held as delivered, once a history that was asked has answered. */
    delivered: (): Promise<string[]> =>
      atStart
        .then(() => history)
        .then(() => [...held.values()].flatMap((one) => (one.removing ? [] : [one.id]))),
    /** What the last delivery met: macOS documents no way to ask. */
    access: () => access,
  };
}
