/** What the menu bar item shows for the panel's `panel:state`, and where its panel opens (P10 design 4.7). */
import type { ArgOf } from "../../../app/host-interface.ts";
import { kept } from "./window-place.ts";

export type PanelState = ArgOf<"panel:state">;

/** The name of a face's image (`desktop/build/menu-bar-images.ts`): a template image where there is no dot, else the one of the bar's look. */
export const imageName = (face: PanelState["face"], dark: boolean): string =>
  face === "offline" || face === "idle" ? `${face}Template` : `${face}-${dark ? "dark" : "light"}`;

/** The text beside the image: the count of what waits, and nothing while nothing does. */
export const titleOf = ({ face, waiting }: PanelState): string =>
  face === "waiting" && waiting > 0 ? String(waiting) : "";

/** The panel's top left: centred under the icon, held inside the work area of the icon's screen. */
export function panelPlace(
  icon: { x: number; y: number; width: number; height: number },
  width: number,
  area: { x: number; y: number; width: number },
): { x: number; y: number } {
  const centred = Math.round(icon.x + (icon.width - width) / 2);
  return {
    x: kept(centred, area.x, area.width - width),
    y: Math.max(area.y, icon.y + icon.height),
  };
}
