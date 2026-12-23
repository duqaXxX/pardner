/**
 * A drag of a tab as the system makes one, for the page tests: the test driver cannot drive an HTML5 drag (probed 2026-12-08, `sidebar/drag.ts`), so
 * the events of one are dispatched in the page, with a transfer carried from `dragstart` to `dragend` as the system carries it.
 */
import { literal, type Page } from "./page-driver.ts";

/** The type of the payload of a dragged tab (`shared/tab-drag.ts`), written out so that a test cannot agree with a wrong one. */
export const TYPE = "application/x-pardner-tab";

const DRIVE = `(() => {
  // A \`DataTransfer\` made by a script has no drag behind it and keeps no \`dropEffect\` or \`effectAllowed\`: this one keeps the data in
  // a real one and the two effects as a drag does, which is what the page reads and sets.
  class Transfer {
    constructor() { this.real = new DataTransfer(); this.dropEffect = "none"; this.effectAllowed = "uninitialized"; }
    get types() { return this.real.types; }
    setDragImage(element) { this.image = element.className; }
    setData(type, data) { this.real.setData(type, data); }
    getData(type) { return this.real.getData(type); }
  }
  const event = (type, o, dt) => { const e = new DragEvent(type, { bubbles: true, cancelable: true,
    clientX: o.x ?? 0, clientY: o.y ?? 16, screenX: o.sx ?? 0, screenY: o.sy ?? 0 });
    Object.defineProperty(e, "dataTransfer", { value: dt }); return e; };
  window.__drag = {
    dt: null,
    start(selector) { this.dt = new Transfer(); document.querySelector(selector).dispatchEvent(event("dragstart", {}, this.dt));
      return { data: this.dt.getData(${literal(TYPE)}), effect: this.dt.effectAllowed, types: [...this.dt.types], image: this.dt.image ?? null }; },
    foreign(type, data) { this.dt = new Transfer(); this.dt.setData(type, data); },
    fire(type, selector, o = {}) { if (o.effect) this.dt.dropEffect = o.effect;
      const e = event(type, o, this.dt); document.querySelector(selector).dispatchEvent(e);
      return { prevented: e.defaultPrevented, effect: this.dt.dropEffect }; },
  };
  return true;
})()`;

export interface Drag {
  /** The page's own tab at `selector` starts a drag: what it put in the transfer, the types it carries, the effect it allows and the class of the drag image. */
  start(selector: string): Promise<{
    data: string;
    effect: string;
    types: string[];
    image: string | null;
  }>;
  /** A drag that began in another window: a transfer of this type and text. */
  foreign(type: string, data: string): Promise<void>;
  /** An event of the drag at `selector`: whether the page took it (`preventDefault`) and the drop effect it left. */
  fire(
    type: "dragenter" | "dragover" | "dragleave" | "drop" | "dragend",
    selector: string,
    at?: { x?: number; sx?: number; sy?: number; effect?: string },
  ): Promise<{ prevented: boolean; effect: string }>;
}

/** The driver of the drags of the page `now` gives (a test file opens its page in `before`); call `install` after each load. */
export function driveDrags(now: () => Page): Drag & { install(): Promise<void> } {
  return {
    install: async () => void (await now().eval(DRIVE)),
    start: (selector) => now().eval(`window.__drag.start(${literal(selector)})`),
    foreign: async (type, data) =>
      void (await now().eval(`window.__drag.foreign(${literal(type)}, ${literal(data)})`)),
    fire: (type, selector, at = {}) =>
      now().eval(`window.__drag.fire(${literal(type)}, ${literal(selector)}, ${literal(at)})`),
  };
}
