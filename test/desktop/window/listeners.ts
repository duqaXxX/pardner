/** Listeners on every interface, standing for a host outside the machine: what they receive left it. */
import dgram from "node:dgram";
import net from "node:net";
import { networkInterfaces } from "node:os";

export interface Listeners {
  udpPort: number;
  tcpPort: number;
  /** An address of this machine that is not the loopback's, or the loopback when there is none. */
  lan: string;
  received: { udpPackets: number; tcpConnections: number; bytes: number };
  close(): Promise<void>;
}

export async function listen(): Promise<Listeners> {
  const received = { udpPackets: 0, tcpConnections: 0, bytes: 0 };
  const udp = dgram.createSocket("udp4");
  udp.on("message", (message) => {
    received.udpPackets++;
    received.bytes += message.length;
  });
  const sockets = new Set<net.Socket>();
  const tcp = net.createServer((socket) => {
    received.tcpConnections++;
    sockets.add(socket);
    socket.on("data", (data) => {
      received.bytes += data.length;
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => udp.bind(0, "0.0.0.0", resolve));
  await new Promise<void>((resolve) => tcp.listen(0, "0.0.0.0", resolve));
  const lan =
    Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
  return {
    udpPort: udp.address().port,
    tcpPort: (tcp.address() as net.AddressInfo).port,
    lan,
    received,
    close: () =>
      new Promise((resolve) => {
        udp.close();
        for (const socket of sockets) socket.destroy();
        tcp.close(() => resolve());
      }),
  };
}
