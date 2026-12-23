/** The page's field for the registry (`createComposers`' `field`): `createField` with the web platform under the attachments' reading. Kept out of the registry, which Node's tests load. */
import { webPorts } from "../attachments/web.ts";
import { createField } from "../field/field.ts";
import type { FieldKit } from "./field-part.ts";

export const webField: FieldKit = {
  // `createField` is typed for the card's host element, which the card's own mount gives it, with the card as the zone.
  make: (host, port, zone) =>
    createField(host as HTMLElement, port, zone as HTMLElement | undefined),
  platform: webPorts,
};
