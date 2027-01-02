/**
 * The link's folders under a person's data folder (P1 design 2.3): `keys/` and `pairing/`, held by
 * this process from here to `close`, `link/`, whose store each connection holds for itself, and `copy/`, the copy of the
 * conversation (local copy design 5), held by whoever opened it.
 */
import { openLinkStore } from "./connection.ts";
import { CopyStore } from "./copy-store.ts";
import type { LinkHost } from "./host.ts";
import { type KeyHost, SecureEnclaveKeyStore } from "./key-store.ts";
import { type LinkIdentity, LinkStore } from "./link-store.ts";
import { PairingStore } from "./pairing-store.ts";
import { COPY_FOLDER, join, KEYS_FOLDER, LINK_FOLDER, PAIRING_FOLDER } from "./path.ts";
import { excluding } from "./store-disk.ts";

export interface Stores {
  /** Whether this Mac has a Secure Enclave: without one no key can be made. */
  readonly available: boolean;
  readonly keys: SecureEnclaveKeyStore;
  readonly pairing: PairingStore;
  /** The link's store for `identity`, to hand to a connection, which closes it. */
  openLink(identity: LinkIdentity): LinkStore;
  /** Removes the link's files and the copy's, once no connection holds them. */
  eraseLink(): void;
  /** The copy's store, which whoever takes it closes. */
  openCopy(): CopyStore;
  /** Removes the copy's files, its key first, once no one holds them. */
  eraseCopy(): void;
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
  const copy = join(data, COPY_FOLDER);
  const eraseCopy = () => CopyStore.erase(host, copy, exclude);
  return {
    available,
    keys,
    pairing,
    openLink: (identity) => openLinkStore(host, link, identity, exclude),
    eraseLink: () => {
      eraseCopy();
      LinkStore.erase(host, link, exclude);
    },
    openCopy: () => new CopyStore(host, copy, exclude),
    eraseCopy,
    close: () => {
      pairing.close();
      keys.close();
    },
  };
}
