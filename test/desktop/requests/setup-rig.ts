/**
 * The world a set-up window runs in: alice's Mac, her bot mini with its profile (models, folders
 * under `/srv/code`), the bot pico and a removed one, one channel folded by the real reading, a stand-in `channels:send` and the answers a
 * test delivers back. Synthetic content.
 */
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import type {
  ArgOf,
  ChannelsState,
  DeviceRow,
  DevicesState,
  HostApi,
  Results,
} from "../../../app/host-interface.ts";
import { type SetupTarget, setupView } from "../../../app/pages/requests/setup/model.ts";
import { botSetup } from "../../../app/pages/requests/setup/run.ts";
import type { Presence } from "../../../app/pages/shared/presence.ts";
import {
  emptyReading,
  setOwn,
  takeNames,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL, filled, hexOf, labelled, messageView } from "../reading/fixtures.ts";

export const ALICE = 1;
export const MINI = 2;
export const GONE = 4;
export const PICO = 5;
export const CHANNEL_ID = hexOf(CHANNEL, 32);
export const MINI_ID = hexOf(MINI, 32);
export const PICO_ID = hexOf(PICO, 32);
export const GONE_ID = hexOf(GONE, 32);

export const MODELS = [
  { value: "default", name: "Default (recommended)", effort: ["low", "high"] },
  { value: "haiku", name: "Haiku" },
  { value: "opus", name: "Opus 5.5", effort: ["low", "high"] },
];
export const LIST = ["Apps", "apps/web", "work/api", "Work/App", "work/zeta"];
/** A listed folder as its full path. */
export const under = (folder: string) => `/srv/code/${folder}`;
export const KNOWN = { model: "opus", effort: "high", mode: "normal" };

