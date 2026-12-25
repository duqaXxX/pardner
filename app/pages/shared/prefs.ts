/** How a page hears and writes the settings of this Mac (#699). No DOM, so that a store checked without one can take it. */
import { serial } from "../../../src/serial.ts";
import type { HostApi, Prefs } from "../../host-interface.ts";

/**
 * Tells `heard` of the settings, now and at each change. It listens, then asks, so that the answer and the events keep the order the
 * main process sends them in. A refused ask goes to `refused`, or is dropped; what `heard` throws is not.
 */
export function hearPrefs(
  host: Pick<HostApi, "onPrefs" | "prefs">,
  heard: (prefs: Prefs) => void,
  refused: () => void = () => {},
): void {
  host.onPrefs(heard);
  void host.prefs().then(heard, refused);
}

/**
 * Writes a store's changes of the settings one at a time, in the order made. While `writing()`, what the store hears of them is older
 * than its own, or their echo. A refused write is dropped: the page keeps its own choice until a settings event that carries the value
 * puts the stored one back.
 */
export function prefsWriter(host: Pick<HostApi, "setPrefs">) {
  let pending = 0;
  const inOrder = serial();
  return {
    write(change: Parameters<HostApi["setPrefs"]>[0]): void {
      pending += 1;
      inOrder(async () => {
        try {
          await host.setPrefs(change);
        } finally {
          pending -= 1; // before the next write starts
        }
      }).catch(() => {});
    },
    writing: (): boolean => pending > 0,
  };
}
