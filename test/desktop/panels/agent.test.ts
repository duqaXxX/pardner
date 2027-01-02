/**
 * The agent's view without a page (#617): the answer of the `agent` panel as it is read, what the view holds of the run from one
 * answer to the next and when it asks again. The shared fixture is the answer's shape; every other content is synthetic.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type TestContext, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import { readAgentAnswer } from "../../../app/pages/panels/agent/answer.ts";
import { type AgentContent, agentViewOf } from "../../../app/pages/panels/agent/content.ts";
import { createAgentModel } from "../../../app/pages/panels/agent/model.ts";
import { startAgentSweep } from "../../../app/pages/panels/agent/sweep.ts";
import {
  detailsOf,
  savedName,
  statusWord,
  transcriptMarkdown,
  transcriptOf,
} from "../../../app/pages/panels/agent/transcript.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import {
  type PagingHost,
  type ReadingHost,
  startReading,
} from "../../../app/pages/shared/reading/store.ts";
import { opensAgent } from "../../../app/pages/shared/rows/line.ts";
import { buildRows } from "../../../app/pages/shared/rows/thread-rows.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { fakeLink } from "../reading/fake-link.ts";
import { filled, hexOf } from "../reading/fixtures.ts";
import {
  answerFile,
  BOT,
  type ExchangeRig,
  exchangeRig,
  fileBytes,
  MAC,
  PANELS,
  PHONE,
  SERVED,
  SHOWN,
  until,
} from "./rig.ts";

const FIXTURE = readFileSync(new URL("../../fixtures/agent-panel/answer.json", import.meta.url));

const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

const LINE = { title: "Read: a.ts", status: "complete", task: false, message: false, calls: 0 };

const ANSWER = {
  base: 0,
  have: "h1",
  facts: { ended: false },
  entries: [{ is: "prompt", text: "Do it." }],
};

test("the shared fixture is read: its facts and each entry in its place", () => {
  const answer = readAgentAnswer(new Uint8Array(FIXTURE));
  assert.ok(answer);
  assert.equal(answer.base, 0);
  assert.equal(answer.have, "opaque-token-of-this-answer");
  assert.deepEqual(answer.facts, {
    ended: false,
    status: "running",
    calls: 3,
    tokens: 212000,
    start: 1798017582000,
    end: 1798017757000,
    model: "Sonnet 5.6",
    effort: "high",
    folder: "/srv/example/project",
  });
  assert.deepEqual(
    answer.entries.map((entry) => entry.is),
    ["prompt", "text", "call", "instruction", "call", "call"],
  );
  const calls = answer.entries.flatMap((entry) => (entry.is === "call" ? [entry] : []));
  assert.deepEqual(
    calls.map((call) => [call.id, call.line.title, call.line.status]),
    [
      ["call-1", "Read: /srv/example/project/probe/limits.ts", "complete"],
      ["call-2", "Update: /srv/example/project/probe/limits.ts", "complete"],
      ["call-3", "Bash(npm run probe -- limits)", "in_progress"],
    ],
  );
  assert.equal(calls[1]?.line.preview?.language, "diff");
  assert.equal(calls[2]?.line.detail?.input, "npm run probe -- limits");
});

test("an answer of another shape is not read", () => {
  assert.ok(readAgentAnswer(bytes(ANSWER)));
  for (const [what, value] of Object.entries({
    "no JSON": "{",
    "not UTF-8": undefined,
    "an array": [],
    "no base": { ...ANSWER, base: undefined },
    "a base below 0": { ...ANSWER, base: -1 },
    "a base between two": { ...ANSWER, base: 0.5 },
    "no have": { ...ANSWER, have: undefined },
    "an empty have": { ...ANSWER, have: "" },
    "a have past what the request takes": { ...ANSWER, have: "h".repeat(4097) },
    "no facts": { ...ANSWER, facts: undefined },
    "an end that is no boolean": { ...ANSWER, facts: { ended: 1 } },
    "entries that are no list": { ...ANSWER, entries: {} },
  }))
    assert.equal(
      readAgentAnswer(value === undefined ? new Uint8Array([0xff, 0xfe]) : bytes(value)),
      undefined,
      what,
    );
});

// `base` counts the bot's entries: one the app cannot read keeps its place, or the next answer would replace the wrong ones.
test("an entry of a kind the app does not know, or with a line it cannot read, keeps its place", () => {
  const answer = readAgentAnswer(
    bytes({
      ...ANSWER,
      entries: [
        { is: "image" },
        { is: "call", id: "c", line: { title: 7 } },
        { is: "call", line: LINE },
        { is: "text", text: 1 },
        null,
        { is: "call", id: "c2", line: { ...LINE, fold: ["Read {n} file", "Read {n} files"] } },
      ],
    }),
  );
  assert.deepEqual(
    answer?.entries.map((entry) => entry.is),
    ["unknown", "unknown", "unknown", "unknown", "unknown", "call"],
  );
  const last = answer?.entries.at(-1);
  assert.deepEqual(last?.is === "call" && last.line.fold, {
    one: "Read {n} file",
    many: "Read {n} files",
  });
});

test("a fact of another shape is left out, the others kept", () => {
  const facts = readAgentAnswer(
    bytes({
      ...ANSWER,
      facts: { ended: true, status: 1, calls: -1, tokens: 1.5, start: "0", model: "", effort: 3 },
    }),
  )?.facts;
  assert.deepEqual(facts, { ended: true });
});

const CONTENT: AgentContent = {
  bot: BOT,
  about: { channel: SHOWN, thread: hexOf(4, 48) },
  run: "session/agent",
  task: "Probe check",
};

const call = (id: string, status: string) => ({ is: "call", id, line: { ...LINE, status } });
const PROMPT = { is: "prompt", text: "Do it." };

function opened(
  t: TestContext,
  content: AgentContent = CONTENT,
  panels: string[] | undefined = [...SERVED, "agent"],
) {
  const r = exchangeRig(t, { deletes: "at-close" });
  r.profile(panels);
  const model = createAgentModel({
    content,
    exchange: r.exchange,
    reading: r.reading,
    link: r.link,
  });
  t.after(model.subscribe(() => {}));
  return { r, model };
}

/** Request `n` answered with `value` as the answer's blob. */
async function answer(r: ExchangeRig, n: number, value: object): Promise<void> {
  r.answers.fetch = [fileBytes(JSON.stringify(value))];
  await r.echo(n);
  r.reply(n, { files: [answerFile()] });
}

