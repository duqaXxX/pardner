/**
 * The one dial to a relay, for the bot (`src/chat/relay/connection.ts`) and the app's link
 * (`app/link/connection.ts`): TLS 1.3, and the two exporters of the connection, the one that binds a
 * device's proof (crypto.md 10) and the one the relay's signature is over (keys design 6). What each
 * does with the socket's events, and what it logs, is its own.
 */
import { connect, type TLSSocket } from "node:tls";
import { EXPORTER_LABEL, exported, RELAY_EXPORTER_LABEL } from "../protocol/labels.ts";
import type { Bytes } from "../protocol/platform.ts";

export interface Dial {
  host: string;
  port: number;
  /** TLS is up; `binding` and `relayBinding` are this connection's exporters, the device's and the relay's. */
  opened(binding: Bytes, relayBinding: Bytes): void;
  received(bytes: Bytes): void;
  /** The connection's one end, whatever ended it. */
  closed(): void;
  /** No binding could be made, so no proof: nothing is sent, and `closed` follows. */
  failed(error: Error): void;
}

/** Dials and reports through `dial`; throws for an address no socket can be made of. */
export function dialRelay(dial: Dial): TLSSocket {
  const socket = connect({
    host: dial.host,
    port: dial.port,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
    // The relay's certificate is a throwaway of its start, and nothing of it is checked: the relay
    // proves itself in its `hello`, over this connection, before a byte of ours is sent (`Link`).
    rejectUnauthorized: false,
  });
  socket.setKeepAlive(true, 30_000);
  socket.on("error", () => socket.destroy());
  socket.on("close", () => dial.closed());
  socket.once("secureConnect", () => {
    try {
      dial.opened(exported(socket, EXPORTER_LABEL), exported(socket, RELAY_EXPORTER_LABEL));
    } catch (error) {
      // No binding, no proof: a drop.
      dial.failed(error as Error);
      socket.destroy();
    }
  });
  // A chunk is a string only after `socket.setEncoding()`, never called here.
  socket.on("data", (chunk) => dial.received(chunk as Buffer));
  return socket;
}
