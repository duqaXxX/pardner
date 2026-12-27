/**
 * The notifications the app posts and the objects that hear their presses (P10 design 4.4). The menu panel's page says
 * what is shown and removed. Electron finds a notification by its id and keeps its object until `close`, so:
 * - each object is kept by id until it is dismissed, pressed or removed, and then closed;
 * - an id is shown again only once the old object is closed, whose end would remove the new notification;
 * - a removal waits for the `show` or the `failed` of an add that is in flight;
 * - a removal takes the id off the screen and closes the object: either alone leaves one of the two behind.
 *
 * Electron's notifications are the app's, so the module is one and each person of the app is given a view of it (persons design,
 * P5): their ids and groups carry `<person>:`, but the first person's, and a view lists and removes its own alone.
 *
 * A quit needs nothing here: Electron removes what its run posted.
 */
import type { NotificationConstructorOptions } from "electron";
import { type ArgOf, type Events, localPerson, type Results } from "../../../app/host-interface.ts";
import { FIRST } from "../../../app/main/persons.ts";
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
/** The notifications of one person, as their pages know them. */
export type PersonNotifications = ReturnType<Notifications["view"]>;

const posted = (person: string, id: string): string => (person === FIRST ? id : `${person}:${id}`);
/** Whose notification `id` is, and its name as that person's page gave it. */
const ownerOf = (id: string): { person: string; own: string } => {
  // A page's own id holds no colon, so what stands before the first one is a person's name.
  const colon = id.indexOf(":");
  const prefix = id.slice(0, Math.max(0, colon));
  return localPerson.is(prefix)
    ? { person: prefix, own: id.slice(colon + 1) }
    : { person: FIRST, own: id };
};

export function createNotifications(deps: {
  maker: NotificationMaker;
  /**
   * The `Notifications` switch at the app's start: with it on for any person, what macOS still shows is held then, and the
   * permission asked. With it off, both wait for the first `show`.
   */
  enabled: Promise<boolean>;
  /** Whether `person` is one of the app's. */
  listed(person: string): boolean;
  /** A press on the body of `person`'s notification `id`. */
  open(person: string, id: string): void;
  /** A press on one of its buttons. */
  press(person: string, id: string, button: Events["notify:press"]["button"]): void;
}) {
  const { maker } = deps;
  const held = new Map<string, Held>();
  // Whether the module was asked anything: its first use asks macOS for the permission.
  let used = false;
  // The view of each person: once they are removed it shows nothing, and one made later under the number is another.
  const views = new Map<string, { removed: boolean }>();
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
    const { person, own } = ownerOf(id);
    object.on("click", () => {
      deps.open(person, own);
      later(remove);
    });
    object.on("action", ({ actionIndex }) => {
      if (actionIndex === 0 || actionIndex === 1)
        deps.press(person, own, actionIndex === 0 ? "first" : "second");
      later(remove);
    });
  }

  // What macOS still shows from a run that ended without shutting down: held, so that a press finds its object and a
  // removal takes it away.
  const adopt = async () => {
    for (const object of await maker.history()) {
      const { id } = object;
      const { person, own } = ownerOf(id);
      // What is not ours is left, and one shown while the history was read is the newer.
      if (!readNoteId(own) && own !== UPDATES_NOTICE) continue;
      if (!deps.listed(person)) {
        // Of a person who is no longer one of the app's: no press on it could be answered.
        maker.remove([id]);
        object.close();
      } else if (held.has(id)) object.close();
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

  const show = ({ id, group, title, subtitle, body, buttons }: ArgOf<"notify:show">): void => {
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
  };
  const removeShown = (ids: readonly string[]): void => {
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
  };
  /** The ids held as delivered, once a history that was asked has answered. */
  const delivered = (): Promise<string[]> =>
    atStart
      .then(() => history)
      .then(() => [...held.values()].flatMap((one) => (one.removing ? [] : [one.id])));

  return {
    /**
     * The notifications of `person`, under the names their pages use. `named` answers the name said first in the subtitle, or
     * nothing while the app has one person.
     */
    view(person: string, named: () => string | undefined) {
      const own = { removed: false };
      views.set(person, own);
      return {
        show(note: ArgOf<"notify:show">): void {
          if (own.removed) return;
          const name = named();
          show({
            ...note,
            id: posted(person, note.id),
            group: posted(person, note.group),
            subtitle: [name, note.subtitle].filter(Boolean).join(" · "),
          });
        },
        remove: (ids: readonly string[]): void => removeShown(ids.map((id) => posted(person, id))),
        delivered: (): Promise<string[]> =>
          delivered().then((ids) =>
            ids.flatMap((id) => {
              const of = ownerOf(id);
              return of.person === person ? [of.own] : [];
            }),
          ),
        /** What the last delivery met: macOS documents no way to ask. */
        access: (): Results["notifications:access"] => access,
      };
    },
    /**
     * For a removal (persons design, P8): takes away every notification of `person`, those an earlier run left included, and
     * their view shows none from here on.
     */
    async removeAll(person: string): Promise<void> {
      const view = views.get(person);
      if (view) view.removed = true;
      await read();
      removeShown([...held.keys()].filter((id) => ownerOf(id).person === person));
    },
  };
}