const turns = async (count = 20) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("the view asks for its run, then again with what it holds after every answer, ended or not", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  const ask = {
    is: "control",
    channel: PANELS,
    bot: BOT,
    files: [],
    panel: "agent",
    about: CONTENT.about,
    run: "session/agent",
  };
  assert.deepEqual(r.sent[0], ask);
  assert.deepEqual(model.snapshot(), { entries: [], following: true });
  await answer(r, 0, { ...ANSWER, entries: [PROMPT, call("c1", "in_progress")] });
  await r.requests(2);
  assert.deepEqual(r.sent[1], { ...ask, have: "h1" });
  assert.deepEqual(model.snapshot().facts, { ended: false });
  assert.equal(model.snapshot().entries.length, 2);
  // The bot sends from the first entry that could change: it replaces the view's from there.
  await answer(r, 1, {
    base: 1,
    have: "h2",
    facts: { ended: true },
    entries: [call("c1", "complete"), { is: "text", text: "Done." }],
  });
  await until(() => model.snapshot().facts?.ended === true, "the end is read");
  assert.deepEqual(
    model.snapshot().entries.map((e) => (e.is === "call" ? e.line.status : e.is)),
    ["prompt", "complete", "text"],
  );
  // The bot holds the next one until the record changes: words written after the end still come.
  await r.requests(3);
  assert.deepEqual(r.sent[2], { ...ask, have: "h2" });
  assert.equal(model.snapshot().following, true);
  assert.equal(model.snapshot().sentence, undefined);
  assert.deepEqual(r.calls("deleteMessages"), [], "nothing is deleted while the view is open");
  r.exchange.purge();
  assert.equal(r.calls("deleteMessages").length, 1);
});

const FINISHED = {
  ...ANSWER,
  facts: { ended: true, status: "completed" },
  entries: [PROMPT, { is: "text", text: "Done." }],
};

/** A view holding a finished transcript, its next request sent. */
async function finished(t: TestContext) {
  const rig = opened(t);
  await rig.r.requests(1);
  await answer(rig.r, 0, FINISHED);
  await rig.r.requests(2);
  return rig;
}

// Each is what a later ask can come to: none of it takes a finished transcript away or is said over it.
test("after an answer that said ended, what goes wrong with a later ask is not said", async (t) => {
  const failures: [string, (r: ExchangeRig) => Promise<void>][] = [
    [
      "refused",
      async (r) => {
        await r.echo(1);
        r.reply(1, { content: { markdown: "The bot found no transcript for this agent." } });
      },
    ],
    [
      "not read",
      async (r) => {
        await r.echo(1);
        r.reply(1, { row: "not-run" });
      },
    ],
    ["unreadable", (r) => answer(r, 1, { nothing: true })],
    ["a base past its entries", (r) => answer(r, 1, { ...FINISHED, base: 9, have: "h9" })],
  ];
  for (const [what, fail] of failures) {
    const { r, model } = await finished(t);
    const held = model.snapshot().entries;
    await fail(r);
    await until(() => !model.snapshot().following, `the follow's end: ${what}`);
    assert.equal(model.snapshot().sentence, undefined, what);
    assert.equal(model.snapshot().entries, held, what);
    assert.deepEqual(model.snapshot().facts, FINISHED.facts, what);
    assert.equal(r.sent.length, 2, what);
  }
});

test("a later ask of a finished transcript that cannot be sent says nothing", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  r.answers.send = "refused";
  await answer(r, 0, FINISHED);
  await until(() => !model.snapshot().following, "the follow's end");
  assert.equal(model.snapshot().sentence, undefined);
  assert.equal(model.snapshot().entries.length, 2);
});

// What a restarted bot says of a request it left open (messages design 9, `unknown`).
const CUT = { content: { markdown: "Not known whether it was done.", unknown: true } };

test("a finished run that starts again is drawn running, and the bot's restart is asked again after its end", async (t) => {
  const { r, model } = await finished(t);
  await r.echo(1);
  r.reply(1, CUT);
  await r.requests(3);
  assert.equal(r.sent[2]?.have, "h1");
  await answer(r, 2, {
    base: 2,
    have: "h2",
    facts: { ended: false, status: "running" },
    entries: [{ is: "instruction", text: "Once more." }],
  });
  await until(() => model.snapshot().facts?.ended === false, "the run is read as running");
  assert.equal(model.snapshot().entries.length, 3);
  assert.equal(model.snapshot().following, true);
});

test("a request the bot's restart cut is asked again, with what the view holds", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  await answer(r, 0, ANSWER);
  await r.requests(2);
  await r.echo(1);
  r.reply(1, CUT);
  await r.requests(3);
  assert.equal(r.sent[2]?.have, "h1");
  assert.equal(r.sent[2]?.run, "session/agent");
  assert.equal(model.snapshot().sentence, undefined);
});

// The bot keeps outcomes in memory: after its restart an ended run has none.
test("an ended answer with no status keeps the one an earlier ended answer gave, until the run is said to run", async (t) => {
  const { r, model } = await finished(t);
  let asked = 1;
  const then = async (facts: object, have: string) => {
    await answer(r, asked, { base: 2, have, facts, entries: [] });
    asked += 1;
    await r.requests(asked + 1);
    return model.snapshot().facts?.status;
  };
  assert.equal(await then({ ended: true }, "h2"), "completed");
  assert.equal(await then({ ended: true, calls: 1 }, "h3"), "completed", "and keeps it on");
  assert.equal(await then({ ended: true, status: "failed" }, "h4"), "failed");
  assert.equal(await then({ ended: false }, "h5"), undefined);
  // The run's own word is no outcome of the end that follows it.
  assert.equal(await then({ ended: false, status: "running" }, "h6"), "running");
  assert.equal(await then({ ended: true }, "h7"), undefined);
});

