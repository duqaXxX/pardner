/**
 * The main process's side of the link (P1 design 2.1) over a process played by hand: the calls and their answers by id, the answers
 * while the link is down, its restarts, its stop and its events.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type Channel, type LinkChannel, REQUESTS } from "../../../app/host-interface.ts";
import { isToLink } from "../../../app/link-wire.ts";
import { createLinkClient, DOWN, REFUSED, STOPPED_ADVICE } from "../../../app/main/link-client.ts";
import { Refusal, type Router, type Sender } from "../../../app/main/router.ts";
import { nodeTime } from "../../../desktop/link-node/time.ts";
import { stillHeld } from "../../support/heap.ts";
import { FakeProcess } from "../../support/link-process.ts";
import { GOOD } from "../good-arguments.ts";

const CHANNELS = (Object.keys(REQUESTS) as Channel[]).filter(
  (channel): channel is LinkChannel => REQUESTS[channel].to === "link",
);
const FROM: Sender = { id: 7, kind: "main", binding: null };
const INIT = { data: "/tmp/data", set: "dev" as const, ownName: "mini" };
/** The requests a link that is down answers: the rest it refuses. */
const ANSWERED = CHANNELS.filter((channel) => DOWN[channel] !== REFUSED);

/** A client over fake processes, with timers and the monotonic clock moved by hand. */
function rig(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const processes: FakeProcess[] = [];
  const told: unknown[][] = [];
  const router: Pick<Router, "deliver" | "deliverTo" | "publishPhase"> = {
    deliver: (event, payload) => void told.push(["deliver", event, payload]),
    deliverTo: (id, event, payload) => void told.push(["deliverTo", id, event, payload]),
    publishPhase: (phase) => void told.push(["publishPhase", phase]),
  };
  const client = createLinkClient({
    ...nodeTime,
    fork: () => {
      const process = new FakeProcess();
      processes.push(process);
      return process;
    },
    init: INIT,
    router,
  });
  const methods = client.link as unknown as Record<
    string,
    (from: Sender, argument: unknown) => unknown
  >;
  return {
    client,
    processes,
    told,
    /** The newest process. */
    get link(): FakeProcess {
      return processes.at(-1) as FakeProcess;
    },
    call: (channel: LinkChannel, argument: unknown = GOOD[channel]?.[0]) =>
      methods[REQUESTS[channel].as]?.(FROM, argument),
    advance(ms: number): void {
      now += ms;
      t.mock.timers.tick(ms);
    },
    /** The process ends, and the client's next fork comes `after` milliseconds later and no sooner. */
    restartsAfter(after: number): void {
      const before = processes.length;
      this.link.exit();
      this.advance(after - 1);
      assert.equal(processes.length, before, `forked before ${after} ms`);
      this.advance(1);
      assert.equal(processes.length, before + 1, `not forked after ${after} ms`);
    },
  };
}

const faulted = ["publishPhase", { is: "fault", kind: "failed", advice: STOPPED_ADVICE }];

test("the link is forked at once, and `init` is the first message it gets", (t) => {
  const r = rig(t);
  assert.equal(r.processes.length, 1);
  assert.deepEqual(r.link.posted, [{ is: "init", ...INIT }]);
  assert.ok(isToLink(r.link.posted[0]));
});

test("every request of the link is posted as a call the wire accepts, and answered by the result of its id", async (t) => {
  const r = rig(t);
  const answers = CHANNELS.map((channel) => r.call(channel));
  const calls = r.link.calls();
  assert.deepEqual(
    calls.map((call) => call.channel),
    CHANNELS,
  );
  assert.equal(new Set(calls.map((call) => call.id)).size, CHANNELS.length);
  for (const call of calls) {
    assert.equal(call.window, FROM.id);
    assert.ok(isToLink(call), call.channel);
  }
  // Answered in the other order: the id says which.
  for (const call of calls.toReversed())
    r.link.say({ is: "result", id: call.id, value: `answer of ${call.channel}` });
  assert.deepEqual(
    await Promise.all(answers),
    CHANNELS.map((channel) => `answer of ${channel}`),
  );
});

test("a fault refuses the call, with the channel and the link's word and nothing of the argument", async (t) => {
  const r = rig(t);
  const answer = r.call("pairing:retype-secret", { text: "very-secret" }) as Promise<unknown>;
  r.link.say({ is: "fault", id: r.link.calls()[0]?.id, why: "not ready" });
  await assert.rejects(answer, (error: Error) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.message, "refused: pairing:retype-secret (not ready)");
    return true;
  });
});

