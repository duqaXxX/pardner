/**
 * What the search keeps of a message (design 3.3, 4.2): the searchable fields of its row, what is never a row of the screens, and a found
 * result read as a delivered view (O1), checked against the protocol's own candidates and views.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate } from "../../../app/host-interface.ts";
import { hostCandidate } from "../../../app/link/host-values.ts";
import { readMessage } from "../../../app/pages/shared/reading/message.ts";
import {
  candidateView,
  entryFrom,
  entryOf,
  searchable,
} from "../../../app/pages/shell/search/entry.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import { spaceNonce } from "../../../src/protocol/member-log.ts";
import { type MessageHeader, type Reference, sealMessage } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { rig } from "../../protocol/app-link-rig.ts";
import { addChannel, scene } from "../../protocol/reading-world.ts";
import { platform } from "../../relay/support.ts";
import { fill, sentBy } from "../../relay/world.ts";
import { hexOf } from "../reading/fixtures.ts";

const SENDER = hexOf(3, 32);
const ALICE = hexOf(2, 32);
const CHANNEL = hexOf(1, 32);
const name = (n: number) => `${n.toString(16).padStart(4, "0")}${"07".repeat(14)}`;

/** A candidate of the row `row`, position `n`, in a thread when `thread` is a name byte. */
const candidate = (n: number, row: RowName = "text", thread?: number): Candidate => ({
  position: n,
  channel: CHANNEL,
  sender: ALICE,
  time: 1_700_000_000_000 + n,
  row,
  name: name(n),
  ...(thread !== undefined && { thread: { device: SENDER, name: hexOf(thread, 16) } }),
});

const json = (fields: unknown): string => JSON.stringify(fields);
const say = (markdown: string): string => json({ say: "say", markdown });
const line = (fields: object): string =>
  json({ at: 0, title: "needle call", status: "complete", ...fields });
const textOf = (n: number, row: RowName, body: string, thread?: number): string | undefined =>
  entryFrom(candidate(n, row, thread), body).text;

test("the text of each row is its searchable fields, and nothing of a call's details, a request's body or a call's output", () => {
  const rows: [RowName, string, string | undefined, string][] = [
    ["text", say("needle in a text"), "needle in a text", "a text's markdown"],
    ["text", json({ markdown: "", title: "needle.txt" }), "needle.txt", "a file's title"],
    ["text", json({ markdown: "with", title: "needle.txt" }), "with\nneedle.txt", "both fields"],
    ["line", line({ details: "x", output: "y" }), "needle call", "a line's title alone"],
    [
      "line",
      line({ step: true, output: "the words" }),
      "needle call\nthe words",
      "a step of the daemon's own, its title and its words",
    ],
    ["line", line({ step: true, output: null }), "needle call", "a step with no words"],
    ["prompt", json({ text: "needle prompt" }), "needle prompt", "a prompt's text"],
    ["closing", json({ texts: ["needle", "answer"] }), "needle\nanswer", "a reply's texts"],
    [
      "request",
      json({ at: 0, title: "needle?", request: { type: "question", text: "other" } }),
      "needle?",
      "a request's title, not its body",
    ],
    ["piece", json({ at: 0, markdown: "needle" }), undefined, "a piece: its closing says it"],
    ["started", json({ markdown: "needle" }), undefined, "a start"],
    ["change", json({ markdown: "needle" }), undefined, "an edit"],
    ["line-change", json({ title: "needle" }), undefined, "a line's change"],
    ["text", "not json", undefined, "a body that does not read"],
    ["closing", json({ no: "texts" }), undefined, "a reply with no text"],
  ];
  for (const [row, body, want, why] of rows) assert.equal(textOf(1, row, body), want, why);
});

test("what is never a row of the screens is skipped: the work's end, a scheduled run, the guess and a control", () => {
  const skipped: [RowName, string, string][] = [
    ["work-done", json({ duration: "needle" }), "the work's end"],
    ["next", json({ next: "needle" }), "the guess at the next prompt"],
    ["line", line({ scheduledAt: 1_700_000_000_000 }), "a scheduled run"],
    ["control", json({ do: "set", model: "needle" }), "a control"],
    ["control-answer", json({ markdown: "needle" }), "a control's answer"],
  ];
  for (const [row, body, why] of skipped) assert.equal(textOf(1, row, body, 9), undefined, why);
});

