/**
 * Preloaded into each process of `test:electron-node` (`desktop/build/test-electron-node.ts`): Electron's Node has no
 * SHA3-256, so the Node platform takes CryptoKit's through the addon there, as the app's link composes it
 * (`desktop/link-node/host.ts`, keys design 6).
 */
import { createHash } from "node:crypto";
import { moved, nodePrimitives } from "../../src/platform-node/primitives.ts";
import { builtAddon } from "./enclave-addon.ts";

try {
  createHash("sha3-256");
} catch {
  const addon = builtAddon();
  if (addon) nodePrimitives.sha3_256 = (data) => moved(addon.sha3_256(data));
}
