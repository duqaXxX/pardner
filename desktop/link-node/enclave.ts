/**
 * The Secure Enclave on this Mac (`LinkHost.enclave`): the CryptoKit calls of the addon
 * (`desktop/native/`), its failures returned in the addon's own words.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Enclave, Enclaved } from "../../app/link/host.ts";
import { moved } from "../../src/platform-node/primitives.ts";
import type { Bytes } from "../../src/protocol/platform.ts";

/** What `desktop/native/bridge.mm` exports: Node-API calls over CryptoKit, blobs in and out as buffers. */
export interface Addon {
  available(): boolean;
  makeAgreement(): Buffer;
  /** The blob of a new ML-DSA-65 key. */
  makeMldsa(): Buffer;
  /** The blob of a new ML-KEM-768 key. */
  makeMlkem(): Buffer;
  /** 1,952 bytes. */
  mldsaPublic(blob: Buffer): Buffer;
  /** 1,184 bytes. */
  mlkemPublic(blob: Buffer): Buffer;
  /** 3,309 bytes, with an empty context. */
  mldsaSign(blob: Buffer, message: Bytes): Buffer;
  /** The 32-byte shared secret. */
  mlkemDecapsulate(blob: Buffer, ciphertext: Bytes): Buffer;
  /** SHA3-256, which Electron's Node has not: 32 bytes. */
  sha3_256(data: Bytes): Buffer;
  /** The 65-byte public key of an agreement key. */
  publicKey(blob: Buffer): Buffer;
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
  /** The bytes of `body`, moved out of the addon's buffer. */
  const bytes = (body: (addon: Addon) => Buffer): Enclaved => {
    const at = addon();
    let out: Buffer;
    try {
      out = body(at);
    } catch (error) {
      return faultOf(error);
    }
    return { is: "ok", bytes: moved(out) };
  };
  return {
    available: () => addon().available(),
    makeAgreement: () => bytes((at) => at.makeAgreement()),
    makeMldsa: () => bytes((at) => at.makeMldsa()),
    makeMlkem: () => bytes((at) => at.makeMlkem()),
    mldsaPublic: (blob) => bytes((at) => at.mldsaPublic(buffer(blob))),
    mlkemPublic: (blob) => bytes((at) => at.mlkemPublic(buffer(blob))),
    mldsaSign: (blob, message) => bytes((at) => at.mldsaSign(buffer(blob), message)),
    mlkemDecapsulate: (blob, ciphertext) =>
      bytes((at) => at.mlkemDecapsulate(buffer(blob), ciphertext)),
    publicKey: (blob) => bytes((at) => at.publicKey(buffer(blob))),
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
