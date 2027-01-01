/**
 * A work's end and a session's title as texts of the bot (D2 design 3.1, 3.2). The outbox is a record;
 * the content shape is the shared vector file the app's tests read too.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { type Link, RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { PushSink } from "../../../src/chat/relay/push.ts";
import { type Owner, turnEndContent } from "../../../src/chat/relay/turn-end.ts";
import { TurnTexts } from "../../../src/chat/relay/turn-texts.ts";
import {
  ChatError,
  type ChatProvider,
  type Reply,
  type TurnEndFields,
} from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { LoggedMember } from "../../../src/protocol/member-log.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { formatUntil } from "../../../src/text.ts";
import { platform } from "../../relay/support.ts";
import { inertOrder } from "./inert-order.ts";
import { looseTurns } from "./loose-turns.ts";

const self = new Uint8Array(32).fill(7);
const person = new Uint8Array(32).fill(1);
const stranger = new Uint8Array(32).fill(2);
const prompt = "ab".repeat(32) + "cd".repeat(16);
const ref = { channel: "01".repeat(32), thread: prompt };

const fields = (over: Partial<TurnEndFields> = {}): TurnEndFields => ({
  bypass: false,
  planning: false,
  model: null,
  effort: null,
  effortObserved: null,
  folder: null,
  branch: null,
  gitUntrusted: false,
  changes: null,
  sessionTokens: null,
  contextPercent: null,
  sessionLimit: null,
  weekLimit: null,
  account: null,
  accountPlan: null,
  sessionCost: null,
  work: { durationMs: 12_000, doneAt: 1_763_999_820_000 },
  ...over,
});

type Window = { percent: number; resetsAt: number | null } | null;
const vectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/session-text-content.json", import.meta.url),
    "utf8",
  ),
) as {
  texts: Array<{ name: string; content: Record<string, unknown> }>;
  usageLines: Array<{
    name: string;
    windows: { session: Window; week: Window } | null;
    now: number;
    text: string | null;
  }>;
};
/** The shared vector `name` of a work's end as the content of a `work-done`: its length is `duration`, or `durationMs` alone. */
const vector = (name: string) => {
  const found = vectors.texts.find((t) => t.name === name) as { content: Record<string, unknown> };
  const { say: _say, markdown, done, settings: _settings, ...rest } = found.content;
  return { ...(markdown ? { duration: markdown } : {}), ...(done as object), ...rest };
};

const NOW = 1_764_000_000_000;
const full = fields({
  bypass: true,
  model: "Opus 5.5",
  effort: "high",
  branch: "main",
  changes: [12, 3],
  contextPercent: 34,
  sessionTokens: 182_000,
  folder: "/Us" + "ers/x/demo/project",
  work: { durationMs: 252_000, doneAt: 1_763_999_820_000 },
  sessionLimit: { percent: 40, resetsAt: 1_764_007_500_000 },
  weekLimit: { percent: 24, resetsAt: null },
  sessionCost: 1.84,
});

test("a work's end with every part is the content of the shared vector", () => {
  assert.deepEqual(turnEndContent(full, NOW, true), vector("turn-end with every part"));
});

test("without the owner alone the content is the vector without usage", () => {
  const plan = fields({
    planning: true,
    bypass: true,
    model: "Opus 5.5",
    work: { durationMs: 12_000, doneAt: 1 },
    sessionLimit: full.sessionLimit,
  });
  assert.deepEqual(
    turnEndContent(plan, NOW, false),
    vector("turn-end in a channel shared with another person: no usage"),
  );
});

test("a window known writes no usage, and no length known writes none either", () => {
  const week = { percent: 21, resetsAt: 1_764_277_800_000 };
  const known = fields({
    work: { durationMs: 3_723_000, doneAt: 1_763_999_820_000 },
    weekLimit: week,
  });
  assert.deepEqual(
    turnEndContent(known, NOW, true),
    vector("turn-end with only a window known: no usage"),
  );
  const none = fields({ model: "Opus 5.5", work: null, sessionLimit: week });
  assert.deepEqual(turnEndContent(none, NOW, true), vector("turn-end with no length known"));
});

