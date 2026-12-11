/**
 * What the menu bar item shows and where its panel opens (`desktop/main/os/menu-bar-look.ts`, P10
 * design 4.7), with the committed images' names and sizes. What the images hold is read as Electron
 * loads them, in `window/menu-bar.window.ts`.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { imageName, panelPlace, titleOf } from "../../desktop/main/os/menu-bar-look.ts";

const IMAGES = join(import.meta.dirname, "..", "..", "desktop", "build", "menu-bar");
const FACES = ["offline", "idle", "running", "waiting"] as const;

test("a face with no dot is a template image, one with a dot has a black and a white mascot", () => {
  assert.deepEqual(
    FACES.flatMap((face) => [imageName(face, false), imageName(face, true)]),
    [
      "offlineTemplate",
      "offlineTemplate",
      "idleTemplate",
      "idleTemplate",
      "running-light",
      "running-dark",
      "waiting-light",
      "waiting-dark",
    ],
  );
});

test("the count stands beside the waiting face alone, and a count of none is not written", () => {
  assert.equal(titleOf({ face: "waiting", waiting: 3, canCreate: false }), "3");
  assert.equal(titleOf({ face: "waiting", waiting: 1234, canCreate: false }), "1234");
  assert.equal(titleOf({ face: "waiting", waiting: 0, canCreate: false }), "");
  for (const face of ["offline", "idle", "running"] as const)
    assert.equal(titleOf({ face, waiting: 3, canCreate: false }), "", face);
});

test("every image is committed at 1x and 2x, 18 points high and 28 wide with a dot", () => {
  const names = [...new Set(FACES.flatMap((f) => [imageName(f, false), imageName(f, true)]))];
  assert.deepEqual(
    readdirSync(IMAGES).sort(),
    names.flatMap((name) => [`${name}.png`, `${name}@2x.png`]).sort(),
  );
  for (const name of names) {
    const width = name.endsWith("Template") ? 18 : 28;
    for (const [suffix, scale] of [
      ["", 1],
      ["@2x", 2],
    ] as const) {
      // A PNG's first chunk is IHDR, whose width and height stand at bytes 16 and 20.
      const png = readFileSync(join(IMAGES, `${name}${suffix}.png`));
      assert.deepEqual(
        [png.readUInt32BE(16), png.readUInt32BE(20)],
        [width * scale, 18 * scale],
        `${name}${suffix}`,
      );
    }
  }
});

const AREA = { x: 0, y: 25, width: 1440, height: 875 };
const icon = (x: number, y = 0, width = 30, height = 24) => ({ x, y, width, height });

test("the panel opens centred under the icon, below the menu bar", () => {
  assert.deepEqual(panelPlace(icon(700), 410, AREA), { x: 510, y: 25 });
  // A menu bar taller than the area says: the icon's foot is the higher of the two.
  assert.deepEqual(panelPlace(icon(700, 0, 30, 37), 410, AREA), { x: 510, y: 37 });
  // An odd width rounds to a whole point.
  assert.deepEqual(panelPlace(icon(700, 0, 29), 410, AREA), { x: 510, y: 25 });
});

test("the panel stays on the icon's screen at either edge, also on a display left of the first", () => {
  assert.equal(panelPlace(icon(1400), 410, AREA).x, 1030);
  assert.equal(panelPlace(icon(0), 410, AREA).x, 0);
  const left = { x: -1920, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(panelPlace(icon(-1900, -1), 410, left), { x: -1920, y: 23 });
  assert.deepEqual(panelPlace(icon(-40, -1), 410, left), { x: -410, y: 23 });
});
