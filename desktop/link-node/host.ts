/**
 * The machine under the link on this Mac: every member of `LinkHost` but the port, which is the
 * entry's (`main.ts`).
 */
import { getSystemErrorMap } from "node:util";
import type { LinkHost } from "../../app/link/host.ts";
import { moved, nodePrimitives } from "../../src/platform-node/primitives.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { nodeDial } from "./dial.ts";
import { nodeDisk } from "./disk.ts";
import { type Addon, loadAddon, nodeEnclave } from "./enclave.ts";
import { writeLog } from "./log.ts";
import { watchNetwork } from "./network.ts";
import { nodeTime } from "./time.ts";

/** `addon` gives the enclave's addon, the same one each time since Node loads it once: every SHA3-256 asks for it, the enclave at its first call alone. Tests pass their own. */
export function nodeServices(addon: () => Addon = loadAddon): Omit<LinkHost, "port"> {
  return {
    // Electron's Node has no SHA-3: that one primitive is the addon's, CryptoKit's.
    crypto: { ...nodePrimitives, sha3_256: (data: Bytes) => moved(addon().sha3_256(data)) },
    enclave: nodeEnclave(addon),
    disk: nodeDisk(),
    dial: nodeDial,
    ...nodeTime,
    onNetworkUp: watchNetwork,
    log: writeLog,
    errnoText: (errno) => getSystemErrorMap().get(errno)?.[1],
  };
}
