/**
 * The phone's screens under the on-screen keyboard (iPhone app design M6): they take the visual
 * viewport's height, and say when the keyboard covers the home indicator.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { followKeyboard } from "../../app/pages/phone/keyboard.ts";

test("the screens take the visual viewport's height and mark the keyboard", () => {
  const listeners = new Map<string, () => void>();
  const view = {
    height: 852,
    offsetTop: 0,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
  };
  const properties = new Map<string, string>();
  const marks = new Set<string>();
  const root = {
    style: { setProperty: (name: string, value: string) => properties.set(name, value) },
    toggleAttribute: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name)),
  };
  followKeyboard(view, root, () => 852);
  assert.equal(properties.get("--phone-height"), "852px");
  assert.ok(!marks.has("data-keyboard"));
  Object.assign(view, { height: 516, offsetTop: 40 });
  listeners.get("resize")?.();
  assert.deepEqual(
    [properties.get("--phone-height"), properties.get("--phone-top")],
    ["516px", "40px"],
  );
  assert.ok(marks.has("data-keyboard"));
  Object.assign(view, { height: 852, offsetTop: 0 });
  listeners.get("scroll")?.();
  assert.ok(!marks.has("data-keyboard"), "gone with the keyboard");
});
