/**
 * The rows of the messages on their way (plan 5.4), a pure function of the entries the store tells, the channel's outbox and refused
 * items and the names the reading holds: the rows' cases, the three rules that join a call
 * and its outbox item, and the restart.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entry } from "../../../app/composer-rules.ts";
import { REQUESTS } from "../../../app/host-interface.ts";
import {
  heldNames,
  noteSeen,
  pendingRows,
  type Row,
  type RowsWorld,
  statusWords,
} from "../../../app/pages/composer/model/rows.ts";
import { emptyReading, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL, hexOf, messageView } from "../reading/fixtures.ts";
import { ALICE, CHANNEL_ID, CHANNEL_PLACE, id, item, MINE, MINI, threadPlace } from "./rig.ts";

const name = (byte: number) => hexOf(byte, 16);
const E1 = name(0xe1);
const E2 = name(0xe2);

const world = (more: Partial<RowsWorld> = {}): RowsWorld => ({
  place: CHANNEL_PLACE,
  entries: [],
  outbox: [],
  undelivered: [],
  held: new Set(),
  seen: new Set(),
  dismissed: new Set(),
  ...more,
});

const entry = (
  number: number,
  phase: Entry["phase"],
  text: string,
  more: Partial<Entry> = {},
): Entry => ({ id: `e${number}`, text, phase, ...more });

const markdown = (text: string) => JSON.stringify({ markdown: text });
const prompt = (text: string) => JSON.stringify({ text });

/** What each row says, in a line: its status, the text it shows and the line of a failure. */
const says = (rows: readonly Row[]) =>
  rows.map((r) => (r.status.is === "not-sent" ? `not-sent: ${r.status.line}` : r.status.is));
const texts = (rows: readonly Row[]) => rows.map((r) => r.text);

test("one row for each send, in place, whatever the answers", () => {
  const rows = pendingRows(
    world({ entries: [entry(1, "calling", "same"), entry(2, "calling", "same")] }),
  );
  assert.deepEqual(says(rows), ["sending", "sending"]);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["e1", "e2"],
  );
});

test("a row carries the time its entry was sent at; one built from the outbox alone has none", () => {
  const rows = pendingRows(
    world({
      entries: [entry(1, "calling", "now", { at: 1_700_000_000_000 })],
      outbox: [item(0xc1, "waiting", markdown("from before a restart"))],
    }),
  );
  assert.deepEqual(
    rows.map((row) => [row.text, row.at]),
    [
      ["from before a restart", undefined],
      ["now", 1_700_000_000_000],
    ],
  );
});

test("a queued entry is a row until the reading holds it, a failed one says why", () => {
  const queued = entry(1, "queued", "ok", { name: E1 });
  const failed = entry(2, "failed", "down", {
    line: "Pardner could not send the message: an unexpected error. Try again.",
  });
  assert.deepEqual(says(pendingRows(world({ entries: [queued, failed] }))), [
    "sending",
    "not-sent: Pardner could not send the message: an unexpected error. Try again.",
  ]);
});

test("each failure is a row in place with its line and the text it keeps, also after a later outbox", () => {
  const failed = entry(1, "failed", "keep me", { line: "This message cannot be sent." });
  for (const outbox of [[], [item(0xc1, "waiting", markdown("other"))]]) {
    const rows = pendingRows(world({ entries: [failed], outbox }));
    const mine = rows.find((r) => r.id === "e1");
    assert.equal(mine?.text, "keep me");
    assert.deepEqual(mine?.status, { is: "not-sent", line: "This message cannot be sent." });
  }
});

test("a message that is queued is sending until sent, then nothing drawn, then hidden once read", () => {
  const queued = entry(1, "queued", "hello", { name: E1 });
  const content = markdown("hello");
  assert.deepEqual(says(pendingRows(world({ entries: [queued] }))), ["sending"], "not listed yet");
  assert.deepEqual(
    says(pendingRows(world({ entries: [queued], outbox: [item(0xe1, "waiting", content)] }))),
    ["sending"],
  );
  assert.deepEqual(
    says(pendingRows(world({ entries: [queued], outbox: [item(0xe1, "sent", content)] }))),
    ["sent"],
  );
  assert.deepEqual(
    pendingRows(
      world({ entries: [queued], outbox: [item(0xe1, "sent", content)], held: new Set([E1]) }),
    ),
    [],
    "the outbox first: held names stay hidden",
  );
  assert.deepEqual(
    pendingRows(world({ outbox: [item(0xe1, "sent", content)], held: new Set([E1]) })),
    [],
    "also one no entry knows (a restart)",
  );
});

