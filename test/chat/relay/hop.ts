import { createServer, type Socket, connect as tcp } from "node:net";

/** A TCP hop between the bot and the relay, so that a test can cut a connection after the bytes it chooses. */
export async function hop(port: () => number) {
  const state = { connections: 0, last: 0, cutAt: undefined as number | undefined, cut: 0 };
  const open = new Set<Socket>();
  let down = false;
  const server = createServer((client) => {
    if (down) {
      client.destroy();
      return;
    }
    open.add(client);
    client.on("close", () => open.delete(client));
    state.connections += 1;
    state.last = 0;
    const up = tcp(port(), "127.0.0.1");
    for (const s of [client, up]) s.on("error", () => {});
    client.on("data", (d) => up.write(d));
    client.on("close", () => up.destroy());
    up.on("close", () => client.destroy());
    up.on("data", (received) => {
      const d = received as Buffer;
      const before = state.last;
      state.last += d.length;
      if (state.cutAt !== undefined && state.last > state.cutAt) {
        // The bytes up to the cut go through, so that whole records of the stream arrive before it ends.
        client.write(d.subarray(0, state.cutAt - before));
        state.cutAt = undefined;
        state.cut += 1;
        setImmediate(() => {
          client.destroy();
          up.destroy();
        });
      } else client.write(d);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return {
    state,
    port: (server.address() as { port: number }).port,
    close: () => server.close(),
    /** While `true`, the connections in flight are ended, and so is each new one. */
    cut(on: boolean) {
      down = on;
      if (on) for (const client of open) client.destroy();
    },
  };
}
