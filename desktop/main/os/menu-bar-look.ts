/** What the menu bar item shows for the panel's `panel:state`, and where its panel opens (P10 design 4.7). */
import type { ArgOf } from "../../../app/host-interface.ts";
import { kept } from "./window-place.ts";

export type PanelState = ArgOf<"panel:state">;
/** Of a panel that has told nothing yet. */
export const UNHEARD: PanelState = { face: "offline", waiting: 0, canCreate: false };

/** The frames of the working face's arc, each an eighth of a turn past the one before it. */
export const WORKING_FRAMES = 8;

/**
 * The name of a face's image (`desktop/build/menu-bar-images.ts`): a template image where there is no dot and no arc, else the one of the
 * bar's look, and of the working face the one of `frame`.
 */
export const imageName = (face: PanelState["face"], dark: boolean, frame = 0): string => {
  if (face === "offline" || face === "idle") return `${face}Template`;
  const name = `${face}-${dark ? "dark" : "light"}`;
  return face === "working" ? `${name}-${frame}` : name;
};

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
