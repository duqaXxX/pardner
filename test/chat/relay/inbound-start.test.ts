/**
 * A new thread's start settings (new thread settings window design, section 5): the `start` key of the prompt that opens a
 * thread is read by the rule of `defaultsOf` and handed to the core as `InboundMessage.start`; in a thread and in a reply it is
 * ignored; one that does not read stops the prompt, which is answered as one without text. Real sealed and signed messages of
 * `test/protocol/sequence.ts` through `inbound-rig.ts`; the vectors are `prompt-start-content.json`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { texts } from "../../../src/core/port.ts";
import type { LoggedEntry } from "../../../src/protocol/device-log.ts";
import { epochOf, fill } from "../../protocol/sequence.ts";
import { E1, inc, rig } from "./inbound-rig.ts";

interface Vector {
  name: string;
  content: { text: string; start?: unknown };
  start: unknown;
  refused?: true;
}
const vectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/prompt-start-content.json", import.meta.url),
    "utf8",
  ),
) as { cases: Vector[] };

const REFUSED = "The bot did not run this prompt.";
const PLAN = { model: "opus", effort: "high", mode: "plan" };
type R = ReturnType<typeof rig>;

const said = (r: R) =>
  r.queued.filter((q) => q.draft.kind === 5).map((q) => JSON.parse(q.draft.content).markdown);

/** The prompt of `content`, fed, started and echoed back as the connection would. */
async function sent(r: R, content: object) {
  r.prompt(content);
  await r.feed();
  await r.echo();
}

test("each vector of prompt-start-content.json: a top-level prompt hands the start on as the case says, or is answered and not handed on", async () => {
  assert.ok(vectors.cases.length >= 30);
  for (const c of vectors.cases) {
    const r = rig();
    await sent(r, c.content);
    if (c.refused) {
      assert.equal(r.messages.length, 0, c.name);
      assert.deepEqual(said(r), [REFUSED], c.name);
      continue;
    }
    assert.equal(r.messages.length, 1, c.name);
    const [m] = r.messages;
    assert.deepEqual(m?.start ?? null, c.start, c.name);
    assert.equal(
      "start" in (m ?? {}),
      c.start !== null,
      `${c.name}: the member is there only with a start`,
    );
    assert.deepEqual(said(r), [], c.name);
  }
});

test("a prompt in a thread ignores its start, readable or not", async () => {
  const r = rig();
  await sent(r, { text: "first" });
  const thread = r.messages[0]?.ref.thread;
  assert.ok(thread);
  await sent(r, { text: "plan?", thread, start: PLAN });
  await sent(r, { text: "again", thread, start: { mode: "auto" } });
  assert.deepEqual(
    r.messages.map((m) => [m.text, m.topLevel, "start" in m]),
    [
      ["first", true, false],
      ["plan?", false, false],
      ["again", false, false],
    ],
  );
  assert.deepEqual(said(r), [], "an unreadable start in a thread refuses nothing");
});

test("a reply (kind 10) ignores its start: the answer reaches the core and nothing is refused", async () => {
  const r = rig();
  const asked = r.bot.say({
    kind: 9,
    re: { device: r.app.id, name: fill(60, 16) },
    name: fill(1, 16),
    content: "{}",
  });
  r.bot.flush(r.seq, E1, inc);
  r.inbound.expect(asked.name, {
    requestId: "id1",
    ref: { channel: "c", thread: "t" },
    type: "shell",
  });
  r.app.say({
    kind: 10,
    to: r.bot.id,
    thread: { device: fill(70, 32), name: fill(71, 16) },
    re: { device: r.bot.id, name: asked.name },
    content: JSON.stringify({ answer: { type: "shell", run: true }, start: { mode: "auto" } }),
  });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  await r.echo();
  assert.deepEqual(
    r.answers.map(([id, a]) => [id, a.type]),
    [["id1", "shell"]],
  );
  assert.equal(r.messages.length, 0);
  assert.deepEqual(said(r), [""], "the reply's own answer, with no refusal");
});

test("a start beside a file open is not read", async () => {
  const r = rig();
  await sent(r, { text: "/open x", open: true, start: { mode: "auto" } });
  assert.equal(r.messages.length, 0);
  assert.deepEqual(said(r), [texts.OPEN_TOP_LEVEL], "the open's own answer, no start refusal");
});

test("invariant 1: a prompt with a start from a device the owner's log does not show active reaches no session", async () => {
  const r = rig();
  const [genesis, added] = r.bot.place.log as [LoggedEntry, LoggedEntry];
  const removal = {
    id: fill(77),
    entry: { ...genesis.entry, kind: "remove", device: r.app.id },
  } as unknown as LoggedEntry;
  r.prompt({ text: "plan", start: PLAN });
  await r.feed({ ...r.bot.place, log: [genesis, added, removal], length: 3 });
  r.prompt({ text: "plan", start: PLAN });
  await r.feed({ ...r.bot.place, epoch: epochOf(2) });
  const queued = r.queued.map((q) => q.draft.kind);
  await r.echo();
  assert.deepEqual([queued, r.messages, said(r)], [[], [], []]);
});
