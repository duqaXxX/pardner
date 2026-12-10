/**
 * Which way a table is drawn in its column (`TableFit`, `ViewThatFits` in `TableCard`): `TableWindowTests`'
 * rules for the columns a preview draws and its footer, and the widths of the fitted table. No DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  columnsDrawn,
  fitOf,
  previewLabel,
} from "../../../desktop/pages/shared/markdown/table-fit.ts";

test("the columns that fit whole are drawn from the left", () => {
  assert.equal(columnsDrawn([100, 80, 60], 400), 3);
  assert.equal(columnsDrawn([100, 80, 60], 196), 2, "100, a gap of 16 and 80");
  assert.equal(columnsDrawn([100, 80, 60], 195), 1, "a column is never drawn part way");
  assert.equal(columnsDrawn([100, 80, 60], 200, 10), 1, "the room kept for the fade is not used");
});

test("the first column is drawn even when it is wider than the table", () => {
  assert.equal(columnsDrawn([900, 80], 300), 1);
  assert.equal(columnsDrawn([900, 80], 0), 1);
});

test("a column after one that does not fit is not drawn even if it would", () => {
  assert.equal(columnsDrawn([100, 300, 20], 250), 1);
});

test("the footer counts the columns not drawn", () => {
  assert.equal(previewLabel(5), "+5 columns · Open table");
  assert.equal(previewLabel(1), "+1 column · Open table");
  assert.equal(previewLabel(0), "Open table", "a single column cut by the fade");
});

test("a table whose natural widths fit is drawn as it is", () => {
  assert.deepEqual(fitOf([100, 80], 196), { is: "whole" });
  assert.deepEqual(fitOf([100, 80], 195.6), { is: "whole" }, "half a point of rounding");
});

test("a table that fits only by wrapping wraps, a column wider than the floor held at it", () => {
  // 600 + 100 + 40 and two gaps do not fit in 332; the floors (90, 90, 40) and the gaps do.
  assert.deepEqual(fitOf([600, 100, 40], 332), { is: "squeezed", floored: [true, true, false] });
  assert.equal(fitOf([600, 100, 40], 252).is, "squeezed", "the floors and the gaps exactly");
  assert.equal(fitOf([600, 100, 40], 251).is, "preview");
});

test("a table whose floors do not fit is a preview of the columns that fit clear of the fade", () => {
  // Floors 90 each: three of them and two gaps are 302.
  assert.equal(fitOf([100, 100, 100], 302).is, "squeezed");
  assert.deepEqual(fitOf([100, 100, 100], 301), { is: "preview", drawn: 2 });
  // The reserve is the fade (24) less the card's padding (12).
  assert.deepEqual(fitOf([100, 100, 100], 228), { is: "preview", drawn: 2 });
  assert.deepEqual(fitOf([100, 100, 100], 227), { is: "preview", drawn: 1 });
  assert.deepEqual(fitOf([500], 80), { is: "preview", drawn: 1 }, "one column cut by the fade");
});