test("a row with files carries the share sent, rounded down, never past the end, and no other row does", () => {
  const queued = entry(1, "queued", "hello", { name: E1 });
  const share = (state: "waiting" | "sent", sent?: number, size?: number) => {
    const rows = pendingRows(
      world({
        entries: [queued],
        outbox: [
          item(0xe1, state, markdown("hello"), {
            ...(sent !== undefined && { sent }),
            ...(size !== undefined && { size }),
          }),
        ],
      }),
    );
    const status = rows[0]?.status;
    return status?.is === "sending" ? status.percent : "not sending";
  };
  assert.deepEqual(
    pendingRows(world({ entries: [queued] }))[0]?.status,
    { is: "sending" },
    "no item listed yet",
  );
  assert.equal(share("waiting", 25, 100), 25);
  assert.equal(share("waiting", 29, 100), 29, "no error of the floating point");
  assert.equal(share("waiting", 57, 100), 57);
  assert.equal(share("waiting", 999, 1000), 99, "the last byte not accepted yet: not 100");
  assert.equal(share("waiting", 1000, 1000), 100);
  assert.equal(share("waiting", undefined, undefined), undefined, "an item with no file");
  assert.equal(share("waiting", 0, 0), undefined, "no size: no bar, never a division by zero");
  assert.equal(share("waiting", 0, 100), 0);
  assert.equal(share("sent", 100, 100), "not sending", "sent: the line is gone");
  assert.equal(share("waiting", 150, 100), 100, "never past the end");
  assert.equal(share("waiting", -5, 100), 0, "never below the start");
});

test("a row is worded as the Swift app words it", () => {
  assert.equal(statusWords({ is: "sending" }), "Sending…");
  assert.equal(statusWords({ is: "sending", percent: 25 }), "Sending… 25%");
  assert.equal(statusWords({ is: "sending", percent: 0 }), "Sending… 0%");
  assert.equal(statusWords({ is: "sent" }), undefined, "sent draws nothing");
  assert.equal(statusWords({ is: "not-sent", line: "why" }), "Not sent.");
  assert.equal(statusWords({ is: "not-delivered" }), "Not delivered.");
});

test("the reading before the outbox hides the row, and an item the outbox stops listing is never Not delivered", () => {
  const queued = entry(1, "queued", "hello", { name: E1 });
  const listed = world({ entries: [queued], outbox: [item(0xe1, "sent", markdown("hello"))] });
  assert.equal(pendingRows(listed).length, 1);
  assert.deepEqual(
    pendingRows({ ...listed, held: new Set([E1]) }),
    [],
    "the delivery arrived first",
  );
  // The outbox listed it once and then dropped it: it was read back.
  const seen = noteSeen(new Set(), listed.outbox);
  assert.deepEqual(
    pendingRows(world({ entries: [queued], seen })),
    [],
    "gone, not drawn as sending",
  );
  assert.deepEqual(
    says(pendingRows(world({ entries: [queued] }))),
    ["sending"],
    "the same entry, never listed, still waits for the effect",
  );
});

test("an item the outbox stops listing leaves no row for a restart's item either", () => {
  const rows = pendingRows(world({ outbox: [item(0xc1, "waiting", markdown("a"))] }));
  assert.deepEqual(says(rows), ["sending"]);
  assert.deepEqual(
    pendingRows(world({ outbox: [] })),
    [],
    "read back: the outbox drops an item only then, or as refused",
  );
});

test("noteSeen adds the names of the listed items, and only those still waiting or sent", () => {
  const seen = noteSeen(new Set([E2]), [
    item(0xe1, "waiting", markdown("a")),
    item(0xe3, "refused", markdown("b")),
  ]);
  assert.ok(seen.has(E1) && seen.has(E2));
  assert.ok(!seen.has(name(0xe3)), "a refused item is told by the other list and stays");
  const same = new Set([E1]);
  assert.equal(
    noteSeen(same, [item(0xe1, "sent", markdown("a"))]),
    same,
    "nothing new, the same set",
  );
});

