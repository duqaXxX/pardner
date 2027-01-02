/**
 * Each case of `test/chat/relay/panel-answers.json` (written by a test that runs the bot's code):
 * the exchange writes the request the bot read, and takes the answer the bot wrote.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { PanelFields, PanelWord } from "../../../app/pages/panels/exchange/exchange.ts";
import { answerFile, BOT, exchangeRig, fileBytes, until, WORDS } from "./rig.ts";

interface Case {
  name: string;
  request: string;
  answer: { markdown: string; panel?: string };
  file?: { name: string; type: string };
  blob?: unknown;
  text?: string;
}
const { cases } = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
) as { cases: Case[] };

test("the fixture holds a request of every word", () => {
  // A file of the tree is asked by `do`, with no panel.
  const words = new Set(cases.map((c) => (JSON.parse(c.request).panel ?? "open") as string));
  assert.deepEqual([...words].sort(), [
    "commit",
    "files",
    "github",
    "github-item",
    "issue",
    "issue-templates",
    "open",
  ]);
});

for (const recorded of cases)
  test(`panel answers: ${recorded.name}`, async (t) => {
    const r = exchangeRig(t);
    const {
      about,
      do: opens,
      path,
      panel,
      ...fields
    } = JSON.parse(recorded.request) as {
      about: { channel: string };
      do?: "open";
      path?: string;
      panel?: PanelWord;
    } & PanelFields;
    const place = { channel: about.channel, bot: BOT };
    const bytes = recorded.text ?? JSON.stringify(recorded.blob);
    r.answers.fetch = [fileBytes(bytes)];

    const viewer = r.exchange.file(WORDS);
    const list = r.exchange.panel({
      word: panel ?? "files",
      words: WORDS,
      read: (read) => JSON.parse(new TextDecoder().decode(read)) as unknown,
    });
    const asker = opens ? viewer : list;
    if (opens) viewer.open({ from: "tree", place, path: path ?? "" });
    else {
      list.use(place);
      list.refresh(fields);
    }
    await r.requests(1);
    assert.equal(r.requestOf(0).content, recorded.request, "the bytes the bot read");

    await r.echo(0);
    const file = recorded.file;
    r.reply(0, {
      content: recorded.answer,
      files: file ? [{ ...answerFile(0xb1, file.name), type: file.type }] : [],
    });
    await until(() => ["done", "failed"].includes(asker.snapshot().step), "the answer is read");
    if (!file) {
      assert.equal(asker.snapshot().sentence, recorded.answer.markdown);
      assert.equal(asker.snapshot().refused, true);
    } else if (opens) {
      assert.equal(new TextDecoder().decode(viewer.snapshot().value?.bytes), recorded.text);
      assert.equal(viewer.snapshot().value?.name, file.name);
    } else assert.deepEqual(list.snapshot().value, recorded.blob);
    assert.equal(r.deleted().has(r.ref(0).name), true);
  });
