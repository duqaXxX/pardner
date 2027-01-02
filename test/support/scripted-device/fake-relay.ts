/** A TLS server that says what a test scripts, proving a relay key of its own: for what a real relay never does. */
import { createServer, type TLSSocket } from "node:tls";
import { encodeFrame, type Frame } from "../../../src/protocol/frames.ts";
import { RELAY_EXPORTER_LABEL } from "../../../src/protocol/labels.ts";
import type { Bytes, Platform } from "../../../src/protocol/platform.ts";
import { makeCertificate } from "../../../src/relay/certificate.ts";
import { relayKeys } from "../../../src/relay/directory.ts";

/** `onData` runs for each chunk the device sends, with the chunk; `send` writes frames as a proven relay does. `hello: false` opens with `served`. */
export async function fakeRelay(
  platform: Platform,
  onData: (reply: (...frames: (Frame | Bytes)[]) => void, count: number, data: Bytes) => void,
  opts: { hello?: boolean } = {},
) {
  const keys = relayKeys(platform.random(32));
  const tls = makeCertificate(platform.random(16));
  const sockets = new Set<TLSSocket>();
  const server = createServer({ ...tls, minVersion: "TLSv1.3" }, (socket: TLSSocket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    const relayNonce = platform.random(32);
    const binding = () =>
      Uint8Array.from(socket.exportKeyingMaterial(32, RELAY_EXPORTER_LABEL, Buffer.alloc(0)));
    const hello: Frame =
      opts.hello === false
        ? { type: "served", incarnation: new Uint8Array(16) }
        : { type: "hello", relayNonce, ...keys.proof(relayNonce, binding()) };
    socket.write(encodeFrame(hello, hello.type === "served"));
    let count = 0;
    socket.on("data", (data: Buffer) =>
      onData(
        (...frames) => {
          for (const f of frames) socket.write(f instanceof Uint8Array ? f : encodeFrame(f, true));
        },
        ++count,
        data,
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  /** A `head` frame at `n` with `chain`, marked as the relay marks it. */
  const head = (n: number, chain: Bytes): Frame => ({
    type: "head",
    n,
    chain,
    mark: keys.mark({ relay: keys.id, n, chain }),
  });
  return {
    port,
    key: keys.id,
    head,
    /** Ends every connection held, after what was written to it: the server goes on listening. */
    drop: () => {
      for (const socket of sockets) socket.end();
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
