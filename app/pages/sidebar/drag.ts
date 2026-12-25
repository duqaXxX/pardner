/**
 * The drag of the sidebar's rows and section headers (plan 3.4), by the page's own pointer events. HTML5 drag and drop is not used: the
 * test driver's real mouse starts one and can neither move nor end it (probed on Electron 45.6.1, 2026-12-08). A press that moves 4 px is
 * a drag: the pointer is captured, a pill with the row's text follows it, the zone under it is marked where `model/drag-rules.ts` gives an
 * act, the list scrolls while the pointer is at its top or bottom edge, and Esc cancels. The zones are read off the elements `rows.tsx`
 * and the sidebar draw, and the marks are attributes set on them, so that a move renders no row.
 */
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import type { Act } from "./model/acts.ts";
import { dropAct, edgeOf, type Item, placeOf, type Zone } from "./model/drag-rules.ts";
import type { Tree } from "./model/tree.ts";

/** How far a press moves before it is a drag, in px. */
const THRESHOLD = 4;
/** How near the list's top or bottom edge the pointer scrolls it, and by how much at most in each tick of `TICK` ms. */
const EDGE = 24;
const SPEED = 12;
const TICK = 16;
/** Where the pill stands from the pointer, so that it hides neither the pointer nor the mark. */
const PILL = { x: 12, y: 8 };

/** What the drag reads of the sidebar, as it is drawn now. */
export interface DragReading {
  readonly tree: Tree;
  readonly open: readonly string[];
  readonly current: boolean;
}

/** The drop zone at a point of the list: `box` is measured, with its indent, and `line` takes the mark, past the indent. */
function zoneAt(list: Element, x: number, y: number, open: readonly string[]) {
  const under = document.elementFromPoint(x, y);
  if (!under || !list.contains(under)) return undefined;
  // "Channels" is one place: its header, its rows and its lines.
  const rest = under.closest(".pd-side-channels");
  if (rest) return { zone: { is: "channels" } as Zone, box: rest, line: rest };
  const box = under.closest<HTMLElement>("[data-channel], [data-section], [data-empty]");
  const line = box?.firstElementChild;
  if (!box || !line) return undefined;
  const { channel, section, empty = "" } = box.dataset;
  const zone: Zone =
    channel !== undefined
      ? { is: "row", channel }
      : section !== undefined
        ? { is: "header", section, folded: !open.includes(section) }
        : { is: "empty", section: empty };
  return { zone, box, line };
}

/** The pill: the row's own text, the name isolated from the `#`. */
function pillOf(grip: Element, item: Item): HTMLElement {
  const pill = document.createElement("div");
  pill.className = "pd-side-ghost pd-one-line";
  const name = document.createElement("bdi");
  name.textContent = grip.querySelector(".pd-row-name, .pd-side-name")?.textContent ?? "";
  pill.append(...(item.is === "channel" ? ["# ", name] : [name]));
  return pill;
}

interface Press {
  readonly pointer: number;
  readonly item: Item;
  /** The row or the header pressed. */
  readonly grip: Element;
  readonly from: { x: number; y: number };
  at: { x: number; y: number };
  state: "pressed" | "dragging" | "cancelled";
  pill?: HTMLElement;
  scrolling?: ReturnType<typeof setInterval>;
  /** Ends the listeners of this press. */
  readonly heard: AbortController;
}

