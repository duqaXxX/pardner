/**
 * The link's process (P1 design 2.1), forked by the main process as a utility process. Its one
 * channel is `process.parentPort`, the wire of `../link-wire.ts`: `init` first and once, then a
 * `call` answered by one `result` or `fault`, `network-up` and `stop`. The main process posts its
 * calls right after `init`, so each waits here until the stores are open, in the order it came.
 */
import { isToLink, type ToLink, type ToMain } from "../link-wire.ts";
import { Hub } from "./hub.ts";
import { type Addon, loadAddon } from "./key-store.ts";
import { log } from "./log.ts";
import { openStores } from "./stores.ts";
import { createLink } from "./table.ts";

/** What the link needs of Electron's `process.parentPort`, the one thing of Electron it has. */
export interface ParentPort {
  on(event: "message", listener: (message: { data: unknown }) => void): unknown;
  postMessage(message: ToMain): void;
}

/** Serves one main process over `port`. Tests give their own `addon`. */
export function serveLink(port: ParentPort, addon: () => Addon = loadAddon): void {
  let receive: ((message: Exclude<ToLink, { is: "init" }>) => void) | undefined;

  function begin({ data, set, ownName }: Extract<ToLink, { is: "init" }>) {
    const hub = new Hub((message) => port.postMessage(message));
    hub.start();
    const { pairing, table } = createLink({
      data,
      set,
      ownName,
      hub,
      openStores: () => openStores(data, addon()),
    });
    // One chain of what waits for the stores: callbacks run in the order they were added, and no
    // call waits for the one before it to be answered.
    const ready = pairing.launch().then(() => port.postMessage({ is: "ready" }));

    async function answer({ id, channel, window, argument }: Extract<ToLink, { is: "call" }>) {
      const handle = table[channel] as (argument: unknown, window: number) => unknown;
      try {
        port.postMessage({ is: "result", id, value: await handle(argument, window) });
      } catch {
        log("call-failed");
        port.postMessage({ is: "fault", id, why: "failed" });
      }
    }

    return (message: Exclude<ToLink, { is: "init" }>) => {
      void ready.then(async () => {
        if (message.is === "call") await answer(message);
        else if (message.is === "network-up") pairing.networkUp();
        else {
          await pairing.stop();
          port.postMessage({ is: "stopped" });
        }
      });
    };
  }

  port.on("message", ({ data }) => {
    if (!isToLink(data)) return;
    if (data.is === "init") receive ??= begin(data);
    else receive?.(data);
  });
}

// Absent where a test imports this file: there is then no process to serve.
const { parentPort } = process as unknown as { parentPort?: ParentPort };
if (parentPort) serveLink(parentPort);
