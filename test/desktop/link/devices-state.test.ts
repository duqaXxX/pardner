/**
 * What `link:devices` carries (P1 design 3.2): the cases
 * that judge the published list, over values.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type DevicesRead,
  deviceSubject,
  devicesState,
  NO_DEVICES,
  takeDeviceNames,
} from "../../../app/link/devices-state.ts";
import type { PairingState } from "../../../app/link/pairing-store.ts";
import type { DeviceView } from "../../../src/protocol/index.ts";

const bytes = (n: number, length = 32) => new Uint8Array(length).fill(n);
const hex = (n: number) => Buffer.from(bytes(n)).toString("hex");
const [FIRST, A, B, S] = [1, 2, 3, 4];

const device = (id: number, position: number, over: Partial<DeviceView> = {}): DeviceView => ({
  id: bytes(id),
  kind: "app",
  active: true,
  addedBy: bytes(FIRST),
  position,
  onlyHolder: [],
  short: `short-${id}`,
  ...over,
});

const paired = (over: Partial<PairingState> = {}): PairingState => ({
  stage: "paired",
  relay: { host: "relay.example", port: 8443, key: bytes(9, 65) },
  person: bytes(8),
  labels: { [hex(A)]: "Studio Mac" },
  seen: {},
  bots: {},
  ...over,
});

/** The first device, A (removed), B, and S which A added: S is the only holder of two epochs. */
const log = (): DeviceView[] => [
  device(FIRST, 0, { addedBy: null }),
  device(A, 1, { active: false }),
  device(B, 2),
  device(S, 3, {
    addedBy: bytes(A),
    onlyHolder: [
      { channel: bytes(5), epoch: bytes(6) },
      { channel: bytes(5), epoch: bytes(7) },
    ],
  }),
];

const read = (over: Partial<DevicesRead> = {}): DevicesRead => ({
  snapshot: { devices: log(), self: bytes(FIRST) },
  state: paired(),
  names: new Map(),
  avatars: {},
  cards: {},
  ...over,
});

const row = (state: ReturnType<typeof devicesState>, id: number) => {
  const found = state.rows.find((r) => r.id === hex(id));
  assert.ok(found);
  return found;
};

test("the list is newest first, with labels, adder, position and this Mac", () => {
  const state = devicesState(NO_DEVICES, read());
  assert.deepEqual(
    state.rows.map((r) => r.position),
    [3, 2, 1, 0],
  );
  const [s, b, a, first] = [S, B, A, FIRST].map((id) => row(state, id));
  assert.equal(a?.label, "Studio Mac");
  assert.equal(b?.label, undefined);
  assert.equal(a?.shortForm, `short-${A}`);
  assert.equal(a?.kind, "app");
  assert.deepEqual([a?.active, b?.active, s?.active, first?.active], [false, true, true, true]);
  assert.deepEqual(first?.adder, { is: "none" });
  assert.deepEqual(b?.adder, { is: "device", id: hex(FIRST) });
  assert.deepEqual(s?.adder, { is: "removed-device" }, "its adder, A, is not active");
  assert.deepEqual(
    [first, a, b, s].map((r) => r?.isThisMac),
    [true, false, false, false],
  );
  assert.deepEqual([s?.onlyHolderEpochs, b?.onlyHolderEpochs], [2, 0]);
  assert.equal(state.pendingEntry, false);
  assert.equal(state.pendingAddName, undefined);
  assert.deepEqual(state.removing, []);
  assert.equal(state.seenTogether, false);
  assert.ok(state.rows.every((r) => r.seenAt === undefined && !r.addedWhileRemoving));
});

test("a name the link shows replaces the label, and leaving shows the label again", () => {
  const names = new Map<string, string>();
  takeDeviceNames(names, [
    { kind: 16, target: bytes(A), name: "Mac Studio" },
    { kind: 16, target: bytes(B), name: "Mac mini" },
    { kind: 14, target: bytes(S), name: "a channel's name" },
  ]);
  const state = devicesState(NO_DEVICES, read({ names }));
  assert.equal(row(state, A).label, "Mac Studio");
  assert.equal(row(state, B).label, "Mac mini");
  assert.equal(row(state, S).label, undefined);
  takeDeviceNames(names, [{ kind: 16, target: bytes(A), name: null }]);
  assert.equal(row(devicesState(state, read({ names })), A).label, "Studio Mac");
});

test("the earlier device of a recovery is marked while it is active", () => {
  const state = paired({ earlier: bytes(B) });
  const shown = devicesState(NO_DEVICES, read({ state }));
  assert.deepEqual(
    shown.rows.filter((r) => r.isEarlierKeys).map((r) => r.id),
    [hex(B)],
  );
  const gone = log().map((d) => (d.position === 2 ? { ...d, active: false } : d));
  const after = devicesState(
    shown,
    read({ state, snapshot: { devices: gone, self: bytes(FIRST) } }),
  );
  assert.ok(after.rows.every((r) => !r.isEarlierKeys));
});

