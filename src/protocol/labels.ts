import type { Bytes } from "./platform.ts";

const PREFIX = "blind-relay/1 ";

/** Every label of design section 5, of the keys design's derivation (its section 3) and of the entry design, by its use: the text after the protocol and version. */
const TEXT = {
  "device-id": "hashed: a device's id, with its public keys",
  "recovery-id": "hashed: a recovery key's id, with its public keys",
  "relay-id": "hashed: the relay key's id, with its key",
  "relay-chain": "hashed: one link of the relay's running hash",
  "device-entry": "signed: a device-log entry",
  "device-possession": "signed: a new device's proof of possession, by that device",
  "member-entry": "signed: a member-log entry",
  "epoch-entry": "signed: an epoch-log entry",
  message: "signed: a message",
  "proof-active": "signed: the proof of an active device",
  "proof-recovery": "signed, twice: the recovery proof",
  "proof-upload": "signed: the proof of an upload",
  "relay-head": "marked by the relay: a head",
  "relay-proof": "signed by the relay key: a connection's opening",
  "relay-mark": "HKDF info: the secret of the relay's marks",
  "epoch-seal": "HPKE info: an epoch key sealed to a recipient",
  "reading-seal": "HPKE info: a person's reading secret sealed to a device or to the recovery key",
  "reading-block": "HKDF info: the key of the block of a person's earlier reading secrets",
  "reading-probe": "HPKE info: the seal an app makes to its own key before it writes a renew",
  "store-seal": "HPKE info: an epoch key sealed to the device's own key",
  commit: "HKDF info: the commitment to an epoch key",
  sender: "HKDF info: a sender key",
  file: "AES-GCM additional data of a blob",
  "cut-name": "hashed: the name of a bot's cut notice",
  "unread-name": "hashed: the name of a bot's not-read notice",
  "answer-name": "hashed: the name of a bot's answer, from its prompt",
  "field-name": "hashed: the name a field message of a thread names, from its root and its slot",
  deletion: "signed: a deletion",
  "personal-space": "hashed: the nonce of the entry 0 of a person's space",
  "kept-header":
    "hashed: a message header's sender, name, re and thread, kept by a device beside the id it read",
  push: "authenticated: the head of a push's envelope",
  "push-seal": "HKDF info: the key of one notification, from a phone's note key",
  "note-keys": "HPKE info: a phone's note keys sealed to its own enclave key",
  "mlkem-seed": "HKDF info: the ML-KEM seed of a key derived from one secret",
  "p256-seed": "HKDF info: the input of the P-256 pair of a key derived from one secret",
  "mldsa-seed": "HKDF info: the ML-DSA seed of a key derived from one secret",
  "entry-text": "hashed: an entry's text, for its checksum, its box and its code",
  "entry-token": "HKDF info: the token of an entry's text",
  "entry-seal": "HKDF info: the key of an entry's box",
  "entry-record": "hashed: an entry's token, as the relay holds it",
  "entry-box": "sealed: what an entry's box holds",
  "entry-code": "hashed: the code of an entry",
} as const;

export type LabelName = keyof typeof TEXT;

/** The label's full text: the protocol, its version and the name. */
export function labelText(name: LabelName): string {
  if (!Object.hasOwn(TEXT, name)) throw new RangeError("not a label");
  return PREFIX + name;
}

/** `L(...)` of a label: a length byte, then the ASCII text; a fresh copy at each call. */
export function labelBytes(name: LabelName): Bytes {
  const text = labelText(name);
  const out = new Uint8Array(text.length + 1);
  out[0] = text.length;
  for (let i = 0; i < text.length; i++) out[i + 1] = text.charCodeAt(i);
  return out;
}

/** The label's text, as the platform's TLS exporter takes it: `exportKeyingMaterial(32, ...)`, no context. */
export const EXPORTER_LABEL = `EXPORTER-${PREFIX}binding`;
/** The relay's own, apart from the device's (keys design 6): what its signature at a connection's opening is over. */
export const RELAY_EXPORTER_LABEL = `EXPORTER-${PREFIX}relay-binding`;
/** What a TLS socket exports under `label`, the same at both ends: an empty context is none in TLS 1.3 (RFC 8446, 7.5). */
export const exported = (
  socket: { exportKeyingMaterial(length: number, label: string, context: Uint8Array): Uint8Array },
  label: string,
) => Uint8Array.from(socket.exportKeyingMaterial(32, label, new Uint8Array(0)));
