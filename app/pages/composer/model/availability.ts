/**
 * Whether a composer takes text, and if not why: the device list read, the thread's opening message
 * read, and the session's bot still one of the person's active devices.
 */
import { KIND_PROMPT } from "../../../../src/protocol/kinds.ts";
import type { DeviceRow, DevicesState } from "../../../host-interface.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { READING_DEVICES, REMOVED_BOT } from "../../shared/sentences.ts";
import type { Place } from "./place.ts";

export type Availability =
  | { readonly is: "ready" }
  /** The device list has not been read since the start: a session could be taken for someone else's. */
  | { readonly is: "reading-devices" }
  /** The thread's opening message is not read yet, so what its composer sends is not known. */
  | { readonly is: "reading-thread" }
  /** The session's bot is no longer one of the person's devices. */
  | { readonly is: "bot-removed" };

/** What a composer is judged from. */
export interface Where {
  readonly place: Place;
  readonly reading: ReadingState;
  /** Absent until the device list was first read. */
  readonly devices: DevicesState | undefined;
}

/** The bot a thread's prompts go to: the root's `to` while it is a prompt to one of the person's bots, active or not. */
export function sessionBot({ place, reading, devices }: Where): DeviceRow | undefined {
  if (place.thread === undefined) return undefined;
  const root = reading.channels.get(place.channel)?.threads.get(place.thread)?.root;
  if (root?.kind !== KIND_PROMPT || root.to === undefined) return undefined;
  return devices?.rows.find((row) => row.id === root.to && row.kind === "bot");
}

/** Whether `where`'s composer takes text now, or the one thing it waits for: a send before that could go to the wrong bot or none. */
export function availabilityOf(where: Where): Availability {
  const { place, reading, devices } = where;
  // This Mac is always a row of a list that was read.
  if (devices === undefined || devices.rows.length === 0) return { is: "reading-devices" };
  if (place.thread === undefined) return { is: "ready" };
  if (!reading.channels.get(place.channel)?.threads.get(place.thread)?.root)
    return { is: "reading-thread" };
  return sessionBot(where)?.active === false ? { is: "bot-removed" } : { is: "ready" };
}

/** The words under a composer that takes no text. */
export function disabledLine(availability: Availability): string | undefined {
  switch (availability.is) {
    case "ready":
      return undefined;
    case "reading-devices":
      return READING_DEVICES;
    case "reading-thread":
      return "Reading this thread…";
    case "bot-removed":
      return REMOVED_BOT;
  }
}