test("the time an add was first read crosses in milliseconds; two at one moment were seen together", () => {
  const seen = (b: number) =>
    paired({ seen: { [hex(FIRST)]: 5000, [hex(A)]: 5000.25, [hex(B)]: b } });
  const apart = devicesState(NO_DEVICES, read({ state: seen(9000) }));
  assert.deepEqual(
    apart.rows.map((r) => r.seenAt),
    [undefined, 9_000_000, 5_000_250, 5_000_000],
  );
  assert.equal(apart.seenTogether, false);
  assert.equal(devicesState(NO_DEVICES, read({ state: seen(5000) })).seenTogether, true);
});

test("a removal in progress lists what is still active and marks what was added during it", () => {
  const state = paired({
    // The log was 2 long when the removal began: B (added by this Mac) and S (by another) came after.
    removal: { devices: [bytes(S), bytes(A), bytes(B)], length: 2, left: [] },
  });
  const shown = devicesState(NO_DEVICES, read({ state }));
  assert.deepEqual(shown.removing, [hex(S), hex(B)], "in the order they go, A already gone");
  assert.deepEqual(
    shown.rows.filter((r) => r.addedWhileRemoving).map((r) => r.id),
    [hex(S)],
    "this Mac's own add is not marked, nor one from before the removal",
  );
});

test("a pending entry shows, with the name of the device an add names", () => {
  const state = paired({ pending: { signed: bytes(1, 10), sig: bytes(1, 64), id: bytes(1) } });
  const add = devicesState(NO_DEVICES, read({ state, pendingAdd: hex(A) }));
  assert.equal(add.pendingEntry, true);
  assert.equal(add.pendingAddName, "Studio Mac");
  const removal = devicesState(add, read({ state }));
  assert.equal(removal.pendingEntry, true);
  assert.equal(removal.pendingAddName, undefined);
  const gone = devicesState(add, read({ pendingAdd: hex(A) }));
  assert.equal(gone.pendingEntry, false);
  assert.equal(gone.pendingAddName, undefined);
});

test("notes and avatars show from the store before the log is read", () => {
  const picture = bytes(7, 4);
  const state = paired({ bots: { [hex(A)]: { name: "Builder" }, [hex(B)]: {} } });
  const shown = devicesState(
    NO_DEVICES,
    read({ snapshot: undefined, state, avatars: { [hex(A)]: picture } }),
  );
  assert.deepEqual(shown.rows, []);
  assert.deepEqual(shown.notes, { [hex(A)]: { name: "Builder" } });
  assert.deepEqual(shown.avatars, { [hex(A)]: picture });
});

test("a bot the log lists as inactive shows no avatar; one it does not name keeps its own", () => {
  const avatars = { [hex(A)]: bytes(1, 4), [hex(B)]: bytes(2, 4), [hex(9)]: bytes(3, 4) };
  const shown = devicesState(NO_DEVICES, read({ avatars }));
  assert.deepEqual(Object.keys(shown.avatars).sort(), [hex(B), hex(9)]);
});

test("pending card edits show from the store before the log is read, and a removed bot shows none", () => {
  const cards = { [hex(A)]: { name: "Rosie" }, [hex(B)]: { picture: null } };
  const early = devicesState(NO_DEVICES, read({ snapshot: undefined, cards }));
  assert.deepEqual(early.cards, cards);
  const shown = devicesState(early, read({ cards }));
  assert.deepEqual(Object.keys(shown.cards), [hex(B)]);
});

test("without a log to read, the rows of the last one stay, and so does the notice", () => {
  const notice = { is: "add-refused" as const, subject: { is: "unknown" as const } };
  const before = { ...devicesState(NO_DEVICES, read()), notice };
  const reconnecting = devicesState(before, read({ snapshot: undefined }));
  assert.deepEqual(reconnecting.rows, before.rows);
  assert.deepEqual(reconnecting.notice, notice);
  assert.deepEqual(devicesState(before, read()).notice, notice);
});

test("a notice names a device by the owner's name, the link's, the label, or its short form", () => {
  const names = new Map([[hex(B), "Mac mini"]]);
  const state = paired({ bots: { [hex(S)]: { name: "Builder" } } });
  const at = read({ state, names });
  assert.deepEqual(deviceSubject(hex(S), at), {
    is: "label",
    label: "Builder",
    kind: "app",
    id: hex(S),
  });
  assert.deepEqual(deviceSubject(hex(B), at), {
    is: "label",
    label: "Mac mini",
    kind: "app",
    id: hex(B),
  });
  assert.deepEqual(deviceSubject(hex(FIRST), at), {
    is: "short-form",
    kind: "app",
    shortForm: `short-${FIRST}`,
  });
  assert.deepEqual(deviceSubject(hex(9), at), { is: "unknown" });
});

test("a refused add is not in the log: its kind is the entry's, else what the store knows of it", () => {
  const state = paired({
    labels: { [hex(9)]: "New one", [hex(10)]: "Other" },
    bots: { [hex(10)]: {} },
  });
  const kindOf = (id: number, addKind?: "app" | "bot") => {
    const subject = deviceSubject(hex(id), read({ state }), addKind);
    assert.ok(subject.is === "label");
    return subject.kind;
  };
  assert.equal(kindOf(9, "bot"), "bot");
  assert.equal(kindOf(9), "app");
  assert.equal(kindOf(10), "bot");
});
