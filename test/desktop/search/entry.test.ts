/**
 * What the search keeps of a message (design 3.3, 4.2): the text S7 searches by kind, what the body alone marks as never drawn, and a found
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
import { spaceNonce } from "../../../src/protocol/member-log.ts";
import { type MessageHeader, type Reference, sealMessage } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { rig } from "../../protocol/app-link-rig.ts";
import { addChannel, scene } from "../../protocol/reading-world.ts";
import { platform } from "../../relay/support.ts";
import { fill, signedBy } from "../../relay/world.ts";
import { hexOf } from "../reading/fixtures.ts";

const SENDER = hexOf(3, 32);
const ALICE = hexOf(2, 32);
const CHANNEL = hexOf(1, 32);
const name = (n: number) => `${n.toString(16).padStart(4, "0")}${"07".repeat(14)}`;

/** A candidate of kind `kind`, position `n`, in a thread when `thread` is a name byte. */
const candidate = (n: number, kind = 1, thread?: number): Candidate => ({
  position: n,
  channel: CHANNEL,
  sender: ALICE,
  time: 1_700_000_000_000 + n,
  kind,
  name: name(n),
  ...(thread !== undefined && { thread: { device: SENDER, name: hexOf(thread, 16) } }),
});

const json = (fields: unknown): string => JSON.stringify(fields);
const say = (markdown: string): string => json({ say: "say", markdown });
const textOf = (n: number, kind: number, body: string, thread?: number): string | undefined =>
  entryFrom(candidate(n, kind, thread), body).text;

test("the text of each kind is what the design says: S7, and nothing of a call's details, a request's body or a call's output", () => {
  const kinds: [number, string, string | undefined, string][] = [
    [1, say("needle in a text"), "needle in a text", "kind 1 markdown"],
    [1, json({ say: "file", title: "needle.txt" }), "needle.txt", "a file's title"],
    [
      1,
      json({
        say: "task",
        task: { title: "needle call", status: "complete", details: "x", output: "y" },
      }),
      "needle call",
      "a line's title, not its details or output",
    ],
    [
      1,
      json({
        say: "task",
        task: { title: "needle call", status: "complete", step: true, output: "the words" },
      }),
      "needle call\nthe words",
      "a step of the daemon's own, its title and its words",
    ],
    [
      1,
      json({
        say: "task",
        task: { title: "needle call", status: "complete", step: true, output: null },
      }),
      "needle call",
      "a step with no words",
    ],
    [2, json({ text: "needle prompt" }), "needle prompt", "kind 2 text"],
    [4, json({ markdown: "needle part" }), "needle part", "kind 4 markdown"],
    [5, json({ markdown: "needle answer" }), "needle answer", "kind 5 markdown"],
    [
      9,
      json({ title: "needle?", request: { type: "ask", text: "other" } }),
      "needle?",
      "kind 9 title, not its body",
    ],
    [3, json({ markdown: "needle" }), undefined, "a start notice"],
    [8, json({ markdown: "needle" }), undefined, "a state"],
    [11, json({ markdown: "needle" }), undefined, "an edit"],
    [1, "not json", undefined, "a body that does not read"],
    [5, json({ no: "markdown" }), undefined, "an answer with no text"],
  ];
  for (const [kind, body, want, why] of kinds) assert.equal(textOf(1, kind, body), want, why);
});

test("what the body alone marks as never drawn is skipped: the footer, run and guess of a session, a control word and a click on a path", () => {
  const skipped: [number, string, string][] = [
    [1, json({ say: "footer", markdown: "needle" }), "the footer"],
    [1, json({ say: "turn-end", markdown: "needle" }), "the work's end"],
    [1, json({ say: "next", next: "needle" }), "the guess at the next prompt"],
    [1, json({ say: "run", at: 1_700_000_000_000, markdown: "needle" }), "a scheduled run"],
    [2, json({ text: "/model needle", control: true }), "a control word"],
    [2, json({ text: "needle", open: true }), "a click on a path"],
  ];
  for (const [kind, body, why] of skipped) assert.equal(textOf(1, kind, body), undefined, why);
});

test("the session's title is an entry whose text is the title, marked as a title; an empty one, or one outside a thread, is none", () => {
  const title = json({ say: "title", markdown: "needle title" });
  const entry = entryFrom(candidate(1, 1, 9), title);
  assert.equal(entry.text, "needle title");
  assert.equal(entry.folded, "needle title");
  assert.equal(entry.title, true);
  assert.equal(entry.thread, SENDER + hexOf(9, 16));
  assert.equal(entry.time, 1_700_000_000_001, "the date of the row is the title message's own");
  assert.equal(textOf(2, 1, json({ say: "title", markdown: "" }), 9), undefined, "a cleared title");
  assert.equal(textOf(3, 1, title), undefined, "a title with no thread has nothing to open");
  assert.equal(
    "title" in entryFrom(candidate(4, 1, 9), say("needle")),
    false,
    "a text is no title",
  );
  assert.equal(
    "title" in entryFrom(candidate(5, 1, 9), json({ say: "title", markdown: "" })),
    false,
    "an empty title is no title",
  );
  const view = candidateView(candidate(6, 1, 9), title);
  const read = readMessage(view);
  assert.ok(read);
  assert.deepEqual(entryOf(read), entryFrom(candidate(6, 1, 9), title), "delivered or opened");
});