test("the session's title is an entry whose text is the title, marked as a title; an empty one, or one outside a thread, is none", () => {
  const title = json({ title: "needle title" });
  const entry = entryFrom(candidate(1, "title", 9), title);
  assert.equal(entry.text, "needle title");
  assert.equal(entry.folded, "needle title");
  assert.equal(entry.title, true);
  assert.equal(entry.thread, SENDER + hexOf(9, 16));
  assert.equal(entry.time, 1_700_000_000_001, "the date of the row is the title message's own");
  assert.equal(textOf(2, "title", json({ title: "" }), 9), undefined, "a cleared title");
  assert.equal(textOf(3, "title", title), undefined, "a title with no thread has nothing to open");
  assert.equal("title" in entryFrom(candidate(4, "text", 9), say("needle")), false, "a text");
  assert.equal(
    "title" in entryFrom(candidate(5, "title", 9), json({ title: "" })),
    false,
    "an empty title is no title",
  );
  const read = readMessage(candidateView(candidate(6, "title", 9), title), "title");
  assert.ok(read);
  assert.deepEqual(
    entryOf(read, title),
    entryFrom(candidate(6, "title", 9), title),
    "delivered or opened",
  );
});

test("a body the conversation hides because of another message is searched all the same (S9)", () => {
  assert.equal(textOf(1, "text", say("a withdrawn needle")), "a withdrawn needle");
});

test("a text and its folded copy are kept together, and a body with no text keeps neither", () => {
  const entry = entryFrom(candidate(1), say("La CITTÀ"));
  assert.equal(entry.text, "La CITTÀ");
  assert.equal(entry.folded, "la citta");
  const none = entryFrom(candidate(2, "started"), json({}));
  assert.equal("text" in none || "folded" in none, false);
});

test("the entry of a candidate keeps its own header: the key, the thread's key and the time", () => {
  const entry = entryFrom(candidate(7, "text", 9), say("x"));
  assert.deepEqual(
    { ...entry, text: undefined, folded: undefined },
    {
      key: ALICE + name(7),
      sender: ALICE,
      name: name(7),
      channel: CHANNEL,
      thread: SENDER + hexOf(9, 16),
      row: "text",
      time: 1_700_000_000_007,
      text: undefined,
      folded: undefined,
    },
  );
  assert.equal("thread" in entryFrom(candidate(8), say("x")), false);
});

test("a delivered message and the same candidate opened give the same entry", () => {
  const view = {
    do: "message",
    position: 3,
    channel: Uint8Array.from({ length: 32 }, () => 1),
    sender: Uint8Array.from({ length: 32 }, () => 2),
    name: Uint8Array.from(Buffer.from(name(3), "hex")),
    time: 1_700_000_000_003,
    ...head("text"),
    text: say("needle"),
  };
  const read = readMessage(view);
  assert.ok(read);
  assert.deepEqual(entryOf(read, say("needle")), entryFrom(candidate(3), say("needle")));
});

// A real round trip: the protocol's own candidates and found texts of a scripted device, crossing the way the page gets them, are read as the
// same messages as the views the link delivers to the screens.

const named = (n: number): Bytes => Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);
const T0 = 1_700_000_000_000;

/** A scripted space with one conversation channel, and `put` to write a message into it as `from`. */
function world() {
  const s = scene();
  addChannel(s, spaceNonce(platform, s.alice.id));
  const epoch = s.epoch();
  let counter = 0;
  const put = (
    from: typeof s.alice.first,
    over: Partial<MessageHeader>,
    content: string,
  ): { position: number; ref: Reference } => {
    const n = ++counter;
    const position = s.wire.put(
      4,
      sentBy(
        from,
        sealMessage(
          platform,
          epoch.key,
          {
            channel: s.channel,
            counter: n,
            epoch: epoch.id,
            sender: from.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: T0 + n * 1000,
            ...head("text"),
            name: named(n),
            ...over,
          },
          { files: [], content },
        ),
      ),
    );
    return { position, ref: { device: from.id, name: over.name ?? named(n) } };
  };
  return { s, put };
}

