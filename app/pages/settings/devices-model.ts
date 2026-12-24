/**
 * The state of the Devices and Bots panes, one for both (P9 design 4.5): the device
 * list, the page open over it, the pairing string and what the link said of it, the QR code of the values
 * an iPhone scans (iPhone app design, M8), and the devices ticked for a removal. The link decides; this holds what the page needs between two of its states.
 *
 * An answer applies to the form or the confirmation it was asked on: typing or leaving the page drops it, a
 * change of pane does not. While one is awaited no other page opens, so a refusal has its page to be read on.
 * An add or a removal that was asked stands whatever the page shows meanwhile.
 */
import type { ArgOf, DeviceRow, DevicesState, Results } from "../../host-interface.ts";
import { writeJoinCode } from "../../join-code.ts";
import { FAILED } from "../form/sentences.ts";
import { choices, type Refusal, refusalLine, removalLine } from "./devices-words.ts";
import { createStore } from "./store.ts";

/** The pane a page was opened from: Devices and Bots each show their own and never the other's. */
export type DevicePane = "Devices" | "Bots";
export type Page = "list" | "add" | "remove";
export type Candidate = Extract<Results["devices:inspect"], { is: "candidate" }>;
export type Handoff = NonNullable<Results["devices:handoff"]>;

/** The longest string `devices:inspect` takes. */
const MOST = 4096;
const NONE: DevicesState = {
  rows: [],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
};

export interface DevicesPaneState {
  readonly devices: DevicesState;
  readonly page: Page;
  readonly owner: DevicePane;
  readonly handoff?: Handoff | undefined;
  /** The PNG of the hand-over's join code, with the text it was drawn from: the Devices add page's. */
  readonly qr?: { readonly text: string; readonly png: Uint8Array } | undefined;
  readonly pasted: string;
  readonly candidate?: Candidate | undefined;
  readonly refusal?: Refusal | undefined;
  /** The string in the field is being read. */
  readonly checking: boolean;
  /** An add is asked and not answered: it outlives the page it was asked on. */
  readonly addAsked: boolean;
  /** The same for a removal. */
  readonly removalAsked: boolean;
  /** The devices ticked on the confirmation. */
  readonly chosen: ReadonlySet<string>;
  /** The device whose `Remove` opened the confirmation. */
  readonly clicked?: string | undefined;
  /** Why the removal was not started. */
  readonly problem?: string | undefined;
}

export interface DevicesCalls {
  inspect(pairingString: string): Promise<Results["devices:inspect"]>;
  confirmAdd(token: string): Promise<Results["devices:confirm-add"]>;
  confirmRemoval(
    request: ArgOf<"devices:confirm-removal">,
  ): Promise<Results["devices:confirm-removal"]>;
  handoff(): Promise<Results["devices:handoff"]>;
  qr(text: string): Promise<Results["devices:qr"]>;
}

/** The text of the QR code of a hand-over. */
const codeOf = ({ relayAddress, relayKey, person }: Handoff): string =>
  writeJoinCode({ address: relayAddress, relayKey, person });

/** The page `pane` shows: the one it opened, else its list. */
export const pageIn = (state: DevicesPaneState, pane: DevicePane): Page =>
  state.owner === pane ? state.page : "list";

/** The log is read: before that the link refuses every act. */
export const ready = (devices: DevicesState): boolean => devices.rows.length > 0;

/** Nothing opens while an answer is awaited. */
const working = ({ checking, addAsked, removalAsked }: DevicesPaneState): boolean =>
  checking || addAsked || removalAsked;

/** Whether an add page may open now. */
export const canAdd = (state: DevicesPaneState): boolean =>
  ready(state.devices) && !state.devices.pendingEntry && !working(state);

/** This Mac never offers itself, and one removal runs at a time. */
export const canRemove = (state: DevicesPaneState, row: DeviceRow): boolean =>
  ready(state.devices) &&
  state.devices.removing.length === 0 &&
  !working(state) &&
  row.active &&
  !row.isThisMac;

/** Whether the confirmation's button is on. */
export const canConfirm = ({ devices, removalAsked, chosen }: DevicesPaneState): boolean =>
  chosen.size > 0 && devices.removing.length === 0 && !removalAsked;

