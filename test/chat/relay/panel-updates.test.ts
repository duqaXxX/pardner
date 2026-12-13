/**
 * The Updates panel's read (`panel: "updates"`): the bot's own state, so it takes no `about`; it is
 * served after the owner-alone check and before the `about` test, to `ChatInbound.panelUpdates`,
 * and answered with `updates.json` as the other panels are.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { UpdatesPanel } from "../../../src/chat/seam.ts";
import { texts } from "../../../src/core/port.ts";
import { OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const STATE: UpdatesPanel = {
  installed: "0.3.0",
  newer: "0.3.1",
  checkedAt: 1_780_000_000,
  checkFailure: null,
  phase: { kind: "idle" },
  blocked: null,
  build: null,
  jobs: [
    { name: "the default relay", version: "0.3.0" },
    { name: "relay `mini`", version: "0.2.9" },
  ],
};

/** What goes out: the core's `jobs` are the relay chat's `relays`. */
const wire = ({ jobs, ...rest }: UpdatesPanel) => ({ ...rest, relays: jobs });

const asked = async (content: object, setup: (r: ReturnType<typeof rig>) => void = () => {}) => {
  const r = rig();
  setup(r);
  r.prompt({ open: true, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => q.draft.kind === 5);

test("an updates read is served with no about, and answered as updates.json", async () => {
  const r = await asked({ text: "/updates", panel: "updates" }, (r) => {
    r.panels.run = async () => STATE;
  });
  assert.deepEqual(r.panels.asked, [["updates", undefined]]);
  assert.equal(r.messages.length, 0, "no session or turn");
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "updates", false]);
  assert.equal(a.draft.name, undefined, "no row, no name");
  assert.equal(a.draft.files?.length, 1);
  assert.equal(a.draft.files?.[0]?.name, "updates.json");
  assert.deepEqual(
    JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()),
    wire(STATE),
  );
  assert.equal(r.store.saved.decided.size, 1, "decided in the write of the answer");
});

test("a state that is blocked is a state, not the core's refusal sentence", async () => {
  const state: UpdatesPanel = {
    ...STATE,
    blocked: { kind: "outside", text: "This copy updates outside the app: it is a link." },
    phase: { kind: "failed", version: "0.3.1", text: "npm could not reach the registry" },
  };
  const r = await asked({ text: "/updates", panel: "updates" }, (r) => {
    r.panels.run = async () => state;
  });
  const [a] = answers(r);
  assert.equal(JSON.parse(a?.draft.content ?? "{}").markdown, "");
  assert.deepEqual(
    JSON.parse(Buffer.from(a?.draft.files?.[0]?.bytes ?? []).toString()),
    wire(state),
  );
});

test("the declaration of the newer version goes out with the state, as the core gave it", async () => {
  for (const declaration of [
    { version: "0.3.1", kind: "declared", requires: { bot: { app: "0.3.0" } } },
    { version: "0.3.1", kind: "none" },
    { version: "0.3.1", kind: "unknown" },
  ] as const) {
    const state: UpdatesPanel = { ...STATE, declaration };
    const r = await asked({ text: "/updates", panel: "updates" }, (r) => {
      r.panels.run = async () => state;
    });
    const sent = JSON.parse(Buffer.from(answers(r)[0]?.draft.files?.[0]?.bytes ?? []).toString());
    assert.deepEqual(sent, wire(state));
    assert.deepEqual(sent.declaration, declaration);
  }
});

test("whatever about the request carries, the read is the bot's: a bad one is no refusal", async () => {
  for (const about of [undefined, null, "x", {}, { channel: 5 }, { channel: "abc" }]) {
    const r = await asked({ text: "/updates", panel: "updates", about }, (r) => {
      r.panels.run = async () => STATE;
    });
    assert.deepEqual(r.panels.asked, [["updates", undefined]], JSON.stringify(about));
    assert.equal(answers(r)[0]?.draft.files?.[0]?.name, "updates.json", JSON.stringify(about));
  }
});

test("a channel with another person in it is refused before the core, as every panel is", async () => {
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.prompt({ text: "/updates", open: true, panel: "updates" });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  const content = JSON.parse(answers(r)[0]?.draft.content ?? "{}");
  assert.deepEqual([content.markdown, content.panel], [texts.PANEL_NOT_ALONE, undefined]);
  assert.equal(answers(r)[0]?.draft.files, undefined);
});

test("a refusal of the core is a sentence with no blob", async () => {
  const r = await asked({ text: "/updates", panel: "updates" }, (r) => {
    r.panels.run = async () => ({ refusal: "no" });
  });
  const [a] = answers(r);
  assert.equal(JSON.parse(a?.draft.content ?? "{}").markdown, "no");
  assert.equal(a?.draft.files, undefined);
});

test("a core with no updates panel, or one that throws, gets the sentence of a prompt not run", async () => {
  const r = await asked({ text: "/updates", panel: "updates" }, (r) => {
    delete (r.target as { panelUpdates?: unknown }).panelUpdates;
  });
  assert.equal(
    JSON.parse(answers(r)[0]?.draft.content ?? "{}").markdown,
    "The bot did not run this prompt.",
  );
  const t = await asked({ text: "/updates", panel: "updates" }, (r) => {
    r.panels.run = async () => {
      throw new TypeError("the core threw");
    };
  });
  assert.equal(
    JSON.parse(answers(t)[0]?.draft.content ?? "{}").markdown,
    "The bot did not run this prompt.",
  );
});
