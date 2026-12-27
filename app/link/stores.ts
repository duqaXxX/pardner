/**
 * The link's folders under a person's data folder (P1 design 2.3): `keys/` and `pairing/`, held by
 * this process from here to `close`, and `link/`, whose store each connection holds for itself.
 */
import { openLinkStore } from "./connection.ts";
import type { LinkHost } from "./host.ts";
import { type KeyHost, SecureEnclaveKeyStore } from "./key-store.ts";
import { type LinkIdentity, LinkStore } from "./link-store.ts";
import { PairingStore } from "./pairing-store.ts";
import { join, KEYS_FOLDER, LINK_FOLDER, PAIRING_FOLDER } from "./path.ts";
import { excluding } from "./store-disk.ts";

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
export function openStores(data: string, host: KeyHost & Pick<LinkHost, "log">): Stores {
  const exclude = excluding(host.enclave);
  const available = host.enclave.available();
  const keys = new SecureEnclaveKeyStore(host, join(data, KEYS_FOLDER));
  let pairing: PairingStore;
  try {
    pairing = new PairingStore(host, join(data, PAIRING_FOLDER), exclude);
  } catch (error) {
    keys.close();
    throw error;
  }
  const link = join(data, LINK_FOLDER);
  return {
    available,
    keys,
    pairing,
    openLink: (identity) => openLinkStore(host, link, identity, exclude),
    eraseLink: () => LinkStore.erase(host, link, exclude),
    close: () => {
      pairing.close();
      keys.close();
    },
  };
}
