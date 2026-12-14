/**
 * The thread's `settings` on the bot's own lines (session settings design 3.5): written beside the
 * text of a line that answers a word and of a turn-end message, in the first piece only, and left out
 * when the core gives none. The content shape is the shared vector file the app's tests read too.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { turnEndContent } from "../../../src/chat/relay/turn-end.ts";
import type { InboundMessage, ThreadSettings, TurnEndFields } from "../../../src/chat/seam.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { botOn, incarnation, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
type Bot = ReturnType<typeof botOn>;

interface Case {
  name: string;
  content: { say: string; markdown: string; settings?: ThreadSettings };
  settings: ThreadSettings | null;
}
const vectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/thread-settings-content.json", import.meta.url),
    "utf8",
  ),
) as { cases: Case[] };
const written = (say: string) =>
  vectors.cases.filter((c) => c.settings !== null && c.content.say === say);

const provider = (r: Rig, b: Bot) =>
  new RelayProvider(r.botId, b.outbox, b.inbound, platform, b.order, undefined, undefined, b.clock);
const kind = async (r: Rig, k: number) => (await r.held()).messages.filter((m) => m.kind === k);

test(
  "a tell writes the settings of the core beside its text, in the first piece only, and none when the core gives none",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
      await b.until(() => b.messages.length === 1);
      const { ref } = b.messages[0] as InboundMessage;
      const chat = provider(r, b).thread(ref);
      const lines = written("tell");
      assert.ok(lines.length >= 2);
      for (const { content } of lines)
        await chat.tell(content.markdown, { settings: content.settings });
      const long = "a".repeat(65_537);
      const settings: ThreadSettings = {
        model: "opus",
        effort: "high",
        mode: "plan",
        bypass: true,
      };
      await chat.tell(long, { settings });
      await chat.tell("No settings.");
      await chat.tell("Kept.", { stays: true });
      await b.until(async () => (await kind(r, 1)).length === lines.length + 4);
      const sent = (await kind(r, 1)).map((m) => r.body(m as never));
      assert.deepEqual(
        sent.slice(0, lines.length),
        lines.map((c) => ({ thread: ref.thread, ...c.content })),
      );
      assert.deepEqual(sent[lines.length], {
        thread: ref.thread,
        say: "tell",
        markdown: "a".repeat(65_536),
        settings,
      });
      assert.deepEqual(sent[lines.length + 1], { thread: ref.thread, say: "tell", markdown: "a" });
      assert.deepEqual(sent[lines.length + 2], {
        thread: ref.thread,
        say: "tell",
        markdown: "No settings.",
      });
      assert.deepEqual(sent[lines.length + 3], {
        thread: ref.thread,
        say: "tell",
        markdown: "Kept.",
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

interface AnswerCase {
  name: string;
  content: { say: string; markdown: string; settings?: ThreadSettings; answers?: unknown };
  answers: string | null;
}
const answerVectors = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/thread-answers-content.json", import.meta.url),
    "utf8",
  ),
) as { cases: AnswerCase[] };

test(
  "a tell names the message of the word it answers in its first piece only, as the shared vectors read",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
      await b.until(() => b.messages.length === 1);
      const { ref } = b.messages[0] as InboundMessage;
      const chat = provider(r, b).thread(ref);
      const lines = answerVectors.cases.filter(
        (c) => c.answers !== null && typeof c.content.answers === "string",
      );
      assert.ok(lines.length >= 3);
      for (const { content } of lines)
        await chat.tell(content.markdown, {
          settings: content.settings,
          answers: content.answers as string,
        });
      const word = answerVectors.cases[0]?.answers as string;
      await chat.tell("a".repeat(65_537), { answers: word });
      await chat.tell("No word.");
      await b.until(async () => (await kind(r, 1)).length === lines.length + 3);
      const sent = (await kind(r, 1)).map((m) => r.body(m as never));
      assert.deepEqual(
        sent.slice(0, lines.length),
        lines.map((c) => ({ thread: ref.thread, ...c.content })),
      );
      assert.deepEqual(sent[lines.length], {
        thread: ref.thread,
        say: "tell",
        markdown: "a".repeat(65_536),
        answers: word,
      });
      assert.deepEqual(sent[lines.length + 1], { thread: ref.thread, say: "tell", markdown: "a" });
      assert.deepEqual(sent[lines.length + 2], {
        thread: ref.thread,
        say: "tell",
        markdown: "No word.",
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a say carries no settings, whatever its second argument holds", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
    await b.until(() => b.messages.length === 1);
    const { ref } = b.messages[0] as InboundMessage;
    await provider(r, b).thread(ref).say("A reference.", { ownerOnly: true });
    await b.until(async () => (await kind(r, 1)).length === 1);
    assert.deepEqual(r.body((await kind(r, 1))[0] as never), {
      thread: ref.thread,
      say: "say",
      markdown: "A reference.",
    });
  } finally {
    await b.stop();
    await r.stop();
  }
});

const fields = (settings?: ThreadSettings): TurnEndFields => ({
  bypass: false,
  planning: false,
  model: null,
  advisor: null,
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
  ...(settings ? { settings } : {}),
});

test("a turn-end message carries the settings of its fields, as the shared vectors say", () => {
  // The cases a bot writes: with settings, or with none at all (not those a reader skips).
  const turnEnds = vectors.cases.filter(
    (c) => c.content.say === "turn-end" && (c.settings !== null || !("settings" in c.content)),
  );
  assert.ok(turnEnds.length >= 2);
  for (const c of turnEnds) {
    assert.deepEqual(turnEndContent(fields(c.settings ?? undefined), 0, false), c.content, c.name);
  }
});