test("a refusal is said and ends the follow, what was read staying", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  await answer(r, 0, ANSWER);
  await r.requests(2);
  await r.echo(1);
  r.reply(1, { content: { markdown: "The bot found no transcript for this agent." } });
  await turns();
  assert.equal(model.snapshot().sentence, "The bot found no transcript for this agent.");
  assert.equal(model.snapshot().entries.length, 1);
  assert.equal(r.sent.length, 2);
});

test("an answer that starts past what the view holds is not read, and ends the follow", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  await answer(r, 0, { ...ANSWER, base: 2 });
  await until(() => model.snapshot().sentence !== undefined, "a sentence");
  assert.equal(model.snapshot().sentence, "The transcript could not be read.");
  assert.equal(model.snapshot().following, false);
  assert.equal(r.sent.length, 1);
});

test("a bot that sends no transcripts and a line with no run each say so and ask nothing", async (t) => {
  for (const [content, panels, sentence] of [
    [CONTENT, SERVED, "This bot does not send transcripts. Update it to see this agent's steps."],
    [
      { ...CONTENT, run: undefined },
      [...SERVED, "agent"],
      "This bot has no transcript for this agent.",
    ],
  ] as const) {
    const clicked = { ...content, status: "in_progress" } as AgentContent;
    const { r, model } = opened(t, clicked, [...panels]);
    await turns();
    const { following, facts, sentence: said } = model.snapshot();
    assert.equal(said, sentence);
    assert.equal(r.sent.length, 0, sentence);
    // A step that ran at the click is never heard of again: no status and no clock stand for it.
    assert.equal(following, false, sentence);
    assert.deepEqual(detailsOf(clicked, facts, 0, REGION, following), [], sentence);
  }
});

test("a request the bot's restart cut off screen is asked again once back", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  await answer(r, 0, ANSWER);
  await r.requests(2);
  model.live(false);
  await r.echo(1);
  r.reply(1, CUT);
  await turns();
  assert.equal(r.sent.length, 2);
  assert.equal(model.snapshot().sentence, undefined);
  model.live(true);
  await r.requests(3);
  assert.equal(r.sent[2]?.have, "h1");
});

// A view under another tab or a card: what comes is read, and nothing more is asked of the bot.
test("off screen the view takes its answers and asks nothing; back on screen it asks once", async (t) => {
  const { r, model } = opened(t);
  await r.requests(1);
  model.live(false);
  await answer(r, 0, ANSWER);
  await until(() => model.snapshot().entries.length === 1, "the answer is read");
  await turns();
  assert.equal(r.sent.length, 1);
  assert.equal(model.snapshot().following, true);
  model.live(true);
  await r.requests(2);
  assert.equal(r.sent[1]?.have, "h1");
  await turns();
  assert.equal(r.sent.length, 2);
  model.live(false);
  model.live(true);
  await turns();
  assert.equal(r.sent.length, 2, "nothing was owed");
});

test("a stopped model asks nothing more, whatever comes", async (t) => {
  const r = exchangeRig(t, { deletes: "at-close" });
  r.devices(false);
  r.profile([...SERVED, "agent"]);
  const model = createAgentModel({
    content: CONTENT,
    exchange: r.exchange,
    reading: r.reading,
    link: r.link,
  });
  model.stop();
  r.devices();
  await turns();
  assert.equal(r.sent.length, 0);
});

test("nothing is asked until the bot's profile and this Mac's row are known", async (t) => {
  const r = exchangeRig(t, { deletes: "at-close" });
  r.devices(false);
  const bot = hexOf(8, 32);
  const model = createAgentModel({
    content: { ...CONTENT, bot },
    exchange: r.exchange,
    reading: r.reading,
    link: r.link,
  });
  t.after(model.subscribe(() => {}));
  await turns();
  assert.equal(model.snapshot().sentence, undefined, "its profile is not read");
  r.fake.emit("link:reading", {
    is: "profile",
    value: {
      bot: fromHex(bot),
      profile: { name: "Other", panels: ["agent"] },
    } as unknown as Json,
  });
  await turns();
  assert.equal(r.sent.length, 0, "no row of this Mac yet");
  r.devices();
  await r.requests(1);
  assert.equal(r.sent[0]?.bot, bot);
});

const read = (value: object) => {
  const answer = readAgentAnswer(bytes({ ...ANSWER, ...value }));
  assert.ok(answer);
  return answer;
};
const fold = ["Read {n} file", "Read {n} files"];
const step = (id: string, over: object = {}) => ({
  is: "call",
  id,
  line: { ...LINE, fold, ...over },
});
const text = (words: string) => ({ is: "text", text: words });

test("the transcript is the prompt, the steps and texts cut at each later instruction, and the report of an ended run", () => {
  const { entries, facts } = read({
    facts: { ended: true },
    entries: [
      PROMPT,
      text("I read first."),
      step("c1"),
      step("c2"),
      { is: "image" },
      { is: "instruction", text: "Run it once." },
      step("c3"),
      text("Done: two files."),
    ],
  });
  const transcript = transcriptOf(entries, facts, BOT);
  assert.equal(transcript.prompt, "Do it.");
  assert.equal(transcript.report, "Done: two files.");
  assert.deepEqual(
    transcript.parts.map((part) => part.is),
    ["steps", "instruction", "steps"],
  );
  const rows = transcript.parts.flatMap((part) =>
    part.is === "steps"
      ? buildRows(
          part.thread,
          () => false,
          () => false,
        ).map((row) => row.content.is)
      : [part.text],
  );
  assert.deepEqual(rows, ["segment", "fold", "Run it once.", "fold"]);
  // A run that goes on has no report: its last text stands in the transcript.
  const running = transcriptOf(entries, { ended: false }, BOT);
  assert.equal(running.report, undefined);
  assert.equal(running.parts.length, 3);
  const last = running.parts.at(-1);
  assert.equal(last?.is === "steps" && last.thread.items.at(-1)?.item, "answer");
  // An ended run whose last entry is a call has none either.
  assert.equal(transcriptOf(entries.slice(0, 4), facts, BOT).report, undefined);
  assert.deepEqual(transcriptOf([], undefined, BOT), { parts: [] });
});