test("a candidate crossed as the page gets it, with the text a search opened, reads as the message the link delivers [O1]", () => {
  const { s, put } = world();
  const first = put(
    s.alice.first,
    { ...head("prompt"), to: s.bot.id },
    json({ text: "a prompt about città" }),
  );
  put(s.alice.first, {}, say("a text of the top"));
  put(s.alice.first, { thread: first.ref }, say("a reply in the thread"));
  const start = put(s.bot, { ...head("started"), re: first.ref, thread: first.ref }, json({}));
  const turn = { re: start.ref, thread: first.ref };
  put(s.bot, { ...head("closing"), ...turn }, json({ texts: ["the answer"] }));
  put(
    s.bot,
    { ...head("request"), ...turn },
    json({ at: 0, title: "Allow it?", request: { type: "question" } }),
  );
  const r = rig(s, {}, s.alice.first);
  const effects = r.connect(0, 0);
  const delivered = new Map<number, MessageView>();
  for (const e of effects)
    if (e.do === "deliver" && e.out.do === "message") delivered.set(e.out.position, e.out);

  const list = r.link.searchCandidates({}, {}, 1);
  assert.ok(Array.isArray(list));
  assert.equal(list.length, 5);
  const crossed = list.map((c) => structuredClone(hostCandidate(c))); // the page's side of the IPC
  const opened = r.link.searchOpen(
    1,
    list.map((c) => c.position),
    2,
  );
  assert.ok(typeof opened === "object");
  const found = new Map<number, string>();
  for (const e of r.settle(opened.effects, 2))
    if (e.do === "found" && "text" in e) found.set(e.position, e.text);

  assert.equal(found.size, 5, "every candidate opened");

  for (const c of crossed) {
    const text = found.get(c.position) as string;
    const view = delivered.get(c.position);
    assert.ok(view, `position ${c.position} was delivered to the screens`);
    assert.equal(text, view.text, "found.text is the delivered view's text [O1]");
    const mine = readMessage(candidateView(c, text), c.row);
    const theirs = readMessage(view);
    assert.ok(mine && theirs);
    // The entry built from the candidate is the entry built from the delivered message: header and text.
    assert.deepEqual(entryFrom(c, text), entryOf(theirs, view.text), `position ${c.position}`);
    // A candidate of a thread names the position of its root, a prompt with no thread; none carries a bot.
    const root = c.root === undefined ? undefined : delivered.get(c.root);
    assert.equal(
      c.root !== undefined,
      c.thread !== undefined,
      "a thread's candidate names its root",
    );
    if (c.thread) assert.ok(root?.to && !root.thread, "the root is a thread-less prompt");
    assert.equal("bot" in c, false);
    // A candidate carries no `re` and no `to` (a clear header's other fields): nothing the search reads.
    const { re: _re, to: _to, ...same } = theirs;
    assert.deepEqual(mine, same, "the composed view reads as the delivered one");
    assert.equal(c.channel, toHex(s.channel), "the channel crosses as hex");
  }
  const oldest = delivered.get(list[list.length - 1]?.position ?? 0);
  assert.equal(searchable(readMessage(oldest), oldest?.text), "a prompt about città");
});

test("a hold's request is no hit: its text is the bot's own question, and the thread may draw it no more (#575)", () => {
  const request = (type: string) => json({ at: 0, title: "needle?", request: { type, link: "" } });
  assert.equal(textOf(1, "request", request("hold"), 4), undefined);
  assert.equal(textOf(2, "request", request("permission"), 4), "needle?");
  assert.equal(textOf(3, "request", request("shell"), 4), "needle?");
});

test("the session's title message is a candidate in every scope: everywhere, one channel and one thread", () => {
  const { s, put } = world();
  const first = put(s.alice.first, { ...head("prompt"), to: s.bot.id }, json({ text: "a prompt" }));
  const title = put(
    s.bot,
    { ...head("title"), thread: first.ref },
    json({ title: "Fix the needle" }),
  );
  put(s.alice.first, {}, say("a text of the top"));
  const r = rig(s, {}, s.alice.first);
  r.connect(0, 0);
  const scopes = [
    ["everywhere", {}],
    ["one channel", { channel: s.channel }],
    ["one thread", { channel: s.channel, root: first.ref }],
  ] as const;
  for (const [what, scope] of scopes) {
    const list = r.link.searchCandidates(scope, {}, 1);
    assert.ok(Array.isArray(list), what);
    const at = list.find((c) => c.position === title.position);
    assert.ok(at, `the title message is a candidate: ${what}`);
    assert.equal(at.row, "title");
    assert.deepEqual(at.thread, first.ref, what);
  }
});

test("a step with no title is searched by its output alone, and a call's image, which no row draws, not at all", () => {
  assert.equal(
    textOf(1, "line", line({ step: true, title: "", output: "the words" })),
    "the words",
  );
  assert.equal(textOf(2, "line", line({ of: hexOf(7, 16) })), undefined);
});
