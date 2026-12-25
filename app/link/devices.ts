/**
 * The devices of a person and the bots' notes (device pairing design 3.3, 3.4, 3.6, 3.9, 3.10; P1
 * design 2.5): the list, the add with its one pending entry and the removal act.
 * Every act that changes the pairing takes a turn on the
 * core's one queue, and reads the pairing again after each wait. `recordDevice` alone writes outside
 * the queue: it reads and writes with no wait between. The recovery's requests, which the link's
 * table takes from here too, are `recovery.ts`'s.
 */
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import { readDeviceEntry } from "../../src/protocol/device-builders.ts";
import type { DeviceKeys } from "../../src/protocol/device-log.ts";
import { inspectPairingString } from "../../src/protocol/index.ts";
import { ITEM } from "../../src/protocol/kinds.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { relayAddress } from "../../src/relay-address.ts";
import type { ArgOf, DevicesState, PendingCard, Results } from "../host-interface.ts";
import { defined, sameValue } from "../same-value.ts";
import type { RelayConnection, RelayEvent } from "./connection.ts";
import { deviceSubject, devicesState, NO_DEVICES, takeDeviceNames } from "./devices-state.ts";
import type { PairingCore } from "./pairing.ts";
import type { PairingState } from "./pairing-store.ts";
import { EntryRefused, reason } from "./problem.ts";
import { createRecovery, type RecoveryChannel } from "./recovery.ts";
import type { Handlers } from "./table.ts";

export type DevicesChannel =
  | "devices:inspect"
  | "devices:confirm-add"
  | "devices:confirm-removal"
  | "devices:handoff"
  | "bots:set-note"
  | "bots:set-card"
  | "bots:card-settled"
  | RecoveryChannel;

/** What the link's table takes from here: the devices' requests, the bots' notes and the recovery's. */
export interface Devices {
  readonly handlers: Handlers<DevicesChannel>;
}

type Read = Extract<RelayEvent, { do: "devices" }>;
type Notice = NonNullable<DevicesState["notice"]>;
type DeviceRefusal = Extract<Results["devices:inspect"], { is: "refused" }>["refusal"];

/** A string shown for confirmation: what its add is built from. */
interface Candidate {
  device: DeviceKeys;
  proof: Bytes;
  name: string;
}

/** The strings a person was shown and may still confirm; the oldest goes first. */
const CANDIDATES = 8;
const NOT_WRITTEN = "the pairing could not be written";

