/**
 * Where a composer's page may open the channel's settings (a bare `/bind`): the real router and `senderMayCall` decide, since a fake host
 * answers any call. The main window hosts the channel's, the thread's and the panels' composers and may; the composer's own window, which
 * the others pop out into, has no `window:open`, and a later widening of that list must be a choice.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUESTS,
  senderMayCall,
  WINDOWS,
  type WindowKind,
} from "../../../desktop/host-interface.ts";
import {
  createRouter,
  type LinkInterface,
  type MainHandlers,
  type Target,
} from "../../../desktop/main/router.ts";
import { CHANNEL_ID } from "./rig.ts";

const SETTINGS = { content: { kind: "form", form: { is: "settings", channel: CHANNEL_ID } } };

/** A router whose `window:open` records what reaches it; a window of `kind`, and the origin its frame has. */
function harness(kind: WindowKind) {
  const opened: unknown[] = [];
  const router = createRouter({
    main: {
      openWindow: (_from: unknown, argument: unknown) => {
        opened.push(argument);
        return undefined;
      },
    } as unknown as MainHandlers,
    link: {} as LinkInterface,
  });
  const target: Target = { id: 1, send: () => {}, once: () => {}, on: () => {} };
  router.add(target, kind);
  return {
    opened,
    route: () => router.route({ id: 1, origin: WINDOWS[kind].origin }, "window:open", [SETTINGS]),
  };
}

test("the shape the composer's page sends to open the settings is the contract's", () => {
  assert.equal(REQUESTS["window:open"].arg?.is(SETTINGS), true);
});

test("the main window, which hosts the channel, thread and panel composers, may open the channel's settings", async () => {
  const h = harness("main");
  await h.route();
  assert.deepEqual(h.opened, [SETTINGS]);
  assert.equal(senderMayCall("main", null, "window:open", SETTINGS), true);
});

test("the composer's own window is refused window:open by the router, so its page shows a notice instead", async () => {
  const h = harness("composer");
  await assert.rejects(h.route(), /refused: window:open \(not allowed\)/);
  assert.deepEqual(h.opened, []);
  assert.equal(senderMayCall("composer", null, "window:open", SETTINGS), false);
  assert.equal(senderMayCall("composer", { channel: CHANNEL_ID }, "window:open", SETTINGS), false);
});
