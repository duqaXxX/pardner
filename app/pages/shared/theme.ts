/**
 * How a page takes the app's appearance: the theme of `tokens.css` that `prefs.appearance` names, and
 * with `System` the Mac's, followed as it changes while the page runs.
 */
import type { HostApi, Prefs } from "../../host-interface.ts";
import { hearPrefs } from "./prefs.ts";

let chosen: Prefs["appearance"] = "System";
/** The Mac's appearance, as the app's `themeSource` has the page see it; asked at the first setting. */
let mac: MediaQueryList | undefined;

const draw = () => {
  const dark = chosen === "System" ? mac?.matches === true : chosen === "Dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
};

export const showAppearance = ({ appearance }: Pick<Prefs, "appearance">): void => {
  chosen = appearance;
  if (mac === undefined) {
    mac = matchMedia("(prefers-color-scheme: dark)");
    mac.addEventListener("change", draw);
  }
  draw();
};

/** Follows the settings of this Mac from a page's entry (`hearPrefs`), taking their appearance. */
export const followPrefs = (host: Pick<HostApi, "onPrefs" | "prefs">): void =>
  hearPrefs(host, showAppearance);