test("a refused item stays even when it is told inside the call that queues it", () => {
  const calling = entry(1, "calling", "big");
  const refusedItem = item(0xe1, "refused", markdown("big"));
  // The effect comes before the answer: the item is held, one row says it is sending.
  assert.deepEqual(says(pendingRows(world({ entries: [calling], undelivered: [refusedItem] }))), [
    "sending",
  ]);
  // The answer names it: its row is the refused one.
  const queued = entry(1, "queued", "big", { name: E1 });
  const rows = pendingRows(world({ entries: [queued], undelivered: [refusedItem] }));
  assert.deepEqual(says(rows), ["not-delivered"]);
  assert.equal(rows[0]?.text, "big");
  // A later effect with no outbox does not drop it.
  assert.deepEqual(
    says(pendingRows(world({ entries: [queued], outbox: [], undelivered: [refusedItem] }))),
    ["not-delivered"],
  );
});

test("a refusal that arrives with no call in flight is a row of its own, drawn from its content", () => {
  const rows = pendingRows(world({ undelivered: [item(0xe1, "refused", markdown("lost"))] }));
  assert.deepEqual(says(rows), ["not-delivered"]);
  assert.deepEqual(texts(rows), ["lost"]);
});

test("a refusal held for a call that answers with another name is drawn once the call is answered", () => {
  const queued = entry(1, "queued", "other", { name: E2 });
  const rows = pendingRows(
    world({
      entries: [queued],
      outbox: [item(0xe2, "waiting", markdown("other"))],
      undelivered: [item(0xe1, "refused", markdown("old"))],
    }),
  );
  assert.deepEqual(texts(rows), ["old", "other"], "the older refusal first");
  assert.deepEqual(says(rows), ["not-delivered", "sending"]);
});

test("a retried identical text is not taken for the refused one: each by its name, not by its body", () => {
  const first = entry(1, "queued", "again", { name: E1 });
  const second = entry(2, "queued", "again", { name: E2 });
  const rows = pendingRows(
    world({
      entries: [first, second],
      outbox: [item(0xe2, "waiting", markdown("again"))],
      undelivered: [item(0xe1, "refused", markdown("again"))],
    }),
  );
  assert.deepEqual(says(rows), ["not-delivered", "sending"]);
});

test("join 1: an outbox item is hidden while a call with the same content is in flight", () => {
  const calling = entry(1, "calling", "hello");
  const waiting = item(0xe1, "waiting", markdown("hello"));
  const rows = pendingRows(world({ entries: [calling], outbox: [waiting] }));
  assert.deepEqual(says(rows), ["sending"], "one row, not two");
  assert.equal(rows[0]?.id, "e1", "the call's row");
  // Another message of the same place that no call made is still drawn.
  const other = item(0xe5, "waiting", markdown("not mine to hide"));
  assert.deepEqual(texts(pendingRows(world({ entries: [calling], outbox: [waiting, other] }))), [
    "not mine to hide",
    "hello",
  ]);
});

test("join 1 compares what is sent: the row and the bot as well as the words", () => {
  const calling = entry(1, "calling", "hello");
  const toBot = item(0xe1, "waiting", prompt("hello"), { ...head("prompt"), to: id(MINI) });
  assert.equal(
    pendingRows(world({ entries: [calling], outbox: [toBot] })).length,
    2,
    "a prompt to a bot is not the text in the call",
  );
  const prompting = entry(1, "calling", "hello", { label: id(MINI) });
  assert.equal(pendingRows(world({ entries: [prompting], outbox: [toBot] })).length, 1);
  const wrongBot = { ...toBot, to: id(3) };
  assert.equal(pendingRows(world({ entries: [prompting], outbox: [wrongBot] })).length, 2);
});

test("join 2: an outbox item that arrives before the call's answer is taken over by the call's row", () => {
  const waiting = item(0xe1, "waiting", markdown("hello"));
  const before = pendingRows(world({ entries: [entry(1, "calling", "hello")], outbox: [waiting] }));
  const after = pendingRows(
    world({ entries: [entry(1, "queued", "hello", { name: E1 })], outbox: [waiting] }),
  );
  assert.deepEqual(says(before), ["sending"]);
  assert.deepEqual(says(after), ["sending"], "still one, now bound");
  assert.equal(after[0]?.id, "e1");
  const sent = pendingRows(
    world({
      entries: [entry(1, "queued", "hello", { name: E1 })],
      outbox: [item(0xe1, "sent", markdown("hello"))],
    }),
  );
  assert.deepEqual(says(sent), ["sent"]);
});

