/** The connection light of the top bar (connection lights design 2.2, connection notices design 4.1). */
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

/** The token of the dot's colour; `warned` (`linkWarning`) turns a connected light amber. */
export const lightColour = (light: Light, warned: boolean): string => {
  const { tone } = LIGHTS[light];
  return `--color-side-light-${warned && tone === "on" ? "wait" : tone}`;
};

/**
 * Whether the dot draws the light as off: not connected. The first read of a connection is `reconnecting` and not off, but after a dial
 * that failed the light stays off until that read ends. `detailsAway` asks for `connected` instead: a step drawn from the copy has no
 * details before that.
 */
export const isOff = (light: Light): boolean => LIGHTS[light].tone === "off";

/** Whether the bar offers Pair again: another key answers and no dial has reached the relay since, which is the link's own guard. */
export const asksPairAgain = (light: Light, reachable: boolean): boolean =>
  light === "other-key" && !reachable;