test("plan mode shows in place of bypass; a default effort carries what it ran at", () => {
  const plan = fields({ planning: true, bypass: true, effort: "auto", effortObserved: "medium" });
  assert.equal(turnEndContent(plan, NOW, false).session, "⏸ plan mode on · effort auto (medium)");
});

test("a folder of one name, no branch, an untrusted folder and unknown values", () => {
  assert.equal(turnEndContent(fields({ folder: "/demo" }), NOW, false).session, "demo");
  assert.equal(turnEndContent(fields({ changes: [1, 2] }), NOW, false).session, "(+1,-2)");
  const untrusted = fields({ gitUntrusted: true, folder: "C:\\a\\b\\c" });
  assert.equal(turnEndContent(untrusted, NOW, false).session, "git not trusted · b/c");
  const bare = turnEndContent(fields(), NOW, true);
  assert.equal("session" in bare, false);
  assert.equal("usage" in bare, false, "nothing known: no usage");
});

test("the account's email and plan are never in the text", () => {
  const account = fields({ ...full, account: "a" + "@b.example", accountPlan: "Claude Max" });
  const text = JSON.stringify(turnEndContent(account, NOW, true));
  assert.equal(text.includes("a" + "@b.example"), false);
  assert.equal(text.includes("Claude Max"), false);
});

test("the account line's `↻` parts are the core's formatUntil of the reset", () => {
  for (const c of vectors.usageLines) {
    if (!c.windows || c.text === null) continue;
    for (const [label, window] of [
      ["5h", c.windows.session],
      ["7d", c.windows.week],
    ] as const) {
      if (!window) continue;
      const passed = window.resetsAt === null || window.resetsAt <= c.now;
      const part: string | undefined = c.text.split(" · ").find((p) => p.startsWith(`${label} `));
      const until = passed ? "" : ` ↻ ${formatUntil((window.resetsAt as number) - c.now)}`;
      assert.equal(part, `${label} ${window.percent}%${until}`, c.name);
    }
  }
});

test("a work's end writes the session's cost as the core gives it", () => {
  const known = fields({
    sessionCost: 1.84,
    work: { durationMs: 38_000, doneAt: 1_763_999_820_000 },
  });
  assert.deepEqual(
    turnEndContent(known, NOW, true),
    vector("turn-end of an account with no plan: the cost alone"),
  );
  const none = fields({ ...known, sessionCost: null });
  assert.equal(
    "usage" in turnEndContent(none, NOW, true),
    false,
    "no cost and no window: no usage",
  );
  const windows = fields({
    sessionLimit: { percent: 40, resetsAt: 1_764_007_500_000 },
    weekLimit: { percent: 5, resetsAt: null },
  });
  assert.equal(
    "usage" in turnEndContent(windows, NOW, true),
    false,
    "the windows are never written",
  );
});

test("the cost is written only in a channel of the owner's alone, and in no line", () => {
  const known = fields({ sessionCost: 1.84, model: "Opus 5.5" });
  const shared = turnEndContent(known, NOW, false);
  assert.equal(JSON.stringify(shared).includes("1.84"), false);
  assert.equal("usage" in shared, false);
  assert.equal(turnEndContent(known, NOW, true).session, "Opus 5.5");
});

const entry = (body: object, by: Uint8Array, seq: number) =>
  ({
    entry: { seq, signerPerson: by, signerDevice: by, ...body },
    id: new Uint8Array(32).fill(seq),
    changesMembers: true,
    space: false,
  }) as unknown as LoggedMember;
const alone = [entry({ kind: "create" }, person, 0)];
const shared = [
  ...alone,
  entry({ kind: "add", person: stranger, role: "member" }, person, 1),
  entry({ kind: "accept" }, stranger, 2),
];

const owner = (members: LoggedMember[] | undefined): Owner => ({
  person,
  reading: { channel: () => (members ? ({ members } as never) : undefined) },
});