test("a message of no shape of the wire, or of an id nobody waits for, answers nothing", async (t) => {
  const r = rig(t);
  let answered = false;
  const answer = (r.call("channels:alone") as Promise<unknown>).then((value) => {
    answered = true;
    return value;
  });
  const id = r.link.calls()[0]?.id as number;
  for (const message of [
    null,
    "text",
    { is: "result" },
    { is: "result", id: id + 1, value: true },
    { is: "fault", id, why: "A sentence, with a path" },
    { is: "event", event: "link:gate", payload: "paired" },
    { is: "ready" },
    { is: "stopped" },
  ])
    r.link.say(message);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, false);
  assert.deepEqual(r.told, []);
  assert.equal(r.link.kills, 0);
  r.link.say({ is: "result", id, value: true });
  assert.equal(await answer, true);
});

test("every request of the link has an answer for a link that is down, none of them a success", () => {
  assert.deepEqual(Object.keys(DOWN).sort(), [...CHANNELS].sort());
  // Its type holds each to the request's `Results` (`link-client.ts`); these are the words of the design.
  const notReady = { refused: "notReady" };
  const ended = { is: "ended" };
  const expected: Record<LinkChannel, unknown> = {
    "pairing:set-up": notReady,
    "pairing:retype-secret": notReady,
    "pairing:cancel": {
      is: "failed",
      why: "Pardner could not cancel: its link is not running. Retry, or quit Pardner and open it again.",
    },
    "pairing:pair-again": false,
    "pairing:retry": false,
    "pairing:join": notReady,
    "pairing:recover": notReady,
    // The phone's scan: `null` would say the code is no join code.
    "pairing:read-code": REFUSED,
    "pairing:answer-devices": false,
    "pairing:answer-new-key": notReady,
    "pairing:another-key": undefined,
    "pairing:quit-recovery": false,
    "pairing:recovery-done": undefined,
    "pairing:earlier-key": undefined,
    "pairing:give-up": undefined,
    "pairing:change-relay": notReady,
    "pairing:sheet-answer": undefined,
    "pairing:key-answer": undefined,
    "pairing:recovery-key": null,
    "devices:inspect": { is: "refused", refusal: { is: "not-ready" } },
    "devices:confirm-add": { refused: { is: "not-ready" } },
    "devices:confirm-removal": { refused: "not-ready" },
    "devices:handoff": null,
    "push:register": undefined,
    "push:leave": "left",
    "push:read": [],
    "bots:set-note": "not-ready",
    "bots:set-card": "not-ready",
    "bots:card-settled": "not-ready",
    "channels:create": ended,
    "channels:alone": false,
    "channels:own-alone-named": [],
    "channels:set-name": ended,
    "channels:person-name-fits": false,
    "channels:send": ended,
    "channels:delete-messages": ended,
    "channels:delete": ended,
    "channels:acknowledge": undefined,
    "profile:set": ended,
    "sections:arrange": ended,
    "files:fetch": ended,
    "link:sync": undefined,
    "history:page": ended,
    "history:floor": null,
    "history:drop": undefined,
    "search:candidates": ended,
    "search:open": ended,
    "search:stop": undefined,
  };
  assert.deepStrictEqual({ ...DOWN }, expected);
});

test("a link that ends answers every pending call with its channel's answer, and says it is starting", async (t) => {
  const r = rig(t);
  // The one refused has its own test.
  const answers = ANSWERED.map((channel) => r.call(channel));
  r.link.exit();
  assert.deepStrictEqual(
    await Promise.all(answers),
    ANSWERED.map((channel) => DOWN[channel]),
  );
  assert.deepEqual(r.told, [
    ["publishPhase", { is: "starting" }],
    ["deliver", "link:light", "reconnecting"],
  ]);
});

test("while the link is down a call is answered at once, and posted to no process", async (t) => {
  const r = rig(t);
  const dead = r.link;
  dead.exit();
  for (const channel of ANSWERED.filter((c) => c !== "pairing:retry"))
    assert.deepStrictEqual(await r.call(channel), DOWN[channel], channel);
  r.client.networkUp();
  assert.equal(dead.posted.length, 1, "the init alone");
  assert.equal(r.processes.length, 1);
});

test("a code is not read while the link is down: the request fails, never answered as no join code", async (t) => {
  const r = rig(t);
  const refused = /^Refusal: refused: pairing:read-code \(the link is not running\)$/;
  const pending = r.call("pairing:read-code") as Promise<unknown>;
  r.link.exit();
  await assert.rejects(pending, refused);
  await assert.rejects(async () => r.call("pairing:read-code"), refused);
  r.advance(1000);
  void r.client.stop();
  await assert.rejects(async () => r.call("pairing:read-code"), refused);
});

