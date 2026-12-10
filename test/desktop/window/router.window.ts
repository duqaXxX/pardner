/**
 * The preload and the router in a real window (design 3.5): a page's calls come to the router with
 * their shape and their sender, and an event the router delivers reaches the page's listener as its
 * payload alone, only for a kind that hears it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

test("a page's calls reach the router with their shape, and its listeners hear the main window's events", async () => {
  const outcome = await runScenario({ name: "router-live" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as {
    requests: Record<string, { value?: unknown; error?: string }>;
    heard: Record<string, unknown[]>[];
    stopReturns: string;
  };
  const { requests } = live;
  assert.equal(requests.good?.value, false, "the handler answered: the panel was cancelled");
  assert.match(requests.wrongShape?.error ?? "", /refused: dialog:save \(wrong shape\)/);
  assert.match(requests.otherKind?.error ?? "", /refused: window:fit \(not allowed\)/);
  assert.equal(requests.recoveryKey?.value, null, "no sheet is showing");
  assert.deepEqual(requests.info?.value && Object.keys(requests.info.value), [
    "name",
    "version",
    "computerName",
    "userName",
  ]);
  // The listener got the payload alone (one argument, not the event with its sender); the phase
  // reached the main window, the gate (the panel's) and the light (which the main window hears) as said.
  assert.equal(live.stopReturns, "undefined", "an unsubscribe returns nothing of Electron's");
  assert.equal(live.heard.length, 3, JSON.stringify(live.heard));
  assert.equal(live.heard[0]?.onPrefsAgain?.length, 1, "the payload alone");
  assert.deepEqual(
    live.heard.map((entry) => Object.keys(entry)[0]),
    ["onPrefsAgain", "onPhase", "onLight"],
    "the stopped listener and the panel's gate heard nothing",
  );
  assert.deepEqual(live.heard[1]?.onPhase, [{ is: "paired" }]);
  assert.deepEqual(live.heard[2]?.onLight, ["connected"]);
});

test("a window opened after the events is told the state once its page has loaded, and again when it loads again", async () => {
  const outcome = await runScenario({ name: "router-late", options: { pages: testPages() } });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, { heard: "Dark", again: "Light" });
});