/** The devices and the recovery over `core`, hung on the pairing. Call it once, before the launch. */
export function createDevices(core: PairingCore): Devices {
  // What the running connection told: none of it holds for the next one.
  let snapshot: Read | undefined;
  const names = new Map<string, string>();
  /** The connection the pending entry was accepted on: it lands there, so it is not sent again. */
  let acceptedOn: RelayConnection | undefined;
  /** The relay answered `position` at this length of the log: the entry waits for a longer one. */
  let heldAtLength: number | undefined;

  /** The device the pending entry adds; none for a removal's. Each rest reads the entry again. */
  let pendingAdd: string | undefined;
  let avatars: Record<string, Bytes> | undefined;
  let cards: DevicesState["cards"] | undefined;
  const candidates = new Map<string, Candidate>();
  let notice: Notice | undefined;
  /** The list as last told. */
  let shown: DevicesState = NO_DEVICES;

  // MARK: the list

  function look() {
    const state = core.state();
    if (state?.stage === "paired") {
      avatars ??= core.stores().pairing.avatars();
      pendingCards();
    }
    return { snapshot, state, names, pendingAdd, avatars: avatars ?? {}, cards: cards ?? {} };
  }
  function built(): DevicesState {
    const { notice: _, ...previous } = shown;
    return devicesState({ ...previous, ...(notice && { notice }) }, look());
  }
  function publish(): void {
    if (core.isShutDown) return; // the stores close, and nothing more is said
    const next = built();
    if (sameValue(next, shown)) return;
    shown = next;
    core.env.hub.publish("link:devices", next);
  }

  // MARK: the store

  const gone = () => snapshot?.devices.filter((d) => !d.active).map((d) => toHex(d.id)) ?? [];

  /** A bot the log lists as inactive keeps no note, no avatar and no card edit. */
  function withoutGone(state: PairingState): PairingState {
    const bots = { ...state.bots };
    for (const id of gone()) delete bots[id];
    return { ...state, bots };
  }
  /** `false` when the avatar could not be written or removed. */
  function setAvatar(bot: string, data: Bytes | undefined): boolean {
    try {
      core.stores().pairing.setAvatar(bot, data);
    } catch (error) {
      if (!(error instanceof RenamedOnly)) return false;
    }
    const { [bot]: _, ...others } = avatars ?? core.stores().pairing.avatars();
    avatars = data ? { ...others, [bot]: data } : others;
    return true;
  }
  const pendingCards = () => (cards ??= core.stores().pairing.cards());
  /** `bot`'s pending edit is `edit` from now on; `false` when `cards.json` could not be written. */
  function keepCard(bot: string, edit: PendingCard): boolean {
    const { [bot]: _, ...others } = pendingCards();
    const next = Object.keys(edit).length > 0 ? { ...others, [bot]: edit } : others;
    try {
      core.stores().pairing.setCards(next);
    } catch (error) {
      if (!(error instanceof RenamedOnly)) return false;
    }
    cards = next;
    return true;
  }
  /** `core.save`, without what a removed bot left. An avatar or a card edit that stays goes at a later write. */
  function save(state: PairingState): boolean {
    for (const id of gone()) {
      setAvatar(id, undefined);
      if (pendingCards()[id]) keepCard(id, {});
    }
    return core.save(withoutGone(state));
  }

  /** What an act needs: a paired Mac, its running connection and the log it read. */
  function ready() {
    const state = core.state();
    const link = core.connection();
    if (core.isShutDown || state?.stage !== "paired" || !link || !snapshot) return undefined;
    return { state, link, read: snapshot };
  }

  /** This Mac's id, which a later recovery names. A failed write is tried at the next log. */
  function recordDevice(read: Read): void {
    const state = core.state();
    if (state?.stage !== "paired" || state.device) return;
    if (!read.devices.some((d) => d.active && bytesEqual(d.id, read.self))) return;
    try {
      core.write(withoutGone({ ...state, device: read.self }));
    } catch {}
  }

  // MARK: the pending entry and the removal

  /** At each log read: when each add was first read, then the one pending entry, then the removal. */
  function settle(): Promise<void> {
    return core.serially(async () => {
      if (!ready() || !recordSeen() || !absorbJoiners()) return;
      await resolvePending();
      if (!core.state()?.pending) await advanceRemoval();
      publish();
    });
  }

  function recordSeen(): boolean {
    const now = ready();
    if (!now) return false;
    const fresh = now.read.devices.map((d) => toHex(d.id)).filter((id) => !(id in now.state.seen));
    if (fresh.length === 0) return true;
    const seen = { ...now.state.seen };
    // One reading of the clock: `seenTogether` is true only for equal times.
    const at = Date.now() / 1000;
    for (const id of fresh) seen[id] = at;
    return save({ ...now.state, seen });
  }

  /** A device added while a removal runs, by another than this Mac, joins it (design 3.9). */
  function absorbJoiners(): boolean {
    const now = ready();
    const act = now?.state.removal;
    if (!now || !act) return true;
    const known = new Set([...act.devices, ...act.left].map(toHex));
    const joiners = now.read.devices
      .filter(
        (d) =>
          d.active &&
          d.position >= act.length &&
          !(d.addedBy && bytesEqual(d.addedBy, now.read.self)) &&
          !known.has(toHex(d.id)),
      )
      .sort((a, b) => b.position - a.position)
      .map((d) => d.id);
    if (joiners.length === 0) return true;
    // Newest first, behind the device the person clicked.
    const devices = act.devices.toSpliced(Math.min(1, act.devices.length), 0, ...joiners);
    return save({ ...now.state, removal: { ...act, devices } });
  }

  /** The kept entry against the log: landed, to be built again, or sent (design 3.6). */
  async function resolvePending(): Promise<void> {
    const now = ready();
    const pending = now?.state.pending;
    if (!pending) pendingAdd = undefined;
    if (!now || !pending) return;
    let read: ReturnType<typeof readDeviceEntry>;
    try {
      read = readDeviceEntry(core.platform(), pending.signed);
    } catch {
      return; // the platform failed, not the entry: it stays kept
    }
    if (!read.ok) return dropPending(); // bytes that read as no entry
    const entry = read.value;
    const id = toHex(entry.device);
    pendingAdd = entry.kind === "add" ? id : undefined;
    const kind = entry.keys?.kind;
    const named = now.read.devices.find((d) => bytesEqual(d.id, entry.device));
    const landed = entry.kind === "add" ? named !== undefined : named?.active !== true;
    if (landed || bytesEqual(now.read.last, pending.id)) return dropPending();
    if (acceptedOn === now.link) return;
    const { length, last } = now.read;
    if (length > entry.seq || (length === entry.seq && !bytesEqual(last, entry.prev))) {
      // Its position is taken: it can never land.
      const { keys, proof } = entry;
      const request =
        entry.kind === "remove"
          ? ({ act: "remove", target: entry.device } as const)
          : keys && proof && ({ act: "add", device: keys, proof } as const);
      if (!request) return dropPending();
      const answer = await now.link.build(request);
      const state = ready()?.state;
      if (!state) return;
      if (answer.is === "ended" || (answer.is === "refused" && answer.why === "busy")) return;
      if (answer.is !== "built") {
        const subject = deviceSubject(id, look(), kind);
        return dropPending(entry.kind === "add" ? { is: "add-refused", subject } : undefined);
      }
      if (!save({ ...state, pending: answer.entry })) return;
      heldAtLength = undefined;
    } else if (heldAtLength !== undefined && length <= heldAtLength) {
      return; // the log the relay holds is not here yet
    }
    await submitPending(entry.kind, entry.device, kind);
  }

  /** Forgets the pending entry; a device whose removal the log refused leaves the act. */
  function dropPending(next?: Notice, leaving?: Bytes): void {
    const current = core.state();
    if (!current) return;
    const { pending: _, removal, ...state } = current;
    let act = removal;
    if (act && leaving) {
      const kept = (id: Bytes) => !bytesEqual(id, leaving);
      const devices = act.devices.filter(kept);
      act =
        devices.length > 0
          ? { ...act, devices, left: [...act.left.filter(kept), leaving] }
          : undefined;
    }
    pendingAdd = undefined;
    if (!save({ ...state, ...(act && { removal: act }) })) return;
    [acceptedOn, heldAtLength] = [undefined, undefined];
    if (next) notice = next;
  }

  async function submitPending(
    kind: "add" | "remove",
    device: Bytes,
    addKind?: "app" | "bot",
  ): Promise<void> {
    const now = ready();
    const pending = now?.state.pending;
    if (!now || !pending) return;
    const subject = deviceSubject(toHex(device), look(), addKind);
    publish(); // the entry is on disk and its answer may take a while
    const answer = await core.submit(ITEM.device, pending.signed, pending.sig);
    if (core.isShutDown) return;
    // 5 ends the pairing in the core; any other answer keeps the bytes for the next rest.
    if (answer === "invalid") return dropPending({ is: "entry-invalid", subject });
    if (answer === 0) acceptedOn = now.link;
    if (answer === 2) heldAtLength = snapshot?.length;
    if (answer === 1) {
      if (kind === "add") dropPending({ is: "add-refused", subject });
      else dropPending({ is: "remove-refused", subject }, device);
    }
  }

  /** The next removal of the act, or its end once none of its devices is active. */
  async function advanceRemoval(): Promise<void> {
    const now = ready();
    const act = now?.state.removal;
    if (!now || !act) return;
    const active = new Set(now.read.devices.filter((d) => d.active).map((d) => toHex(d.id)));
    const target = act.devices.find((id) => active.has(toHex(id)));
    if (!target) {
      const { removal: _, ...state } = now.state;
      save(state);
      return;
    }
    const answer = await now.link.build({ act: "remove", target });
    const state = ready()?.state;
    if (!state || answer.is !== "built") return; // busy or stale: the next rest decides again
    if (!save({ ...state, pending: answer.entry })) return;
    pendingAdd = undefined;
    await submitPending("remove", target);
  }

  // MARK: the acts

  const refused = (refusal: DeviceRefusal) => ({ is: "refused" as const, refusal });
  const failed = (error: unknown) => ({ is: "failed" as const, why: reason(core.env.host, error) });

  /** The link's refusal of a device, as the page names it. */
  function refusalOf(why: string): DeviceRefusal {
    if (why === "proof") return { is: "other-person" };
    if (why === "named") return { is: "already-added" };
    return why === "busy" ? { is: "not-ready" } : failed(why);
  }

  async function inspect(text: string): Promise<Results["devices:inspect"]> {
    const now = ready();
    if (!now) return refused({ is: "not-ready" });
    try {
      const read = inspectPairingString(core.platform(), text);
      if (!read.ok) {
        return refused({
          is: read.error === "bad-name" ? "bad-name" : "not-a-pairing-string",
        });
      }
      const { device, proof, name, short } = read.value;
      const answer = await now.link.build({ act: "check", device, proof });
      // The string is offered only on the connection that checked it, with its pairing still there.
      if (ready()?.link !== now.link || answer.is === "ended") return refused({ is: "not-ready" });
      if (answer.is === "refused") return refused(refusalOf(answer.why));
      // Any text of 1 to 64 units names a candidate (the contract's shape).
      const token = toHex(core.env.host.crypto.random(16));
      candidates.set(token, { device, proof, name });
      if (candidates.size > CANDIDATES) candidates.delete(candidates.keys().next().value as string);
      return { is: "candidate", token, kind: device.kind, name, shortForm: short };
    } catch (error) {
      return refused(failed(error));
    }
  }

  function confirmAdd(token: string): Promise<Results["devices:confirm-add"]> {
    const no = (refusal: DeviceRefusal) => ({ refused: refusal });
    return core.serially(async () => {
      try {
        const now = ready();
        if (!now) return no({ is: "not-ready" });
        const candidate = candidates.get(token);
        if (!candidate) {
          return no({
            is: "failed",
            why: "the pairing string is no longer held: paste it again",
          });
        }
        if (now.state.pending) return no({ is: "entry-pending" });
        // A pending add does not hold a removal back, and an add does not start behind one (3.9).
        if (now.state.removal) return no({ is: "removal-running" });
        const { device, proof, name } = candidate;
        const answer = await now.link.build({ act: "add", device, proof });
        const state = ready()?.state;
        if (answer.is === "refused") return no(refusalOf(answer.why));
        if (!state || answer.is !== "built") return no({ is: "not-ready" });
        const read = readDeviceEntry(core.platform(), answer.entry.signed);
        if (!read.ok) return no(failed(new EntryRefused(read.error)));
        const id = toHex(read.value.device);
        const labels = { ...state.labels, [id]: name };
        pendingAdd = id;
        if (!save({ ...state, pending: answer.entry, labels })) {
          return no({ is: "failed", why: NOT_WRITTEN });
        }
        notice = undefined;
        await submitPending("add", read.value.device, device.kind);
        publish();
        return {};
      } catch (error) {
        return no(failed(error));
      }
    });
  }

  function confirmRemoval({
    chosen,
    clicked,
  }: ArgOf<"devices:confirm-removal">): Promise<Results["devices:confirm-removal"]> {
    return core.serially(async () => {
      try {
        const now = ready();
        if (!now) return { refused: "not-ready" };
        if (chosen.length === 0) return { refused: "nothing-chosen" };
        if (chosen.includes(toHex(now.read.self))) return { refused: "this-mac" };
        const active = new Map(
          now.read.devices.filter((d) => d.active).map((d) => [toHex(d.id), d]),
        );
        const picked = [...new Set(chosen)].map((id) => active.get(id));
        if (!picked.every((d) => d !== undefined)) return { refused: "not-active" };
        if (now.state.removal) return { refused: "running" };
        // The clicked device first, then the others, newest first.
        const devices = picked
          .sort(
            (a, b) =>
              Number(toHex(b.id) === clicked) - Number(toHex(a.id) === clicked) ||
              b.position - a.position,
          )
          .map((d) => d.id);
        let state: PairingState = {
          ...now.state,
          removal: { devices, length: now.read.length, left: [] },
        };
        // An add not yet read back does not hold a removal back: it may still land, and the list
        // shows it.
        let kept: ReturnType<typeof readDeviceEntry> | undefined;
        try {
          kept = state.pending && readDeviceEntry(core.platform(), state.pending.signed);
        } catch {} // the platform failed, not the entry: it stays kept, and the removal is stored
        if (kept?.ok && kept.value.kind === "add") {
          const { pending: _, ...rest } = state;
          state = rest;
          [pendingAdd, acceptedOn, heldAtLength] = [undefined, undefined, undefined];
        }
        if (!save(state)) return { refused: { failed: NOT_WRITTEN } };
        notice = undefined;
        // A remove already pending is read back first.
        if (!state.pending) await advanceRemoval();
        publish();
        return {};
      } catch (error) {
        return { refused: { failed: reason(core.env.host, error) } };
      }
    });
  }

  /** `ready`, for an act on `bot`, which the log lists as an active bot. */
  function readyFor(bot: string) {
    const now = ready();
    if (!now) return "not-ready";
    const isBot = (d: Read["devices"][number]) =>
      d.active && d.kind === "bot" && toHex(d.id) === bot;
    return now.read.devices.some(isBot) ? now : "not-a-bot";
  }

  function setNote({
    bot,
    name,
    description,
    avatar,
  }: ArgOf<"bots:set-note">): Promise<Results["bots:set-note"]> {
    return core.serially(async () => {
      const now = readyFor(bot);
      if (typeof now === "string") return now;
      // The avatar first: when it fails, nothing of this edit is written.
      if (avatar !== undefined && !setAvatar(bot, avatar === "remove" ? undefined : avatar))
        return "not-saved";
      const { [bot]: before, ...others } = now.state.bots;
      const note = { ...(name && { name }), ...(description && { description }) };
      const kept = Object.keys(note).length > 0 ? note : undefined;
      // An avatar alone writes no pairing.
      const saved =
        (avatar !== undefined && sameValue(before, kept)) ||
        save({ ...now.state, bots: { ...others, ...(kept && { [bot]: kept }) } });
      publish();
      return saved ? "saved" : "not-saved";
    });
  }

  function setCard({ bot, ...edit }: ArgOf<"bots:set-card">): Promise<Results["bots:set-card"]> {
    return core.serially(async () => {
      const now = readyFor(bot);
      if (typeof now === "string") return now;
      const saved = keepCard(bot, { ...pendingCards()[bot], ...defined(edit) });
      publish();
      return saved ? "saved" : "not-saved";
    });
  }

  /** The bot answered a card request: the fields still as they were sent are pending no more, and the old copy goes. */
  function settleCard({
    bot,
    ...sent
  }: ArgOf<"bots:card-settled">): Promise<Results["bots:card-settled"]> {
    return core.serially(async () => {
      const now = readyFor(bot);
      if (typeof now === "string") return now;
      const edit = Object.entries(pendingCards()[bot] ?? {});
      const stored = defined(sent) as Record<string, unknown>;
      const left = edit.filter(([field, value]) => !sameValue(value, stored[field]));
      let saved = left.length === edit.length || keepCard(bot, Object.fromEntries(left));
      // A file that is not there is not written: most calls find no old copy.
      if ((avatars ?? core.stores().pairing.avatars())[bot])
        saved = setAvatar(bot, undefined) && saved;
      const { [bot]: note, ...others } = now.state.bots;
      if (note) saved = save({ ...now.state, bots: others }) && saved;
      publish();
      return saved ? "saved" : "not-saved";
    });
  }

  /** The three public values a new device is given. */
  function handoff(): Results["devices:handoff"] {
    const state = core.state();
    if (state?.stage !== "paired" || !state.person) return null;
    return {
      relayAddress: relayAddress(state.relay),
      relayKey: toHex(state.relay.key),
      person: toHex(state.person),
    };
  }

  // First, so that at a rest the recovery declares done before the devices settle on it.
  const recovery = createRecovery(core);

  core.use({
    connecting() {
      snapshot = undefined;
      names.clear();
      [acceptedOn, heldAtLength] = [undefined, undefined];
    },
    heard(event) {
      if (event.do !== "names") return;
      takeDeviceNames(names, event.names);
      publish();
    },
    async handle(event) {
      if (event.do === "devices") {
        snapshot = event;
        recordDevice(event);
        await settle();
        publish();
      } else if (event.do === "delivered" && event.views.some((view) => view.do === "rest")) {
        await settle();
      }
    },
    erasing() {
      snapshot = undefined;
      names.clear();
      candidates.clear();
      [pendingAdd, avatars, cards, notice] = [undefined, undefined, undefined, undefined];
      shown = NO_DEVICES;
      core.env.hub.publish("link:devices", shown);
    },
    devices() {
      shown = built();
      return shown;
    },
  });

  return {
    handlers: {
      "devices:inspect": ({ pairingString }) => inspect(pairingString),
      "devices:confirm-add": ({ token }) => confirmAdd(token),
      "devices:confirm-removal": confirmRemoval,
      "devices:handoff": handoff,
      "bots:set-note": setNote,
      "bots:set-card": setCard,
      "bots:card-settled": settleCard,
      ...recovery,
    },
  };
}