// What the owner opens is kept by these keys for the page's life: a run's are its own.
test("the keys of a run's instructions and texts are no other run's", () => {
  const { entries, facts } = read({
    entries: [text("I read first."), { is: "instruction", text: "Run it once." }, text("Again.")],
  });
  const keys = (run: string) =>
    transcriptOf(entries, facts, BOT, run).parts.flatMap((part) =>
      part.is === "steps"
        ? part.thread.items.flatMap((item) => (item.item === "answer" ? [item.ref.name] : []))
        : [part.key],
    );
  const [one, other] = [keys("session/one"), keys("session/two")];
  assert.equal(new Set(one).size, 3);
  assert.deepEqual(
    one.filter((key) => other.includes(key)),
    [],
  );
});

// An earlier run's report is cut as its own part; only a text the agent handed back is called one.
test("the report of a run that was spoken to again is its own part, labelled where it was marked", () => {
  const report = (words: string) => ({ is: "text", text: words, report: true });
  const spoken = { is: "instruction", text: "Run it once." };
  const parts = (entries: readonly object[]) => {
    const { entries: held, facts } = read({ facts: { ended: true }, entries });
    return transcriptOf(held, facts, BOT).parts.map((part) =>
      part.is === "report" ? [part.text, part.labelled] : part.is,
    );
  };
  // Marked, with a remark after it: the report is the part, the remark a text of the steps.
  assert.deepEqual(parts([step("c1"), report("All of it."), text("Sent."), spoken, step("c2")]), [
    "steps",
    ["All of it.", true],
    "steps",
    "instruction",
    "steps",
  ]);
  // None marked: the text the run ended on, with no label.
  assert.deepEqual(parts([step("c1"), text("All of it."), spoken, step("c2")]), [
    "steps",
    ["All of it.", false],
    "instruction",
    "steps",
  ]);
  // A run whose last entry is a call has none, and a marked report of an earlier run is not the next one's.
  assert.deepEqual(parts([report("One."), spoken, step("c1"), spoken, step("c2")]), [
    ["One.", true],
    "instruction",
    "steps",
    "instruction",
    "steps",
  ]);
});

test("the saved transcript names a marked report and writes each whole", () => {
  const { entries, facts } = read({
    facts: { ended: true },
    entries: [
      { is: "text", text: "All of it.", report: true },
      { is: "instruction", text: "Again." },
      text("Unmarked."),
      { is: "instruction", text: "Once more." },
      text("Done."),
    ],
  });
  const saved = transcriptMarkdown({
    name: "reader",
    subtitle: "read",
    details: [],
    transcript: transcriptOf(entries, facts, BOT),
    folder: undefined,
  });
  assert.ok(saved.includes("### Report\n\nAll of it.\n\n### Instruction"), saved);
  assert.ok(saved.includes("Again.\n\nUnmarked.\n\n### Instruction"), saved);
  assert.ok(saved.endsWith("## Report\n\nDone.\n"), saved);
});

test("the status word follows the run, and the line's where no answer came", () => {
  assert.equal(statusWord({ ended: false, status: "completed" }, undefined), "Running");
  for (const [status, word] of [
    ["completed", "Finished"],
    ["failed", "Failed"],
    ["stopped", "Stopped"],
    ["killed", "Stopped"],
  ] as const)
    assert.equal(statusWord({ ended: true, status }, "error"), word);
  // An ended run the bot says no status of, as after its restart: the line's word where it tells an end.
  for (const [line, word] of [
    ["complete", "Finished"],
    ["error", "Failed"],
    ["in_progress", undefined],
    ["pending", undefined],
    [undefined, undefined],
  ] as const) {
    assert.equal(statusWord({ ended: true }, line), word, line);
    const [first] = detailsOf({ ...CONTENT, ...(line && { status: line }) }, { ended: true }, 0);
    assert.deepEqual(first, word === undefined ? undefined : { label: "Status", value: word });
  }
  for (const [status, word] of [
    ["pending", "Running"],
    ["in_progress", "Running"],
    ["complete", "Finished"],
    ["error", "Failed"],
    [undefined, undefined],
  ] as const)
    assert.equal(statusWord(undefined, status), word);
});

const REGION = { locale: "en-GB", timeZone: "UTC" };

test("the details have a row for each value there is, the clock counting a running run from its first time", () => {
  const start = Date.UTC(2026, 11, 23, 10, 19, 42);
  const content = { ...CONTENT, agentType: "implementer", model: "Sonnet", effort: "low" };
  const facts = {
    ended: false,
    calls: 4,
    tokens: 212_000,
    start,
    end: start + 1000,
    model: "Sonnet 5.6",
    folder: "/srv/example/project",
  };
  const rows = (over: object, now = start + 175_000) =>
    detailsOf(content, { ...facts, ...over }, now, REGION).map(({ label, value }) => [
      label,
      value,
    ]);
  assert.deepEqual(rows({}), [
    ["Status", "Running"],
    ["Agent type", "implementer"],
    ["Model", "Sonnet 5.6"],
    ["Effort", "low"],
    ["Start", "10:19:42"],
    ["Duration", "2m 55s"],
    ["Calls", "4"],
    ["Tokens", "212k"],
    ["Folder", "/srv/example/project"],
  ]);
  const ended = Object.fromEntries(rows({ ended: true, end: start + 321_000 }, start + 900_000));
  assert.equal(ended.End, "10:25:03");
  assert.equal(ended.Duration, "5m 21s");
  assert.equal(Object.fromEntries(rows({ tokens: 950 })).Tokens, "950");
  assert.equal(Object.fromEntries(rows({ tokens: 1_500_000 })).Tokens, "1.5M");
  // With no answer, what the step's line says.
  assert.deepEqual(
    detailsOf({ ...content, status: "complete", calls: 2 }, undefined, start, REGION).map(
      ({ label, value }) => [label, value],
    ),
    [
      ["Status", "Finished"],
      ["Agent type", "implementer"],
      ["Model", "Sonnet"],
      ["Effort", "low"],
      ["Calls", "2"],
    ],
  );
  assert.deepEqual(detailsOf({ ...CONTENT, calls: 0 }, undefined, start, REGION), []);
});

