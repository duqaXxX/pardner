/**
 * What a set-up in a form window reads: a page's reading and link. The form window holds neither, so its entry starts to hear the link
 * before the first render: the device list, the light and the present bots are told once, when the page has loaded. A phone's page gives
 * the same forms its own. The reading, which holds the channels' text, is made for a set-up alone.
 */
import type { SetupDoor } from "../requests/setup/run.ts";
import { worldOver } from "../requests/setup/world.ts";
import { startReading } from "../shared/reading/store.ts";
import { held } from "../shared/store.ts";
import { followThreadLink, type ThreadLink } from "../shell/state.ts";
import { FIRST_LIGHT } from "../sidebar/model/light.ts";
import { host } from "./host.ts";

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
    },
    { messages: true },
  );
  // A link that cannot answer leaves the window with what the link says from now on.
  void host.sync().catch(() => {});
  return worldOver(reading, link);
}
