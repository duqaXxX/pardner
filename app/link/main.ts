/**
 * The link served over a host (P1 design 2.1; iPhone app design, M2): the Mac's utility process
 * (`desktop/link-node/`) and the phone's context call `serveLink` with their `LinkHost`. Its port is
 * the wire of `../link-wire.ts`: `init` first and once, then a `call` answered by one `result` or
 * `fault`, `network-up` and `stop`. The main half posts its calls right after `init`, so each waits
 * here until the stores are open, in the order it came.
 */
import type { Device } from "../host-interface.ts";
import { isToLink, type ToLink, type ToMain } from "../link-wire.ts";
import type { Codec, LinkHost } from "./host.ts";
import { Hub } from "./hub.ts";
import { openStores } from "./stores.ts";
import { createLink } from "./table.ts";

/** Serves one main half over `host`'s port; `codec` is the phone's, which its link writes `entry.json` with. */
export function serveLink(host: LinkHost, codec?: Codec, device: Device = "Mac"): void {
  let receive: ((message: Exclude<ToLink, { is: "init" }>) => void) | undefined;
  const post = (message: ToMain) => host.port.post(message);

  function begin({ data, set, ownName, version, pushFolder }: Extract<ToLink, { is: "init" }>) {
    const hub = new Hub(post);
    hub.start();
    const { pairing, table } = createLink({
      host,
      data,
      set,
      device,
      ownName,
      version,
      pushFolder,
      codec,
      hub,
      openStores: () => openStores(data, host),
    });
    // One chain of what waits for the stores: callbacks run in the order they were added, and no
    // call waits for the one before it to be answered.
    const ready = pairing.launch().then(() => post({ is: "ready" }));

    async function answer({ id, channel, window, argument }: Extract<ToLink, { is: "call" }>) {
      const handle = table[channel] as (argument: unknown, window: number) => unknown;
      try {
        post({ is: "result", id, value: await handle(argument, window) });
      } catch {
        host.log("call-failed");
        post({ is: "fault", id, why: "failed" });
      }
    }

    return (message: Exclude<ToLink, { is: "init" }>) => {
      void ready.then(async () => {
        if (message.is === "call") await answer(message);
        else if (message.is === "network-up") pairing.networkUp();
        else {
          await pairing.stop(message.erasing);
          post({ is: "stopped" });
        }
      });
    };
  }

  host.port.listen((data) => {
    if (!isToLink(data)) return;
    if (data.is === "init") receive ??= begin(data);
    else receive?.(data);
  });
}
