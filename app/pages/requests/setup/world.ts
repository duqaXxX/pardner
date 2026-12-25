/**
 * What a set-up reads of the page it is drawn in: a view over that page's reading and link, which the form window makes for itself
 * (`form/world.ts`) and the phone's page from its own stores.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { joined } from "../../shared/store.ts";
import type { ThreadLink } from "../../shell/state.ts";
import type { SetupWorld } from "./model.ts";
import type { SetupDoor } from "./run.ts";

/** The world over `reading` and `link`: one snapshot until either changes. */
export function worldOver(
  reading: Pick<ReadingStore, "snapshot" | "subscribe">,
  link: { get(): ThreadLink; subscribe(listener: () => void): () => void },
): SetupDoor["world"] {
  let seen: { reading: SetupWorld["reading"]; link: ThreadLink; world: SetupWorld } | undefined;
  return {
    get() {
      const now = { reading: reading.snapshot().reading, link: link.get() };
      if (seen?.reading !== now.reading || seen.link !== now.link) {
        const { devices, channels, light, present } = now.link;
        const faulted = (channels?.faulted ?? []) as readonly Hex[];
        seen = {
          ...now,
          world: { reading: now.reading, devices, faulted, presence: { light, present } },
        };
      }
      return seen.world;
    },
    subscribe: joined(reading, link),
  };
}
