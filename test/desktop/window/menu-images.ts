/** The committed images of the menu bar item, and which of them an image is: what the scenarios of the item read. */
import { join } from "node:path";
import { nativeImage } from "electron";
import { imageName, WORKING_FRAMES } from "../../../desktop/main/os/menu-bar-look.ts";

const IMAGES = join(import.meta.dirname, "..", "..", "..", "desktop", "build", "menu-bar");
const FRAMES = Array.from({ length: WORKING_FRAMES }, (_, frame) => frame);
export const NAMES = [
  "offlineTemplate",
  "idleTemplate",
  "running-light",
  "running-dark",
  "waiting-light",
  "waiting-dark",
  ...FRAMES.map((frame) => imageName("working", false, frame)),
  ...FRAMES.map((frame) => imageName("working", true, frame)),
];
export const load = (name: string) => nativeImage.createFromPath(join(IMAGES, `${name}.png`));

const SCALES = [1, 2];
const pixels = (image: Electron.NativeImage) =>
  SCALES.map((scaleFactor) => image.toDataURL({ scaleFactor })).join();
// Read once: a scenario polls the item between two frames of its turn.
let known: Map<string, string> | undefined;

/** The committed image `image` is, by its pixels at both scales. */
export const nameOf = (image: Electron.NativeImage): string => {
  known ??= new Map(NAMES.map((name) => [pixels(load(name)), name]));
  return known.get(pixels(image)) ?? "none";
};
