/**
 * The usage refresh (`panel: "usage"`): the bot's own as the Updates read is, so it takes no
 * `about`; it is served after the owner-alone check and before the `about` test, to
 * `ChatInbound.panelUsage`, and answered with the content kind 18 would hold, as `usage.json`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BotUsage } from "../../../src/chat/seam.ts";
import { texts } from "../../../src/core/port.ts";
import { readUsage } from "../../../src/protocol/bot-state.ts";
import { OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const USAGE: BotUsage = {
  at: 1_780_000_000_000,
  session: { percent: 12, resetsAt: 1_780_000_060_000 },
  week: { percent: 40, resetsAt: null },
};

const asked = async (content: object, setup: (r: ReturnType<typeof rig>) => void = () => {}) => {
  const r = rig();
  setup(r);
  r.prompt({ open: true, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answered = (answer: unknown) =>
  asked({ text: "/usage", panel: "usage" }, (r) => {
    r.panels.run = async () => answer;
  });
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => q.draft.kind === 5);
const said = (r: Awaited<ReturnType<typeof asked>>) =>
  JSON.parse(answers(r)[0]?.draft.content ?? "{}");
const blob = (r: Awaited<ReturnType<typeof asked>>) =>
  Buffer.from(answers(r)[0]?.draft.files?.[0]?.bytes ?? []).toString();

test("a usage request is served with no about, and answered as usage.json", async () => {
  const r = await answered(USAGE);
  assert.deepEqual(r.panels.asked, [["usage", undefined]]);
  assert.equal(r.messages.length, 0, "no session or turn");
  const content = said(r);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "usage", false]);
  assert.equal(answers(r)[0]?.draft.name, undefined, "no row, no name");
  assert.equal(answers(r)[0]?.draft.files?.length, 1);
  assert.equal(answers(r)[0]?.draft.files?.[0]?.name, "usage.json");
  assert.deepEqual(readUsage(blob(r)), { ok: true, value: USAGE });
  assert.equal(r.store.saved.decided.size, 1, "decided in the write of the answer");
});

test("an account with no plan is answered with its cost and no limit", async () => {
  const usage: BotUsage = { at: 1_780_000_000_000, session: null, week: null, cost: 1.5 };
  const r = await answered(usage);
  assert.deepEqual(readUsage(blob(r)), { ok: true, value: usage });
});

test("a limit the codec does not read is left out of the answer, as of kind 18", async () => {
  const r = await answered({ ...USAGE, week: { percent: Number.NaN, resetsAt: null } });
  assert.deepEqual(readUsage(blob(r)), { ok: true, value: { ...USAGE, week: null } });
});

test("a usage whose date the codec does not read is the refusal of a read with nothing to say", async () => {
  for (const at of [Number.NaN, -1, 1.5]) {
    const r = await answered({ ...USAGE, at });
    assert.deepEqual(
      [said(r).markdown, said(r).panel],
      [texts.USAGE_UNREADABLE, undefined],
      `${at}`,
    );
    assert.equal(answers(r)[0]?.draft.files, undefined, `${at}`);
  }
});

test("whatever about or fields the request carries, the read is the bot's", async () => {
  for (const about of [undefined, null, "x", {}, { channel: 5 }, { channel: "abc" }]) {
    const r = await asked({ text: "/usage", panel: "usage", about, expect: "0.3.1" }, (r) => {
      r.panels.run = async () => USAGE;
    });
    assert.deepEqual(r.panels.asked, [["usage", undefined]], JSON.stringify(about));
    assert.equal(answers(r)[0]?.draft.files?.[0]?.name, "usage.json", JSON.stringify(about));
  }
});

test("a channel with another person in it is refused before the core, as every panel is", async () => {
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.prompt({ text: "/usage", open: true, panel: "usage" });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  assert.deepEqual([said(r).markdown, said(r).panel], [texts.PANEL_NOT_ALONE, undefined]);
  assert.equal(answers(r)[0]?.draft.files, undefined);
});

test("a refusal of the core is a sentence with no blob", async () => {
  const r = await answered({ refusal: texts.USAGE_UPDATING });
  assert.deepEqual([said(r).markdown, said(r).session], [texts.USAGE_UPDATING, false]);
  assert.equal(answers(r)[0]?.draft.files, undefined);
});

test("a core with no usage flow, or one that throws, gets the sentence of a prompt not run", async () => {
  const r = await asked({ text: "/usage", panel: "usage" }, (r) => {
    delete (r.target as { panelUsage?: unknown }).panelUsage;
  });
  assert.equal(said(r).markdown, "The bot did not run this prompt.");
  const t = await asked({ text: "/usage", panel: "usage" }, (r) => {
    r.panels.run = async () => {
      throw new TypeError("the core threw");
    };
  });
  assert.equal(said(t).markdown, "The bot did not run this prompt.");
});
