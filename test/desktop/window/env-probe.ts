/**
 * A utility process that says what it has: the names of its variables, and the length of a signature
 * the key store's addon makes there (null with no Secure Enclave). For the check of the link's process.
 */
import { loadAddon } from "../../../desktop/link-node/enclave.ts";

const { parentPort } = process as unknown as {
  parentPort: {
    once(event: "message", listener: () => void): void;
    postMessage(message: unknown): void;
  };
};

parentPort.once("message", () => {
  const addon = loadAddon();
  const signed = addon.available()
    ? addon.mldsaSign(addon.makeMldsa(), Buffer.alloc(1)).length
    : null;
  parentPort.postMessage({ variables: Object.keys(process.env).sort(), signed });
});