/** The add and remove pages of the Devices and Bots panes, and the acts they ask of the link. */
export function createDevicesModel(calls: DevicesCalls) {
  const store = createStore<DevicesPaneState>({
    devices: NONE,
    page: "list",
    owner: "Devices",
    pasted: "",
    checking: false,
    addAsked: false,
    removalAsked: false,
    chosen: new Set(),
  });
  // Which form or confirmation is shown: an answer asked on an earlier one is dropped.
  let turn = 0;

  /** The list, with nothing half made. */
  function clear(): void {
    turn++;
    store.set({
      page: "list",
      pasted: "",
      candidate: undefined,
      refusal: undefined,
      checking: false,
      chosen: new Set(),
      clicked: undefined,
      problem: undefined,
    });
  }

  function askHandoff(): void {
    void calls.handoff().then(
      (handoff) => {
        store.set({ handoff: handoff ?? undefined });
        askQr();
      },
      () => {},
    );
  }

  /** The QR code of the values held, for the Devices pane alone: a bot's machine scans nothing. */
  function askQr(): void {
    const { handoff, owner, qr } = store.get();
    const text = handoff && codeOf(handoff);
    if (qr !== undefined && qr.text !== text) store.set({ qr: undefined });
    if (text === undefined || owner !== "Devices" || qr?.text === text) return;
    void calls.qr(text).then(
      (png) => {
        // The values may have changed or gone meanwhile: the code is theirs or nobody's.
        const held = store.get().handoff;
        if (held && codeOf(held) === text) store.set({ qr: { text, png } });
      },
      // Not drawn: the three values are on the page, each with `Copy`.
      () => {},
    );
  }

  return {
    get: store.get,
    subscribe: store.subscribe,

    /** The link's newest list. A device that went is no longer a choice; unticking all of them closes nothing. */
    apply(devices: DevicesState): void {
      const before = store.get();
      const offered = new Set(choices(devices).map((row) => row.id));
      const gone = choices(before.devices).some((row) => !offered.has(row.id));
      const chosen = new Set([...before.chosen].filter((id) => offered.has(id)));
      store.set({ devices, chosen });
      if (before.page === "remove" && gone && chosen.size === 0) clear();
    },

    /** The pane is shown: an add page left open asks its values again, the relay's address may have changed. */
    enter(pane: DevicePane): void {
      if (pageIn(store.get(), pane) === "add") askHandoff();
    },
    back: clear,

    showAdd(pane: DevicePane): void {
      if (!canAdd(store.get())) return;
      clear();
      store.set({ page: "add", owner: pane });
      askHandoff();
    },
    /** Typing takes back the refusal and the candidate: a confirmation belongs to the string it was made for. */
    type(pasted: string): void {
      turn++;
      store.set({ pasted, candidate: undefined, refusal: undefined, checking: false });
    },
    check(): void {
      const { page, pasted, checking, addAsked } = store.get();
      if (page !== "add" || pasted === "" || checking || addAsked) return;
      const text = pasted.trim();
      const mine = ++turn;
      store.set({ candidate: undefined, refusal: undefined });
      if (text === "" || text.length > MOST) {
        store.set({ refusal: refusalLine({ is: "not-a-pairing-string" }) });
        return;
      }
      store.set({ checking: true });
      void calls.inspect(text).then(
        (answer) => {
          if (mine !== turn) return;
          if (answer.is === "candidate") store.set({ checking: false, candidate: answer });
          else store.set({ checking: false, refusal: refusalLine(answer.refusal) });
        },
        () => {
          if (mine === turn)
            store.set({ checking: false, refusal: { line: FAILED, field: false } });
        },
      );
    },
    confirmAdd(): void {
      const { candidate, addAsked } = store.get();
      if (candidate === undefined || addAsked) return;
      const mine = turn;
      store.set({ addAsked: true, refusal: undefined });
      const done = (refusal: Refusal | undefined) => {
        store.set({ addAsked: false });
        if (mine !== turn) return;
        // Taken: the list shows the pending add, which the link's state names.
        if (refusal === undefined) clear();
        else store.set({ refusal });
      };
      void calls.confirmAdd(candidate.token).then(
        ({ refused }) => done(refused && refusalLine(refused)),
        () => done({ line: FAILED, field: false }),
      );
    },

    /** Opens the confirmation with the clicked device chosen. */
    askRemoval(clicked: string, pane: DevicePane): void {
      const row = store.get().devices.rows.find((one) => one.id === clicked);
      if (row === undefined || !canRemove(store.get(), row)) return;
      clear();
      store.set({ page: "remove", owner: pane, clicked, chosen: new Set([clicked]) });
    },
    toggle(id: string): void {
      const { chosen, removalAsked } = store.get();
      // What is ticked is what was sent, until the answer.
      if (removalAsked) return;
      const next = new Set(chosen);
      if (!next.delete(id)) next.add(id);
      store.set({ chosen: next, problem: undefined });
    },
    confirmRemoval(): void {
      const state = store.get();
      const { page, clicked, devices, chosen } = state;
      if (page !== "remove" || clicked === undefined || !canConfirm(state)) return;
      const mine = turn;
      store.set({ removalAsked: true, problem: undefined });
      const done = (problem: string | undefined) => {
        store.set({ removalAsked: false });
        if (mine !== turn) return;
        if (problem === undefined) clear();
        else store.set({ problem });
      };
      const ids = choices(devices).flatMap((row) => (chosen.has(row.id) ? [row.id] : []));
      void calls.confirmRemoval({ chosen: ids, clicked }).then(
        ({ refused }) => done(refused && removalLine(refused)),
        () => done(FAILED),
      );
    },
  };
}

export type DevicesModel = ReturnType<typeof createDevicesModel>;
