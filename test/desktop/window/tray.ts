/** The menu bar item of a test run: it keeps what it is told, and a scenario clicks it. Nothing goes into the Mac's menu bar. */
import { EventEmitter } from "node:events";
import type { NativeImage, Rectangle } from "electron";
import type { MacAppearance, MacPower } from "../../../desktop/main/os/menu-bar.ts";

export class FakeTray extends EventEmitter {
  image: NativeImage;
  title = "";
  oneByOne = false;
  destroyed = false;
  /** How many images it was given after the first. */
  sets = 0;
  bounds: Rectangle = { x: 600, y: 0, width: 30, height: 24 };

  constructor(image: NativeImage) {
    super();
    this.image = image;
  }
  setImage(image: NativeImage) {
    this.sets += 1;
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
export const mac = { dark: false, reducedMotion: false, changed: () => {} };

export const fakeAppearance: MacAppearance = {
  dark: () => mac.dark,
  // Forced, not the Mac's: the hosted runner has Reduce Motion on.
  reducedMotion: () => mac.reducedMotion,
  watch: (changed) => {
    mac.changed = changed;
  },
};

/** The Mac's sleep as a run has it: a scenario says it, and the Mac stays awake. */
export const power = { suspend: () => {}, resume: () => {} };

export const fakePower: MacPower = {
  watch: (suspended, resumed) => {
    power.suspend = suspended;
    power.resume = resumed;
  },
};
