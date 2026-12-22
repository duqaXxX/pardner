/**
 * The drafts and a restart of the link (P7 plan 5.5, ledger of U1 round 1 row 1): the link's process ends and is forked again, which is
 * no pairing ending, so the drafts stay. Run through the product's own path: the real link client over a process played by hand, its phases
 * going to the real store through `followingPhases`, the function `app.ts` hands the client. A test that gave the store `restart: true`
 * itself would pass whatever the client did.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { type TestContext, test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import type { ToLink } from "../../../app/link-wire.ts";
import { createDrafts, endsPairing, followingPhases } from "../../../app/main/composer-drafts.ts";
import { createLinkClient } from "../../../app/main/link-client.ts";
import type { Sender } from "../../../app/main/router.ts";
import { nodeTime } from "../../../desktop/link-node/time.ts";

const ID = "ab".repeat(32);
const PLACE = { channel: ID };
const MAIN: Sender = { id: 1, kind: "main", binding: null };

class FakeProcess extends EventEmitter {
  postMessage(_message: ToLink): void {}
  kill(): boolean {
    return true;
  }
}

/** A client over fake processes whose phases reach a real store of drafts, the timers moved by hand. */
function rig(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const processes: FakeProcess[] = [];
  const phases: Phase[] = [];
  const drafts = createDrafts({
    router: { deliverTo: () => {} },
    send: async () => ({ is: "queued", name: "n" }),
  });
  const followed: Phase[] = [];
  const publish = followingPhases({ publishPhase: (phase) => void phases.push(phase) }, drafts, {
    phase: (phase) => void followed.push(phase),
  });
  const client = createLinkClient({
    ...nodeTime,
    fork: () => {
      const process = new FakeProcess();
      processes.push(process);
      return process;
    },
    init: { data: "/tmp/data", set: "dev", ownName: "mini" },
    router: { deliver: () => {}, deliverTo: () => {}, publishPhase: publish },
  });
  const type = (text: string) => {
    const { generation } = drafts.draft(MAIN, { place: PLACE });
    drafts.set(MAIN, { place: PLACE, generation, text, markers: [] });
  };
  return {
    client,
    drafts,
    phases,
    followed,
    processes,
    type,
    text: () => drafts.draft(MAIN, { place: PLACE }).text,
    /** What the newest process tells the main process. */
    says: (phase: Phase) =>
      processes.at(-1)?.emit("message", { is: "event", event: "link:phase", payload: phase }),
    /** The newest process ends, and the client forks the next after its delay. */
    restarts(after = 1000) {
      const before = processes.length;
      processes.at(-1)?.emit("exit", 1);
      now += after;
      t.mock.timers.tick(after);
      assert.equal(processes.length, before + 1, "forked again");
    },
  };
}

test("a link process that ends is a restart: its own starting drops no draft, and the phases after it are the child's", (t) => {
  const r = rig(t);
  r.says({ is: "paired" });
  r.type("an unsent message");
  r.restarts();
  assert.deepEqual(r.phases.at(-1), { is: "starting" }, "the client said the link is starting");
  assert.equal(r.text(), "an unsent message");
  r.says({ is: "paired" });
  assert.equal(r.text(), "an unsent message");
  // Two restarts in a row: each starting is the client's.
  r.restarts(2000);
  r.restarts(4000);
  assert.equal(r.text(), "an unsent message");
  assert.deepEqual(r.followed, r.phases, "the windows are told every phase too");
  assert.deepEqual(r.followed.filter(endsPairing), [], "and none of a restart ends the pairing");
});

test("the first starting a re-forked process tells is a replay of the restart, and drops nothing", (t) => {
  const r = rig(t);
  r.says({ is: "paired" });
  r.type("kept");
  r.restarts();
  r.says({ is: "starting" });
  assert.equal(r.text(), "kept");
  r.says({ is: "paired" });
  assert.equal(r.text(), "kept");
});

test("a starting that comes after a phase of the child is the pairing's own and drops the drafts", (t) => {
  const r = rig(t);
  r.says({ is: "paired" });
  r.type("gone");
  r.restarts();
  r.says({ is: "fault", kind: "failed", advice: "Retry." });
  assert.equal(r.text(), "gone", "a failed fault drops nothing, as Swift's");
  r.says({ is: "starting" });
  assert.equal(r.text(), "", "the Retry's starting is a new pairing's start");
});

test("a pairing that ends drops the drafts, and so does a first starting with no restart before it", (t) => {
  const r = rig(t);
  r.says({ is: "paired" });
  r.type("one");
  r.says({ is: "unpaired" });
  assert.equal(r.text(), "");
  r.type("two");
  r.says({ is: "starting" });
  assert.equal(r.text(), "", "no process ended: the child's starting is the pairing's");
});

test("a pairing ends at every phase but paired, a starting and a failed fault", () => {
  const ends: Record<Exclude<Phase["is"], "fault">, boolean> = {
    starting: false,
    paired: false,
    "setting-up": true,
    removed: true,
    "keys-missing": true,
    unpaired: true,
    sheet: true,
    enrolling: true,
    joining: true,
    recovering: true,
    "put-back": true,
    "link-faulted": true,
  };
  for (const [is, ended] of Object.entries(ends))
    assert.equal(endsPairing({ is } as Phase), ended, is);
  assert.equal(endsPairing({ is: "fault", kind: "failed", advice: "" }), false);
  assert.equal(endsPairing({ is: "fault", kind: "malformed-store", advice: "" }), true);
});

test("after the link stopped five times, Retry forks it again and that starting is a restart too", async (t) => {
  const r = rig(t);
  r.says({ is: "paired" });
  r.type("kept through the faults");
  for (let n = 0; n < 4; n++) r.restarts(1000 * 2 ** n);
  r.processes.at(-1)?.emit("exit", 1);
  assert.deepEqual(r.phases.at(-1)?.is, "fault");
  assert.equal(r.text(), "kept through the faults");
  const before = r.processes.length;
  await (r.client.link as unknown as Record<string, (from: Sender) => unknown>).retry?.(MAIN);
  assert.equal(r.processes.length, before + 1);
  assert.equal(r.text(), "kept through the faults");
});
