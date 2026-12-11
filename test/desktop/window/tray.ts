/** The menu bar item of a test run: it keeps what it is told, and a scenario clicks it. Nothing goes into the Mac's menu bar. */
import { EventEmitter } from "node:events";
import type { NativeImage, Rectangle } from "electron";
import type { MacAppearance } from "../../../desktop/main/os/menu-bar.ts";

export class FakeTray extends EventEmitter {
  image: NativeImage;
  title = "";
  oneByOne = false;
  destroyed = false;
  bounds: Rectangle = { x: 600, y: 0, width: 30, height: 24 };

  constructor(image: NativeImage) {
    super();
    this.image = image;
  }
  setImage(image: NativeImage) {
    this.image = image;
  }
  setTitle(title: string) {
    this.title = title;
  }
  setIgnoreDoubleClickEvents(ignore: boolean) {
    this.oneByOne = ignore;
  }
  getBounds() {
    return this.bounds;
  }
  destroy() {
    this.destroyed = true;
  }
}

/** The items made in this run, in order. */
export const trays: FakeTray[] = [];

export const fakeTray = (image: NativeImage): FakeTray => {
  const tray = new FakeTray(image);
  trays.push(tray);
  return tray;
};

/** The Mac's appearance as a run has it: a scenario turns it, and nothing of the Mac's is changed. */
export const mac = { dark: false, changed: () => {} };

export const fakeAppearance: MacAppearance = {
  dark: () => mac.dark,
  watch: (changed) => {
    mac.changed = changed;
  },
};
