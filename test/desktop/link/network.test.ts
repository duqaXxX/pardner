/** The network poll (P1 design 2.7, O4): a change of the machine's set of addresses is told, within 5 s. */
import assert from "node:assert/strict";
import type { networkInterfaces } from "node:os";
import { type TestContext, test } from "node:test";
import { watchNetwork } from "../../../desktop/link-node/network.ts";

type Interfaces = ReturnType<typeof networkInterfaces>;

/** Interfaces holding `addresses`, by interface name; `lo0`'s are internal, as the system marks them. */
const holding = (names: Record<string, string[]>): Interfaces =>
  Object.fromEntries(
    Object.entries(names).map(([name, addresses]) => [
      name,
      addresses.map(
        (address) =>
          ({ address, internal: name === "lo0" }) as NonNullable<Interfaces[string]>[number],
      ),
    ]),
  );

function watching(t: TestContext, start: Interfaces) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const state = { now: start, fails: false, told: 0, unread: 0 };
  const stop = watchNetwork(
    () => state.told++,
    () => state.unread++,
    () => {
      if (state.fails) throw new Error("uv_interface_addresses");
      return state.now;
    },
  );
  const turn = (ms = 5000) => t.mock.timers.tick(ms);
  return { state, stop, turn };
}

test("a change of the addresses is told once, at the next poll", (t) => {
  const { state, turn, stop } = watching(t, holding({ en0: ["10.0.0.2", "fe80::1"] }));
  turn(15_000);
  assert.equal(state.told, 0, "the state at the start is no news, and no change tells nothing");
  state.now = holding({ en0: ["192.168.1.9", "fe80::1"] });
  turn(4999);
  assert.equal(state.told, 0);
  turn(1);
  assert.equal(state.told, 1);
  turn(15_000);
  assert.equal(state.told, 1);
  stop();
});

test("the order of the addresses is no change; an address gone or an offline machine is", (t) => {
  const { state, turn, stop } = watching(t, holding({ en0: ["10.0.0.2"], en1: ["10.0.1.2"] }));
  state.now = holding({ en1: ["10.0.1.2"], en0: ["10.0.0.2"] });
  turn();
  assert.equal(state.told, 0);
  state.now = holding({ en0: ["10.0.0.2"] });
  turn();
  assert.equal(state.told, 1);
  state.now = {};
  turn();
  assert.equal(state.told, 2);
  stop();
});

test("loopback and link-local addresses are left out: they come and go with no change of network", (t) => {
  const { state, turn, stop } = watching(t, holding({ en0: ["10.0.0.2"] }));
  state.now = holding({
    lo0: ["127.0.0.1", "::1"],
    en0: ["10.0.0.2", "fe80::1"],
    awdl0: ["fe90::2"],
    llw0: ["fea0::3"],
    utun0: ["febf::4"],
  });
  turn();
  state.now = holding({ en0: ["10.0.0.2"] });
  turn();
  assert.equal(state.told, 0);
  // The addresses on each side of fe80::/10 count.
  for (const [told, address] of ["fe7f::1", "fec0::1", "2001:db8::1"].entries()) {
    state.now = holding({ en0: ["10.0.0.2", address] });
    turn();
    assert.equal(state.told, told + 1, address);
  }
  stop();
});

test("a read that fails is noted, tells nothing and the poll goes on", (t) => {
  const { state, turn, stop } = watching(t, holding({ en0: ["10.0.0.2"] }));
  state.fails = true;
  turn();
  assert.deepEqual([state.told, state.unread], [0, 1]);
  state.fails = false;
  state.now = holding({ en0: ["10.0.0.3"] });
  turn();
  assert.equal(state.told, 1);
  stop();
});

test("a first read that fails makes the first set read the one compared with", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let fails = true;
  let told = 0;
  const stop = watchNetwork(
    () => told++,
    () => {},
    () => {
      if (fails) throw new Error("not yet");
      return holding({ en0: ["10.0.0.2"] });
    },
  );
  fails = false;
  t.mock.timers.tick(5000);
  assert.equal(told, 0);
  stop();
});

test("the first read's failure is told after the call, on a later turn, and not after the stop", async () => {
  let unread = 0;
  const watch = () =>
    watchNetwork(
      () => {},
      () => unread++,
      () => {
        throw new Error("uv_interface_addresses");
      },
    );
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const stop = watch();
  assert.equal(unread, 0);
  await turn();
  assert.equal(unread, 1);
  stop();
  watch()();
  await turn();
  assert.equal(unread, 1);
});

test("stopped, it polls no more", (t) => {
  const { state, turn, stop } = watching(t, holding({ en0: ["10.0.0.2"] }));
  stop();
  state.now = {};
  turn(60_000);
  assert.equal(state.told, 0);
});
