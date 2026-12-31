/**
 * The box a new device leaves on the relay, and the code both sides read from it (entry design 4 and 5). The keys and the proof of
 * possession have the forms of the device log.
 */
import { concat, decode, need, refuse, Writer } from "./bytes.ts";
import { type DeviceKeys, readDevice, writeDevice } from "./device-log.ts";
import { SEAL_OVERHEAD } from "./files.ts";
import { checkPairingName } from "./name-rule.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";
import { ENTRY_CODE_LENGTH } from "./symbols.ts";

export interface EntryRequest {
  device: DeviceKeys;
  /** The proof of possession over the person's id. */
  proof: Bytes;
  name: string;
}

const NONCE = 12;

/** The first 65 bits of the hash, as 13 values of 5 bits: each is a symbol of Crockford's alphabet. */
function codeOf(platform: Platform, textHash: Bytes, content: Bytes): Bytes {
  const hash = platform.sha256(
    new Writer().label("entry-code").b32(textHash).b32(platform.sha256(content)).bytes(),
  );
  return Uint8Array.from({ length: ENTRY_CODE_LENGTH }, (_, i) => {
    const at = (5 * i) >> 3;
    const two = ((hash[at] as number) << 8) | (hash[at + 1] as number);
    return (two >> (11 - ((5 * i) & 7))) & 31;
  });
}

/** Seals the request for the text of `textHash`, and gives the code to show. A name that may not travel throws. */
export function sealEntryBox(
  platform: Platform,
  sealingKey: Bytes,
  textHash: Bytes,
  { device, proof, name }: EntryRequest,
): { box: Bytes; code: Bytes } {
  if (!checkPairingName(platform, name)) throw new RangeError("not a name a device may carry");
  const content = writeDevice(new Writer().label("entry-box"), device)
    .proof(proof)
    .var(platform.utf8Encode(name))
    .bytes();
  const nonce = platform.random(NONCE);
  const sealed = platform.aesGcmSeal(sealingKey, nonce, need(textHash, 32), content);
  return { box: concat([nonce, sealed]), code: codeOf(platform, textHash, content) };
}

/** What the box holds and its code; a failure when it was not made with this key for this text. */
export function openEntryBox(
  platform: Platform,
  sealingKey: Bytes,
  textHash: Bytes,
  box: Bytes,
): Result<{ request: EntryRequest; code: Bytes }> {
  if (box.length < NONCE + SEAL_OVERHEAD) return fail("open-failed");
  const content = platform.aesGcmOpen(
    sealingKey,
    box.subarray(0, NONCE),
    textHash,
    box.subarray(NONCE),
  );
  if (!content.ok) return content;
  const request = decode(content.value, (r): EntryRequest => {
    r.label("entry-box");
    const device = readDevice(r);
    const proof = r.proof();
    const name = platform.utf8Decode(r.var());
    if (!name.ok || !checkPairingName(platform, name.value)) return refuse();
    return { device, proof, name: name.value };
  });
  if (!request.ok) return request;
  return ok({ request: request.value, code: codeOf(platform, textHash, content.value) });
}
