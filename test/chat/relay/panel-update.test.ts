/**
 * The Updates panel's install (`panel: "update"`): the bot's own, so it takes no `about`; it is
 * served after the owner-alone check and before the `about` test, to `ChatInbound.panelUpdate`
 * with the `expect` the request carries, and answered as the other panels are. A request with no
 * text `expect` is asked as none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { UpdateAnswer } from "../../../src/chat/seam.ts";
import { texts } from "../../../src/core/port.ts";
import { OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const ANSWER: UpdateAnswer = {
  installed: "0.3.0",
  newer: "0.3.1",
  checkedAt: 1_780_000_000,
  checkFailure: null,
  phase: { kind: "installing", version: "0.3.1" },
  blocked: null,
  build: null,
  jobs: [
    { name: "the default relay", version: "0.3.0" },
    { name: "relay `mini`", version: "0.2.9" },
  ],
  outcome: { kind: "started" },
};

/** What goes out: the core's `jobs` are the relay chat's `relays`. */
const wire = ({ jobs, ...rest }: UpdateAnswer) => ({ ...rest, relays: jobs });

const asked = async (content: object, setup: (r: ReturnType<typeof rig>) => void = () => {}) => {
  const r = rig();
  r.panels.run = async () => ANSWER;
  setup(r);
  r.prompt({ open: true, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => q.draft.kind === 5);

test("an update request hands expect to the core, takes no about, and answers update.json", async () => {
  const r = await asked({ text: "/update", panel: "update", expect: "0.3.1" });
  assert.deepEqual(r.panels.asked, [["update", undefined, "0.3.1", "wait"]]);
  assert.equal(r.messages.length, 0, "no session or turn");
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "update", false]);
  assert.equal(a.draft.name, undefined);
  assert.equal(a.draft.files?.[0]?.name, "update.json");
  assert.deepEqual(
    JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()),
    wire(ANSWER),
  );
  assert.equal(r.store.saved.decided.size, 1);
});

test("a request with no expect, or one that is no text, is asked as none: no field names a version", async () => {
  for (const expect of [undefined, null, 5, true, {}, ["0.3.1"]]) {
    const r = await asked({ text: "/update", panel: "update", expect });
    assert.deepEqual(r.panels.asked, [["update", undefined, null, "wait"]], JSON.stringify(expect));
  }
  // Any other field is not read: only `expect` reaches the core.
  const r = await asked({
    text: "/update",
    panel: "update",
    version: "9.9.9",
    install: "9.9.9",
    about: { channel: "zz" },
  });
  assert.deepEqual(r.panels.asked, [["update", undefined, null, "wait"]]);
});

test("`restart` is `now` only when the request says so: an older app, or any other value, waits", async () => {
  for (const [restart, taken] of [
    ["now", "now"],
    ["wait", "wait"],
    [undefined, "wait"],
    ["NOW", "wait"],
    [true, "wait"],
  ]) {
    const r = await asked({ text: "/update", panel: "update", expect: "0.3.1", restart });
    assert.deepEqual(r.panels.asked, [["update", undefined, "0.3.1", taken]], String(restart));
  }
});

test("a text expect goes as it is: the core compares it, the relay does not judge it", async () => {
  for (const expect of ["", "latest", "0.3.1 --global"]) {
    const r = await asked({ text: "/update", panel: "update", expect });
    assert.deepEqual(r.panels.asked, [["update", undefined, expect, "wait"]]);
  }
});

test("a channel with another person in it is refused before the core: no install", async () => {
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.prompt({ text: "/update", open: true, panel: "update", expect: "0.3.1" });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  const content = JSON.parse(answers(r)[0]?.draft.content ?? "{}");
  assert.deepEqual([content.markdown, content.panel], [texts.PANEL_NOT_ALONE, undefined]);
});

test("a refusal of the core, a core with no such member and a core that throws are sentences with no blob", async () => {
  const refused = await asked({ text: "/update", panel: "update", expect: "0.3.1" }, (r) => {
    r.panels.run = async () => ({ refusal: "no" });
  });
  assert.equal(JSON.parse(answers(refused)[0]?.draft.content ?? "{}").markdown, "no");
  assert.equal(answers(refused)[0]?.draft.files, undefined);
  const none = await asked({ text: "/update", panel: "update", expect: "0.3.1" }, (r) => {
    delete (r.target as { panelUpdate?: unknown }).panelUpdate;
  });
  assert.equal(
    JSON.parse(answers(none)[0]?.draft.content ?? "{}").markdown,
    "The bot did not run this prompt.",
  );
  const threw = await asked({ text: "/update", panel: "update", expect: "0.3.1" }, (r) => {
    r.panels.run = async () => {
      throw new TypeError("the core threw");
    };
  });
  assert.equal(
    JSON.parse(answers(threw)[0]?.draft.content ?? "{}").markdown,
    "The bot did not run this prompt.",
  );
});
