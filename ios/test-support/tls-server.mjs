// A relay's TLS alone, for the Swift dial tests: TLS 1.3 with a certificate as the relay makes one
// at its start, on loopback. To each connection it sends the two exporters of its side first, then echoes.
// One line per event on standard output. It ends with its standard input, or after two minutes.
//
//   node tls-server.mjs <repository> [TLSv1.2]
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { createServer } from "node:tls";
import { pathToFileURL } from "node:url";

const root = resolve(process.argv[2] ?? ".");
const version = process.argv[3] ?? "TLSv1.3";
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { makeCertificate } = await load("src/relay/certificate.ts");
const { EXPORTER_LABEL, RELAY_EXPORTER_LABEL } = await load("src/protocol/labels.ts");

const LABELS = `exporterLabel: ${JSON.stringify(EXPORTER_LABEL)}, relayExporterLabel: ${JSON.stringify(RELAY_EXPORTER_LABEL)}`;

let count = 0;
const server = createServer(
  {
    ...makeCertificate(randomBytes(16)),
    minVersion: version,
    maxVersion: version,
  },
  (socket) => {
    const n = ++count;
    if (socket.isSessionReused()) console.log(`resumed ${n}`);
    console.log(`connection ${n}`);
    for (const label of [EXPORTER_LABEL, RELAY_EXPORTER_LABEL])
      socket.write(socket.exportKeyingMaterial(32, label, Buffer.alloc(0)));
    socket.on("data", (chunk) => {
      console.log(`data ${n} ${chunk.length}`);
      if (chunk.toString() === "end-me") return void socket.end();
      socket.write(chunk);
    });
    socket.on("error", () => {});
    socket.on("close", () => console.log(`close ${n}`));
  },
);
server.on("tlsClientError", () => console.log("refused"));
server.listen(0, "127.0.0.1", () =>
  console.log(`ready ${server.address().port} ${LABELS}`),
);
process.stdin.on("end", () => process.exit(0)).resume();
setTimeout(() => process.exit(1), 120_000);
