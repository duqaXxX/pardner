/** A form holds no host of its own: with no frame or no screen given above it, it throws as it is drawn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useFormFrame, useFormScreen } from "../../../app/pages/form/frame.ts";

test("a form with no frame or screen above it throws", () => {
  for (const [use, missing] of [
    [useFormFrame, /no FormFrame is given/],
    [useFormScreen, /no FormScreen is given/],
  ] as const) {
    const form = () => String(use());
    assert.throws(() => renderToString(createElement(form)), missing);
  }
});
