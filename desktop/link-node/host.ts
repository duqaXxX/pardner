/**
 * The machine under the link on this Mac: every member of `LinkHost` but the port, which is the
 * entry's (`main.ts`).
 */
import { getSystemErrorMap } from "node:util";
import type { LinkHost } from "../../app/link/host.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { nodeDial } from "./dial.ts";
import { nodeDisk } from "./disk.ts";
import { type Addon, loadAddon, nodeEnclave } from "./enclave.ts";
import { writeLog } from "./log.ts";
import { watchNetwork } from "./network.ts";
import { nodeTime } from "./time.ts";

/** `addon` gives the enclave's addon at the first use; tests pass their own. */
export function nodeServices(addon: () => Addon = loadAddon): Omit<LinkHost, "port"> {
  return {
    crypto: nodePrimitives,
    enclave: nodeEnclave(addon),
    disk: nodeDisk(),
    dial: nodeDial,
    ...nodeTime,
    onNetworkUp: watchNetwork,
    log: writeLog,
    errnoText: (errno) => getSystemErrorMap().get(errno)?.[1],
  };
}
