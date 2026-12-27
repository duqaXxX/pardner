/**
 * The list by the keyboard (plan 6, "Keys"): it is one tab stop, and the arrows, Home and End move among its items. An item is an element
 * with `data-nav="<kind>:<id>"` inside a `data-row`, whose `…` button is a stop only while its item is. The stops are set on the elements,
 * after each render and as the focus moves, so that moving renders no row.
 */

import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { chorded } from "../shared/chorded.ts";

/** Where a menu popped from the keyboard opens: a point of the page, whole numbers from its top left. */
export interface MenuPoint {
  x: number;
  y: number;
}

/** The bottom left corner of the row `from` is in, or of `from` itself: a menu popped from the keyboard opens there, beside the row that has the focus. */
export function menuPoint(from: Element): MenuPoint {
  const box = (from.closest("[data-row]") ?? from).getBoundingClientRect();
  return { x: Math.max(0, Math.round(box.left)), y: Math.max(0, Math.round(box.bottom)) };
}

/** A click with no pointer behind it (Return or Space on a focused button) has no `detail`: the menu it asks for opens by its row. */
export const byKeyboard = (event: MouseEvent<HTMLElement>): MenuPoint | undefined =>
  event.detail === 0 ? menuPoint(event.currentTarget) : undefined;

export interface ListActions {
  /** Folds or unfolds a section; nothing when it is so already. */
  setFolded(section: string, folded: boolean): void;
  /** Pops the menu, at `at` when the keyboard asked for it. */
  channelMenu(channel: string, at?: MenuPoint): void;
  sectionMenu(section: string, at?: MenuPoint): void;
}

const itemOf = (element: Element): HTMLElement | null =>
  element.closest("[data-row]")?.querySelector<HTMLElement>("[data-nav]") ?? null;

/** The list's one tab stop and its keys: `ref` goes on the list, with `onFocus` and `onKeyDown`; `focus` gives the focus to an item. */
export function useListKeys(actions: ListActions) {
  const list = useRef<HTMLDivElement>(null);
  const last = useRef<string>(undefined);
  const [keys] = useState(() => {
    const items = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])];
    // The stop: the item that had the focus last, else the chosen one, else the first.
    const stop = (all: HTMLElement[]) =>
      all.find((item) => item.dataset.nav === last.current) ??
      all.find((item) => item.hasAttribute("aria-current")) ??
      all[0];
    const apply = () => {
      const all = items();
      const here = stop(all);
      for (const item of all) {
        const tabIndex = item === here ? 0 : -1;
        item.tabIndex = tabIndex;
        const more = item.closest("[data-row]")?.querySelector<HTMLElement>("[aria-haspopup]");
        if (more) more.tabIndex = tabIndex;
      }
    };
    return {
      apply,
      /** Gives the focus to the item `key`, else to the stop. */
      focus(key: string) {
        const all = items();
        (all.find((item) => item.dataset.nav === key) ?? stop(all))?.focus();
      },
      onFocus(event: FocusEvent) {
        const item = itemOf(event.target);
        if (!item) return;
        last.current = item.dataset.nav;
        apply();
      },
      onKeyDown(event: KeyboardEvent) {
        const target = event.target as Element;
        // A key a control took already.
        if (event.defaultPrevented) return;
        if (chorded(event)) return;
        const item = itemOf(target);
        if (!item) return;
        const [kind, id = ""] = (item.dataset.nav ?? "").split(":");
        const { key } = event;
        if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
          if (kind === "channel") actions.channelMenu(id, menuPoint(item));
          if (kind === "section") actions.sectionMenu(id, menuPoint(item));
        } else if (event.shiftKey) return;
        else if (kind === "section" && (key === "ArrowRight" || key === "ArrowLeft"))
          actions.setFolded(id, key === "ArrowLeft");
        else {
          const all = items();
          const at = all.indexOf(item);
          const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[key];
          if (to === undefined) return;
          all[Math.max(0, Math.min(to, all.length - 1))]?.focus();
        }
        event.preventDefault();
      },
    };
  });
  useLayoutEffect(keys.apply);
  return { ref: list, ...keys };
}
