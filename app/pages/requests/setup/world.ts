/**
 * What a set-up window reads: a page's reading and link. The form window holds neither, so its entry starts to hear the link before the
 * first render: the device list, the light and the present bots are told once, when the page has loaded. A phone's page imports the same
 * forms and gives them its own. The reading, which holds the channels' text, is made for a set-up alone.
 */
import { useContext } from "react";
import { FormScreen } from "../../form/frame.ts";
import { host } from "../../form/host.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { type ReadingStore, startReading } from "../../shared/reading/store.ts";
import { followThreadLink, held, type ThreadLink } from "../../shell/state.ts";
import { FIRST_LIGHT } from "../../sidebar/model/light.ts";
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
    subscribe(listener) {
      const offs = [reading.subscribe(listener), link.subscribe(listener)];
      return () => {
        for (const off of offs) off();
      };
    },
  };
}

let heard: ReturnType<typeof held<ThreadLink>> | undefined;

/** The window's link, heard from the first call on. */
export function followWorld() {
  if (!heard) {
    heard = held<ThreadLink>({ light: FIRST_LIGHT });
    followThreadLink(host, heard.put);
  }
  return heard;
}

/** The window's own reading, with the messages, and the link asked to say again what it told before this window was there. */
export function openWorld(): SetupDoor["world"] {
  const link = followWorld();
  const reading = startReading(
    {
      onReading: host.onReading,
      // The list may have come before the form was drawn.
      onDevices: (listener) => {
        const { devices } = link.get();
        if (devices) listener(devices);
        return host.onDevices(listener);
      },
      page: host.page,
      floor: host.floor,
      drop: host.drop,
    },
    { messages: true, pages: false },
  );
  // A link that cannot answer leaves the window with what the link says from now on.
  void host.sync().catch(() => {});
  return worldOver(reading, link);
}

/** What opens a form's reading: the screen's, else the window's own. */
export const useOpenWorld = () => useContext(FormScreen)?.openWorld ?? openWorld;
