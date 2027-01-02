/**
 * The wire between the main process and the link (P1 design 2.1, `app/link-wire.ts`): each
 * message of the table is accepted in its good forms and refused in every wrong one, and a
 * message of one direction is no message of the other. Both ends hold the other's messages as
 * untrusted: a link that crashed halfway, or a main process with a defect, must not make the
 * other act on a malformed one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { REQUESTS } from "../../app/host-interface.ts";
import { isToLink, isToMain, LINK_EVENTS, type ToLink, type ToMain } from "../../app/link-wire.ts";
import { GOOD, ID, wrongShapes } from "./good-arguments.ts";

const DATA = "/data/app support/io.github.duqaxxx.pardner.desktop.dev";

const goodToLink: ToLink[] = [
  { is: "init", data: DATA, set: "release" },
  { is: "init", data: DATA, set: "dev", ownName: "Studio" },
  { is: "call", id: 0, channel: "pairing:retry", window: 1, argument: undefined },
  { is: "call", id: 7, channel: "channels:alone", window: 12, argument: { channel: ID } },
  { is: "network-up" },
  { is: "stop" },
  { is: "stop", erasing: true },
];
const goodToMain: ToMain[] = [
  { is: "ready" },
  { is: "stopped" },
  { is: "result", id: 3, value: { is: "ended" } },
  { is: "result", id: 3, value: undefined },
  { is: "fault", id: 3, why: "not built" },
  { is: "event", event: "link:light", payload: "connected" },
  { is: "event", event: "link:reading", payload: { is: "reset" }, to: 4 },
  { is: "event", event: "link:present", payload: null },
];

test("each message of each direction is accepted in its good forms", () => {
  for (const message of goodToLink) assert.equal(isToLink(message), true, inspect(message));
  for (const message of goodToMain) assert.equal(isToMain(message), true, inspect(message));
});

test("a message of one direction is no message of the other", () => {
  for (const message of goodToLink) assert.equal(isToMain(message), false, inspect(message));
  for (const message of goodToMain) assert.equal(isToLink(message), false, inspect(message));
});

test("what is no message is refused: a value of another kind, a class, a prototype that holds the word, an unknown word", () => {
  class Stop {
    is = "stop";
  }
  const hostile: unknown[] = [
    undefined,
    null,
    0,
    "stop",
    true,
    [],
    [{ is: "stop" }],
    () => ({ is: "stop" }),
    Symbol("stop"),
    new Stop(),
    Object.create({ is: "stop" }),
    {},
    { is: "unknown" },
    { is: "Stop" },
    { is: ["stop"] },
    { is: "stop", extra: 1 },
    { is: "stop", erasing: 1 },
    { is: "stop", constructor: Symbol("x") },
    JSON.parse('{"is":"stop","__proto__":{"is":"stop"}}'),
    new Map([["is", "stop"]]),
  ];
  for (const value of hostile) {
    assert.equal(isToLink(value), false, `to link ${inspect(value)}`);
    assert.equal(isToMain(value), false, `to main ${inspect(value)}`);
  }
  // One own, enumerable `is` and no more makes a message of the right word.
  assert.equal(isToLink(Object.assign(Object.create(null), { is: "stop" })), true);
});

const refusedToLink = (message: unknown, why: string) =>
  assert.equal(isToLink(message), false, `${why}: ${inspect(message)}`);
const refusedToMain = (message: unknown, why: string) =>
  assert.equal(isToMain(message), false, `${why}: ${inspect(message)}`);

test("init takes an absolute data folder, one of the two sets and a name of 1 to 256 units", () => {
  const init = { is: "init", data: DATA, set: "release" };
  for (const data of [
    "",
    "relative/path",
    "./a",
    "~/a",
    " /a",
    "/",
    "/a\0b",
    `/${"a".repeat(4096)}`,
    1,
    null,
  ])
    refusedToLink({ ...init, data }, `data ${inspect(data)}`);
  assert.equal(isToLink({ ...init, data: "/a" }), true);
  assert.equal(isToLink({ ...init, data: `/${"a".repeat(4095)}` }), true);
  for (const set of ["", "Release", "prod", "toString", 1, undefined, null])
    refusedToLink({ ...init, set }, `set ${inspect(set)}`);
  for (const ownName of ["", "x".repeat(257), 1, null, [], {}])
    refusedToLink({ ...init, ownName }, `ownName ${inspect(ownName)}`);
  assert.equal(isToLink({ ...init, ownName: "x".repeat(256) }), true);
  assert.equal(isToLink({ ...init, ownName: undefined }), true);
  for (const pushFolder of ["", "/", "group", 1, null, {}])
    refusedToLink({ ...init, pushFolder }, `pushFolder ${inspect(pushFolder)}`);
  assert.equal(isToLink({ ...init, pushFolder: "/group/io.example.app/push" }), true);
  refusedToLink({ is: "init", set: "dev" }, "no data");
  refusedToLink({ is: "init", data: DATA }, "no set");
});

test("a call names a request of the link, a window, an id, and an argument that fits the request's own shape", () => {
  const call = {
    is: "call",
    id: 1,
    channel: "channels:alone",
    window: 2,
    argument: { channel: ID },
  };
  assert.equal(isToLink(call), true);
  // Each of the 41 requests of the link takes its good arguments, and a request with none takes none.
  const links = Object.entries(REQUESTS_OF_LINK());
  assert.ok(links.length > 40, `${links.length} requests`);
  for (const [channel, arg] of links) {
    for (const argument of arg === null ? [undefined] : (GOOD[channel] ?? []))
      assert.equal(isToLink({ is: "call", id: 1, channel, window: 2, argument }), true, channel);
    if (arg === null) {
      for (const argument of [{}, null, 0, "", [], false])
        refusedToLink({ is: "call", id: 1, channel, window: 2, argument }, `${channel} takes none`);
    } else {
      refusedToLink({ is: "call", id: 1, channel, window: 2 }, `${channel} with no argument`);
      for (const good of GOOD[channel] ?? [])
        for (const { where, bad } of wrongShapes(good, channel))
          refusedToLink(
            { is: "call", id: 1, channel, window: 2, argument: bad },
            `${channel} ${where}`,
          );
    }
  }
  // A channel that is not the link's: the main process's, none, or a name the table's prototype has.
  for (const channel of [
    "app:info",
    "window:open",
    "menu:pop",
    "prefs:get",
    "",
    "unknown",
    "link:phase",
    "toString",
    "constructor",
    "__proto__",
    "hasOwnProperty",
    "pairing:retry ",
    "PAIRING:RETRY",
    1,
    null,
    undefined,
    ["pairing:retry"],
  ])
    refusedToLink({ ...call, channel, argument: undefined }, `channel ${inspect(channel)}`);
  for (const id of [-1, 1.5, Number.NaN, Infinity, 2 ** 32 + 1, "1", null, undefined])
    refusedToLink({ ...call, id }, `id ${inspect(id)}`);
  assert.equal(isToLink({ ...call, id: 2 ** 32 }), true);
  for (const window of [-1, 1.5, Number.NaN, 2 ** 31 + 1, "1", null, undefined])
    refusedToLink({ ...call, window }, `window ${inspect(window)}`);
  refusedToLink({ ...call, extra: 1 }, "an unknown key");
  const { channel: _, ...noChannel } = call;
  refusedToLink(noChannel, "no channel");
});

test("a result and a fault answer an id; a fault's reason is a short lower-case word and never text", () => {
  for (const id of [-1, 1.5, Number.NaN, 2 ** 32 + 1, "1", null, undefined])
    refusedToMain({ is: "result", id, value: 1 }, `result id ${inspect(id)}`);
  refusedToMain({ is: "result", value: 1 }, "result with no id");
  refusedToMain({ is: "result", id: 1, value: 1, extra: 1 }, "result with a key beside");
  refusedToMain({ is: "fault", id: 1 }, "fault with no reason");
  for (const why of [
    "",
    " ",
    "Not built",
    "not  built",
    "not built ",
    " not built",
    "not\nbuilt",
    "x".repeat(65),
    "has,punctuation",
    'quote"s',
    "path/like",
    "émoji",
    "refused: channels:send (wrong shape)",
    1,
    null,
    { why: "x" },
  ])
    refusedToMain({ is: "fault", id: 1, why }, `why ${inspect(why)}`);
  for (const why of ["failed", "not built", "wrong-shape", "x".repeat(64), "a1 b2-c3"])
    assert.equal(isToMain({ is: "fault", id: 1, why }), true, why);
});

test("an event is one the link sends, to every window or to one", () => {
  assert.deepEqual([...LINK_EVENTS].sort(), [
    "link:channels",
    "link:devices",
    "link:light",
    "link:phase",
    "link:present",
    "link:reading",
    "link:relay",
  ]);
  for (const event of LINK_EVENTS)
    assert.equal(isToMain({ is: "event", event, payload: null }), true, event);
  // `link:gate` is the router's (`publishPhase`), the others are the main process's own.
  for (const event of [
    "link:gate",
    "prefs:changed",
    "window:content-changed",
    "",
    "constructor",
    "__proto__",
    "link:phase ",
    1,
    null,
    undefined,
  ])
    refusedToMain({ is: "event", event, payload: null }, `event ${inspect(event)}`);
  for (const to of [-1, 1.5, Number.NaN, 2 ** 31 + 1, "1", null])
    refusedToMain(
      { is: "event", event: "link:light", payload: "connected", to },
      `to ${inspect(to)}`,
    );
  assert.equal(isToMain({ is: "event", event: "link:light", payload: "connected", to: 0 }), true);
  refusedToMain(
    { is: "event", event: "link:light", payload: "connected", extra: 1 },
    "a key beside",
  );
});

/** Each request of the link with the shape of its argument. */
function REQUESTS_OF_LINK() {
  return Object.fromEntries(
    Object.entries(REQUESTS)
      .filter(([, request]) => request.to === "link")
      .map(([channel, request]) => [channel, request.arg]),
  );
}