test("the saved transcript is Markdown of what the view shows, each block fenced past its own backticks", () => {
  const { entries, facts } = read({
    facts: { ended: true, folder: "/srv/example" },
    entries: [
      PROMPT,
      text("I read first."),
      step("c1", { title: "Read: /srv/example/a.ts", path: "/srv/example/a.ts" }),
      step("c2", {
        title: "Bash(cat a.md)",
        kind: "shell",
        status: "error",
        detail: { input: "cat a.md", output: "```\ninside\n```" },
      }),
      { is: "instruction", text: "Once more." },
      step("c3", {
        title: "Update: /srv/example/a.ts",
        preview: { title: "Update(a.ts)", summary: "", body: "- a\n+ b", language: "diff" },
      }),
      text("Done\u202e."),
    ],
  });
  const markdown = transcriptMarkdown({
    name: "implementer",
    subtitle: "Agent of Mini · Probe check",
    details: [{ label: "Status", value: "Finished" }],
    transcript: transcriptOf(entries, facts, BOT),
    folder: facts.folder,
  });
  assert.equal(
    markdown,
    `${[
      "# implementer",
      "Agent of Mini · Probe check",
      "- Status: Finished",
      "## Prompt",
      "Do it.",
      "## Transcript",
      "I read first.",
      "- Read(a.ts)",
      "- Bash(cat a.md) (failed)\n\n  ```\n  $ cat a.md\n  ```\n\n  ````\n  ```\n  inside\n  ```\n  ````",
      "### Instruction",
      "Once more.",
      "- Update(a.ts)\n\n  ```diff\n  - a\n  + b\n  ```",
      "## Report",
      "Done[U+202E].",
    ].join("\n\n")}\n`,
  );
});

test("the saved transcript holds what each row and its opened step draw: errors, messages, agent details and hooks", () => {
  const { entries, facts } = read({
    facts: { ended: true },
    entries: [
      step("c1", { title: "Read: a.ts", status: "error", output: "No such file\nor folder" }),
      step("c2", { title: "A note", message: true, output: "**Words** of the note" }),
      step("c3", {
        title: "look",
        task: true,
        agent: "look",
        agentType: "Explore",
        details: "Read(a.ts)\nBash(ls)",
      }),
      step("c4", {
        title: "Update: a.ts",
        hookFailures: [{ title: "PostToolUse hook", line: "lint failed", text: "all", count: 2 }],
      }),
      step("c5", { title: "Asked", detail: { input: "Read **every** file.", prose: true } }),
      text("Done."),
    ],
  });
  const markdown = transcriptMarkdown({
    name: "implementer",
    subtitle: "Agent of Mini",
    details: [],
    transcript: transcriptOf(entries, facts, BOT),
    folder: undefined,
  });
  assert.equal(
    markdown,
    `${[
      "# implementer",
      "Agent of Mini",
      "## Transcript",
      "- Read(a.ts) (failed)\n\n  ```\n  No such file\n  or folder\n  ```",
      "- A note\n\n  **Words** of the note",
      "- Explore(look)\n\n  ```\n  Read(a.ts)\n  Bash(ls)\n  ```",
      "- Update(a.ts)\n\n  \u2717 PostToolUse hook \u00d72: lint failed",
      "- Asked\n\n  Read **every** file.",
      "## Report",
      "Done.",
    ].join("\n\n")}\n`,
  );
});

test("the file is named after the agent and its task, with no folder in it", () => {
  assert.equal(savedName("implementer", "Probe check"), "implementer - Probe check.md");
  assert.equal(savedName("Agent", "fix a/b\\c: now\nplease"), "Agent - fix a-b-c- now please.md");
  assert.equal(savedName("Agent", ""), "Agent.md");
  const long = savedName("Agent", "è".repeat(400));
  assert.ok(new TextEncoder().encode(long).length <= 255);
  assert.ok(long.endsWith(".md"));
});

const AGENT_LINE = {
  title: "Probe check",
  status: "in_progress" as const,
  task: true,
  message: false,
  calls: 2,
  agent: "Probe check",
  agentType: "implementer",
  model: "Sonnet 5.6",
  effort: "high",
  run: "session/agent",
};

test("a background launch's line in a record says nothing of how the agent ended", () => {
  const from = { bot: BOT, about: CONTENT.about };
  const launch = { ...AGENT_LINE, status: "complete" as const, background: true as const };
  assert.equal(agentViewOf(launch, from, true).status, undefined);
  assert.equal(agentViewOf(launch, from).status, "complete", "a thread's line closes at the end");
  assert.equal(agentViewOf({ ...AGENT_LINE, status: "error" }, from, true).status, "error");
});

test("a step's line that was stopped says so where the bot says no status, a restart's included", () => {
  const from = { bot: BOT, about: CONTENT.about };
  for (const output of ["Stopped", "Stopped: the bot restarted"]) {
    for (const status of ["complete", "error"] as const) {
      const content = agentViewOf({ ...AGENT_LINE, status, output }, from);
      assert.equal(content.stopped, true, `${status} ${output}`);
      const [first] = detailsOf(content, { ended: true }, 0);
      assert.deepEqual(first, { label: "Status", value: "Stopped" });
      assert.equal(statusWord({ ended: true, status: "completed" }, status, true), "Finished");
    }
  }
  assert.equal(
    agentViewOf({ ...AGENT_LINE, status: "in_progress", output: "Stopped" }, from).stopped,
    undefined,
  );
});

test("an agent's launch line opens its view; a reply, a daemon's step and a call do not", () => {
  assert.equal(opensAgent(AGENT_LINE), true);
  const { agent: _, ...call } = AGENT_LINE;
  assert.equal(opensAgent(call), false, "a call");
  assert.equal(opensAgent({ ...AGENT_LINE, message: true }), false, "the agent's reply");
  assert.equal(opensAgent({ ...AGENT_LINE, step: true }), false, "a step of the daemon's own");
});

