/**
 * The script of the iPhone's notification extension (`ios/build-contexts.ts`): the extension defines
 * the global `pushHost`, a plain object, before it evaluates it, reads the phone of the envelope with
 * `device`, and hands `notification` that phone's three files.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { pushAddress } from "../../src/protocol/push.ts";
import { decode } from "../codec.ts";
import { readEntry } from "./entry.ts";
import { blobKey, opened, openedNoteKeys, type PushHost } from "./open.ts";

declare const pushHost: PushHost;

/** The phone an envelope says it is for, in hex: the folder of its keys and entry. Not to be trusted. */
export function device(envelope: Bytes): string | undefined {
  const address = pushAddress(envelope);
  return address.ok ? toHex(address.value.phone) : undefined;
}

/**
 * `opened` under the note key in use, over the blob of the enclave key, the file of the note keys and the text of
 * `entry.json`: a new note under the key before it does not open.
 */
export function notification(envelope: Bytes, blob: Bytes, file: Bytes, written: string) {
  const address = pushAddress(envelope);
  const entry = readEntry(decode, written);
  if (!address.ok || !entry) return undefined;
  const store = blobKey(pushHost.enclave, blob);
  const keys = openedNoteKeys(pushHost.crypto, store, address.value.phone, file);
  return keys && opened(pushHost.crypto, keys.current, envelope, entry);
}
