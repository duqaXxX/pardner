/**
 * The link's folders under the app's data folder (P1 design 2.3): `keys/` and `pairing/`, held by
 * this process from here to `close`, and `link/`, whose store each connection holds for itself.
 */
import { join } from "node:path";
import { openLinkStore } from "./connection.ts";
import { type Addon, SecureEnclaveKeyStore } from "./key-store.ts";
import { type LinkIdentity, LinkStore } from "./link-store.ts";
import { PairingStore } from "./pairing-store.ts";

export interface Stores {
  /** Whether this Mac has a Secure Enclave: without one no key can be made. */
  readonly available: boolean;
  readonly keys: SecureEnclaveKeyStore;
  readonly pairing: PairingStore;
  /** The link's store for `identity`, to hand to a connection, which closes it. */
  openLink(identity: LinkIdentity): LinkStore;
  /** Removes the link's files, once no connection holds them. */
  eraseLink(): void;
  /** Gives the two locks back. */
  close(): void;
}

/**
 * Opens the stores under `data`. Throws what a store throws (`StoreBusy` at once when another
 * process holds one, with no retry: design, case C2), and then holds nothing.
 */
export function openStores(data: string, addon: Addon): Stores {
  const exclude = (path: string) => addon.excludeFromBackup(Buffer.from(path));
  const available = addon.available();
  const keys = new SecureEnclaveKeyStore(join(data, "keys"), addon);
  let pairing: PairingStore;
  try {
    pairing = new PairingStore(join(data, "pairing"), exclude);
  } catch (error) {
    keys.close();
    throw error;
  }
  const link = join(data, "link");
  return {
    available,
    keys,
    pairing,
    openLink: (identity) => openLinkStore(link, identity, exclude),
    eraseLink: () => LinkStore.erase(link, exclude),
    close: () => {
      pairing.close();
      keys.close();
    },
  };
}