test("the view is given what the line and its thread know of the agent, and no more", () => {
  const from = { bot: BOT, about: CONTENT.about };
  assert.deepEqual(agentViewOf(AGENT_LINE, { ...from, threadTitle: "Draft images" }), {
    bot: BOT,
    about: CONTENT.about,
    run: "session/agent",
    task: "Probe check",
    agentType: "implementer",
    model: "Sonnet 5.6",
    effort: "high",
    threadTitle: "Draft images",
    status: "in_progress",
    calls: 2,
  });
  const bare = { title: "t", status: "complete", task: true, message: false, calls: 0 } as const;
  assert.deepEqual(agentViewOf(bare, from), { ...from, task: "t", status: "complete" });
});

// MARK: what a start of the app sweeps

/** When this start of the app was, against the rig's message times. */
const STARTED = 1_800_000_000_000;

/** A link whose light a test turns, this Mac's row as the rig tells it. */
function litLink(r: ExchangeRig, first: "connected" | "reconnecting" = "connected") {
  let light: "connected" | "reconnecting" = first;
  const listeners = new Set<() => void>();
  return {
    get: () => ({ light, devices: r.link.get().devices }),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    turn(next: typeof light) {
      light = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** The sweep over the rig's Panels channel, its history read as `read` says. */
function swept(
  t: TestContext,
  r: ExchangeRig,
  {
    pending = true,
    read = [true],
    light = "connected" as "connected" | "reconnecting",
    refuses = 0,
  } = {},
) {
  const link = litLink(r, light);
  const loaded: string[] = [];
  let done = 0;
  const stop = startAgentSweep({
    host: {
      agentSweep: async () => (pending ? { before: STARTED } : null),
      agentSwept: async () => {
        done++;
        return undefined;
      },
      deleteMessages: async (argument) => {
        if (refuses-- > 0) return { is: "refused", why: "not-ready" };
        return r.host.deleteMessages(argument);
      },
    },
    reading: r.reading,
    link,
    pages: {
      loadChannel: async (channel) => {
        loaded.push(channel);
        return read.length > 1 ? (read.shift() as boolean) : (read[0] as boolean);
      },
    },
  });
  t.after(stop);
  // The start set is answered: before it no history is read.
  r.fake.emit("link:reading", { is: "loaded", value: { do: "loaded" } as unknown as Json });
  r.fake.emit("link:reading", { is: "settled" });
  return { link, loaded, done: () => done };
}

const NAMES = {
  old: hexOf(0x61, 16),
  answered: hexOf(0x62, 16),
  unrun: hexOf(0x63, 16),
  current: hexOf(0x64, 16),
  other: hexOf(0x65, 16),
  phone: hexOf(0x66, 16),
  gone: hexOf(0x67, 16),
};

/** The Panels channel with what an earlier run of the app left, and what is not its to delete. */
function leftovers(r: ExchangeRig) {
  const request = (sender: string, name: string, panel: string, time: number) =>
    r.view(sender, name, "control", PANELS, JSON.stringify({ panel, about: { channel: SHOWN } }), {
      to: fromHex(BOT),
      time,
    });
  const said = (
    name: number,
    row: "started" | "not-run" | "control-answer",
    device: string,
    of: string,
  ) =>
    r.view(BOT, hexOf(name, 16), row, PANELS, "{}", {
      re: { device: fromHex(device), name: fromHex(of) },
    });
  /** The bot's start of the request `of`, named `name + 0x10`, and its answer, which names the start. */
  const reply = (name: number, device: string, of: string) => [
    said(name + 0x10, "started", device, of),
    said(name, "control-answer", BOT, hexOf(name + 0x10, 16)),
  ];
  r.deliver(
    request(MAC, NAMES.old, "agent", STARTED - 3000),
    ...reply(0x71, MAC, NAMES.old),
    request(MAC, NAMES.unrun, "agent", STARTED - 2000),
    said(0x72, "not-run", MAC, NAMES.unrun),
    request(MAC, NAMES.current, "agent", STARTED + 1),
    ...reply(0x73, MAC, NAMES.current),
    request(MAC, NAMES.other, "github", STARTED - 1000),
    ...reply(0x74, MAC, NAMES.other),
    request(PHONE, NAMES.phone, "agent", STARTED - 1000),
    ...reply(0x75, PHONE, NAMES.phone),
    // Answers that came after their view deleted the request.
    ...reply(0x76, MAC, NAMES.gone),
    ...reply(0x77, PHONE, hexOf(0x68, 16)),
    // One whose start went with the deletion.
    said(0x78, "control-answer", BOT, hexOf(0x69, 16)),
  );
}

/** What `leftovers` delivers, and what of it an earlier run of this Mac's leaves. */
const LEFT = 19;
const SWEPT = [
  NAMES.old,
  ...[0x81, 0x71].map((n) => hexOf(n, 16)),
  NAMES.unrun,
  hexOf(0x72, 16),
  ...[0x86, 0x76, 0x78].map((n) => hexOf(n, 16)),
];

const held = (r: ExchangeRig, count: number) =>
  until(
    () => (r.reading.snapshot().reading.channels.get(PANELS)?.messages.length ?? 0) === count,
    `the ${count} messages of the Panels channel`,
  );

test("a start of the app deletes the agent exchanges this Mac left, once the Panels channel is read", async (t) => {
  const r = exchangeRig(t);
  leftovers(r);
  await held(r, LEFT);
  const s = swept(t, r);
  await until(() => s.done() === 1, "the sweep's end");
  assert.deepEqual(s.loaded, [PANELS]);
  // What a bot said to a request no longer held goes whatever it names: none names a panel.
  assert.deepEqual([...r.deleted()].sort(), [...SWEPT].sort());
  // Once: what changes afterwards sweeps nothing more.
  s.link.turn("reconnecting");
  s.link.turn("connected");
  await turns();
  assert.deepEqual(s.loaded, [PANELS]);
  assert.equal(s.done(), 1);
});

// An app that quit before it read a word's answer leaves the request and the answer in the hidden channel (design D2).
test("a start of the app deletes the request of a word an earlier run left", async (t) => {
  const r = exchangeRig(t);
  const word = (name: string, time: number) =>
    r.view(
      MAC,
      name,
      "control",
      PANELS,
      JSON.stringify({ panel: "word", text: "/status", about: { channel: SHOWN } }),
      { to: fromHex(BOT), time },
    );
  r.deliver(word(NAMES.old, STARTED - 3000), word(NAMES.current, STARTED + 1));
  await held(r, 2);
  const s = swept(t, r);
  await until(() => s.done() === 1, "the sweep's end");
  assert.deepEqual([...r.deleted()], [NAMES.old]);
});

// A bot that is off answers no card, and each run of the app asks again: the edit is kept by the app, not by the request.
test("a start of the app deletes the card requests an earlier run left, and not one of this run", async (t) => {
  const r = exchangeRig(t);
  const card = (name: string, time: number) =>
    r.view(MAC, name, "control", PANELS, JSON.stringify({ panel: "card", card: { name: "Rex" } }), {
      to: fromHex(BOT),
      time,
    });
  r.deliver(card(NAMES.old, STARTED - 3000), card(NAMES.current, STARTED + 1));
  await held(r, 2);
  const s = swept(t, r);
  await until(() => s.done() === 1, "the sweep's end");
  assert.deepEqual([...r.deleted()], [NAMES.old]);
});

test("a sweep waits for the link, is not done until the history is read, and tries again with the next connection", async (t) => {
  const r = exchangeRig(t);
  leftovers(r);
  await held(r, LEFT);
  const s = swept(t, r, { read: [false, true], light: "reconnecting" });
  await turns();
  assert.deepEqual(s.loaded, [], "nothing is read over a link that is not connected");
  s.link.turn("connected");
  await until(() => s.loaded.length === 1, "the first read");
  await turns();
  assert.equal(r.deleted().size, 0);
  assert.equal(s.done(), 0);
  s.link.turn("reconnecting");
  s.link.turn("connected");
  await until(() => s.done() === 1, "the sweep's end");
  assert.equal(r.deleted().size, SWEPT.length);
});

test("a deletion the link refuses leaves the sweep to do", async (t) => {
  const r = exchangeRig(t);
  leftovers(r);
  await held(r, LEFT);
  const s = swept(t, r, { refuses: 1 });
  await until(() => s.loaded.length === 1, "the first read");
  await turns();
  assert.equal(s.done(), 0);
  s.link.turn("reconnecting");
  s.link.turn("connected");
  await until(() => s.done() === 1, "the sweep's end");
  assert.equal(r.deleted().size, SWEPT.length);
});

test("more than one deletion takes is deleted in two", async (t) => {
  const r = exchangeRig(t);
  const late = Array.from({ length: 4097 }, (_, i) =>
    r.view(
      BOT,
      i.toString(16).padStart(32, "0"),
      "control-answer",
      PANELS,
      JSON.stringify({ markdown: "" }),
      { re: { device: fromHex(BOT), name: fromHex(NAMES.gone) } },
    ),
  );
  r.deliver(...late);
  await held(r, 4097);
  const s = swept(t, r);
  await until(() => s.done() === 1, "the sweep's end");
  assert.deepEqual(
    r.calls("deleteMessages").map((a) => (a as { targets: unknown[] }).targets.length),
    [4096, 1],
  );
});

test("a swept run of the app reads nothing, and a person with no Panels channel has nothing to sweep", async (t) => {
  const r = exchangeRig(t);
  leftovers(r);
  await held(r, LEFT);
  const done = swept(t, r, { pending: false });
  await turns();
  assert.deepEqual(done.loaded, []);
  assert.equal(r.deleted().size, 0);

  const none = exchangeRig(t);
  none.arrangement(null);
  const s = swept(t, none);
  await turns();
  assert.deepEqual(s.loaded, []);
  assert.equal(s.done(), 0);
  // The channel is named later.
  none.arrangement(PANELS);
  await until(() => s.done() === 1, "the sweep's end");
  assert.equal(none.deleted().size, 0);
});

// MARK: the sweep over the real reading, told in the link's own order

/** A request of this Mac's and what a bot wrote after its view had deleted it: a start, an answer, a not-run. */
function afterTheClose() {
  const gone = { device: fromHex(MAC), name: filled(77, 16) };
  const view = (n: number, sender: string, row: RowName, content: object, more: object = {}) => ({
    do: "message",
    position: 5 + n,
    channel: fromHex(PANELS),
    sender: fromHex(sender),
    name: filled(20 + n, 16),
    epoch: filled(9, 32),
    time: 1000 + n,
    ...head(row),
    blobs: [],
    again: false,
    files: [],
    text: JSON.stringify(content),
    ...more,
  });
  const re = (sender: string, n: number) => ({
    re: { device: fromHex(sender), name: filled(n, 16) },
  });
  return [
    view(0, MAC, "control", { panel: "agent", about: { channel: SHOWN } }, { to: fromHex(BOT) }),
    view(1, BOT, "started", {}, { re: gone }),
    view(2, BOT, "control-answer", { markdown: "No transcript.", session: false }, re(BOT, 21)),
    view(3, BOT, "not-run", {}, { re: gone }),
    // Its start went with the deletion.
    view(4, BOT, "control-answer", { markdown: "" }, re(BOT, 90)),
    // Another Mac's is not this one's to delete.
    view(5, BOT, "started", {}, re(PHONE, 78)),
  ];
}

const LOADED = { is: "loaded", value: { do: "loaded", heads: new Map(), passed: new Map() } };
const SETTLED = { is: "settled" };
const NAMED = {
  is: "arrangement",
  value: { sections: [], panels: PANELS, current: true, behind: false },
};

/** The sweep over a reading started as a window starts it, whose pages the link refuses before `loaded` (`AppLink.page`). */
function started(t: TestContext) {
  const fake = fakeLink();
  const lights = new Set<() => void>();
  let light = "reconnecting";
  let isLoaded = false;
  let silent = false;
  let pages = 0;
  let done = 0;
  const deleted: unknown[] = [];
  const host: ReadingHost & PagingHost = {
    ...fake.host,
    floor: async () => 10,
    page: async () => {
      pages++;
      if (!isLoaded) return { is: "refused", why: "not-ready" };
      if (!silent)
        setImmediate(() => {
          fake.reading({ is: "delivered", views: afterTheClose() as unknown as Json[] });
          fake.reading({
            is: "page",
            value: { do: "page", page: 1, channel: fromHex(PANELS), done: true } as unknown as Json,
          });
        });
      return { is: "asked", page: pages };
    },
  };
  const reading = startReading(host, { messages: true, pages: host });
  assert.ok(reading.pages);
  const stop = startAgentSweep({
    host: {
      agentSweep: async () => ({ before: STARTED }),
      agentSwept: async () => {
        done++;
        return undefined;
      },
      deleteMessages: async (argument) => {
        deleted.push(...argument.targets);
        return { is: "queued", name: hexOf(1, 16) };
      },
    },
    reading,
    pages: reading.pages,
    link: {
      get: () => ({
        light: light as "connected",
        devices: { rows: [{ id: MAC, isThisMac: true }] } as never,
      }),
      subscribe: (listener) => {
        lights.add(listener);
        return () => void lights.delete(listener);
      },
    },
  });
  t.after(() => {
    stop();
    reading.stop();
  });
  return {
    deleted,
    pages: () => pages,
    done: () => done,
    silence(on: boolean) {
      silent = on;
    },
    async tell(...events: object[]) {
      for (const event of events) {
        if ((event as { is: string }).is === "loaded") isLoaded = true;
        if ((event as { is: string }).is === "reset") isLoaded = false;
        fake.reading(event as never);
        await turns();
      }
    },
    async turn(next: "connected" | "reconnecting") {
      light = next;
      for (const listener of [...lights]) listener();
      await turns();
    },
  };
}

// The sweep tests wait for what they assert: the reading opens its messages off the event loop, so no count of turns is enough on a busy machine.
test("the sweep runs at the start whatever comes first, the arrangement or `loaded`", async (t) => {
  for (const order of [
    [LOADED, SETTLED, NAMED],
    [NAMED, LOADED, SETTLED],
  ]) {
    const r = started(t);
    await turns();
    // The first light is connected before the start set is asked.
    await r.turn("connected");
    await r.tell(...order);
    await until(() => r.done() === 1, "the sweep's end");
    assert.equal(r.done(), 1, `never swept: ${r.pages()} pages asked`);
    assert.equal(r.pages(), 1, "no page is asked before the start set is answered");
  }
});

test("a launch from the device's copy sweeps nothing until the relay has answered", async (t) => {
  const r = started(t);
  await turns();
  await r.turn("connected");
  await r.tell(LOADED, NAMED);
  assert.equal(r.pages(), 0, "`loaded` also comes from the copy");
  await r.tell(SETTLED);
  await until(() => r.done() === 1, "the sweep's end");
  assert.equal(r.done(), 1);
});

test("a link process that ends while the sweep reads leaves the next connection to sweep", async (t) => {
  const r = started(t);
  r.silence(true);
  await turns();
  await r.turn("connected");
  await r.tell(LOADED, SETTLED, NAMED);
  await until(() => r.pages() === 1, "the first page");
  assert.equal(r.pages(), 1, "the page is on its way");
  // The light is told as the process ends; the new process then says reset and reads again.
  await r.turn("reconnecting");
  await r.tell({ is: "reset" });
  r.silence(false);
  await r.turn("connected");
  await r.tell(LOADED, SETTLED, NAMED);
  await until(() => r.done() === 1, "the sweep's end");
  assert.equal(r.done(), 1, `never swept: ${r.pages()} pages asked`);
});

test("what a bot said to a request already deleted is swept, whatever its row", async (t) => {
  const r = started(t);
  await turns();
  await r.turn("connected");
  await r.tell(LOADED, SETTLED, NAMED);
  await until(() => r.done() === 1, "the sweep's end");
  assert.equal(r.done(), 1);
  assert.deepEqual(
    r.deleted.map((ref) => (ref as { name: string }).name).sort(),
    [20, 21, 22, 23, 24].map((n) => hexOf(n, 16)),
  );
});

test("the view follows while it waits or asks again, and no longer once asking came to nothing", async (t) => {
  const { r, model } = opened(t);
  assert.equal(model.snapshot().following, true, "before the first answer");
  await r.requests(1);
  await answer(r, 0, ANSWER);
  await until(() => model.snapshot().facts !== undefined, "the first answer");
  await r.requests(2);
  await answer(r, 1, { base: 1, have: "h2", facts: ANSWER.facts, entries: [] });
  await r.requests(3);
  assert.equal(model.snapshot().following, true, "asked again after an answer");
  await r.echo(2);
  r.reply(2, { content: { markdown: "No transcript.", panel: "agent" } });
  await until(() => model.snapshot().sentence === "No transcript.", "the refusal");
  assert.equal(model.snapshot().following, false);
});

test("a view that follows no longer says no status of a run that has not ended, and counts no time", () => {
  const facts = { ended: false, start: 1000, calls: 2 };
  const labels = (of: ReturnType<typeof detailsOf>) => of.map((row) => row.label);
  const content = { ...CONTENT, status: "in_progress" as const, calls: 1 };
  assert.deepEqual(labels(detailsOf(content, facts, 5000, {}, false)), ["Start", "Calls"]);
  assert.deepEqual(labels(detailsOf(content, undefined, 5000, {}, false)), ["Calls"]);
  // A run that has ended, by the answer or by the line, keeps what is known of it.
  assert.deepEqual(
    labels(
      detailsOf(
        content,
        { ...facts, ended: true, end: 3000, status: "completed" },
        5000,
        {},
        false,
      ),
    ),
    ["Status", "Start", "End", "Duration", "Calls"],
  );
  assert.deepEqual(labels(detailsOf({ ...content, status: "complete" }, undefined, 0, {}, false)), [
    "Status",
    "Calls",
  ]);
});
