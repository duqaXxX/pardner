/**
 * A paired folder for a test, with no relay and no entry: new keys for `person` at `relay` and the files an entry writes. Returns
 * the bot's device and its proof of possession, by which a scripted app adds it to the person's log. The files are written in an entry's order: keys, the
 * store's reset, the pairing file. `between` runs after the keys, to stand where a crash would.
 */
import { mkdirSync } from "node:fs";
import {
  botPlatform,
  makeBotKeys,
  removePairing,
  resetPairedStore,
  SIGN,
  writePairingFile,
} from "../../../src/chat/relay/pairing.ts";
import { identityOf } from "../../../src/chat/relay/store.ts";
import type { NodePlatform } from "../../../src/platform-node/platform.ts";
import { type DeviceKeys, encodeDevicePossession } from "../../../src/protocol/device-log.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";

export async function pair(
  directory: string,
  person: Bytes,
  relay: Bytes,
  hooks: {
    between?: () => void | Promise<void>;
    warn?: (line: string) => void;
  } = {},
): Promise<{ device: DeviceKeys; proof: Bytes }> {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let platform: NodePlatform | undefined;
  try {
    removePairing(directory);
    platform = botPlatform(directory);
    const device = makeBotKeys(platform);
    const proof = platform.sign(SIGN, encodeDevicePossession(person, device));
    if (!proof.ok) throw new Error("the platform did not sign");
    await hooks.between?.();
    resetPairedStore(directory, identityOf(platform, device, relay), hooks.warn);
    writePairingFile(directory, { person, relay, device });
    return { device, proof: proof.value };
  } finally {
    platform?.erase();
  }
}
