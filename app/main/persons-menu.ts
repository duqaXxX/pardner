/**
 * The persons' menu (persons design, P7): the rows every person's pages are told, and the name and picture each row keeps in the
 * person's `who.json`, JSON with the picture in base64.
 */

/// <reference lib="esnext.typedarrays" />
import { isRecord } from "../../src/values.ts";
import {
  type ArgOf,
  type PersonRow,
  type Phase,
  personLabel,
  REQUESTS,
} from "../host-interface.ts";
import type { Disk } from "../link/host.ts";
import { join, WHO_FILE } from "../link/path.ts";
import { defined } from "../same-value.ts";
import { fromJson } from "../shape.ts";
import { utf8Encode } from "../utf8.ts";
import type { Router } from "./router.ts";

/** What a row says of a person by the phase their link holds; a person halfway through a pairing is not set up. */
const MARKS: Record<Phase["is"], PersonRow["mark"]> = {
  starting: undefined,
  paired: undefined,
  unpaired: "not-set-up",
  "setting-up": "not-set-up",
  sheet: "not-set-up",
  enrolling: "not-set-up",
  entering: "not-set-up",
  recovering: "not-set-up",
  removed: "removed",
  "keys-missing": "keys-missing",
  fault: "fault",
  "put-back": "fault",
  "link-faulted": "fault",
};

/**
 * A removal a page asked (persons design, P8). The page of the person in use is gone once another is on screen, so a removal that
 * fails after that is handed to `unsaid` with what the rows called them, for the app to say.
 */
export async function removeAsked<H>(
  persons: {
    get(person: string): H | undefined;
    current(): H;
    remove(person: string): Promise<void>;
  },
  person: string,
  /** Read before the removal, which may take the file that holds the name. */
  label: string,
  unsaid: (label: string) => void,
): Promise<void> {
  const asking = persons.get(person);
  const inUse = asking === persons.current();
  try {
    await persons.remove(person);
  } catch (error) {
    if (inUse && persons.current() !== asking) unsaid(label);
    throw error;
  }
}

export function createPersonsMenu(deps: {
  disk: Pick<Disk, "read" | "writeAtomic" | "remove" | "list">;
  /** The set of persons, asked when the rows are drawn: it is made after the menu. */
  persons(): {
    list(): { person: string; folder: string; current: boolean; removing: boolean }[];
    get(person: string): { router: Pick<Router, "deliver" | "latest"> } | undefined;
  };
  /** What waits for a person, where the app counts it (the Mac). */
  waiting?(person: string): number | undefined;
  /** The rows drawn anew, for what the app shows of them outside the pages (the Mac's menu). */
  drawn?(rows: PersonRow[]): void;
}): {
  /** Something a row shows may have changed: every person's pages are told the rows. */
  changed(): void;
  /** `persons:tell` from a page of `person`. */
  tell(person: string, who: ArgOf<"persons:tell">): void;
  /** The phase `person`'s link told. */
  phase(person: string, phase: Phase): void;
  /** What the rows call `person`, for what the app says of them outside the pages. */
  label(person: string): string;
} {
  const { disk } = deps;
  const listed = (person: string) =>
    deps
      .persons()
      .list()
      .find((one) => one.person === person);
  const file = (folder: string) => join(folder, WHO_FILE);

  /** The name and picture kept in `folder`; none where the file is missing, unreadable or not one. */
  const stored = (folder: string): ArgOf<"persons:tell"> => {
    const read = disk.read(file(folder));
    const value = read.is === "ok" ? fromJson(read.bytes, { is: isRecord }) : undefined;
    if (value === undefined) return {};
    if (typeof value.picture === "string") {
      try {
        value.picture = Uint8Array.fromBase64(value.picture);
      } catch {
        return {};
      }
    }
    return REQUESTS["persons:tell"].arg.is(value) ? value : {};
  };

  function changed(): void {
    const persons = deps.persons();
    const list = persons.list();
    const rows = list.map(({ person, folder, current, removing }): PersonRow => {
      const phase = persons.get(person)?.router.latest("link:phase");
      const mark = removing ? "not-removed" : phase && MARKS[phase.is];
      const waiting = current || removing ? undefined : deps.waiting?.(person);
      return defined({
        person,
        ...stored(folder),
        current: current || undefined,
        mark,
        waiting: waiting || undefined,
      });
    });
    for (const { person } of list) persons.get(person)?.router.deliver("persons:changed", rows);
    deps.drawn?.(rows);
  }

  return {
    changed,
    label(person) {
      const entry = listed(person);
      return personLabel({ ...(entry && stored(entry.folder)), person });
    },
    tell(person, who) {
      const entry = listed(person);
      if (!entry || entry.removing) return;
      if (deps.persons().get(person)?.router.latest("link:phase")?.is !== "paired") return;
      // The link makes the folders (P1): nothing of a person is written before it has.
      if (disk.list(entry.folder).is !== "ok") return;
      const kept = JSON.stringify({ ...who, picture: who.picture?.toBase64() });
      disk.writeAtomic(file(entry.folder), utf8Encode(kept), {
        durable: false,
        excludeFromBackup: true,
      });
      changed();
    },
    phase(person, phase) {
      const entry = listed(person);
      // A pairing that ended, and a recovery, which may be another person's: no one is shown under the old name.
      if (entry && (phase.is === "unpaired" || phase.is === "recovering")) {
        // With the temporary a write the app was ended in leaves (`writeAtomic`).
        disk.remove(file(entry.folder));
        disk.remove(`${file(entry.folder)}.tmp`);
      }
      changed();
    },
  };
}
