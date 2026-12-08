/** How a page takes this Mac's appearance: the theme of `tokens.css` that `prefs.appearance` names. */
import type { Prefs } from "../../host-interface.ts";

export const showAppearance = ({ appearance }: Pick<Prefs, "appearance">): void => {
  document.documentElement.dataset.theme = appearance === "Dark" ? "dark" : "light";
};
