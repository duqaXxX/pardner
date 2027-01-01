/**
 * A session of alice's with the bot `mini`, started, and a request of the bot's in it, folded by the real reading, with the entry a card keeps.
 * `press` does what the answer store does with one press of a button.
 */
import assert from "node:assert/strict";
import type {
  ChannelsState,
  DeviceRow,
  DevicesState,
  OutboxItem,
  Results,
} from "../../../app/host-interface.ts";
import { type CardBody, cardBody } from "../../../app/pages/requests/cards/card.ts";
import { type AnswerEntry, NEW_ENTRY } from "../../../app/pages/requests/cards/entry.ts";
import {
  type CardState,
  cardState,
  press,
  type ReplyMessage,
  replyOf,
  sendEnded,
} from "../../../app/pages/requests/cards/state.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { emptyReading, setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import type { ToolSubject } from "../../../src/notification/subject.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { CHANNEL, hexOf, messageView } from "../reading/fixtures.ts";

export const ALICE = 1;
export const BOT = 2;
export const CHANNEL_ID = hexOf(CHANNEL, 32);
export const ALICE_ID = hexOf(ALICE, 32);
export const BOT_ID = hexOf(BOT, 32);
/** The names of the messages are their position's byte: the root is 1, the start 2, the request 3. */
export const ROOT = { device: ALICE_ID, name: hexOf(1, 16) };
export const REQUEST = { device: BOT_ID, name: hexOf(3, 16) };

/** The subjects the Claude module declares for a command and a file, as a bot names them on a request. */
export const COMMAND: ToolSubject = {
  key: "command",
  is: "command",
  quiet: ["description", "timeout"],
};
export const FILE: ToolSubject = { key: "file_path", is: "file", quiet: ["offset", "limit"] };

export const permission = {
  type: "permission",
  toolName: "Edit",
  input: { file_path: "a.md" },
  subject: FILE,
};

/** A Bash permission; the request's `description` is its own field, given apart from the input's. */
export const bash = (input: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  type: "permission",
  toolName: "Bash",
  input,
  subject: COMMAND,
  title: "Bash",
  ...more,
});

const row = (id: string, kind: "app" | "bot", active: boolean): DeviceRow => ({
  id,
  kind,
  shortForm: "",
  adder: { is: "none" },
  position: 0,
  active,
  isThisMac: kind === "app",
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

export const devices = (botActive = true): DevicesState => ({
  rows: [row(ALICE_ID, "app", true), row(BOT_ID, "bot", botActive)],
  pendingEntry: false,
  removing: [],
  seenTogether: true,
  notes: {},
  avatars: {},
  cards: {},
});

export const item = (name: number, state: OutboxItem["state"] = "waiting"): OutboxItem => ({
  name: hexOf(name, 16),
  ...head("decision"),
  to: BOT_ID,
  re: REQUEST,
  thread: ROOT,
  content: '{"answer":{"allow":true,"type":"permission"}}',
  state,
  files: [],
});

export function session(request: unknown, title = "Allow Edit?") {
  let reading = setOwn(emptyReading(), new Set([ALICE_ID]), new Set([BOT_ID]));
  /** Delivers one message at position `at`, named by it, in the root's thread; answers `[sender, name]`. */
  const deliver = (
    row: RowName,
    sender: number,
    text: unknown,
    at: number,
    more: { re?: [number, number]; to?: number } = {},
  ): [number, number] => {
    const view = messageView({
      row,
      sender,
      name: at,
      position: at,
      text,
      thread: at === 1 ? null : [ALICE, 1],
      ...more,
    });
    reading = takeViews(reading, [view]);
    return [sender, at];
  };
  deliver("prompt", ALICE, { text: "go" }, 1, { to: BOT });
  deliver("started", BOT, {}, 2, { re: [ALICE, 1] });
  deliver("request", BOT, { at: 0, request, title }, 3, { re: [BOT, 2] });

  const card = {
    entry: NEW_ENTRY as AnswerEntry,
    devices: devices() as DevicesState | undefined,
    channels: undefined as ChannelsState | undefined,
    /** The replies the presses asked `host.send` to send. */
    sent: [] as ReplyMessage[],
    deliver,
    get reading() {
      return reading;
    },
    get request(): Message {
      const found = reading.channels
        .get(CHANNEL_ID)
        ?.messages.find((m) => m.key === BOT_ID + REQUEST.name);
      assert.ok(found, "the request is read");
      return found;
    },
    get world() {
      return {
        reading,
        request: card.request,
        devices: card.devices,
        channels: card.channels,
        entry: card.entry,
      };
    },
    get state(): CardState {
      return cardState(card.world);
    },
    get body(): CardBody {
      return cardBody(card.world);
    },
    /** The outbox as the link tells it: its items, and the refused ones it keeps aside. */
    outbox(items: OutboxItem[], undelivered: OutboxItem[] = []) {
      card.channels = {
        outboxes: { [CHANNEL_ID]: items },
        undelivered: { [CHANNEL_ID]: undelivered },
        unreadable: [],
      };
    },
    /** One press; with `outcome`, the call also ends with it. Answers whether anything was sent. */
    press(which: "primary" | "secondary" = "primary", outcome?: Results["channels:send"]): boolean {
      const state = card.state;
      const answer = state.is === "ended" ? undefined : state.controls?.[which]?.answer;
      const next = press(card.world, answer);
      if (!answer || !next) return false;
      card.entry = next;
      card.sent.push(replyOf(card.world, answer));
      if (outcome) card.entry = sendEnded(card.entry, outcome);
      return true;
    },
    /** alice's reply read back at position 4, named 4. */
    reply(answer: unknown = { type: "permission", allow: true }, at = 4) {
      return deliver("decision", ALICE, { answer }, at, { re: [BOT, 3], to: BOT });
    },
    /** What became of the request, as its bot writes it at position `at`; an answer it took unless told otherwise. */
    outcome(body: object = { answered: true }, at = 5) {
      deliver("outcome", BOT, body, at, { re: [BOT, 3] });
    },
  };
  return card;
}
