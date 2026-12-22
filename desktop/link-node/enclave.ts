/**
 * The Secure Enclave on this Mac (`LinkHost.enclave`): the CryptoKit calls of the addon
 * (`desktop/native/`), its failures returned in the addon's own words.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Enclave, Enclaved } from "../../app/link/host.ts";
import type { KeyUse } from "../../src/platform-js/key-store.ts";
import type { Bytes } from "../../src/protocol/platform.ts";

/** What `desktop/native/bridge.mm` exports: Node-API calls over CryptoKit, blobs in and out as buffers. */
export interface Addon {
  available(): boolean;
  makeSigning(): Buffer;
  makeAgreement(): Buffer;
  publicKey(blob: Buffer, use: KeyUse): Buffer;
  /** r then s, 64 bytes. */
  sign(blob: Buffer, message: Bytes): Buffer;
  /** The x coordinate of the shared point; throws with the code `bad-peer` for a point off the curve. */
  agree(blob: Buffer, peer: Bytes): Buffer;
  excludeFromBackup(path: Buffer): void;
}

/** Where `desktop/native/build.sh` leaves the addon in a checkout. */
export const DEV_ADDON = join(import.meta.dirname, "..", "out", "native", "keystore.node");

/** Loads the addon at `file`; throws when there is none or it does not load. */
export function loadAddon(file: string = DEV_ADDON): Addon {
  return createRequire(import.meta.url)(file) as Addon;
}

/**
 * The addon's own words (`code` `fault`) are sentences made for this; any other error is worded by
 * its kind alone, since a message may hold anything.
 */
function faultOf(error: unknown) {
  const own = error as { code?: string; message?: string };
  const message =
    own.code === "fault" && own.message ? own.message : "the Secure Enclave key store failed";
  return { is: "fault" as const, message };
}

/** The addon takes a blob as a `Buffer`: the same memory. */
const buffer = (bytes: Bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The enclave through the addon `load` gives, loaded at the first call; a load that fails throws there. */
export function nodeEnclave(load: () => Addon = loadAddon): Enclave {
  let loaded: Addon | undefined;
  const addon = () => {
    loaded ??= load();
    return loaded;
  };
  /** The bytes of `body`, copied, and the addon's own buffer erased: it may hold a shared secret. */
  const bytes = (body: (addon: Addon) => Buffer): Enclaved => {
    const at = addon();
    let out: Buffer;
    try {
      out = body(at);
    } catch (error) {
      return faultOf(error);
    }
    const copy = new Uint8Array(out);
    out.fill(0);
    return { is: "ok", bytes: copy };
  };
  return {
    available: () => addon().available(),
    makeSigning: () => bytes((at) => at.makeSigning()),
    makeAgreement: () => bytes((at) => at.makeAgreement()),
    publicKey: (blob, use) => bytes((at) => at.publicKey(buffer(blob), use)),
    sign: (blob, message) => bytes((at) => at.sign(buffer(blob), message)),
    agree(blob, peer) {
      let badPeer = false;
      const agreed = bytes((at) => {
        try {
          return at.agree(buffer(blob), peer);
        } catch (error) {
          badPeer = (error as { code?: string }).code === "bad-peer";
          throw error;
        }
      });
      return badPeer ? { is: "bad-peer" } : agreed;
    },
    excludeFromBackup(path) {
      const at = addon();
      try {
        at.excludeFromBackup(Buffer.from(path));
      } catch (error) {
        return faultOf(error);
      }
      return { is: "ok" };
    },
  };
}
