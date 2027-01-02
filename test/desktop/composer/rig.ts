/**
 * What the composer's tests share: one conversation (alice's session thread with `mini`, her removed
 * bot's, bob's bot's and a thread people opened), folded by the real reading, with the devices list and the helpers that build a
 * draft, a piece and an outbox item.
 */
import type { DeviceRow, DevicesState, OutboxItem } from "../../../app/host-interface.ts";
import type { Draft } from "../../../app/pages/composer/model/outgoing.ts";
import type { Place } from "../../../app/pages/composer/model/place.ts";
import type { Context } from "../../../app/pages/composer/model/send.ts";
import type { ReadingState } from "../../../app/pages/shared/reading/reading.ts";
import { emptyReading, setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL, hexOf, messageView } from "../reading/fixtures.ts";

export const ALICE = 1;
export const MINI = 2;
export const STUDIO = 3;
export const GONE = 4;
export const BOB = 8;
export const BOBS_BOT = 9;
export const CHANNEL_ID = hexOf(CHANNEL, 32);
export const id = (byte: number) => hexOf(byte, 32);
/** The thread key of the root named `at` by `sender`. */
export const key = (sender: number, at: number) => id(sender) + hexOf(at, 16);

const row = (byte: number, kind: "app" | "bot", active: boolean): DeviceRow => ({
  id: id(byte),
  kind,
  shortForm: "",
  adder: { is: "none" },
  position: byte,
  active,
  isThisMac: kind === "app",
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

/** Alice's Mac, her bots `mini` and `studio`, and `gone`, which she removed. */
export const devices = (): DevicesState => ({
  rows: [
    row(ALICE, "app", true),
    row(MINI, "bot", true),
    row(STUDIO, "bot", true),
    row(GONE, "bot", false),
  ],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
  cards: {},
});

export const MINE = key(ALICE, 1);
export const REMOVED = key(ALICE, 2);
export const BOBS = key(BOB, 3);
export const PEOPLE = key(BOB, 4);

/** The four threads; the message of position `at` is named `at`. */
export function conversation(): ReadingState {
  let reading = setOwn(emptyReading(), new Set([id(ALICE)]), new Set([id(MINI), id(STUDIO)]));
  const put = (row: "prompt" | "text", sender: number, text: unknown, at: number, to?: number) => {
    reading = takeViews(reading, [
      messageView({ row, sender, name: at, position: at, text, ...(to !== undefined && { to }) }),
    ]);
  };
  put("prompt", ALICE, { text: "one" }, 1, MINI);
  put("prompt", ALICE, { text: "two" }, 2, GONE);
  put("prompt", BOB, { text: "three" }, 3, BOBS_BOT);
  put("text", BOB, { markdown: "hello" }, 4);
  return reading;
}

/** The channel's own composer. */
export const CHANNEL_PLACE: Place = { channel: CHANNEL_ID };
export const threadPlace = (thread: string): Place => ({ channel: CHANNEL_ID, thread });
export const THREAD_PLACE = threadPlace(MINE);

/** What a field says of a draft when the caret is of no matter to the test: block 0's line (up to the first line break, which is kept when a block follows) and none. */
export const shows = <D extends { text: string }>(draft: D) => ({
  first: draft.text.slice(0, draft.text.indexOf("\n") + 1 || draft.text.length),
  caret: null,
  ...draft,
});

export function context(place: Place = CHANNEL_PLACE, more: Partial<Context> = {}): Context {
  return { place, reading: conversation(), devices: devices(), ...more };
}

export const draft = (text: string, more: Partial<Draft> = {}): Draft => ({
  text,
  pieces: [],
  ...more,
});

/** An outbox item of the channel's composer (or of the thread's), `name` being its byte. */
export function item(
  name: number,
  state: OutboxItem["state"],
  content: string,
  more: Partial<OutboxItem> = {},
): OutboxItem {
  return { name: hexOf(name, 16), ...head("text"), content, state, files: [], ...more };
}