test("a late answer is dropped, and nothing of a dead process is heard", async (t) => {
  const r = rig(t);
  const first = r.call("channels:alone");
  const dead = r.link;
  const id = dead.calls()[0]?.id;
  r.restartsAfter(1000);
  assert.equal(await first, false);
  const second = r.call("channels:alone") as Promise<unknown>;
  r.told.length = 0;
  const next = r.link.calls()[0]?.id as number;
  assert.notEqual(next, id, "an id is never used again");
  dead.say({ is: "result", id: next, value: "from the dead" });
  dead.say({ is: "event", event: "link:present", payload: [] });
  dead.exit();
  assert.deepEqual(r.told, []);
  r.link.say({ is: "result", id: next, value: true });
  assert.equal(await second, true);
});

test("the link is forked again after 1 s, then 2, 4 and 8, and the fifth exit within 60 s ends it", (t) => {
  const r = rig(t);
  for (const delay of [1000, 2000, 4000, 8000]) {
    r.restartsAfter(delay);
    assert.deepEqual(r.link.posted, [{ is: "init", ...INIT }]);
  }
  r.told.length = 0;
  r.link.exit();
  assert.deepEqual(r.told.at(-1), faulted);
  r.advance(600_000);
  assert.equal(r.processes.length, 5);
});

test("the delay doubles to 30 s and no further, and is 1 s again after 60 s with no exit", (t) => {
  const r = rig(t);
  // Each process lives long enough that no five exits fall within 60 s, and short enough that the exits are a run.
  for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
    r.restartsAfter(delay);
    r.advance(Math.max(0, 30_000 - delay));
  }
  r.advance(30_001);
  r.restartsAfter(1000);
});

/** Four exits at 0, 1, 3 and 7 s of the run (each right after its fork), then a fifth at `last` ms. */
function fiveExits(t: TestContext, last: number) {
  const r = rig(t);
  for (const delay of [1000, 2000, 4000, 8000]) r.restartsAfter(delay);
  r.advance(last - 15_000);
  r.told.length = 0;
  r.link.exit();
  return r;
}

test("five exits count when the first is 60 s old", (t) => {
  assert.deepEqual(fiveExits(t, 60_000).told.at(-1), faulted);
});

test("five exits do not count when the first is older than 60 s", (t) => {
  const r = fiveExits(t, 60_001);
  assert.equal(r.told.length, 2, "starting and reconnecting, no fault");
  r.advance(16_000);
  assert.equal(r.processes.length, 6);
});

test("`pairing:retry` while the link is down forks it at once, and once", async (t) => {
  const r = rig(t);
  r.link.exit();
  r.told.length = 0;
  assert.equal(await r.call("pairing:retry"), true);
  assert.equal(r.processes.length, 2);
  assert.deepEqual(r.told, [["publishPhase", { is: "starting" }]]);
  assert.equal(r.link.calls().length, 0, "the main process answers it");
  r.advance(60_000);
  assert.equal(r.processes.length, 2, "the restart that was waiting is gone");
});

test("a retry after the fifth exit forks, and the count starts again", async (t) => {
  const r = rig(t);
  for (const delay of [1000, 2000, 4000, 8000]) r.restartsAfter(delay);
  r.link.exit();
  assert.equal(await r.call("pairing:retry"), true);
  assert.equal(r.processes.length, 6);
  r.restartsAfter(1000);
});

test("`pairing:retry` of a link that runs is its to answer", async (t) => {
  const r = rig(t);
  const answer = r.call("pairing:retry");
  assert.equal(r.processes.length, 1);
  r.link.say({ is: "result", id: r.link.calls()[0]?.id, value: true });
  assert.equal(await answer, true);
});

test("an event goes to every window, to one, or through the phase's own call", (t) => {
  const r = rig(t);
  const reading = { is: "loaded" };
  r.link.say({ is: "event", event: "link:reading", payload: reading });
  r.link.say({ is: "event", event: "link:reading", payload: reading, to: 12 });
  r.link.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  r.link.say({ is: "event", event: "link:phase", payload: { is: "removed" }, to: 0 });
  assert.deepEqual(r.told, [
    ["deliver", "link:reading", reading],
    ["deliverTo", 12, "link:reading", reading],
    ["publishPhase", { is: "paired" }],
    ["publishPhase", { is: "removed" }],
  ]);
});

test("a phase that is not one is dropped", (t) => {
  const r = rig(t);
  for (const payload of [null, undefined, "paired", {}, { is: 1 }]) {
    r.link.say({ is: "event", event: "link:phase", payload });
  }
  assert.deepEqual(r.told, []);
});

