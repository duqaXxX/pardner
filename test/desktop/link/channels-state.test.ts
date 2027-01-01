/**
 * What `link:channels` carries (P1 design 3.2): the cases
 * on the outbox, what was not delivered, the creation and the channels the link could not read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelsBoard } from "../../../app/link/channels-state.ts";
import type { MessageView, OutboxView, View } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import { DELETION_TYPE } from "../../../src/protocol/outbox.ts";

const bytes = (n: number, length = 32) => new Uint8Array(length).fill(n);
const hex = (n: number, length = 32) => Buffer.from(bytes(n, length)).toString("hex");

const item = (
  n: number,
  state: OutboxView["state"],
  over: Partial<OutboxView> = {},
): OutboxView => ({
  name: bytes(n, 16),
  ...head("prompt"),
  to: undefined,
  re: undefined,
  thread: undefined,
  content: `{"text":"hi ${n}"}`,
  files: [],
  state,
  ...over,
});

const message = (channel: number, n: number) =>
  ({ do: "message", channel: bytes(channel), name: bytes(n, 16) }) as MessageView;
const outbox = (board: ChannelsBoard, channel: number, ...items: OutboxView[]) =>
  board.take({ do: "outbox", channel: bytes(channel), items });
const creating = (board: ChannelsBoard, channel: number | null, name?: string) =>
  board.take({
    do: "creating",
    channel: channel === null ? null : bytes(channel),
    ...(name !== undefined && { name }),
  });
const refused = (board: ChannelsBoard, channel: number, code: number) =>
  board.take({ do: "channel-refused", channel: bytes(channel), code });

test("an outbox effect is each channel's items; an empty list drops the channel", () => {
  const board = new ChannelsBoard();
  outbox(board, 1, item(1, "waiting", { to: bytes(0xb0) }), item(2, "sent"));
  outbox(board, 2, item(3, "refused"));
  const first = board.state.outboxes[hex(1)];
  assert.deepEqual(
    first?.map((i) => i.state),
    ["waiting", "sent"],
  );
  assert.equal(first?.[0]?.to, hex(0xb0));
  assert.equal(first?.[0]?.name, hex(1, 16));
  assert.deepEqual(
    first?.map((i) => i.content),
    ['{"text":"hi 1"}', '{"text":"hi 2"}'],
  );
  outbox(board, 1);
  assert.deepEqual(Object.keys(board.state.outboxes), [hex(2)]);
});

test("a row has the message's header, and a refused one the relay's result and a deletion's targets", () => {
  const board = new ChannelsBoard();
  const targets = [{ device: bytes(4), name: bytes(5, 16) }];
  outbox(
    board,
    1,
    item(1, "refused", { code: 5 }),
    item(2, "refused", { type: DELETION_TYPE, topic: 0, targets, content: "", code: 1 }),
  );
  const [message, deletion] = board.state.undelivered[hex(1)] ?? [];
  assert.deepEqual(
    [message?.type, message?.topic, message?.closes, message?.code, message?.targets],
    [head("prompt").type, 0, false, 5, undefined],
  );
  assert.deepEqual(
    [deletion?.type, deletion?.targets],
    [DELETION_TYPE, [{ device: hex(4), name: hex(5, 16) }]],
  );
});

test("a row has the references, the files by name and type, and the share sent", () => {
  const board = new ChannelsBoard();
  const reference = { device: bytes(4), name: bytes(5, 16) };
  const files = [{ name: "r é.pdf", type: "application/pdf", key: bytes(9) }];
  outbox(
    board,
    1,
    item(1, "waiting", { re: reference, thread: reference, files, sent: 0, size: 1200 }),
    item(2, "waiting"),
  );
  const [row, bare] = board.state.outboxes[hex(1)] ?? [];
  assert.deepEqual(row?.re, { device: hex(4), name: hex(5, 16) });
  assert.deepEqual(row?.thread, row?.re);
  assert.deepEqual(row?.files, [{ name: "r é.pdf", type: "application/pdf" }], "never a key");
  assert.deepEqual([row?.sent, row?.size], [0, 1200]);
  assert.deepEqual(
    [bare?.sent, bare?.size, bare?.re, bare?.to],
    [undefined, undefined, undefined, undefined],
  );
});

test("a refused item is kept once until the screen acknowledges it", () => {
  const board = new ChannelsBoard();
  outbox(board, 1, item(1, "refused"));
  outbox(board, 1, item(2, "waiting"));
  assert.deepEqual(
    board.state.undelivered[hex(1)]?.map((i) => i.name),
    [hex(1, 16)],
  );
  outbox(board, 1, item(1, "refused"));
  outbox(board, 1);
  assert.equal(board.state.undelivered[hex(1)]?.length, 1);
  board.acknowledge(hex(2), [hex(1, 16)]);
  assert.equal(board.state.undelivered[hex(1)]?.length, 1, "another channel's");
  board.acknowledge(hex(1), [hex(1, 16)]);
  board.acknowledge(hex(1), [hex(1, 16)]);
  assert.deepEqual(board.state.undelivered, {});
});

test("an ended connection leaves the refusals the screen has not taken, and nothing else", () => {
  const board = new ChannelsBoard();
  outbox(board, 1, item(1, "refused"));
  creating(board, 0xc1);
  board.take({ do: "channels-unreadable", channels: [bytes(6)] });
  board.stopped();
  assert.equal(board.state.undelivered[hex(1)]?.length, 1);
  assert.deepEqual(board.state.outboxes, {});
  assert.deepEqual(board.state.unreadable, []);
  assert.equal(board.state.creating, undefined);
});

test("the creating effect is the channel being created, and null ends it", () => {
  const board = new ChannelsBoard();
  creating(board, 0xc1);
  assert.equal(board.state.creating, hex(0xc1));
  creating(board, null);
  assert.equal(board.state.creating, undefined);
});

test("a channel the relay refused keeps its code until the next creation", () => {
  const board = new ChannelsBoard();
  creating(board, 0xc1);
  creating(board, null);
  refused(board, 0xc1, 1);
  assert.deepEqual(board.state.refusal, { channel: hex(0xc1), code: 1 });
  creating(board, 0xc2);
  assert.equal(board.state.refusal, undefined);
  assert.equal(board.state.creating, hex(0xc2));
});

test("a quiet creation shows neither a row nor a refusal, and another's still show", () => {
  const board = new ChannelsBoard();
  board.quiet(bytes(0xc1));
  creating(board, 0xc1);
  refused(board, 0xc1, 1);
  assert.equal(board.state.creating, undefined);
  assert.equal(board.state.refusal, undefined);
  creating(board, 0xc2);
  refused(board, 0xc2, 2);
  creating(board, 0xc1);
  assert.equal(board.state.creating, hex(0xc2));
  assert.deepEqual(board.state.refusal, { channel: hex(0xc2), code: 2 });
});

test("a stored creation named as the Panels channel stays quiet after a relaunch", () => {
  const board = new ChannelsBoard();
  creating(board, 0xc1, "panels");
  refused(board, 0xc1, 1);
  assert.equal(board.state.creating, undefined);
  assert.equal(board.state.refusal, undefined);
  creating(board, 0xc2, "docs");
  assert.equal(board.state.creating, hex(0xc2));
});

test("a state given out is not changed by what comes after", () => {
  const board = new ChannelsBoard();
  outbox(board, 1, item(1, "refused"));
  const before = board.state;
  const copy = structuredClone(before);
  outbox(board, 1, item(2, "refused"));
  board.delivered([message(1, 2)]);
  board.acknowledge(hex(1), [hex(1, 16)]);
  assert.deepEqual(before, copy);
});

test("the unreadable channels are the last list told: each one replaces the one before, and none is merged", () => {
  const board = new ChannelsBoard();
  assert.deepEqual(board.state.unreadable, []);
  board.take({ do: "channels-unreadable", channels: [bytes(4), bytes(5)] });
  assert.deepEqual(board.state.unreadable, [hex(4), hex(5)]);
  board.take({ do: "channels-unreadable", channels: [bytes(5)] });
  assert.deepEqual(board.state.unreadable, [hex(5)]);
  board.take({ do: "channels-unreadable", channels: [] });
  assert.deepEqual(board.state.unreadable, []);
});

test("an item refused and read back all the same is delivered: it leaves the ones not delivered", () => {
  const board = new ChannelsBoard();
  outbox(board, 1, item(1, "refused"), item(2, "refused"));
  assert.equal(board.delivered([message(2, 1)]), false, "another channel's");
  assert.equal(board.delivered([message(1, 3)]), false, "another message");
  assert.equal(board.delivered([message(1, 1)]), true);
  assert.deepEqual(
    board.state.undelivered[hex(1)]?.map((i) => i.name),
    [hex(2, 16)],
  );
  assert.equal(board.delivered([message(1, 2)]), true);
  assert.deepEqual(board.state.undelivered, {});
});

test("a refused deletion read back all the same leaves the ones not delivered, once all it named is covered", () => {
  const board = new ChannelsBoard();
  const ref = (n: number) => ({ device: bytes(4), name: bytes(n, 16) });
  const deletion = (n: number, targets: ReturnType<typeof ref>[]) =>
    item(n, "refused", { type: DELETION_TYPE, content: "", targets });
  outbox(board, 1, deletion(1, [ref(7), ref(8)]), deletion(2, []), item(3, "refused"));
  const deleted = (scope: "messages" | "channel", ...covered: ReturnType<typeof ref>[]): View => ({
    do: "deletion",
    channel: bytes(1),
    scope,
    covered,
  });
  assert.equal(board.delivered([deleted("messages", ref(7))]), false, "one target is not covered");
  assert.equal(board.delivered([deleted("messages", ref(7), ref(8))]), true);
  assert.equal(board.delivered([deleted("channel")]), true);
  assert.deepEqual(
    board.state.undelivered[hex(1)]?.map((i) => i.name),
    [hex(3, 16)],
    "a message is no deletion",
  );
});
