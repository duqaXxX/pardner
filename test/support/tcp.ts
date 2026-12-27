/** Stand-ins for a peer on the loopback that gives no answer. */
import { type AddressInfo, createServer, type Socket } from "node:net";

/** A server that takes connections and never says a word, and the ones it took. */
export async function muteServer() {
  const taken: Socket[] = [];
  const server = createServer((socket) => {
    // Read and thrown away, so that the end of the connection is seen.
    socket.on("error", () => {}).resume();
    taken.push(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    taken,
    close: () => {
      for (const socket of taken) socket.destroy();
      server.close();
    },
  };
}

/** A port nothing listens on. */
export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
