/**
 * The transcript of a subagent (`panel: "agent"`): served to `ChatInbound.panelAgent`, whose answer
 * may come long after the request, so the owner and the asking device are judged again then.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../../src/chat/relay/hex.ts";
import type { AgentPanel } from "../../../src/chat/seam.ts";
import { texts } from "../../../src/core/port.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import { E1, inc, OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const ABOUT = { channel: "ab".repeat(16), thread: "cd".repeat(32) + "ef".repeat(8) };
const PANEL: AgentPanel = {
  base: 0,
  have: "1.x",
  facts: { ended: false, status: "running", calls: 0, tokens: 0 },
  entries: [{ is: "prompt", text: "p" }],
};
const REQUEST = { panel: "agent", about: ABOUT, run: "s/a" };

/** A request whose answer the test gives when it likes. */
async function held(content: object = REQUEST) {
  const r = rig();
  let give: (answer: unknown) => void = () => {};
  r.panels.run = () =>
    new Promise((resolve) => {
      give = resolve;
    });
  const request = r.control(content);
  await r.feed();
  await r.echo();
  await wait();
  /** The core answers: `PANEL` unless the test says, `null` for nothing to say. */
  const answer = async (value: unknown = PANEL) => {
    give(value === null ? undefined : value);
    await wait();
  };
  return { r, request, answer };
}

type R = ReturnType<typeof rig>;
const answers = (r: R) => r.queued.filter((q) => rowOf(q.draft) === "control-answer");
const said = (r: R) => answers(r).map((q) => JSON.parse(q.draft.content));

test("a request is handed on with its run and its device, and answered as agent.json", async () => {
  const { r, answer } = await held({ ...REQUEST, have: "0.y" });
  assert.deepEqual(r.panels.asked, [
    ["agent", ABOUT, { run: "s/a", have: "0.y", asker: toHex(r.app.id) }],
  ]);
  assert.deepEqual([r.messages.length, answers(r).length], [0, 0], "held, and no turn");
  await answer();
  const [content] = said(r);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "agent", false]);
  const [file] = answers(r)[0]?.draft.files ?? [];
  assert.equal(file?.name, "agent.json");
  assert.deepEqual(JSON.parse(Buffer.from(file?.bytes ?? []).toString()), PANEL);
  assert.equal(r.decisions.size, 1);
});

test("a have that is no text is none, and a run that is no text is not served", async () => {
  const { r } = await held({ ...REQUEST, have: 3 });
  assert.equal((r.panels.asked[0]?.[2] as { have: unknown } | undefined)?.have, null);
  for (const run of [undefined, 5, null]) {
    const { r } = await held({ ...REQUEST, run });
    assert.deepEqual(r.panels.asked, []);
    assert.equal(said(r)[0]?.markdown, "The bot did not run this prompt.");
  }
});

test("a refusal is a sentence", async () => {
  const { r, answer } = await held();
  await answer({ refusal: texts.AGENT_NO_TRANSCRIPT });
  assert.deepEqual(
    [said(r)[0].markdown, said(r)[0].panel, said(r)[0].session],
    [texts.AGENT_NO_TRANSCRIPT, undefined, false],
  );
});

test("every refusal of this panel reads as any panel's: a sentence, no panel, no session", async () => {
  const cases: [string, object, (r: R) => void, string][] = [
    [
      "a shared channel",
      REQUEST,
      (r) => {
        r.members.log = OWNER_AND_ANOTHER;
      },
      texts.PANEL_NOT_ALONE,
    ],
    ["a malformed about", { ...REQUEST, about: 3 }, () => {}, texts.PANEL_NO_FOLDER],
    ["no run", { ...REQUEST, run: 5 }, () => {}, "The bot did not run this prompt."],
    [
      "a core that throws",
      REQUEST,
      (r) => {
        r.panels.run = async () => {
          throw new Error("x");
        };
      },
      "The bot did not run this prompt.",
    ],
    [
      "a core with no transcripts",
      REQUEST,
      (r) => {
        delete (r.target as { panelAgent?: unknown }).panelAgent;
      },
      "The bot did not run this prompt.",
    ],
    [
      "a blob the relay does not take",
      REQUEST,
      (r) => {
        r.panels.run = async () => PANEL;
        r.files.says = "too-large";
      },
      texts.AGENT_ANSWER_REFUSED.replace("{error}", "it is too large for the relay"),
    ],
  ];
  for (const [what, content, arrange, sentence] of cases) {
    const r = rig();
    arrange(r);
    r.control(content);
    await r.feed();
    await r.echo();
    await wait();
    const last = said(r).at(-1);
    assert.deepEqual(
      [last?.markdown, last?.panel, last?.session],
      [sentence, undefined, false],
      what,
    );
  }
});

test("the owner is checked again before a held answer", async () => {
  const { r, answer } = await held();
  r.members.log = OWNER_AND_ANOTHER;
  await answer();
  assert.deepEqual([said(r)[0]?.markdown, said(r)[0]?.panel], [texts.PANEL_NOT_ALONE, undefined]);
  assert.equal(answers(r)[0]?.draft.files, undefined);
});

test("a removed device's request is dropped, and its control is answered that it is not known whether it was done", async () => {
  const { r, answer } = await held();
  r.inbound.take({ do: "removed", devices: [r.app.id], position: r.seq.items.length } as Out);
  assert.equal(r.panels.dropped[0]?.aborted, true);
  await answer();
  assert.deepEqual(said(r), [{ markdown: "Not known whether it was done.", unknown: true }]);
});

test("a deleted request is dropped and never answered", async () => {
  const { r, request, answer } = await held();
  (r.target as { deleted?: () => Promise<void> }).deleted = async () => {};
  r.covering.on = true;
  r.inbound.take({
    do: "deletion",
    channel: r.covering.channel,
    deletion: { scope: "messages", targets: [{ device: r.app.id, name: request.name }] },
  } as unknown as Out);
  await wait();
  assert.equal(r.panels.dropped[0]?.aborted, true);
  await answer();
  assert.deepEqual(answers(r), []);
});

test("a stop of the bot answers nothing, and the next start says the request cut", async () => {
  const { r, answer } = await held();
  r.inbound.start(undefined);
  await answer(null);
  assert.deepEqual(answers(r), []);
  r.restart();
  r.inbound.take({ do: "incarnation", incarnation: inc, first: true, changed: false });
  await r.feed({ ...r.bot.place });
  r.inbound.take({ do: "rest", first: true } as Out);
  await wait();
  assert.deepEqual(
    said(r),
    [{ markdown: "Not known whether it was done.", unknown: true }],
    "said cut",
  );
  assert.ok(E1);
});

test("an answer the core leaves unsaid is not answered", async () => {
  const { r, answer } = await held();
  await answer(null);
  assert.deepEqual(answers(r), []);
});
