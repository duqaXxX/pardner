/**
 * Tells the main process the person's name and picture, which the persons' menu keeps (persons design, P7), at each change while
 * paired: the Mac's from each person's menu panel, the iPhone's from its one page. A pairing that ends forgets what was told: the
 * main process deletes what it kept. No React and no DOM.
 */
import type { ArgOf, HostApi } from "../../host-interface.ts";
import { sameValue } from "../../same-value.ts";
import { personIcon, personName } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";

/** Starts telling: `link` is what says when the pairing may have changed, and `paired` what it says now. */
export function tellPerson(
  host: Pick<HostApi, "tellPerson">,
  reading: Pick<ReadingStore, "snapshot" | "subscribe">,
  link: { subscribe(listener: () => void): unknown },
  paired: () => boolean,
): void {
  let told: (ArgOf<"persons:tell"> & { generation: number }) | undefined;
  const tell = () => {
    if (!paired()) {
      told = undefined;
      return;
    }
    const { generation, names } = reading.snapshot().reading;
    const name = personName(names);
    const picture = personIcon(names);
    // A reading read anew, as at a new connection, holds nothing until its names come: that is no change of the person's.
    if (name === undefined && picture === undefined && told?.generation !== generation) return;
    const same = told !== undefined && sameValue([told.name, told.picture], [name, picture]);
    told = { generation, name, picture };
    if (same) return;
    void host
      .tellPerson({ ...(name !== undefined && { name }), ...(picture && { picture }) })
      .catch(() => {});
  };
  reading.subscribe(tell);
  link.subscribe(tell);
}
