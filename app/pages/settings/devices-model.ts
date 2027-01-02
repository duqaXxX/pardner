/**
 * The state of the Devices and Bots panes, one for both (P9 design 4.5): the device
 * list, the page open over it, the text that lets a device or a bot in with its QR code and the code typed
 * (entry design 6), and the devices ticked for a removal. The link decides; this holds what the page needs between two of its states.
 *
 * An answer applies to the page or the confirmation it was asked on: leaving it drops the answer. Leaving the
 * add page, by its button, another pane or the window's close, also drops its text; a removal's confirmation
 * stays over a change of pane. While an add or a removal is awaited no other page opens, and what was asked
 * stands whatever the page shows meanwhile.
 */
import { readEntryCode } from "../../../src/protocol/symbols.ts";
import type { ArgOf, DeviceRow, DevicesState, Results } from "../../host-interface.ts";
import { FAILED } from "../shared/sentences.ts";
import { held } from "../shared/store.ts";
import { choices, refusalLine, removalLine } from "./devices-words.ts";

/** The pane a page was opened from: Devices and Bots each show their own and never the other's. */
export type DevicePane = "Devices" | "Bots";
export type Page = "list" | "add" | "remove";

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
  /** The add page's text, which the link gives once, and its QR code, the Devices page's alone. */
  readonly text?: string | undefined;
  readonly qr?: Uint8Array | undefined;
  /** What is typed in the field for the code. */
  readonly code: string;
  /** Why the text or the add was not taken. */
  readonly refusal?: string | undefined;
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
  confirmRemoval(
    request: ArgOf<"devices:confirm-removal">,
  ): Promise<Results["devices:confirm-removal"]>;
  qr(text: string): Promise<Results["devices:qr"]>;
  /** The page that lets a device or a bot in (entry design 6). */
  openEntry(): Promise<Results["devices:entry-open"]>;
  addEntry(code: string): Promise<Results["devices:entry-add"]>;
  leaveEntry(): Promise<Results["devices:entry-leave"]>;
}

/** The add page's step: the link's; with none, `open` while the text is awaited and `ended` once one is held. */
export const stepOf = ({ devices, text }: Pick<DevicesPaneState, "devices" | "text">) =>
  devices.entry?.step ?? (text === undefined ? "open" : "ended");

/** The page `pane` shows: the one it opened, else its list. */
export const pageIn = (state: DevicesPaneState, pane: DevicePane): Page =>
  state.owner === pane ? state.page : "list";

/** The log is read: before that the link refuses every act. */
export const ready = (devices: DevicesState): boolean => devices.rows.length > 0;

/** Nothing opens while an answer is awaited. */
const working = ({ addAsked, removalAsked }: DevicesPaneState): boolean => addAsked || removalAsked;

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

/** Whether `Add` is on: the typed text reads as a code, and no add is asked. */
export const canSend = ({ code, addAsked }: DevicesPaneState): boolean =>
  !addAsked && readEntryCode(code) !== undefined;

/** Whether the confirmation's button is on. */
export const canConfirm = ({ devices, removalAsked, chosen }: DevicesPaneState): boolean =>
  chosen.size > 0 && devices.removing.length === 0 && !removalAsked;

/** The add and remove pages of the Devices and Bots panes, and the acts they ask of the link. */
export function createDevicesModel(calls: DevicesCalls) {
  const store = held<DevicesPaneState>({
    devices: NONE,
    page: "list",
    owner: "Devices",
    code: "",
    addAsked: false,
    removalAsked: false,
    chosen: new Set(),
  });
  // Which text or confirmation is shown: an answer asked on an earlier one is dropped.
  let turn = 0;

  /** The list, with nothing half made. An add page that is left drops its text. */
  function clear(): void {
    if (store.get().page === "add") void calls.leaveEntry().catch(() => {});
    turn++;
    store.put({
      page: "list",
      text: undefined,
      qr: undefined,
      code: "",
      refusal: undefined,
      chosen: new Set(),
      clicked: undefined,
      problem: undefined,
    });
  }

  /** A new text for the add page: the link keeps one, so the one before ends. */
  function renew(): void {
    const mine = ++turn;
    store.put({ text: undefined, qr: undefined, code: "", refusal: undefined });
    void calls.openEntry().then(
      ({ text, refused }) => {
        if (mine !== turn) return;
        store.put({ text, refusal: refused && refusalLine(refused) });
        // A bot's machine scans nothing.
        if (text === undefined || store.get().owner !== "Devices") return;
        void calls.qr(text).then(
          (qr) => {
            if (mine === turn) store.put({ qr });
          },
          () => {}, // the text is on the page, with `Copy`
        );
      },
      () => {
        if (mine === turn) store.put({ refusal: FAILED });
      },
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
      store.put({ devices, chosen });
      // A line about the text or an add is the step's it was said at.
      if (stepOf(store.get()) !== stepOf(before)) store.put({ refusal: undefined });
      if (before.page === "remove" && gone && chosen.size === 0) clear();
    },

    back: clear,
    /** Another pane, or the window closes: the add page does not stay. */
    leave(): void {
      if (store.get().page === "add") clear();
    },
    renew,

    showAdd(pane: DevicePane): void {
      if (!canAdd(store.get())) return;
      clear();
      store.put({ page: "add", owner: pane });
      renew();
    },
    /** Typing in the code's field takes back its line. */
    type(code: string): void {
      store.put({ code, refusal: undefined });
    },
    add(): void {
      const state = store.get();
      const { code, devices } = state;
      if (devices.entry?.step !== "asked" || !canSend(state)) return;
      const mine = turn;
      store.put({ addAsked: true, refusal: undefined });
      const done = (refusal: string | undefined) => {
        store.put({ addAsked: false });
        // The line is the code's it was asked with.
        if (mine === turn && store.get().code === code) store.put({ refusal });
      };
      void calls.addEntry(code).then(
        ({ refused }) => done(refused && refusalLine(refused)),
        () => done(FAILED),
      );
    },

    /** Opens the confirmation with the clicked device chosen. */
    askRemoval(clicked: string, pane: DevicePane): void {
      const row = store.get().devices.rows.find((one) => one.id === clicked);
      if (row === undefined || !canRemove(store.get(), row)) return;
      clear();
      store.put({ page: "remove", owner: pane, clicked, chosen: new Set([clicked]) });
    },
    toggle(id: string): void {
      const { chosen, removalAsked } = store.get();
      // What is ticked is what was sent, until the answer.
      if (removalAsked) return;
      const next = new Set(chosen);
      if (!next.delete(id)) next.add(id);
      store.put({ chosen: next, problem: undefined });
    },
    confirmRemoval(): void {
      const state = store.get();
      const { page, clicked, devices, chosen } = state;
      if (page !== "remove" || clicked === undefined || !canConfirm(state)) return;
      const mine = turn;
      store.put({ removalAsked: true, problem: undefined });
      const done = (problem: string | undefined) => {
        store.put({ removalAsked: false });
        if (mine !== turn) return;
        if (problem === undefined) clear();
        else store.put({ problem });
      };
      const ids = choices(devices).flatMap((row) => (chosen.has(row.id) ? [row.id] : []));
      void calls.confirmRemoval({ chosen: ids, clicked }).then(
        ({ refused }) => done(refused && removalLine(refused)),
        () => done(FAILED),
      );
    },
  };
}
