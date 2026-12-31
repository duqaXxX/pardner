/**
 * A utility process that dials a relay as the link does (`src/relay-link/tls.ts`), by the name
 * `localhost`, and says how it went: for the check under the app's resolver rule.
 */
import { lookup } from "node:dns/promises";
import { dialRelay } from "../../../src/relay-link/tls.ts";

const { parentPort } = process as unknown as {
  parentPort: {
    once(event: "message", listener: (message: { data: unknown }) => void): void;
    postMessage(message: unknown): void;
  };
};

parentPort.once("message", async ({ data }) => {
  const { port } = data as { port: number };
  const { address } = await lookup("localhost");
  dialRelay({
    host: "localhost",
    port,
    opened: (binding) => parentPort.postMessage({ address, bound: binding.length }),
    received: () => {},
    closed: () => parentPort.postMessage({ address, closed: true }),
    failed: (error) => parentPort.postMessage({ address, failed: error.message }),
  });
});
