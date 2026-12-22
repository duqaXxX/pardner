/** The Mac's clock and timer, as `LinkHost` and `MainHost` ask them: the link's and the main process's. */
import type { LinkHost } from "../../app/link/host.ts";

export const nodeTime: Pick<LinkHost, "monotonic" | "timer"> = {
  // libuv's clock counts the time asleep.
  monotonic: () => performance.now(),
  timer(ms, fire) {
    const timer = setTimeout(fire, ms);
    return () => clearTimeout(timer);
  },
};
