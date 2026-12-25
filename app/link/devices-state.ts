/**
 * What `link:devices` carries (P1 design 3.2), built from what the link holds: the package's device
 * list, the pairing store's state and the names read.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type { AppEffect, NameShown } from "../../src/protocol/index.ts";
import { KIND_DEVICE_NAME } from "../../src/protocol/kinds.ts";
import type { DevicesState } from "../host-interface.ts";
import type { PairingState } from "./pairing-store.ts";

export const NO_DEVICES: DevicesState = {
  rows: [],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
};

/** What the list is built from. A device is named by its id in hex, as the pairing store names it. */
export interface DevicesRead {
  /** The newest `devices` effect of the running connection; none until the log is read. */
  snapshot?: Pick<Extract<AppEffect, { do: "devices" }>, "devices" | "self"> | undefined;
  state?: PairingState | undefined;
  /** The names the running connection shows (`takeDeviceNames`). */
  names: ReadonlyMap<string, string>;
  /** The device the pending entry adds; none for a removal's entry. */
  pendingAdd?: string | undefined;
  /** The avatars of the pairing store. */
  avatars: Record<string, Uint8Array>;
  /** The pending card edits of the pairing store. */
  cards: DevicesState["cards"];
}

/** Applies a `names` effect to the device names shown: it is a delta, and `null` shows none. */
export function takeDeviceNames(names: Map<string, string>, shown: readonly NameShown[]): void {
  for (const { kind, target, name } of shown) {
    if (kind !== KIND_DEVICE_NAME) continue;
    if (name === null) names.delete(toHex(target));
    else names.set(toHex(target), name);
  }
}

/** The rows and what is in progress, or `undefined` while there is no list to draw. */
function listed({ snapshot, state, names, pendingAdd }: DevicesRead) {
  if (!snapshot || !state) return undefined;
  const self = toHex(snapshot.self);
  const active = new Set(snapshot.devices.filter((d) => d.active).map((d) => toHex(d.id)));
  const removal = state.removal;
  const removing = removal?.devices.map(toHex) ?? [];
  const earlier = state.earlier && toHex(state.earlier);
  const rows: DevicesState["rows"] = [...snapshot.devices]
    .sort((a, b) => b.position - a.position)
    .map((device) => {
      const id = toHex(device.id);
      const by = device.addedBy && toHex(device.addedBy);
      const seen = state.seen[id];
      return {
        id,
        kind: device.kind,
        label: names.get(id) ?? state.labels[id],
        shortForm: device.short,
        adder: !by
          ? { is: "none" }
          : active.has(by)
            ? { is: "device", id: by }
            : { is: "removed-device" },
        position: device.position,
        active: device.active,
        isThisMac: id === self,
        // The store keeps seconds; a time crosses to a page in milliseconds.
        seenAt: seen === undefined ? undefined : seen * 1000,
        onlyHolderEpochs: device.onlyHolder.length,
        addedWhileRemoving:
          !!removal && removing.includes(id) && device.position >= removal.length && by !== self,
        isEarlierKeys: device.active && id === earlier,
      };
    });
  const times = rows.flatMap((row) => row.seenAt ?? []);
  return {
    rows,
    pendingEntry: !!state.pending,
    pendingAddName: state.pending && pendingAdd ? state.labels[pendingAdd] : undefined,
    removing: removing.filter((id) => active.has(id)),
    seenTogether: new Set(times).size < times.length,
  };
}

/**
 * The state to publish after `previous`. With no list read (a new connection's, until its log is),
 * the rows of `previous` stay; the notes, avatars and card edits are the store's alone and show at
 * once. The notice is the caller's, carried over.
 */
export function devicesState(previous: DevicesState, read: DevicesRead): DevicesState {
  const gone = new Set(
    read.snapshot?.devices.filter((d) => !d.active).map((d) => toHex(d.id)) ?? [],
  );
  const kept = <T>(byBot: Record<string, T>) =>
    Object.fromEntries(Object.entries(byBot).filter(([id]) => !gone.has(id)));
  return {
    ...previous,
    ...listed(read),
    notes: Object.fromEntries(
      Object.entries(read.state?.bots ?? {}).filter(
        ([, note]) => note.name !== undefined || note.description !== undefined,
      ),
    ),
    avatars: kept(read.avatars),
    cards: kept(read.cards),
  };
}

/**
 * The device a notice is about: a name the owner gave it, else its kind and short form, else nothing
 * known. `addKind` is what an add's own entry says the device is: the log does not list a device
 * whose add is refused, so nothing else knows it.
 */
export function deviceSubject(
  id: string,
  { snapshot, state, names }: DevicesRead,
  addKind?: "app" | "bot",
): NonNullable<DevicesState["notice"]>["subject"] {
  const device = snapshot?.devices.find((d) => toHex(d.id) === id);
  const label = state?.bots[id]?.name ?? names.get(id) ?? state?.labels[id];
  if (label !== undefined) {
    const kind = device?.kind ?? addKind ?? (state?.bots[id] ? "bot" : "app");
    return { is: "label", label, kind, id };
  }
  if (!device) return { is: "unknown" };
  return { is: "short-form", kind: device.kind, shortForm: device.short };
}