test("a network that comes up is told to the link", (t) => {
  const r = rig(t);
  r.client.networkUp();
  assert.deepEqual(r.link.posted.at(-1), { is: "network-up" });
  assert.ok(isToLink(r.link.posted.at(-1)));
});

test("a stop is posted once, and `stopped` ends the process with no restart", async (t) => {
  const r = rig(t);
  const pending = r.call("channels:send");
  const first = r.client.stop();
  const second = r.client.stop();
  assert.deepEqual(
    r.link.posted.filter((message) => message.is === "stop"),
    [{ is: "stop" }],
  );
  r.link.say({ is: "stopped" });
  await Promise.all([first, second]);
  assert.equal(r.link.kills, 1);
  assert.deepStrictEqual(await pending, DOWN["channels:send"]);
  r.link.exit();
  r.advance(600_000);
  assert.equal(r.link.kills, 1);
  assert.equal(r.processes.length, 1);
  assert.deepEqual(r.told, [], "no phase for a link the app stopped");
});

test("a link that does not answer its stop is killed after 5 s", async (t) => {
  const r = rig(t);
  let done = false;
  const stopped = r.client.stop().then(() => {
    done = true;
  });
  r.advance(4999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([r.link.kills, done], [0, false]);
  r.advance(1);
  await stopped;
  assert.equal(r.link.kills, 1);
});

test("a link that ends while it stops is not killed and not forked again", async (t) => {
  const r = rig(t);
  const stopped = r.client.stop();
  r.link.exit();
  await stopped;
  r.advance(600_000);
  assert.deepEqual([r.link.kills, r.processes.length, r.told.length], [0, 1, 0]);
});

test("after a stop nothing is posted and nothing forked, a retry included", async (t) => {
  const r = rig(t);
  const stopped = r.client.stop();
  // Also while the link has yet to answer the stop.
  for (const channel of ANSWERED)
    assert.deepStrictEqual(await r.call(channel), DOWN[channel], channel);
  r.client.networkUp();
  assert.deepEqual(
    r.link.posted.map((message) => message.is),
    ["init", "stop"],
  );
  r.link.say({ is: "stopped" });
  await stopped;
  assert.equal(await r.call("pairing:retry"), false);
  assert.equal(r.processes.length, 1);
});

test("a stop of a link that is down ends at once, and its waiting restart with it", async (t) => {
  const r = rig(t);
  r.link.exit();
  await r.client.stop();
  r.advance(600_000);
  assert.equal(r.processes.length, 1);
});

for (const by of ["stopped", "patience"] as const)
  test(`\`exited\` waits for the process to end, which comes after a \`stop\` ended by ${by}`, async (t) => {
    const r = rig(t);
    let ended = false;
    const stopping = r.client.stop();
    if (by === "stopped") r.link.say({ is: "stopped" });
    else r.advance(5000);
    await stopping;
    const exited = r.client.exited().then(() => {
      ended = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ended, false, "the process has been told to end, and has not");
    r.link.exit();
    await exited;
  });

test("`exited` of a link that is down resolves at once", async (t) => {
  const r = rig(t);
  r.link.exit();
  // The restart is waiting: no process runs.
  await r.client.stop();
  await r.client.exited();
});

test("`exited` of a process that ended while it stopped resolves at once", async (t) => {
  const r = rig(t);
  const stopping = r.client.stop();
  r.link.exit();
  await stopping;
  await r.client.exited();
});

test("`exited` is the last process's, after a restart", async (t) => {
  const r = rig(t);
  r.restartsAfter(1000);
  let ended = false;
  void r.client.stop();
  r.link.say({ is: "stopped" });
  const exited = r.client.exited().then(() => {
    ended = true;
  });
  r.processes[0]?.exit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ended, false);
  r.link.exit();
  await exited;
});

test("a fatal error of the process is heard, so that the main process does not throw it", (t) => {
  const r = rig(t);
  assert.doesNotThrow(() => r.link.emit("error", "FatalError", "somewhere", "a report"));
});

test("nothing of an argument or of a payload is held once it went on", async (t) => {
  const r = rig(t);
  r.link.keeps = false;
  const refs = ((): Record<string, WeakRef<object>> => {
    const argument = { text: "a message" };
    void r.call("pairing:retype-secret", argument);
    const payload = { is: "loaded" };
    r.link.say({ is: "event", event: "link:reading", payload });
    return { argument: new WeakRef(argument), payload: new WeakRef(payload) };
  })();
  r.told.length = 0; // the fake router's own copy
  assert.deepEqual(await stillHeld(refs), []);
});

test("the client prints nothing", () => {
  const source = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "app", "main", "link-client.ts"),
    "utf8",
  );
  assert.doesNotMatch(source, /console|process\.std(out|err)/);
});
