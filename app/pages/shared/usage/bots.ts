/** The bots the usage boxes are made of: the sidebar's and, later, the menu bar panel's. */
import type { DevicesState } from "../../../host-interface.ts";
import { activeBots } from "../presence.ts";
import { orderedBots } from "../reading/naming.ts";
import type { ReadingState } from "../reading/reading.ts";
import type { UsageBot } from "../reading/usage-box.ts";

/** The person's active bots, by name and then id, each named as drawn; until the device list is read, the bots whose profile the reading holds. */
export function usageBots(reading: ReadingState, devices: DevicesState | undefined): UsageBot[] {
  const listed = devices?.rows.length
    ? activeBots(devices).map((row) => row.id)
    : [...reading.profiles.keys()];
  return orderedBots(listed, reading).map(({ id, shown }) => {
    const profile = reading.profiles.get(id);
    return { id, name: shown, ...(profile && { profile }) };
  });
}
