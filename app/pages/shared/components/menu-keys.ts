/** The keys that move through the entries of a menu the page draws, by their `menuitem` roles. */

import { menuStep } from "./menu-step.ts";

export const menuEntries = (menu: HTMLElement | null): HTMLElement[] => [
  ...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
];

/** Gives the focus to the entry `key` moves to, the arrows going round; false for a key that moves nowhere. */
export function moveInMenu(menu: HTMLElement | null, key: string): boolean {
  const all = menuEntries(menu);
  const to = menuStep(key, all.indexOf(document.activeElement as HTMLElement), all.length);
  if (to === undefined) return false;
  all[to]?.focus();
  return true;
}
