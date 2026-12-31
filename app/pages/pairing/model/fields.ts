/**
 * The values of the pairing screens: their names, the name the first device's opens with, and what the page refuses before asking,
 * since the contract (`host-interface.ts`) would refuse the whole request and no field would be named. What a value means is the
 * link's to judge (`refused`).
 */
import { MAX_NAME_BYTES } from "../../../../src/protocol/name-rule.ts";
import type { Results } from "../../../host-interface.ts";

export type FieldName = "entry" | "name" | "recoverPerson" | "recoverAddress" | "recoverKey";

export type Refused = NonNullable<Results["pairing:enter"]["refused"]>;

const utf8 = new TextEncoder();
const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `raw` cut to the bytes a device's name holds by whole characters, then trimmed. */
export function fitName(raw: string): string {
  let name = "";
  let bytes = 0;
  for (const { segment } of characters.segment(raw)) {
    bytes += utf8.encode(segment).length;
    if (bytes > MAX_NAME_BYTES) break;
    name += segment;
  }
  return name.trim();
}

/** Whether the contract takes `value` as a field of at most `most` UTF-16 units that may not be empty. */
const sendable = (value: string, most: number) => value.length >= 1 && value.length <= most;
/** The first field of the recovery's form that cannot be sent, in the order the link checks them. */
export function unsendableRecover(form: {
  address: string;
  relayKey: string;
  person: string;
}): Refused | undefined {
  if (!sendable(form.address, 255)) return "address";
  if (!sendable(form.relayKey, 200)) return "relayKey";
  return sendable(form.person, 256) ? undefined : "person";
}