test("an item from before the call is above its row", () => {
  const rows = pendingRows(
    world({
      entries: [entry(1, "queued", "new", { name: E2 })],
      outbox: [item(0xc1, "waiting", markdown("old")), item(0xe2, "waiting", markdown("new"))],
    }),
  );
  assert.deepEqual(texts(rows), ["old", "new"]);
});

test("join 3: a refusal told before the name is known is held, then it is the call's row", () => {
  const refusedItem = item(0xe1, "refused", markdown("big"));
  const during = pendingRows(
    world({
      entries: [entry(1, "calling", "big")],
      undelivered: [refusedItem],
      outbox: [refusedItem],
    }),
  );
  assert.deepEqual(says(during), ["sending"], "one row while the call is out");
  const answered = pendingRows(
    world({
      entries: [entry(1, "queued", "big", { name: E1 })],
      undelivered: [refusedItem],
      outbox: [refusedItem],
    }),
  );
  assert.deepEqual(says(answered), ["not-delivered"], "one row, not two");
});

test("an item told in both lists is one row", () => {
  const refusedItem = item(0xe1, "refused", markdown("both"));
  const rows = pendingRows(world({ outbox: [refusedItem], undelivered: [refusedItem] }));
  assert.deepEqual(says(rows), ["not-delivered"]);
});

test("a refused report survives a later state, the older refusal first", () => {
  const rows = pendingRows(
    world({
      outbox: [item(0xc2, "waiting", markdown("b"))],
      undelivered: [item(0xc1, "refused", markdown("a"))],
    }),
  );
  assert.deepEqual(says(rows), ["not-delivered", "sending"]);
  assert.deepEqual(texts(rows), ["a", "b"]);
});

test("a dismissed refused row stays gone while the link still tells its item", () => {
  const refusedItem = item(0xc1, "refused", markdown("a"));
  assert.deepEqual(
    pendingRows(world({ undelivered: [refusedItem], dismissed: new Set([name(0xc1)]) })),
    [],
  );
});

test("a failed or refused row can be dismissed, a message on its way cannot", () => {
  const rows = pendingRows(
    world({
      entries: [
        entry(1, "failed", "x", { line: "l" }),
        entry(2, "queued", "y", { name: E2 }),
        entry(3, "refused", "z", { name: name(0xe3) }),
      ],
    }),
  );
  assert.deepEqual(rows[0]?.dismiss, { entry: "e1" });
  assert.equal(rows[1]?.dismiss, undefined, "on its way");
  assert.deepEqual(rows[2]?.dismiss, { entry: "e3", acknowledge: name(0xe3) });
  const fromOutbox = pendingRows(world({ undelivered: [item(0xc1, "refused", markdown("a"))] }));
  assert.deepEqual(fromOutbox[0]?.dismiss, { acknowledge: name(0xc1) });
});

test("an entry refused by its outbox item is dismissed by the entry and by the item", () => {
  const rows = pendingRows(
    world({
      entries: [entry(1, "queued", "z", { name: E1 })],
      undelivered: [item(0xe1, "refused", markdown("z"))],
    }),
  );
  assert.deepEqual(rows[0]?.dismiss, { entry: "e1", acknowledge: E1 });
});

test("a refused decision is no row here: it is a card's Not delivered.", () => {
  const reply = item(0xb3, "refused", '{"allow":true}', {
    ...head("decision"),
    to: id(MINI),
    re: { device: id(MINI), name: name(1) },
    thread: { device: id(ALICE), name: name(1) },
  });
  for (const place of [CHANNEL_PLACE, threadPlace(MINE)]) {
    const rows = pendingRows(world({ place, undelivered: [reply], outbox: [reply] }));
    assert.deepEqual(rows, [], "no row, so no Dismiss to offer");
  }
});

