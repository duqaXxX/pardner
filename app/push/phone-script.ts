/**
 * The script of the iPhone's notification extension (`ios/build-contexts.ts`): the extension defines
 * the global `pushHost`, a plain object, before it evaluates it, reads the phone of the envelope with
 * `device`, and hands `notification` that phone's two files.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { pushAddress } from "../../src/protocol/push.ts";
import { decode } from "../codec.ts";
import { PUSH_KEY } from "../link/path.ts";
import { readEntry } from "./entry.ts";
import { blobKey, opened, type PushHost } from "./open.ts";

declare const pushHost: PushHost;

/** The phone an envelope says it is for, in hex: the folder of its key and entry. Not to be trusted. */
export function device(envelope: Bytes): string | undefined {
  const address = pushAddress(envelope);
  return address.ok ? toHex(address.value.phone) : undefined;
}

/** `opened`, over the key blob and the text of `entry.json`. */
export function notification(envelope: Bytes, key: Bytes, written: string) {
  const entry = readEntry(decode, written);
  const keys = blobKey(pushHost.enclave, key);
  return entry && opened(pushHost.crypto, keys, PUSH_KEY, envelope, entry);
}