const row = (byte: number, kind: "app" | "bot", active: boolean, label?: string): DeviceRow => ({
  id: hexOf(byte, 32),
  kind,
  ...(label !== undefined && { label }),
  shortForm: "",
  adder: { is: "none" },
  position: byte,
  active,
  isThisMac: kind === "app",
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

export const devices = (label?: string): DevicesState => ({
  rows: [
    row(ALICE, "app", true),
    row(MINI, "bot", true, label),
    row(GONE, "bot", false),
    row(PICO, "bot", true),
  ],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
  cards: {},
});

/** The bot's notice to a `/bind`; `applied: undefined` is an older bot's. */
export const bound = (
  folder = under("work/api"),
  state = "usable",
  applied: boolean | undefined = true,
  markdown = "Bound.",
) => ({
  markdown,
  bind: { folder, state, ...(applied !== undefined && { applied }) },
});
/** The bot's confirmation of a word that sets a value. */
export const took = (model = "default", effort = "default", mode = "normal") => ({
  markdown: "New threads start with that.",
  defaults: { model, effort, mode },
});
export const refusal = (markdown: string) => ({ markdown });

export interface WorldOptions {
  /** False for a bot that has told no model. */
  models?: boolean;
  /** Null for a bot older than the folder list. */
  root?: string | null;
  folders?: string[];
  /** A `/bind` the bot answered before the window opened: folder, state, `applied`. */
  bound?: [string, string, boolean | undefined];
  defaults?: typeof KNOWN;
  /** The folder of a later state that says the bot removed it (`/unbind`). */
  removed?: string;
  mode?: SetupTarget["mode"];
  bot?: string;
  patience?: number;
  /** Nothing of the channel and no profile read yet: the window before `link:sync` is answered. */
  late?: boolean;
}

type Control = Parameters<HostApi["send"]>[0]["message"] & { is: "control" };

export function rig(options: WorldOptions = {}) {
  let reading = setOwn(
    emptyReading(),
    new Set([hexOf(ALICE, 32)]),
    new Set([MINI_ID, PICO_ID, GONE_ID]),
  );
  let list: DevicesState | undefined = devices();
  let channels: ChannelsState = { outboxes: {}, unreadable: [], undelivered: {} };
  let presence: Presence = { light: "connected", present: [MINI_ID] };
  let position = 0;
  let name = 0;
  const listeners = new Set<() => void>();
  let held: ReturnType<typeof world> | undefined;
  const world = () => ({ reading, devices: list, channels, presence });
  const tell = () => {
    held = undefined;
    for (const listener of [...listeners]) listener();
  };
  const get = () => {
    held ??= world();
    return held;
  };

  const deliver = (view: Parameters<typeof messageView>[0]) => {
    reading = takeViews(reading, [messageView({ position: ++position, ...view })]);
    tell();
  };
  const byte = () => {
    name++;
    return name;
  };
  /** A control an own device sent, the bot's start of it and its answer, which names the start. */
  const exchange = (control: object, answer: object) => {
    const asked = byte();
    const start = byte();
    deliver({ row: "control", sender: ALICE, to: MINI, name: asked, text: control });
    deliver({ row: "started", sender: MINI, name: start, re: [ALICE, asked], text: {} });
    deliver({ row: "control-answer", sender: MINI, name: byte(), re: [MINI, start], text: answer });
  };
  const profile = (bot: number, value: object) => {
    reading = takeProfile(reading, { do: "profile", bot: filled(bot, 32), profile: value });
    tell();
  };
  const miniProfile = (models = options.models ?? true) => {
    const root = options.root === undefined ? "/srv/code" : options.root;
    profile(MINI, {
      name: "mini",
      ...(models && { models: MODELS }),
      ...(root !== null && { root, folders: options.folders ?? LIST }),
    });
  };
  /** The channel and the bots' profiles, as the replay of `link:sync` brings them. */
  const arrive = () => {
    miniProfile();
    profile(PICO, { name: "pico", root: "/srv/pico", folders: [] });
    if (options.bound) {
      const [folder, state, applied] = options.bound;
      exchange({ do: "set", folder }, bound(folder, state, applied));
    }
    if (options.defaults)
      exchange({ do: "set", model: "opus" }, { markdown: "x", defaults: options.defaults });
    if (options.removed !== undefined)
      deliver({
        row: "channel",
        sender: MINI,
        name: byte(),
        text: {
          folder: options.removed,
          state: "usable",
          defaults: KNOWN,
          working: [],
          unbound: true,
        },
      });
  };

  const sent: Control[] = [];
  const names: number[] = [];
  const steps: string[] = [];
  const acknowledged: ArgOf<"channels:acknowledge">[] = [];
  let closed = 0;
  /** What the next sends answer in place of `queued`: an outcome, or a call that throws. */
  let outcome: Results["channels:send"] | Error | undefined;
  /** Called while a send is out, before it resolves. */
  let during: ((index: number) => void) | undefined;
  /** Called while a step is out, before it resolves. */
  let stepping: ((step: string) => void) | undefined;
  const host: Pick<HostApi, "send" | "setupStep" | "closeWindow" | "acknowledgeUndelivered"> = {
    acknowledgeUndelivered: async (refused) => {
      acknowledged.push(refused);
      return undefined;
    },
    send: async ({ message }) => {
      if (outcome instanceof Error) throw outcome;
      if (outcome) return outcome;
      assert.equal(message.is, "control");
      sent.push(message as Control);
      names.push(0xe0 + sent.length);
      during?.(sent.length - 1);
      return { is: "queued", name: hexOf(0xe0 + sent.length, 16) };
    },
    setupStep: async ({ step }) => {
      steps.push(step);
      stepping?.(step);
      return undefined;
    },
    closeWindow: async () => {
      closed++;
      return undefined;
    },
  };

  if (!options.late) arrive();
  const target: SetupTarget = {
    channel: CHANNEL_ID,
    bot: options.bot ?? MINI_ID,
    mode: options.mode ?? "first",
  };
  const setup = botSetup(target, {
    host,
    world: {
      get,
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    ...(options.patience !== undefined && { patience: options.patience }),
  });

  const it = {
    setup,
    target,
    sent,
    steps,
    acknowledged,
    arrive,
    miniProfile,
    deliver,
    get view() {
      return setupView(target, get(), setup.snapshot());
    },
    /** As the phone's screen draws it. */
    onScreen: () => setupView(target, get(), setup.snapshot(), true),
    get closed() {
      return closed;
    },
    get listening() {
      return listeners.size;
    },
    get reading() {
      return reading;
    },
    /** What each control set, its header apart. */
    sets: () =>
      sent.map(({ is: _, channel: _channel, bot: _bot, files: _files, do: act, ...fields }) => {
        assert.equal(act, "set");
        return fields;
      }),
    refuse(next: typeof outcome) {
      outcome = next;
    },
    whileSending(call: typeof during) {
      during = call;
    },
    whileStepping(call: typeof stepping) {
      stepping = call;
    },
    set(change: { devices?: DevicesState | null; presence?: Presence }) {
      if (change.devices !== undefined) list = change.devices ?? undefined;
      // The page's store takes the labels from the same list.
      reading = labelled(reading, list);
      presence = change.presence ?? presence;
      tell();
    },
    names(channel: string) {
      reading = takeNames(reading, {
        do: "names",
        names: [{ row: "channel-name", target: filled(CHANNEL, 32), name: channel }],
      });
      tell();
    },
    /**
     * The `index`th control read back, with what its bot wrote for it: a start and then the answer, which names the start, or a `not-run`,
     * which names the control.
     */
    async answer(
      index: number,
      answer: object,
      from = MINI,
      row: "control-answer" | "not-run" = "control-answer",
    ) {
      const asked = names[index];
      const control = sent[index];
      assert.ok(asked !== undefined && control, `control ${index} was sent`);
      deliver({ row: "control", sender: ALICE, to: MINI, name: asked, text: { do: "set" } });
      const re: [number, number] = [ALICE, asked];
      if (row === "not-run") deliver({ row, sender: from, name: byte(), re, text: answer });
      else {
        const start = byte();
        deliver({ row: "started", sender: from, name: start, re, text: {} });
        deliver({ row, sender: from, name: byte(), re: [from, start], text: answer });
      }
      await settle();
    },
    /** The relay refuses the `index`th control for good. */
    async undelivered(index: number, code?: number) {
      const asked = names[index];
      assert.ok(asked !== undefined, `control ${index} was sent`);
      const item = {
        name: hexOf(asked, 16),
        ...head("control"),
        content: "",
        state: "refused" as const,
        files: [],
        ...(code !== undefined && { code }),
      };
      channels = { ...channels, undelivered: { [CHANNEL_ID]: [item] } };
      tell();
      await settle();
    },
    /** Presses the button, and lets the control go out. */
    async submit() {
      const flow = setup.submit();
      assert.ok(flow, "the button is on");
      await settle();
      return { flow };
    },
    settle: () => settle(),
  };
  return it;
}
