/**
 * What a page reads of the persons' rows the main process tells (persons design, P7): the store, the words of a row's mark, what
 * its menu offers and what a press on a row does. No React and no DOM.
 */
import { type Device, type HostApi, type PersonRow, staying } from "../../host-interface.ts";
import { sameValue } from "../../same-value.ts";
import { heldValue } from "../shared/store.ts";

/** What a row says under the name, on `device`. */
export const markWords = (mark: NonNullable<PersonRow["mark"]>, device: Device): string =>
  ({
    "not-set-up": "Not set up",
    removed: `This ${device} was removed`,
    "keys-missing": "Keys missing",
    fault: "Something went wrong",
    "not-removed": "Not removed",
  })[mark];

/** What waits for the persons not in use, together. */
export const waitingForOthers = (rows: readonly PersonRow[]): number =>
  rows.reduce((sum, row) => sum + (row.waiting ?? 0), 0);

/** Whether there is a person to switch to. */
export const hasOther = (rows: readonly PersonRow[]): boolean =>
  rows.some((row) => !row.current && staying(row));

/** The person in use while there is another to switch to, whom a pairing screen's way back shows; undefined with none. */
export const wayBack = (rows: readonly PersonRow[]): PersonRow | undefined =>
  hasOther(rows) ? rows.find((row) => row.current) : undefined;

/** A press on a person's row: nothing for one being removed; else `close`, and a switch where they are not the one in use. */
export function pressPerson(
  row: PersonRow,
  host: Pick<HostApi, "switchPerson">,
  close: () => void,
): void {
  if (!staying(row)) return;
  close();
  if (!row.current) void host.switchPerson({ person: row.person }).catch(() => {});
}

/** Whether `row` may be asked to be removed: with two persons or more (P8), and again one whose removal did not end. */
export const removable = (row: PersonRow, rows: readonly PersonRow[]): boolean =>
  !staying(row) || rows.filter(staying).length >= 2;

/** `next`, each row and each picture that did not change being the one `held`: a picture that stays is not decoded anew. */
const kept = (held: readonly PersonRow[], next: PersonRow[]): PersonRow[] =>
  next.map((row) => {
    const old = held.find((one) => one.person === row.person);
    if (!old?.picture || !row.picture || !sameValue(old.picture, row.picture))
      return old && sameValue(old, row) ? old : row;
    return sameValue(old, row) ? old : { ...row, picture: old.picture };
  });

/** The rows as last told, none before. Start it before the first draw: a component's listener would miss what a load tells. */
export function startPersons(host: Pick<HostApi, "onPersons">) {
  const rows = heldValue<readonly PersonRow[]>([]);
  host.onPersons((next) => rows.put(kept(rows.get(), next)));
  return { get: rows.get, subscribe: rows.subscribe };
}

export type Persons = ReturnType<typeof startPersons>;
