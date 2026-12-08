/** The connection light of the sidebar's header (connection lights design 2.2, connection notices design 4.1), ported from the Swift `LinkDot` and `LinkModel`. */
import type { Events } from "../../../host-interface.ts";

export type Light = Events["link:light"];

/** What the dot shows before the first `link:light`. */
export const FIRST_LIGHT: Light = "reconnecting";

const LIGHTS: Record<Light, { word: string; tone: "on" | "wait" | "off" }> = {
  connected: { word: "Connected", tone: "on" },
  reconnecting: { word: "Reconnecting…", tone: "wait" },
  unreached: { word: "Not connected", tone: "off" },
  ended: { word: "Not connected", tone: "off" },
  "other-key": { word: "Other relay key", tone: "off" },
};

/** The word on the dot's hover and for a screen reader. */
export const lightWord = (light: Light): string => LIGHTS[light].word;

/** The token of the dot's colour. */
export const lightColour = (light: Light): string => `--color-side-light-${LIGHTS[light].tone}`;

/** Whether the bar offers Pair again: another key answers and no dial has reached the relay since, which is the link's own guard. */
export const asksPairAgain = (light: Light, reachable: boolean): boolean =>
  light === "other-key" && !reachable;
