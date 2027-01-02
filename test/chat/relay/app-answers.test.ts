/**
 * The bodies the app's cards send (requests design 4): each case of `app-answers.json`, whose `answer` is what the
 * cards' controls give, is fed to the bot's inbound path as the decision it would be, for a
 * request of its type, and must reach the core as the answer the fixture names.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { questionsOf } from "../../../src/chat/relay/inbound.ts";
import type { OwnerAnswer } from "../../../src/chat/seam.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { fill } from "../../protocol/sequence.ts";
import { E1, inc, REF, rig } from "./inbound-rig.ts";

type Case = {
  name: string;
  request: { type: OwnerAnswer["type"] } & Record<string, unknown>;
  answer: OwnerAnswer;
};
const { cases } = JSON.parse(
  readFileSync(new URL("./app-answers.json", import.meta.url), "utf8"),
) as { cases: Case[] };

/** The thread the requests are in: the header's `thread`, which the body no longer holds. */
const root = { device: fill(70, 32), name: fill(71, 16) };

for (const c of cases) {
  test(`the bot hands on the app's reply: ${c.name}`, async () => {
    const r = rig();
    const asked = r.bot.say({
      ...head("request"),
      re: { device: r.bot.id, name: fill(60, 16) },
      name: fill(1, 16),
      thread: root,
      content: JSON.stringify({ request: c.request, title: "x" }),
    });
    r.bot.flush(r.seq, E1, inc);
    const questions = questionsOf(c.request);
    r.inbound.expect(
      asked.name,
      c.request.type === "question" && questions
        ? { requestId: "id1", ref: REF, type: "question", questions }
        : { requestId: "id1", ref: REF, type: c.request.type as never },
    );
    await r.feed();
    // The app's reply is exactly `{answer}`: no `thread`, since the card names the request by `re`.
    r.app.say({
      ...head("decision"),
      to: r.bot.id,
      thread: root,
      re: { device: r.bot.id, name: asked.name },
      content: JSON.stringify({ answer: c.answer }),
    });
    r.app.flush(r.seq, E1, inc);
    await r.feed();
    assert.deepEqual(
      r.queued.map((q) => [rowOf(q.draft), q.draft.content]),
      c.answer.type === "terminal" ? [] : [["outcome", '{"answered":true}']],
      "a decision has no turn: its request's end alone is written, none for a terminal's",
    );
    await r.echo();
    // The app has no field for a note (seam `notes`): the bot hands on none.
    const given = c.answer.type === "question" ? { ...c.answer, notes: {} } : c.answer;
    assert.deepEqual(r.answers, [["id1", given]]);
    assert.equal(r.inbound.waiting.size, 0, "the request is no longer waited on");
  });
}

test("a request of an earlier run is not waited on: its decision does nothing and says nothing", async () => {
  const selection = { model: "default", effort: "default", bypass: false };
  const request = {
    type: "setup",
    models: [],
    efforts: ["medium"],
    bypassOffered: false,
    selection,
  };
  const r = rig();
  const asked = r.bot.say({
    ...head("request"),
    re: { device: r.bot.id, name: fill(60, 16) },
    name: fill(1, 16),
    thread: root,
    content: JSON.stringify({ request, title: "x" }),
  });
  r.bot.flush(r.seq, E1, inc);
  await r.feed();
  assert.equal(r.inbound.waiting.size, 0, "the request is not rebuilt from the sequence");
  r.queued.length = 0; // what closes the request the earlier run left open
  r.app.say({
    ...head("decision"),
    to: r.bot.id,
    thread: root,
    re: { device: r.bot.id, name: asked.name },
    content: JSON.stringify({ answer: { type: "setup", selection } }),
  });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  await r.echo();
  assert.deepEqual(r.answers, []);
  assert.deepEqual(
    r.queued.map((q) => rowOf(q.draft)).filter((row) => row !== "outcome"),
    [],
  );
});

/**
 * The prompts the app's Stop and session menu send (`control-content.json`, whose `appBuilt` bodies are what the app
 * builds): the bot reads `text` and `thread` alone, so each reaches the core as the same prompt without the `control` field.
 */
type Prompt = { name: string; content: Record<string, unknown> };
const { cases: prompts } = JSON.parse(
  readFileSync(
    new URL("../../protocol/content-vectors/control-content.json", import.meta.url),
    "utf8",
  ),
) as { cases: Prompt[] };

async function reaches(content: Record<string, unknown>) {
  const r = rig();
  r.prompt({ text: "start" });
  await r.feed();
  await r.echo();
  const thread = r.messages[0]?.ref.thread;
  r.prompt({ ...content, thread });
  await r.feed();
  await r.echo();
  const m = r.messages[1];
  return [m?.text, m?.topLevel, m?.literal, m?.ref.thread === thread, await m?.content()];
}

for (const c of prompts) {
  test(`the bot reads the app's prompt as it reads the typed one: ${c.name}`, async () => {
    const { control: _flag, ...typed } = c.content;
    const [text] = await reaches(c.content);
    assert.equal(text, c.content.text);
    assert.deepEqual(await reaches(c.content), await reaches(typed));
  });
}
