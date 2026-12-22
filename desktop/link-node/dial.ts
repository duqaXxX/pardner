/**
 * The link's connection to a relay on this Mac (`LinkHost.dial`): the dial the bot uses too
 * (`src/relay-link/tls.ts`), which exports the binding under its own `EXPORTER_LABEL`, the constant
 * the options' `exporterLabel` holds.
 */
import type { DialEvents, Dialed, DialOptions } from "../../app/link/host.ts";
import { dialRelay } from "../../src/relay-link/tls.ts";

/** Dials the relay over Node's TLS; a dial Node refuses to start is `failed`. */
export function nodeDial({ host, port, pin }: DialOptions, events: DialEvents): Dialed {
  let open = true;
  try {
    const socket = dialRelay({
      host,
      port,
      // Compared once TLS is up: the caller may have written over its own by then.
      pin: new Uint8Array(pin),
      opened: (binding) => events.opened(binding),
      // A chunk is a slice of a pool Node reads into: the link gets its own memory.
      received: (bytes) => events.received(new Uint8Array(bytes)),
      closed: () => {
        open = false;
        events.closed();
      },
      unpinned: (read) => events.unpinned(read),
      failed: () => events.failed(),
    });
    return {
      is: "socket",
      socket: {
        send(bytes, written) {
          // Node keeps what it has not sent yet: a copy. No `written` on a failed or closed socket.
          socket.write(new Uint8Array(bytes), (error) => {
            if (!error && open) written?.();
          });
        },
        close() {
          open = false;
          socket.destroy();
        },
      },
    };
  } catch {
    return { is: "failed" };
  }
}
