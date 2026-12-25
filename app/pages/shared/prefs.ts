/** How a page hears the settings of this Mac (#699). No DOM, so that a store checked without one can take it. */
import type { HostApi, Prefs } from "../../host-interface.ts";

/**
 * Tells `heard` of the settings, now and at each change. It listens, then asks, so that the answer and the events keep the order the
 * main process sends them in. A refused ask is dropped; what `heard` throws is not.
 */
export function hearPrefs(
  host: Pick<HostApi, "onPrefs" | "prefs">,
  heard: (prefs: Prefs) => void,
): void {
  host.onPrefs(heard);
  void host.prefs().then(heard, () => {});
}