test("a panel's request is never a row in any state: a click on a path, a panel", () => {
  const place = threadPlace(MINE);
  const thread = { device: id(ALICE), name: name(1) };
  const requests = [
    JSON.stringify({ do: "open", path: "/work/notes.md" }),
    JSON.stringify({ panel: "word", text: "/status" }),
  ];
  for (const content of requests)
    for (const state of ["waiting", "sent", "refused"] as const) {
      const clicked = item(0xc1, state, content, { ...head("control"), to: id(MINI), thread });
      assert.deepEqual(
        pendingRows(
          world({ place, outbox: [clicked], undelivered: state === "refused" ? [clicked] : [] }),
        ),
        [],
        `${content} ${state}`,
      );
    }
});

test("a control is drawn only when it failed or was refused", () => {
  const thread = { device: id(ALICE), name: name(1) };
  const place = threadPlace(MINE);
  const word = (n: number, state: "waiting" | "sent" | "refused") =>
    item(n, state, '{"do":"stop"}', { ...head("control"), to: id(MINI), thread });
  assert.deepEqual(
    pendingRows(world({ place, outbox: [word(0xa1, "waiting"), word(0xa2, "sent")] })),
    [],
  );
  const refused = pendingRows(world({ place, undelivered: [word(0xa3, "refused")] }));
  assert.deepEqual(says(refused), ["not-delivered"]);
  assert.deepEqual(texts(refused), ["/stop"]);
  assert.deepEqual(refused[0]?.dismiss, { acknowledge: name(0xa3) });
  const calling = entry(1, "calling", "/stop", { control: true, label: id(MINI) });
  assert.deepEqual(
    pendingRows(world({ place, entries: [calling], outbox: [word(0xa1, "waiting")] })),
    [],
  );
  const queued = entry(1, "queued", "/stop", { control: true, name: name(0xa1) });
  assert.deepEqual(
    pendingRows(world({ place, entries: [queued], outbox: [word(0xa1, "waiting")] })),
    [],
  );
  const failed = entry(1, "failed", "/stop", { control: true, line: "Pardner is not connected." });
  assert.deepEqual(says(pendingRows(world({ place, entries: [failed] }))), [
    "not-sent: Pardner is not connected.",
  ]);
  const refusedOne = entry(1, "queued", "/stop", { control: true, name: name(0xa3) });
  assert.deepEqual(
    says(
      pendingRows(world({ place, entries: [refusedOne], undelivered: [word(0xa3, "refused")] })),
    ),
    ["not-delivered"],
  );
});

test("a refused set was not saved, and a refusal says why when the relay did", () => {
  const thread = { device: id(ALICE), name: name(1) };
  const place = threadPlace(MINE);
  const refused = (content: string, row: "control" | "prompt", code?: number) =>
    item(0xa1, "refused", content, {
      ...head(row),
      to: id(MINI),
      thread,
      ...(code !== undefined && { code }),
    });
  const words = (one: ReturnType<typeof refused>, device?: "iPhone") =>
    pendingRows(world({ place, undelivered: [one], ...(device && { device }) })).map((row) => [
      row.text,
      statusWords(row.status),
    ]);
  const set = (code?: number) => refused('{"do":"set","model":"opus"}', "control", code);
  assert.deepEqual(words(set()), [["/model opus", "Not saved."]]);
  assert.deepEqual(words(set(1)), [["/model opus", "Not saved. The relay refused it."]]);
  assert.deepEqual(words(set(5)), [
    ["/model opus", "Not saved. This Mac is no longer in the channel."],
  ]);
  assert.deepEqual(words(refused(prompt("go"), "prompt", 8)), [
    ["go", "Not delivered. It is too large."],
  ]);
  assert.deepEqual(words(refused(prompt("go"), "prompt", 9)), [
    ["go", "Not delivered. Its files are no longer on the relay."],
  ]);
  assert.deepEqual(words(refused(prompt("go"), "prompt", 12)), [
    ["go", "Not delivered. What it answers was deleted."],
  ]);
  assert.deepEqual(words(refused(prompt("go"), "prompt", 5), "iPhone"), [
    ["go", "Not delivered. This iPhone is no longer in the channel."],
  ]);
  assert.ok(REQUESTS["channels:acknowledge"].arg.is({ channel: CHANNEL_ID, names: [name(0xa1)] }));
});

