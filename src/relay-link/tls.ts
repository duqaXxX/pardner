/**
 * The one dial to a relay, for the bot (`src/chat/relay/connection.ts`) and the app's link
 * (`desktop/link/connection.ts`): TLS 1.3 with the relay's key pinned from the pairing, and the
 * exporter that binds a proof to its connection (crypto.md 10). What each does with the socket's
 * events, and what it logs, is its own.
 */
import { X509Certificate } from "node:crypto";
import { connect, type TLSSocket } from "node:tls";
import { EXPORTER_LABEL } from "../protocol/labels.ts";
import type { Bytes } from "../protocol/platform.ts";

const SPKI = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

export interface Dial {
  host: string;
  port: number;
  /** The relay's key as pinned at pairing: the 65-byte uncompressed point. */
  pin: Bytes;
  /** TLS is up and the relay's key is the pinned one; `binding` is this connection's exporter. */
  opened(binding: Bytes): void;
  received(bytes: Bytes): void;
  /** The connection's one end, whatever ended it. */
  closed(): void;
  /**
   * The certificate's key is not the pin, and nothing is sent: `closed` follows. `read` says a
   * certificate was read and its key differs, so a relay did answer, with another key.
   */
  unpinned(read: boolean): void;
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
    // The relay's certificate is self-signed and made anew at each start, so no chain can verify
    // it: the relay's key is compared with the one pinned at pairing (`pinned`) before a byte of
    // our own is sent.
    rejectUnauthorized: false,
  });
  socket.setKeepAlive(true, 30_000);
  socket.on("error", () => socket.destroy());
  socket.on("close", () => dial.closed());
  socket.once("secureConnect", () => {
    try {
      const held = pinned(socket, dial.pin);
      if (held !== true) {
        dial.unpinned(held === false);
        return void socket.destroy();
      }
      dial.opened(
        Uint8Array.from(socket.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0))),
      );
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

/** Whether the certificate's key is the pin, the key's DER against it, whatever kind of key it is; `undefined` when no certificate reads. */
function pinned(socket: TLSSocket, pin: Bytes): boolean | undefined {
  try {
    const der = new X509Certificate(socket.getPeerCertificate().raw).publicKey.export({
      type: "spki",
      format: "der",
    });
    return Buffer.concat([SPKI, pin]).equals(der);
  } catch {
    return undefined;
  }
}