test("a body the conversation hides because of another message is searched all the same (S9)", () => {
  const confirmation = json({
    say: "say",
    markdown: "New threads here start with the needle model",
    defaults: { model: "opus", effort: "high" },
  });
  assert.equal(textOf(2, 1, confirmation)?.includes("needle"), true);
  assert.equal(textOf(1, 1, say("a withdrawn needle")), "a withdrawn needle");
});

test("a bare model word is a control at the top of a channel and the agent's own in a thread", () => {
  const word = json({ text: "/model", control: true });
  assert.equal(textOf(1, 2, word), undefined, "at the top of a channel: a control, skipped");
  assert.equal(textOf(2, 2, word, 9), "/model", "in a thread the conversation draws it: searched");
});

test("a text and its folded copy are kept together, and a body with no text keeps neither", () => {
  const entry = entryFrom(candidate(1), say("La CITTÀ"));
  assert.equal(entry.text, "La CITTÀ");
  assert.equal(entry.folded, "la citta");
  const none = entryFrom(candidate(2, 3), json({}));
  assert.equal("text" in none || "folded" in none, false);
});

test("the entry of a candidate keeps its own header: the key, the thread's key and the time", () => {
  const entry = entryFrom(candidate(7, 1, 9), say("x"));
  assert.deepEqual(
    { ...entry, text: undefined, folded: undefined },
    {
      key: ALICE + name(7),
      sender: ALICE,
      name: name(7),
      channel: CHANNEL,
      thread: SENDER + hexOf(9, 16),
      kind: 1,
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
    kind: 1,
    text: say("needle"),
  };
  const read = readMessage(view);
  assert.ok(read);
  assert.deepEqual(entryOf(read), entryFrom(candidate(3), say("needle")));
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
      signedBy(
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
            kind: 1,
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
    { kind: 2, to: s.bot.id },
    json({ text: "a prompt about città" }),
  );
  put(s.alice.first, { kind: 1 }, say("a text of the top"));
  put(s.alice.first, { kind: 1, thread: first.ref }, say("a reply in the thread"));
  put(s.bot, { kind: 5, re: first.ref, thread: first.ref }, json({ markdown: "the answer" }));
  put(
    s.bot,
    { kind: 9, re: first.ref, thread: first.ref },
    json({ title: "Allow it?", request: { type: "ask" } }),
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
    const mine = readMessage(candidateView(c, text));
    const theirs = readMessage(view);
    assert.ok(mine && theirs);
    // The entry built from the candidate is the entry built from the delivered message: header and text.
    assert.deepEqual(entryFrom(c, text), entryOf(theirs), `position ${c.position}`);
    // A candidate of a thread names the position of its root, a prompt with no thread; none carries a bot.
    const root = c.root === undefined ? undefined : delivered.get(c.root);
    assert.equal(
      c.root !== undefined,
      c.thread !== undefined,
      "a thread's candidate names its root",
    );
    if (c.thread)
      assert.ok(root && root.kind === 2 && !root.thread, "the root is a thread-less prompt");
    assert.equal("bot" in c, false);
    // A candidate carries no `re` and no `to` (a clear header's other fields): nothing the search reads.
    const { re: _re, to: _to, ...same } = theirs;
    assert.deepEqual(mine, same, "the composed view reads as the delivered one");
    assert.equal(c.channel, toHex(s.channel), "the channel crosses as hex");
  }
  assert.equal(
    searchable(readMessage(delivered.get(list[list.length - 1]?.position ?? 0))),
    "a prompt about città",
  );
});

test("a hold's request is no hit: its text is the bot's own question, and the thread may draw it no more (#575)", () => {
  const request = (type: string) => json({ title: "needle?", request: { type } });
  assert.equal(textOf(1, 9, request("hold"), 4), undefined);
  assert.equal(textOf(2, 9, request("permission"), 4), "needle?");
  assert.equal(textOf(3, 9, request("shell"), 4), "needle?");
});

test("the session's title message is a candidate in every scope: everywhere, one channel and one thread", () => {
  const { s, put } = world();
  const first = put(s.alice.first, { kind: 2, to: s.bot.id }, json({ text: "a prompt" }));
  const title = put(
    s.bot,
    { kind: 1, thread: first.ref },
    json({ say: "title", markdown: "Fix the needle" }),
  );
  put(s.alice.first, { kind: 1 }, say("a text of the top"));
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
    assert.equal(at.kind, 1);
    assert.deepEqual(at.thread, first.ref, what);
  }
});
