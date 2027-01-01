/**
 * The request of a word the bot answers for the owner alone (`panel: "word"`): the line typed is
 * the request's text and `about` the place it was typed, served in a channel of the owner's alone
 * by `ChatInbound.panelWord`, and answered with the markdown as the one blob. It reaches no
 * session or turn.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { texts } from "../../../src/core/port.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import { OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const ABOUT = { channel: "ab".repeat(32) };

const asked = async (content: object, setup: (r: ReturnType<typeof rig>) => void = () => {}) => {
  const r = rig();
  setup(r);
  r.control({ panel: "word", about: ABOUT, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => rowOf(q.draft) === "control-answer");
const said = (r: Awaited<ReturnType<typeof asked>>) =>
  JSON.parse(answers(r)[0]?.draft.content ?? "{}");

test("the line typed is asked of the core about the place, and the markdown is the answer's one blob", async () => {
  const about = { ...ABOUT, thread: "cd".repeat(48) };
  const r = await asked({ text: "/help stop", about }, (r) => {
    r.panels.run = async () => ({ markdown: "**pardner**\n`/stop` …" });
  });
  assert.deepEqual(r.panels.asked, [["word", about, "/help stop"]]);
  assert.equal(r.messages.length, 0, "no session or turn");
  const content = said(r);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "word", false]);
  assert.equal(answers(r)[0]?.draft.name, undefined, "no row, no name");
  assert.equal(answers(r)[0]?.draft.files?.length, 1);
  assert.equal(
    Buffer.from(answers(r)[0]?.draft.files?.[0]?.bytes ?? []).toString(),
    "**pardner**\n`/stop` …",
  );
});

test("a channel with another person in it is refused before the core", async () => {
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.control({ text: "/status", panel: "word", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  assert.deepEqual([said(r).markdown, said(r).panel], [texts.PANEL_NOT_ALONE, undefined]);
  assert.equal(answers(r)[0]?.draft.files, undefined);
});

test("a line the core does not take, a core with no flow or one that throws gets the sentence of a prompt not run", async () => {
  for (const setup of [
    (r: ReturnType<typeof rig>) => {
      r.panels.run = async () => undefined;
    },
    (r: ReturnType<typeof rig>) => {
      delete (r.target as { panelWord?: unknown }).panelWord;
    },
    (r: ReturnType<typeof rig>) => {
      r.panels.run = async () => {
        throw new TypeError("the core threw");
      };
    },
  ]) {
    const r = await asked({ text: "/bypass on" }, setup);
    assert.equal(said(r).markdown, "The bot did not run this prompt.");
    assert.equal(answers(r)[0]?.draft.files, undefined);
    assert.equal(r.messages.length, 0, "the line never reaches a session or a turn");
  }
});

test("a request with no about is refused and the core is not asked", async () => {
  const r = await asked({ text: "/status", about: undefined }, (r) => {
    r.panels.run = async () => ({ markdown: "x" });
  });
  assert.deepEqual(r.panels.asked, []);
  assert.equal(said(r).markdown, texts.PANEL_NO_FOLDER);
});
