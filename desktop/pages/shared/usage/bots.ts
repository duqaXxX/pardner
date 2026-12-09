/** The bots the usage boxes are made of (`listedBots` of the Swift app): the sidebar's and, later, the menu bar panel's. */
import type { DevicesState } from "../../../host-interface.ts";
import { botName } from "../reading/naming.ts";
import type { ReadingState } from "../reading/reading.ts";
import type { UsageBot } from "../reading/usage-box.ts";

// By name as Finder sorts: digits compare as numbers (`bot2` before `bot10`), and a capital is no letter of its own.
const BY_NAME = new Intl.Collator("en", { numeric: true });

/** The person's active bots, by name and then id; until the device list is read, the bots whose profile the reading holds. */
export function usageBots(reading: ReadingState, devices: DevicesState | undefined): UsageBot[] {
  const listed: readonly { id: string; label?: string }[] = devices?.rows.length
    ? devices.rows.filter((row) => row.kind === "bot" && row.active)
    : [...reading.profiles.keys()].map((id) => ({ id }));
  return listed
    .map(({ id, label }) => {
      const profile = reading.profiles.get(id);
      return { id, name: botName(id, reading, label), ...(profile && { profile }) };
    })
    .sort((a, b) => BY_NAME.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
