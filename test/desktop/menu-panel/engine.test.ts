/**
 * The menu panel page's stores (`engine.ts`) over a host whose events the test tells: what is not drawing and not the notifier's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { startPanel } from "../../../app/pages/menu-panel/engine.ts";

/** A host that keeps the listeners of its `on...` events and answers every request with nothing. */
function host() {
  const heard = new Map<string, (value: unknown) => void>();
  const stand = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name.startsWith("on")
          ? (listener: (value: unknown) => void) => {
              heard.set(name, listener);
              return () => {};
            }
          : () => Promise.resolve(undefined),
    },
  );
  return { host: stand as never, tell: (name: string, value: unknown) => heard.get(name)?.(value) };
}

// Advisory vvg6, F35: the panel's link store tells its listeners as the reading store does.
test("a listener of the panel's link store that throws keeps the others from hearing the change", () => {
  const { host: stand, tell } = host();
  const panel = startPanel(stand);
  panel.link.subscribe(() => {
    throw new Error("a broken listener");
  });
  const heard: (string | undefined)[] = [];
  panel.link.subscribe(() => heard.push(panel.link.get().gate));
  assert.throws(() => tell("onGate", "paired"), /a broken listener/);
  assert.deepEqual(heard, ["paired"]);
  assert.equal(panel.link.get().gate, "paired", "the state is kept");
});
