/**
 * What the two window tests of the status chip share (#598): the chip's text colour and the ground behind it as the page draws
 * them, composited in a canvas so that a translucent `color-mix` is read as the pixel it makes, and the WCAG contrast of the two.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { literal, type Page } from "./page-driver.ts";

export const CHIP_STATES = ["verify", "publish", "done"] as const;
export const THEMES = ["light", "dark"] as const;
/** WCAG's least contrast of a text of this size (AA). */
export const LEAST_CONTRAST = 4.5;

type Rgb = [number, number, number];

export interface Chip {
  text: Rgb;
  ground: Rgb;
}

/**
 * The chip `selector` names as the page draws it: its text colour, and its ground, which is the chip's own translucent background
 * over every background of its ancestors from the root down. Opacity is not read: a chip dimmed by its block is read undimmed.
 */
export function readChip(page: Page, selector: string): Promise<Chip> {
  return page.eval<Chip>(`(() => {
    const chip = document.querySelector(${literal(selector)});
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const pixel = (layers) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 1, 1);
      for (const layer of layers) {
        context.fillStyle = layer;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const layers = [];
    for (let node = chip.parentElement; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const own = getComputedStyle(chip);
    layers.push(own.backgroundColor);
    return { text: pixel([own.color]), ground: pixel(layers) };
  })()`);
}

const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** WCAG 2's contrast ratio of two opaque colours. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The three chips of one place, theme and band: each reads at least 4.5:1, and no two grounds are alike. */
export function assertChips(
  chips: Record<(typeof CHIP_STATES)[number], Chip>,
  where: string,
): void {
  for (const state of CHIP_STATES) {
    const { text, ground } = chips[state];
    const ratio = contrast(text, ground);
    assert.ok(
      ratio >= LEAST_CONTRAST,
      `${where}, ${state}: ${ratio.toFixed(2)}:1 (text ${text}, ground ${ground})`,
    );
  }
  for (const [first, second] of [
    ["verify", "publish"],
    ["verify", "done"],
    ["publish", "done"],
  ] as const) {
    const [one, other] = [chips[first].ground, chips[second].ground];
    const apart = Math.max(
      Math.abs(one[0] - other[0]),
      Math.abs(one[1] - other[1]),
      Math.abs(one[2] - other[2]),
    );
    // Eight levels of a channel is what tells two flat colours apart at a glance.
    assert.ok(
      apart >= 8,
      `${where}: the grounds of ${first} and ${second} are alike (${chips[first].ground} and ${chips[second].ground})`,
    );
  }
}
