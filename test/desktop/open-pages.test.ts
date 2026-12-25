/**
 * What the app keeps for each open page by the id of its contents (`desktop/main/open-pages.ts`): its window, what it was opened with,
 * and the order in which the windows of a pairing go.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserWindow } from "electron";
import type { Held } from "../../app/host-interface.ts";
import { createOpenPages } from "../../desktop/main/open-pages.ts";

const HELD: Held = {
  bytes: new Uint8Array([104]),
  name: "a b.txt",
  sender: "Mini",
  markName: "Mini",
  isBot: true,
  line: "/srv/a b.txt",
  read: "1 byte",
};

/** The open pages over windows that say their destroys in the same log as the ends told. */
const rig = () => {
  const log: string[] = [];
  const window = (name: string) => {
    let destroyed = false;
    return {
      isDestroyed: () => destroyed,
      destroy() {
        destroyed = true;
        log.push(`destroy ${name}`);
      },
    } as unknown as BrowserWindow;
  };
  return { log, window, pages: createOpenPages((id) => void log.push(`ended ${id}`)) };
};

test("the end of a pairing tells each page of it in the order opened, then destroys each window once", () => {
  const { log, window, pages } = rig();
  const host = window("host");
  pages.add(3, window("reply"), true);
  pages.add(1, host, true);
  pages.add(9, window("composer"), false);
  pages.add(2, host, true);
  pages.add(4, window("table"), true);
  pages.endPairing();
  assert.deepEqual(log, [
    "ended 3",
    "ended 1",
    "ended 2",
    "ended 4",
    "destroy reply",
    "destroy host",
    "destroy table",
  ]);
});

test("the ids asked end in the order given, and a window already gone is not destroyed again", () => {
  const { log, window, pages } = rig();
  const gone = window("gone");
  pages.add(1, gone, true);
  pages.add(2, window("there"), true);
  gone.destroy();
  pages.end([2, 1]);
  assert.deepEqual(log, ["destroy gone", "ended 2", "ended 1", "destroy there"]);
  pages.end([]);
  assert.equal(log.length, 4);
});

test("a page that moves is of its new window, and keeps its place among the pairing's", () => {
  const { log, window, pages } = rig();
  const [from, to] = [window("from"), window("to")];
  pages.add(1, from, true);
  pages.add(2, window("other"), true);
  pages.moved(1, to);
  assert.equal(pages.windowOf(1), to);
  pages.endPairing();
  assert.deepEqual(log, ["ended 1", "ended 2", "destroy to", "destroy other"]);
});

test("a page that was not of the pairing does not become one by moving", () => {
  const { log, window, pages } = rig();
  pages.add(1, window("from"), false);
  pages.moved(1, window("to"));
  pages.endPairing();
  assert.deepEqual(log, []);
});

test("content and bytes are taken once each, and keeping one leaves the other", () => {
  const { window, pages } = rig();
  pages.add(1, window("file"), true);
  pages.keep(1, { kind: "settings", pane: "Relay" });
  pages.keep(1, undefined, HELD);
  assert.deepEqual(pages.take(1), { kind: "settings", pane: "Relay" });
  assert.equal(pages.take(1), null);
  assert.equal(pages.takeHeld(1), HELD);
  assert.equal(pages.takeHeld(1), null);
});

test("nothing is kept for a page that is over, told once or twice", () => {
  const { log, window, pages } = rig();
  pages.add(1, window("file"), true);
  pages.keep(1, { kind: "settings", pane: "Relay" }, HELD);
  pages.over(1);
  pages.over(1);
  assert.equal(pages.windowOf(1), undefined);
  assert.equal(pages.take(1), null);
  assert.equal(pages.takeHeld(1), null);
  pages.endPairing();
  assert.deepEqual(log, []);
});