/** A reply over an outbox that records its drafts; `answers` says what each queue gives, in turn. */
function setup(
  options: {
    owner?: Owner;
    answers?: Array<boolean | Error>;
    holds?: () => boolean;
    link?: Link;
  } = {},
) {
  const queued: Draft[] = [];
  const answers = [...(options.answers ?? [])];
  const outbox = {
    queue: async (_: unknown, draft: Draft) => {
      const answer = answers.shift() ?? true;
      queued.push(draft);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    holds: options.holds ?? (() => true),
  } as unknown as Outbox;
  const inbound = {
    ...looseTurns(self, platform, outbox),
    closed: () => false,
    mine: new Set<string>(),
    turnOf: () => ({ start: { device: self, name: new Uint8Array(16) }, texts: new TurnTexts() }),
    workRead: () => undefined,
    workBefore: () => undefined,
  } as unknown as Inbound;
  const provider = new RelayProvider(
    self,
    outbox,
    inbound,
    platform,
    inertOrder(self),
    options.link,
    undefined,
    undefined,
    options.owner,
  );
  const reply: Reply = provider.thread(ref).openReply(() => {}, prompt);
  const body = (d: Draft | undefined) => JSON.parse(d?.content ?? "null");
  /** The `work-done` items queued. */
  const ends = () => queued.filter((d) => rowOf(d) === "work-done");
  const rows = () => queued.map((d) => rowOf(d));
  return { provider, reply, queued, ends, rows, body };
}

test("a turn-end message is a work-done of its own: no re, in the thread", async () => {
  const w = setup({ owner: owner(alone) });
  assert.equal(await w.reply.showTurnEnd(full), true);
  const [draft] = w.ends();
  assert.equal(draft?.re, undefined);
  assert.deepEqual(w.body(draft), vector("turn-end with every part"));
  assert.deepEqual(draft?.thread, referenceOf(prompt), "the thread is the header's");
});

test("usage: with the owner alone, none with a second member, none in a channel not read yet", async () => {
  const cases: Array<[Owner | undefined, boolean]> = [
    [owner(alone), true],
    [owner(shared), false],
    [owner(undefined), false],
    [undefined, false],
  ];
  for (const [who, usage] of cases) {
    const w = setup({ owner: who });
    await w.reply.showTurnEnd(full);
    assert.equal("usage" in w.body(w.ends()[0]), usage);
  }
});

test("a second call writes nothing and says true; two overlapping calls write one", async () => {
  const w = setup({ owner: owner(alone) });
  assert.deepEqual(await Promise.all([w.reply.showTurnEnd(full), w.reply.showTurnEnd(full)]), [
    true,
    true,
  ]);
  assert.equal(await w.reply.showTurnEnd(full), true);
  assert.equal(w.ends().length, 1);
});

test("a reply whose write was refused is lost: no turn-end message, false", async () => {
  const w = setup({ answers: [false] });
  await w.reply.text("part", { notice: true });
  assert.equal(await w.reply.showTurnEnd(full), false);
  assert.equal(w.queued.length, 1, "nothing queued for the turn-end message");
});

test("a reply the outbox took and then dropped gets no turn-end message: false", async () => {
  const w = setup({ holds: () => false });
  await w.reply.text("part", { notice: true });
  assert.equal(await w.reply.showTurnEnd(full), false);
  assert.equal(w.ends().length, 0);
});

test("a refused turn-end message leaves settle true and lets the next offer write it", async () => {
  const w = setup({ answers: [false] });
  assert.equal(await w.reply.showTurnEnd(full), false);
  assert.equal(await w.reply.settle(), true, "the turn-end message is no part of the reply");
  assert.equal(await w.reply.showTurnEnd(full), true);
  assert.equal(w.ends().length, 2, "asked again, written once it was taken");
});

test("a store write that fails writes one turn-end message in all: the flag stays", async () => {
  const w = setup({ answers: [new Error("disk")] });
  assert.equal(await w.reply.showTurnEnd(full), false);
  assert.equal(await w.reply.showTurnEnd(full), true);
  assert.equal(await w.reply.showTurnEnd(full), true);
  assert.equal(w.ends().length, 1);
});

test("a turn-end message lands after the text the reply still holds, and its work field after it", async () => {
  const w = setup();
  await w.reply.text("held words");
  await w.reply.showTurnEnd(full);
  assert.deepEqual(w.rows(), ["piece", "work-done", "work"]);
  assert.equal(w.body(w.queued[0]).markdown, "held words");
});

test("the relay declares threadTitles and titleThread queues the title field alone, never calling keep", async () => {
  const w = setup();
  assert.equal(w.provider.capabilities.threadTitles, true);
  let kept = 0;
  await (w.provider as ChatProvider).titleThread?.(ref, "Fix the turn-end message", () => {
    kept += 1;
  });
  assert.deepEqual(w.rows(), ["title"]);
  const [draft] = w.queued;
  assert.equal(draft?.re, undefined);
  assert.deepEqual(w.body(draft), { title: "Fix the turn-end message" });
  assert.deepEqual(draft?.thread, referenceOf(prompt), "the thread is the header's");
  assert.equal(kept, 0);
});

test("a refused title rejects, and the next ask writes it; the same words twice write one", async () => {
  const w = setup({ answers: [false] });
  await assert.rejects(
    () => w.provider.titleThread?.(ref, "Fix the turn-end message") as Promise<void>,
    (e) => e instanceof ChatError && e.name === "relay_not_queued",
  );
  await w.provider.titleThread?.(ref, "Fix the turn-end message");
  await w.provider.titleThread?.(ref, "Fix the turn-end message");
  assert.equal(w.queued.length, 2, "the refused one and the one taken");
  await w.provider.titleThread?.(ref, "Another");
  assert.equal(w.queued.length, 3);
});

test("two overlapping calls with the same words write one; a failed store write writes one", async () => {
  const w = setup();
  await Promise.all([w.provider.titleThread?.(ref, "Same"), w.provider.titleThread?.(ref, "Same")]);
  assert.equal(w.queued.length, 1);
  const f = setup({ answers: [new Error("disk")] });
  await assert.rejects(() => f.provider.titleThread?.(ref, "T") as Promise<void>);
  await f.provider.titleThread?.(ref, "T");
  assert.equal(f.queued.length, 2, "refused by the store, asked again");
});

test("a work's end writes one work-done and nothing else drawn in the thread", async () => {
  for (const who of [owner(alone), owner(shared), undefined]) {
    const w = setup({ owner: who });
    await w.reply.showTurnEnd(full);
    assert.deepEqual(
      w.rows().filter((row) => row !== "work"),
      ["work-done"],
    );
  }
});

test("a cost is dated by the work's end, whatever the limits were read at", () => {
  const cost = fields({ sessionCost: 1.84, weekLimit: { percent: 41, resetsAt: null } });
  assert.deepEqual(turnEndContent(cost, NOW, true).usage, { at: 1_763_999_820_000, cost: 1.84 });
});

test("a work that has ended is one work-done with its length alone, in the thread", async () => {
  const w = setup({ owner: owner(shared) });
  await w.provider.thread(ref).workEnded?.(252_000);
  const [draft] = w.ends();
  assert.equal(w.queued.length, 1, "nothing but the mark: no field of the panel moves");
  assert.equal(draft?.re, undefined);
  assert.deepEqual(w.body(draft), vector("turn-end that says a work is done"));
  assert.deepEqual(draft?.thread, referenceOf(prompt), "the thread is the header's");
});

test("a work whose start is not known is marked done with no length", async () => {
  const w = setup();
  await w.provider.thread(ref).workEnded?.(null);
  assert.deepEqual(
    w.body(w.ends()[0]),
    vector("turn-end that says a work is done, its start unknown"),
  );
});

test("the mark of a work's end lands after the text the reply still holds", async () => {
  const w = setup();
  await w.reply.text("held words");
  await w.provider.thread(ref).workEnded?.(1);
  assert.deepEqual(w.rows(), ["piece", "work-done"]);
  assert.equal(w.body(w.queued[0]).markdown, "held words");
});

test("a mark the outbox refuses or fails to store never rejects", async () => {
  for (const answer of [false, new Error("disk")]) {
    const w = setup({ answers: [answer] });
    await w.provider.thread(ref).workEnded?.(1);
    assert.equal(w.ends().length, 1);
  }
});

test("the phones are told of a mark once it is queued, with its name, and of no mark that was not", async () => {
  for (const queuedMark of [true, false]) {
    const told: unknown[] = [];
    const pushes: PushSink = {
      request: () => assert.fail("a mark is no request"),
      done: (at, name, durationMs) => told.push([at, name, durationMs]),
    };
    const w = setup({ answers: [queuedMark], link: { pushes } as unknown as Link });
    await w.provider.thread(ref).workEnded?.(252_000);
    assert.deepEqual(told, queuedMark ? [[ref, w.queued[0]?.name, 252_000]] : []);
  }
});
