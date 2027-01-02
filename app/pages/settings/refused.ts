/** Which pane says a name or a setting the relay refused for good (messages design 10). */
import type { HostApi } from "../../host-interface.ts";
import { refusedItems } from "../shared/refused.ts";
import { type ActQueue, actQueue } from "../sidebar/model/acts.ts";

type Hears = Pick<HostApi, "onChannels" | "acknowledgeUndelivered">;

/**
 * Tells `say` each name or setting of `row` that the relay refused for good, on the pane that wrote it, and takes it off the link.
 * `mine` leaves to another window what it wrote.
 */
export function hearRefused(
  host: Hears,
  row: "person" | "device" | "sidebar",
  say: (sentence: string, name: string) => void,
  mine: (name: string) => boolean = () => true,
): void {
  host.onChannels(({ undelivered }) => {
    for (const { channel, name, sentence } of refusedItems(undelivered, [row])) {
      if (!mine(name)) continue;
      say(sentence, name);
      void host.acknowledgeUndelivered({ channel, names: [name] }).catch(() => {});
    }
  });
}

/** A pane's queue of acts on the arrangement, whose own refusals go to its line. */
export function paneActs(host: Hears & Pick<HostApi, "arrange">, current: () => boolean): ActQueue {
  // The names of the items this queue wrote: the main window writes the same row, and says its own.
  const wrote = new Set<string>();
  const queue = actQueue({
    arrange: async (argument) => {
      const sent = await host.arrange(argument);
      if (sent.is === "queued") wrote.add(sent.name);
      return sent;
    },
    current,
  });
  hearRefused(host, "sidebar", queue.show, (name) => wrote.has(name));
  return queue;
}
