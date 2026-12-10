/**
 * The values of the pairing forms: their names, the name a form opens with, and what the page refuses before asking, since the
 * contract (`host-interface.ts`) would refuse the whole request and no field would be named. What a value means is the link's to
 * judge (`Entered.refused`).
 */
import type { Entered } from "../../../host-interface.ts";

export type FieldName =
  | "address"
  | "relayKey"
  | "secret"
  | "name"
  | "joinAddress"
  | "joinKey"
  | "person"
  | "joinName"
  | "recoverPerson"
  | "recoverAddress"
  | "recoverKey"
  | "retyped";

export type Refused = NonNullable<Entered["refused"]>;

/** The most bytes a device's name holds in its pairing string. */
const NAME_BYTES = 64;
const utf8 = new TextEncoder();
const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `raw` cut to a device name's 64 bytes by whole characters, then trimmed (`PairingModel.fitName`). */
export function fitName(raw: string): string {
  let name = "";
  let bytes = 0;
  for (const { segment } of characters.segment(raw)) {
    bytes += utf8.encode(segment).length;
    if (bytes > NAME_BYTES) break;
    name += segment;
  }
  return name.trim();
}

/** Whether the contract takes `value` as a field of at most `most` UTF-16 units that may not be empty. */
const sendable = (value: string, most: number) => value.length >= 1 && value.length <= most;
/** Whether the contract takes `value` as an enrolment secret. */
export const sendableSecret = (value: string) => sendable(value, 256);

/** The first field of the first device's form that cannot be sent, in the order the link checks them. */
export function unsendableSetUp(form: {
  address: string;
  relayKey: string;
  secret: string;
  name: string;
}): Refused | undefined {
  if (!sendable(form.address, 255)) return "address";
  if (!sendable(form.relayKey, 200)) return "relayKey";
  if (!sendableSecret(form.secret)) return "enrolmentSecret";
  // The contract counts a person's name in code points, 64 of them.
  return [...form.name].length > 64 ? "name" : undefined;
}

/** As `unsendableSetUp`, of the join form. Its name is checked in bytes here: the contract counts code points. */
export function unsendableJoin(form: {
  address: string;
  relayKey: string;
  person: string;
  name: string;
}): Refused | undefined {
  if (!sendable(form.address, 255)) return "address";
  if (!sendable(form.relayKey, 200)) return "relayKey";
  if (!sendable(form.person, 256)) return "person";
  const bytes = utf8.encode(form.name).length;
  return bytes < 1 || bytes > NAME_BYTES ? "name" : undefined;
}

/** As `unsendableSetUp`, of the recovery's form. */
export function unsendableRecover(form: {
  address: string;
  relayKey: string;
  person: string;
}): Refused | undefined {
  if (!sendable(form.address, 255)) return "address";
  if (!sendable(form.relayKey, 200)) return "relayKey";
  return sendable(form.person, 256) ? undefined : "person";
}
