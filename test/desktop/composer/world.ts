/**
 * What the bots, suggestion, settings and set-up tests share beyond `rig.ts`: the profiles and display names
 * given to the bots, the bot's guess and its turn-end message in a thread, a channel's state, and a place's `Where`.
 */
import type { DevicesState } from "../../../app/host-interface.ts";
import type { Where } from "../../../app/pages/composer/model/availability.ts";
import type { Typing } from "../../../app/pages/composer/model/bots.ts";
import {
  type ReadingState,
  setBotNames,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { filled, hexOf, labelled, messageView } from "../reading/fixtures.ts";
import {
  ALICE,
  BOB,
  BOBS_BOT,
  CHANNEL_PLACE,
  conversation,
  devices,
  GONE,
  id,
  MINI,
} from "./rig.ts";

/** A composer in which nothing has been typed. */
export const START: Typing = { text: "", at: null, closed: false, index: 0 };

/** The profile a bot's `profile` effect carries. */
export const withProfile = (
  reading: ReadingState,
  byte: number,
  profile: Record<string, unknown>,
): ReadingState => takeProfile(reading, { do: "profile", bot: filled(byte, 32), profile });

/** The owner's own names for bots, by id byte. */
export const withNames = (
  reading: ReadingState,
  names: readonly (readonly [number, string])[],
): ReadingState => setBotNames(reading, new Map(names.map(([byte, name]) => [id(byte), name])));

/** The `Where` of a place over `reading` and the standard device list; `null` is a list not read yet. */
export const where = (
  reading: ReadingState = conversation(),
  place = CHANNEL_PLACE,
  list: DevicesState | null = devices(),
): Where => ({
  place,
  reading: labelled(reading, list ?? undefined),
  devices: list ?? undefined,
});

/** `devices()` with one more active bot, which only its pairing string's label names (`zeta`). */
export function withLabelled(list: DevicesState, byte: number, label: string): DevicesState {
  const bot = list.rows.find((row) => row.kind === "bot");
  if (!bot) throw new Error("no bot row");
  return { ...list, rows: [...list.rows, { ...bot, id: id(byte), label, position: byte }] };
}

let position = 100;

/** One message of a bot or of the owner, in a thread when `thread` is its `[sender byte, name byte]`. */
export function put(
  reading: ReadingState,
  options: {
    kind: number;
    sender: number;
    text: Record<string, unknown>;
    thread?: [number, number];
    to?: number;
    re?: [number, number];
  },
): ReadingState {
  position += 1;
  const { kind, sender, text, thread, to, re } = options;
  return takeViews(reading, [
    messageView({
      kind,
      sender,
      name: position,
      position,
      text,
      time: 1_700_000_000_000 + position * 1000,
      ...(thread && { thread }),
      ...(to !== undefined && { to }),
      ...(re && { re }),
    }),
  ]);
}

/** The bot's guess at the next prompt in each of the threads of `rig.ts`: the owner's own, bob's bot's, and the removed bot's. */
export function hinted(reading: ReadingState, guess: unknown = "run the tests"): ReadingState {
  const threads: [string, number, [number, number]][] = [
    [hexOf(ALICE, 32) + hexOf(1, 16), MINI, [ALICE, 1]],
    [hexOf(BOB, 32) + hexOf(3, 16), BOBS_BOT, [BOB, 3]],
    [hexOf(ALICE, 32) + hexOf(2, 16), GONE, [ALICE, 2]],
  ];
  return threads.reduce(
    (state, [key, bot, thread]) =>
      put(state, { kind: 1, sender: bot, thread, text: { thread: key, say: "next", next: guess } }),
    reading,
  );
}

/** The turn-end message of the bot's turn in the owner's thread, with the `settings` it reports. */
export const withSettings = (reading: ReadingState, settings: Record<string, unknown>) =>
  put(reading, {
    kind: 1,
    sender: MINI,
    thread: [ALICE, 1],
    text: { thread: hexOf(ALICE, 32) + hexOf(1, 16), say: "turn-end", markdown: "5s", settings },
  });

/** The state of the channel a bot says (kind 8): its folder, and whether it removed it. */
export const withBound = (
  reading: ReadingState,
  bot: number,
  state: "usable" | "untrusted" = "usable",
  unbound = false,
) =>
  put(reading, {
    kind: 8,
    sender: bot,
    text: {
      folder: "/srv/code/demo",
      state,
      defaults: { model: "default", effort: "default", mode: "normal" },
      working: [],
      ...(unbound && { unbound }),
    },
  });