function rowDrag(
  list: RefObject<HTMLElement | null>,
  read: () => DragReading,
  drop: (act: Act) => void,
) {
  let press: Press | undefined;
  let marked: Element | undefined;

  const mark = (line?: Element, edge = "") => {
    if (marked !== line) marked?.removeAttribute("data-drop");
    marked = line;
    line?.setAttribute("data-drop", edge);
  };

  /** What a release now would do, and where it shows. */
  function aimed() {
    if (press?.state !== "dragging" || !list.current) return undefined;
    const { tree, open, current } = read();
    const { x, y } = press.at;
    const hit = zoneAt(list.current, x, y, open);
    if (!hit) return undefined;
    const box = hit.box.getBoundingClientRect();
    const place = placeOf(hit.zone, press.item, y - box.top, box.height);
    const act = dropAct(press.item, place, tree, current);
    return act && { act, line: hit.line, edge: edgeOf(place) ?? "inside" };
  }

  const refresh = () => {
    const aim = aimed();
    mark(aim?.line, aim?.edge);
  };

  /** One tick of the scroll at the edges; past an edge it goes at full speed, beside the list not at all. */
  function scroll() {
    const element = list.current;
    if (!press || !element) return;
    const box = element.getBoundingClientRect();
    const { x, y } = press.at;
    if (x < box.left || x > box.right) return;
    const above = box.top + EDGE - y;
    const below = y - (box.bottom - EDGE);
    const into = Math.max(above, below);
    if (into <= 0) return;
    element.scrollTop += (above > 0 ? -1 : 1) * Math.ceil(Math.min(1, into / EDGE) * SPEED);
    refresh();
  }

  /** Takes away what the drag shows. */
  function clear() {
    clearInterval(press?.scrolling);
    press?.pill?.remove();
    mark();
    delete document.documentElement.dataset.rowDrag;
  }

  function end() {
    clear();
    press?.heard.abort();
    press = undefined;
  }

  function lift(held: Press) {
    held.state = "dragging";
    held.pill = pillOf(held.grip, held.item);
    document.body.append(held.pill);
    document.documentElement.dataset.rowDrag = "";
    // To the list, which outlives its rows: the release is heard wherever it is made, and its click is the list's, which does nothing, so
    // a drag chooses and folds nothing.
    list.current?.setPointerCapture(held.pointer);
    held.scrolling = setInterval(scroll, TICK);
  }

  function moved(event: PointerEvent) {
    if (event.pointerId !== press?.pointer) return;
    // The release can go unheard (a swallowed event): a move with the button up ends the drag.
    if ((event.buttons & 1) === 0) return end();
    if (press.state === "cancelled") return;
    press.at = { x: event.clientX, y: event.clientY };
    if (press.state === "pressed") {
      const { x, y } = press.from;
      if (Math.hypot(event.clientX - x, event.clientY - y) < THRESHOLD) return;
      lift(press);
    }
    if (press.pill) {
      press.pill.style.left = `${event.clientX + PILL.x}px`;
      press.pill.style.top = `${event.clientY + PILL.y}px`;
    }
    refresh();
  }

  function released(event: PointerEvent) {
    if (event.pointerId !== press?.pointer) return;
    press.at = { x: event.clientX, y: event.clientY };
    const aim = aimed();
    end();
    if (aim) drop(aim.act);
  }

  /** While a drag is on, no key and no context menu reaches the row pressed or the list. */
  function swallowed(event: Event): boolean {
    if (!press || press.state === "pressed") return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  function keyed(event: KeyboardEvent) {
    if (!swallowed(event) || event.key !== "Escape" || press?.state !== "dragging") return;
    clear();
    press.state = "cancelled"; // the capture holds until the release, which is then no click
  }

  return {
    refresh,
    end,
    pointerDown(event: ReactPointerEvent) {
      end();
      // Control makes the press the context menu's.
      if (event.button !== 0 || event.ctrlKey) return;
      const target = event.target as Element;
      // A `…` button is its own.
      if (target.closest("[aria-haspopup]")) return;
      const grip = target.closest("[data-row] > .pd-row, [data-row] > .pd-side-head");
      const row = grip?.parentElement;
      // With no section there is nowhere to drop.
      if (!grip || !row || read().tree.sections.length === 0) return;
      const { channel, section } = row.dataset;
      // The board's entry is a row of the list and is no item.
      const item: Item | undefined =
        channel !== undefined
          ? { is: "channel", channel }
          : section !== undefined
            ? { is: "section", section }
            : undefined;
      if (!item) return;
      const at = { x: event.clientX, y: event.clientY };
      press = {
        pointer: event.pointerId,
        item,
        grip,
        from: at,
        at,
        state: "pressed",
        heard: new AbortController(),
      };
      const options = { capture: true, signal: press.heard.signal };
      addEventListener("pointermove", moved, options);
      addEventListener("pointerup", released, options);
      addEventListener("pointercancel", end, options);
      addEventListener("keydown", keyed, options);
      addEventListener("keyup", swallowed, options);
      addEventListener("contextmenu", swallowed, options);
    },
  };
}

/**
 * The drag over the list `list`: `read` gives the sidebar as drawn and `drop` takes the act of a drop. The caller puts `pointerDown` and
 * `refresh` (as `onScroll`) on the list; a render also refreshes the mark, since the list may have changed under a still pointer.
 */
export function useRowDrag(
  list: RefObject<HTMLElement | null>,
  read: () => DragReading,
  drop: (act: Act) => void,
) {
  const [drag] = useState(() => rowDrag(list, read, drop));
  useLayoutEffect(drag.refresh);
  useEffect(() => drag.end, [drag]);
  return drag;
}