test("a prompt of no thread is a row, an item with `re` is not drawn", () => {
  const bind = item(0xb1, "waiting", prompt("hello"), { ...head("prompt"), to: id(MINI) });
  const answer = item(0xb2, "waiting", markdown("x"), {
    ...head("note"),
    re: { device: id(MINI), name: name(1) },
  });
  const reply = item(0xb3, "waiting", prompt("y"), {
    ...head("prompt"),
    to: id(MINI),
    re: { device: id(MINI), name: name(1) },
  });
  const rows = pendingRows(world({ outbox: [bind, answer, reply] }));
  assert.deepEqual(texts(rows), ["hello"]);
  assert.deepEqual(says(rows), ["sending"]);
  assert.equal(rows[0]?.to, id(MINI));
});

test("a stored item is drawn from its content after a restart, in its own place", () => {
  const thread = { device: id(ALICE), name: name(1) };
  const items = [
    item(0xc1, "waiting", markdown("a")),
    item(0xc2, "sent", prompt("b"), { ...head("prompt"), thread }),
  ];
  assert.deepEqual(texts(pendingRows(world({ outbox: items }))), ["a"]);
  const inThread = pendingRows(world({ place: threadPlace(MINE), outbox: items }));
  assert.deepEqual(texts(inThread), ["b"]);
  assert.deepEqual(says(inThread), ["sent"]);
});

test("rows are rebuilt from the outbox after a restart: no entry, every message of the place", () => {
  const rows = pendingRows(
    world({
      outbox: [
        item(0xc1, "waiting", markdown("one"), { size: 100, sent: 50 }),
        item(0xc2, "sent", markdown("two")),
      ],
      undelivered: [item(0xc3, "refused", markdown("three"))],
      held: new Set([name(0xc9)]),
    }),
  );
  assert.deepEqual(texts(rows), ["three", "one", "two"]);
  assert.deepEqual(says(rows), ["not-delivered", "sending", "sent"]);
  assert.deepEqual(rows[1]?.status, { is: "sending", percent: 50 });
  assert.deepEqual(
    rows.map((r) => r.id),
    [`item-${name(0xc3)}`, `item-${name(0xc1)}`, `item-${name(0xc2)}`],
  );
});

test("an item of a thread is no row of the channel's composer, nor the channel's of a thread's", () => {
  const thread = { device: id(ALICE), name: name(1) };
  const inThread = item(0xc1, "waiting", prompt("t"), { ...head("prompt"), thread });
  const top = item(0xc2, "waiting", markdown("c"));
  assert.deepEqual(texts(pendingRows(world({ outbox: [inThread, top] }))), ["c"]);
  assert.deepEqual(
    texts(pendingRows(world({ place: threadPlace(MINE), outbox: [inThread, top] }))),
    ["t"],
  );
});

test("the files of an item are on its row", () => {
  const files = [{ name: "a.png", type: "image/png" }];
  const rows = pendingRows(world({ outbox: [item(0xc1, "waiting", markdown("see"), { files })] }));
  assert.deepEqual(rows[0]?.files, files);
});

test("the panel's composer draws what its own calls queued and no other item", () => {
  const panel = { channel: CHANNEL_ID, panel: true };
  const strange = item(0xc1, "waiting", markdown("not mine"));
  assert.deepEqual(pendingRows(world({ place: panel, outbox: [strange] })), []);
  const own = entry(1, "queued", "mine", { name: E1 });
  const rows = pendingRows(
    world({
      place: panel,
      entries: [own],
      outbox: [strange, item(0xe1, "waiting", markdown("mine"))],
    }),
  );
  assert.deepEqual(texts(rows), ["mine"]);
});

test("the names the reading holds are the channel's messages", () => {
  let reading = emptyReading();
  assert.deepEqual([...heldNames(reading, CHANNEL_ID)], []);
  reading = takeViews(reading, [
    messageView({
      row: "text",
      sender: ALICE,
      name: 0xe1,
      position: 1,
      text: { markdown: "hello" },
    }),
  ]);
  assert.deepEqual([...heldNames(reading, CHANNEL_ID)], [E1]);
  assert.deepEqual(
    [...heldNames(reading, hexOf(CHANNEL + 1, 32))],
    [],
    "another channel's are not",
  );
});
