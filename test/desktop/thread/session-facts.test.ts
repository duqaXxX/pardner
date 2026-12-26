/**
 * The session's data line read by its parts and what the thread's head gives
 * it to read: the bot's line with the session's cost appended for an account with no plan.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ProfileModel,
  ThreadSettings,
} from "../../../app/pages/shared/reading/session-settings.ts";
import {
  choiceFacts,
  headFacts,
  sessionFacts,
  sessionFolder,
  sessionLine,
} from "../../../app/pages/shared/usage/session-facts.ts";
import { linear } from "../../support/linear-time.ts";

const model = (text: string) => ({ is: "model", text }) as const;
const plain = (text: string) => ({ is: "plain", text }) as const;
const mark = (text: string) => ({ is: "mark", text }) as const;
const effort = (text: string) => ({ is: "effort", text }) as const;
const advisor = (text: string) => ({ is: "advisor", text }) as const;
const tokens = (text: string) => ({ is: "tokens", text }) as const;
const context = (percent: number) => ({ is: "context", percent }) as const;
const branch = (name: string, added: number, removed: number) =>
  ({ is: "branch", name, added, removed }) as const;
/** A thread's settings as its bot reports them, with no model and no effort of their own; in bypass mode `bypass` is on. */
const says = (
  mode: "normal" | "plan" | "bypass",
  bypass = mode === "bypass",
  runs?: string,
): ThreadSettings => ({
  choice: { model: "default", effort: "default", mode },
  bypass,
  ...(runs !== undefined && { runs }),
});

const parts = (line: string) => sessionFacts(line).parts;

test("the session line separates its facts", () => {
  assert.deepEqual(parts("Sonnet · effort low · main (+0,-0) · ctx 7% · 457.4k tokens"), [
    model("Sonnet"),
    effort("effort low"),
    branch("main", 0, 0),
    context(7),
    tokens("457.4k tokens"),
  ]);
});

test("the parts keep their order, and the model is the one to bold", () => {
  assert.deepEqual(
    parts(
      "⚡ bypass permissions on · Opus 5.5 · effort low · main (+1,-2) · ctx 7% · 12k tokens · demo",
    ),
    [
      mark("⚡ bypass permissions on"),
      model("Opus 5.5"),
      effort("effort low"),
      branch("main", 1, 2),
      context(7),
      tokens("12k tokens"),
      plain("demo"),
    ],
  );
  assert.deepEqual(parts("Sonnet · API · $1.84 this session"), [
    model("Sonnet"),
    plain("API"),
    plain("$1.84 this session"),
  ]);
  assert.deepEqual(
    parts("⏸ plan mode on · effort high"),
    [mark("⏸ plan mode on"), effort("effort high")],
    "no model known",
  );
});

test("the advisor is a fact of the thread's settings, drawn after the model and once", () => {
  const facts = (line: string | undefined, name?: string) => sessionFacts(line, name).parts;
  assert.deepEqual(
    facts("⚡ bypass permissions on · Opus 5.5 · effort low · main (+1,-2)", "Haiku"),
    [
      mark("⚡ bypass permissions on"),
      model("Opus 5.5"),
      advisor("advisor Haiku"),
      effort("effort low"),
      branch("main", 1, 2),
    ],
  );
  assert.deepEqual(
    facts("Opus 5.5 · advisor Haiku · effort low", "Haiku"),
    [model("Opus 5.5"), advisor("advisor Haiku"), effort("effort low")],
    "the turn-end message's own `advisor` part is no second copy",
  );
  assert.deepEqual(
    facts("Opus 5.5 · advisor Haiku · effort low"),
    [model("Opus 5.5"), effort("effort low")],
    "a thread whose settings name none shows none, whatever the text says",
  );
  assert.deepEqual(facts("advisor Opus · Sonnet"), [model("Sonnet")]);
  assert.deepEqual(facts("⏸ plan mode on · effort high", "Haiku"), [
    mark("⏸ plan mode on"),
    advisor("advisor Haiku"),
    effort("effort high"),
  ]);
  assert.deepEqual(facts(undefined, "Haiku"), [advisor("advisor Haiku")], "no line yet");
  assert.deepEqual(facts(undefined), []);
  assert.deepEqual(
    facts("effort high", "Haiku"),
    [advisor("advisor Haiku"), effort("effort high")],
    "no model known",
  );
  const written = sessionFacts("Opus 5.5 · advisor Haiku · ctx 7%", "Haiku");
  assert.equal(written.text, "Opus 5.5 · advisor Haiku · ctx 7%", "the tooltip names it once");
  assert.equal(written.firstRight, 2, "the right side starts after the advisor");
  assert.deepEqual(
    sessionFacts("Opus 5.5", "Ha\u202Eiku").parts[1],
    advisor("advisor Ha[U+202E]iku"),
    "a name nobody trusted is marked",
  );
});

test("the mode mark is the one of the thread's settings, and the line's own marks are dropped (#514)", () => {
  const facts = (line: string | undefined, mode?: "normal" | "plan" | "bypass") =>
    sessionFacts(line, undefined, mode && says(mode), true);
  const planned = "⏸ plan mode on · Opus 5.5 · effort low";
  assert.deepEqual(facts(planned, "normal").parts, [model("Opus 5.5"), effort("effort low")]);
  assert.equal(facts(planned, "normal").text, "Opus 5.5 · effort low", "the tooltip says it too");
  assert.deepEqual(facts(planned, "bypass").parts, [
    mark("⚡ bypass permissions on"),
    model("Opus 5.5"),
    effort("effort low"),
  ]);
  assert.deepEqual(facts(planned, "plan").parts, facts(planned).parts, "once, not twice");
  assert.deepEqual(facts("⚡ bypass permissions on · Opus 5.5", "plan").parts, [
    mark("⏸ plan mode on"),
    model("Opus 5.5"),
  ]);
  assert.deepEqual(facts("Opus 5.5", "plan").parts, [mark("⏸ plan mode on"), model("Opus 5.5")]);
  assert.deepEqual(facts(undefined, "plan").parts, [mark("⏸ plan mode on")], "no line yet");
  assert.deepEqual(facts(undefined, "normal").parts, []);
  assert.deepEqual(facts("⏸ plan mode on", "normal").parts, [], "nothing left to draw");
  assert.deepEqual(
    sessionFacts("⚡ bypass permissions on · effort high", "Haiku", says("plan"), true).parts,
    [mark("⏸ plan mode on"), advisor("advisor Haiku"), effort("effort high")],
    "the advisor stays after the marks when no model is known",
  );
  const counted = facts("⏸ plan mode on · ctx 7% · 12k tokens", "normal");
  assert.equal(counted.firstRight, 0, "the right side starts where the parts left it");
  assert.deepEqual(
    parts(planned)[0],
    mark("⏸ plan mode on"),
    "a thread with no settings is as written",
  );
});

test("settings older than the session's line give no mark: the line's own marks are drawn (#514)", () => {
  const bypassed = "⚡ bypass permissions on · effort high";
  assert.deepEqual(sessionFacts(bypassed, undefined, says("normal")).parts, [
    mark("⚡ bypass permissions on"),
    effort("effort high"),
  ]);
  assert.deepEqual(sessionFacts(bypassed, undefined, says("plan")).parts, [
    mark("⚡ bypass permissions on"),
    effort("effort high"),
  ]);
  assert.deepEqual(sessionFacts("Opus 5.5", undefined, says("plan")).parts, [model("Opus 5.5")]);
});

test("plan with bypass after it has both marks in one", () => {
  const both = mark("⏸ plan mode on, then ⚡ bypass permissions on");
  assert.deepEqual(
    sessionFacts("⏸ plan mode on · Opus 5.5", undefined, says("plan", true), true).parts,
    [both, model("Opus 5.5")],
  );
  assert.deepEqual(sessionFacts("effort high", "Haiku", says("plan", true), true).parts, [
    both,
    advisor("advisor Haiku"),
    effort("effort high"),
  ]);
  assert.deepEqual(
    sessionFacts(
      "⏸ plan mode on, then ⚡ bypass permissions on · Opus 5.5",
      undefined,
      says("plan"),
      true,
    ).parts,
    [mark("⏸ plan mode on"), model("Opus 5.5")],
    "the line's own mark of the pair is dropped like the others",
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("normal", true), true).parts,
    [model("Opus 5.5")],
    "bypass stored while another mode runs is no mark",
  );
});

test("a Default thread names the mode in force as the status bar words it when its bot says so, and nothing when it does not (#328)", () => {
  const auto = says("normal", false, "auto mode on");
  const autoMark = mark("auto mode on");
  const facts = sessionFacts("⏸ plan mode on · Opus 5.5 · effort low", undefined, auto, true);
  assert.deepEqual(facts.parts, [autoMark, model("Opus 5.5"), effort("effort low")]);
  assert.equal(facts.text, "auto mode on · Opus 5.5 · effort low", "the tooltip says it too");
  assert.deepEqual(sessionFacts(undefined, undefined, auto, true).parts, [autoMark], "no line yet");
  assert.deepEqual(sessionFacts("effort high", "Haiku", auto, true).parts, [
    autoMark,
    advisor("advisor Haiku"),
    effort("effort high"),
  ]);
  assert.deepEqual(sessionFacts("Opus 5.5", undefined, says("normal"), true).parts, [
    model("Opus 5.5"),
  ]);
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("plan", false, "plan"), true).parts,
    [mark("⏸ plan mode on"), model("Opus 5.5")],
    "the name is Default's alone",
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("bypass", true, "bypass"), true).parts,
    [mark("⚡ bypass permissions on"), model("Opus 5.5")],
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("normal", false, "au\u202Eto mode on"), true).parts[0],
    mark("au[U+202E]to mode on"),
    "a name nobody trusted is marked",
  );
});

test("the mode in force stays under a newer line with no mark, since unchanged settings are not written again", () => {
  const auto = says("normal", false, "auto mode on");
  assert.deepEqual(sessionFacts("Opus 5.5 · effort low", undefined, auto).parts, [
    mark("auto mode on"),
    model("Opus 5.5"),
    effort("effort low"),
  ]);
  assert.deepEqual(sessionFacts("⚡ bypass permissions on · Opus 5.5", undefined, auto).parts, [
    mark("⚡ bypass permissions on"),
    model("Opus 5.5"),
  ]);
  assert.deepEqual(sessionFacts("⏸ plan mode on · Opus 5.5", undefined, auto).parts, [
    mark("⏸ plan mode on"),
    model("Opus 5.5"),
  ]);
});

test("a part the row does not know stays as written", () => {
  const found = parts(
    "⚡ bypass permissions on · Opus 5.5 · feature/x (+12,-3) · API · $1.84 this session",
  );
  assert.deepEqual(
    found.filter((part) => part.is === "plain"),
    [plain("API"), plain("$1.84 this session")],
  );
  assert.deepEqual(found[2], branch("feature/x", 12, 3));
  assert.deepEqual(parts("(+1,-2)"), [branch("", 1, 2)], "changes with no branch");
});

test("the right side starts at the context or the tokens, whichever comes first", () => {
  assert.equal(sessionFacts("Sonnet · ctx 7% · 1k tokens").firstRight, 1);
  assert.equal(sessionFacts("Sonnet · 1k tokens · demo").firstRight, 1);
  assert.equal(sessionFacts("Sonnet · demo").firstRight, undefined);
});

test("a context or a count of changes that is not one is text", () => {
  for (const line of ["ctx %", "ctx x%", "ctx 7.5%", "ctx 7", "ctx  7%", "ctx 9007199254740993%"])
    assert.deepEqual(parts(`Sonnet · ${line}`), [model("Sonnet"), plain(line)], line);
  for (const line of [
    "main (+1)",
    "main (+a,-2)",
    "main (+1,-2",
    "main (+1,-2) x",
    "main (+1,-2,-3)",
    "main (+,-)",
    "main (+ 1,-2)",
    "main (+9007199254740993,-0)",
  ])
    assert.deepEqual(parts(`Sonnet · ${line}`), [model("Sonnet"), plain(line)], line);
  // As an integer is read: a sign, leading zeros.
  assert.deepEqual(parts("ctx -5%"), [context(-5)]);
  assert.deepEqual(parts("ctx 250%"), [context(250)]);
  assert.deepEqual(parts("main (+007,-0)"), [branch("main", 7, 0)]);
  // The last `(+` opens the counts, and the name keeps the one before; its ends are trimmed of spaces and tabs.
  assert.deepEqual(parts(" \tfix (+x) \u00A0(+1,-2)"), [branch("fix (+x)", 1, 2)]);
});

test("an empty line is one empty part, and a line of separators alone does not fail", () => {
  assert.deepEqual(parts(""), [model("")]);
  assert.deepEqual(parts(" · "), [model(""), plain("")]);
});

test("the facts write the marks of a character after the 30th", () => {
  const stacked = `e${"\u0301".repeat(31)}`;
  const written = `e${"\u0301".repeat(30)}[U+0301]`;
  const facts = sessionFacts(
    `⚡ ${stacked} · ${stacked} · effort ${stacked} · ${stacked}/a\u200Bb (+1,-2) · ctx 7% · ${stacked} tokens · ${stacked}`,
  );
  assert.deepEqual(facts.parts, [
    mark(`⚡ ${written}`),
    model(written),
    effort(`effort ${written}`),
    branch(`${written}/a[U+200B]b`, 1, 2),
    context(7),
    tokens(`${written} tokens`),
    plain(written),
  ]);
  assert.deepEqual(
    parts("Op\u202Eus · main\u200Dx (+0,-0)"),
    [model("Op[U+202E]us"), branch("main[U+200D]x", 0, 0)],
    "a direction override is written in the model, a joiner in the branch",
  );
  assert.equal(
    facts.text,
    `⚡ ${written} · ${written} · effort ${written} · ${written}/a[U+200B]b (+1,-2) · ctx 7% · ${written} tokens · ${written}`,
    "the tooltip is the line as the row draws it: the branch is marked as code",
  );
});

test("a long line is read in a time that grows with it", () => {
  linear((size) => `Sonnet · a${" ".repeat(size)}b (+1,-2)`, sessionFacts);
  linear((size) => "x · ".repeat(size / 4), sessionFacts);
  linear((size) => `Sonnet · ctx ${"1".repeat(size)}%`, sessionFacts);
});

// MARK: the line the head reads

const cost = { at: 1, cost: 1.84 };

test("the session's cost is appended for an account with no plan, once its profile is read", () => {
  assert.equal(sessionLine("Sonnet", cost, {}), "Sonnet · API · $1.84 this session");
  assert.equal(sessionLine("Sonnet", cost, { plan: "Claude Max" }), "Sonnet");
  assert.equal(sessionLine("Sonnet", cost, undefined), "Sonnet", "a profile not read yet");
  assert.equal(sessionLine("Sonnet", undefined, {}), "Sonnet");
  assert.equal(sessionLine(undefined, cost, {}), "API · $1.84 this session");
  assert.equal(sessionLine("", cost, {}), "API · $1.84 this session");
});

test("with no session line and no cost there is none", () => {
  assert.equal(sessionLine(undefined, undefined, {}), undefined);
  assert.equal(sessionLine("", undefined, undefined), undefined);
});

const drawn = (session: string) => sessionLine(session, undefined, undefined);

test("the folder the bot writes after the context or the tokens is left out", () => {
  const whole =
    "⚡ bypass permissions on · Opus 5.5 · advisor Opus · effort low · main (+1,-2) · ctx 7% · 12k tokens";
  assert.equal(drawn(`${whole} · pardner/demo`), whole);
  assert.equal(drawn("Sonnet · ctx 7% · demo"), "Sonnet · ctx 7%");
  assert.equal(drawn("Sonnet · 1.2M tokens · demo"), "Sonnet · 1.2M tokens");
  assert.equal(drawn("Sonnet · 457 tokens · progetti/caffè nero"), "Sonnet · 457 tokens");
  assert.equal(drawn("ctx 0% · demo"), "ctx 0%", "no model known");
  assert.equal(drawn("Sonnet · ctx 7% · work/a · b.c"), "Sonnet · ctx 7%", "a name with a ` · `");
  assert.equal(drawn("Sonnet · 12k tokens · my tokens"), "Sonnet · 12k tokens");
});

test("with no context and no tokens, the folder is left out after the git part", () => {
  assert.equal(
    drawn("Sonnet · effort low · main (+0,-0) · demo"),
    "Sonnet · effort low · main (+0,-0)",
  );
  assert.equal(drawn("(+3,-1) · pardner/demo"), "(+3,-1)", "changes with no branch");
  assert.equal(drawn("Sonnet · git not trusted · demo"), "Sonnet · git not trusted");
});

test("a line with no folder, or none that can be told from the other parts, is left as it is", () => {
  for (const line of [
    "Opus 5.5",
    "⏸ plan mode on · Opus 5.5",
    "Opus 5.5 · effort high",
    "Opus 5.5 · effort high · ctx 34%",
    "Sonnet · ctx 7% · 457.4k tokens",
    "Sonnet · effort low · main (+0,-0)",
    "Sonnet · git not trusted",
    "Sonnet · main",
  ])
    assert.equal(drawn(line), line);
});

const MODELS: ProfileModel[] = [
  { value: "opus", name: "Opus 5.5", effort: ["low", "high"] },
  { value: "haiku", name: "Haiku 5.5", effort: [] },
];
/** Settings that pin a model and an effort, as a thread says after `/model` and `/effort`. */
const pins = (model: string, effort: string, advisor?: string): ThreadSettings => ({
  choice: { model, effort, mode: "normal", ...(advisor !== undefined && { advisor }) },
  bypass: false,
});

test("current settings pin the model and the effort in place of the line's, which the last turn wrote", () => {
  assert.deepEqual(
    sessionFacts(
      "Sonnet · effort low · main (+0,-0) · ctx 7% · 12k tokens",
      undefined,
      pins("opus", "high"),
      true,
      MODELS,
    ).parts,
    [
      model("Opus 5.5"),
      effort("effort high"),
      branch("main", 0, 0),
      context(7),
      tokens("12k tokens"),
    ],
  );
  assert.equal(
    sessionFacts("Sonnet · effort low", undefined, pins("opus", "high"), true, MODELS).text,
    "Opus 5.5 · effort high",
    "the tooltip says the same",
  );
});

test("a thread that has had no turn yet draws its model and effort from the settings, after the mode mark", () => {
  const planned: ThreadSettings = {
    ...pins("opus", "high"),
    choice: { ...pins("opus", "high").choice, mode: "plan" },
  };
  assert.deepEqual(sessionFacts(undefined, undefined, planned, true, MODELS).parts, [
    mark("⏸ plan mode on"),
    model("Opus 5.5"),
    effort("effort high"),
  ]);
  assert.deepEqual(sessionFacts(undefined, "Haiku 5.5", pins("opus", "high"), true, MODELS).parts, [
    model("Opus 5.5"),
    advisor("advisor Haiku 5.5"),
    effort("effort high"),
  ]);
});

test("settings that name Default, or settings older than the line, leave the line's model and effort", () => {
  const line = "Sonnet · effort low · ctx 7%";
  const expected = [model("Sonnet"), effort("effort low"), context(7)];
  assert.deepEqual(
    sessionFacts(line, undefined, pins("default", "default"), true, MODELS).parts,
    expected,
  );
  assert.deepEqual(
    sessionFacts(line, undefined, pins("opus", "high"), false, MODELS).parts,
    expected,
  );
  assert.deepEqual(sessionFacts(line, undefined, pins("opus", "default"), true, MODELS).parts, [
    model("Opus 5.5"),
    effort("effort low"),
    context(7),
  ]);
});

test("a line that names no model keeps its git warning when the settings pin one", () => {
  assert.deepEqual(
    sessionFacts("git not trusted · ctx 7%", undefined, pins("opus", "high"), true, MODELS).parts,
    [model("Opus 5.5"), effort("effort high"), plain("git not trusted"), context(7)],
  );
});

test("a model the bot's list does not hold keeps the line's name, and is drawn as its value where the line has none", () => {
  assert.deepEqual(
    sessionFacts("Sonnet · effort low", undefined, pins("gone", "low"), true, MODELS).parts,
    [model("Sonnet"), effort("effort low")],
  );
  assert.deepEqual(sessionFacts(undefined, undefined, pins("gone", "low"), true, MODELS).parts, [
    model("gone"),
    effort("effort low"),
  ]);
  assert.deepEqual(sessionFacts(undefined, undefined, pins("gone", "low"), true).parts, [
    model("gone"),
    effort("effort low"),
  ]);
});

test("a choice says what new threads start with in the words of the head", () => {
  assert.deepEqual(choiceFacts({ model: "opus", effort: "high", mode: "normal" }, MODELS), [
    "Opus 5.5",
    "effort high",
  ]);
  assert.deepEqual(
    choiceFacts(
      { model: "default", effort: "default", mode: "bypass", plan: true, advisor: "haiku" },
      MODELS,
    ),
    [
      "⏸ plan mode on, then ⚡ bypass permissions on",
      "Default",
      "advisor Haiku 5.5",
      "effort default",
    ],
  );
  assert.deepEqual(choiceFacts({ model: "gone", effort: "low", mode: "plan" }, undefined), [
    "⏸ plan mode on",
    "gone",
    "effort low",
  ]);
});

test("the cost stands after the line without its folder", () => {
  assert.equal(
    sessionLine("Sonnet · ctx 7% · demo", cost, {}),
    "Sonnet · ctx 7% · API · $1.84 this session",
  );
});

test("a long line is read in linear time", () => {
  linear((size) => `ctx 7% · ${"1".repeat(size)}. tokens`, drawn);
  linear((size) => "x · ".repeat(size / 4), drawn);
});

// MARK: the desktop head's row and its session details (#618, decision 14)

const head = (line: string | undefined, name?: string) => headFacts(sessionFacts(line, name));

test("the head's row has no advisor and no effort, which the session details hold by their value", () => {
  const { row, advisor, effort } = head(
    "⚡ bypass permissions on · Opus 5.5 · effort low · main (+1,-2) · ctx 7% · 12k tokens",
    "Haiku",
  );
  assert.deepEqual(row?.parts, [
    mark("⚡ bypass permissions on"),
    model("Opus 5.5"),
    branch("main", 1, 2),
    context(7),
    tokens("12k tokens"),
  ]);
  assert.equal(
    row?.text,
    "⚡ bypass permissions on · Opus 5.5 · main (+1,-2) · ctx 7% · 12k tokens",
    "the tooltip says the row",
  );
  assert.equal(row?.firstRight, 3, "the right side still starts at the context");
  assert.deepEqual([advisor, effort], ["Haiku", "low"]);
});

test("the changes beside the branch are drawn only when they are not zero", () => {
  const { row } = head("Sonnet · main (+0,-0) · ctx 7%");
  assert.deepEqual(row?.parts, [model("Sonnet"), { is: "branch", name: "main" }, context(7)]);
  assert.equal(row?.text, "Sonnet · main · ctx 7%");
  // One side at zero is a change: the pair is drawn.
  assert.deepEqual(head("Sonnet · main (+3,-0)").row?.parts[1], branch("main", 3, 0));
  assert.deepEqual(head("Sonnet · main (+0,-3)").row?.parts[1], branch("main", 0, 3));
  // Counts with no branch name and nothing changed say nothing at all.
  const bare = head("Sonnet · (+0,-0) · ctx 7%").row;
  assert.deepEqual(bare?.parts, [model("Sonnet"), context(7)]);
  assert.equal(bare?.text, "Sonnet · ctx 7%");
  assert.equal(bare?.firstRight, 1);
});

test("a line with nothing left for the row has no row, and a line with nothing to move has no details", () => {
  assert.deepEqual(head("effort high"), {
    row: undefined,
    advisor: undefined,
    effort: "high",
  });
  assert.deepEqual(head(undefined), { row: undefined, advisor: undefined, effort: undefined });
  const { advisor, effort } = head("Sonnet · ctx 7%");
  assert.deepEqual([advisor, effort], [undefined, undefined]);
  assert.deepEqual(headFacts(undefined), {
    row: undefined,
    advisor: undefined,
    effort: undefined,
  });
});

test("the folder is what the bot writes after the context, the tokens or the git part", () => {
  assert.equal(sessionFolder("Sonnet · ctx 7% · 12k tokens · a/demo"), "a/demo");
  assert.equal(sessionFolder("Sonnet · ctx 7% · demo"), "demo");
  assert.equal(sessionFolder("Sonnet · main (+1,-2) · demo"), "demo");
  assert.equal(sessionFolder("Sonnet · git not trusted · demo"), "demo");
  // A folder whose own name holds the separator is one folder.
  assert.equal(sessionFolder("ctx 7% · a · b"), "a · b");
  // Without one of those parts the last part may be the model or the branch: no folder is told apart.
  assert.equal(sessionFolder("Sonnet · demo"), undefined);
  assert.equal(sessionFolder("Sonnet · ctx 7%"), undefined);
  assert.equal(sessionFolder(undefined), undefined);
  assert.equal(sessionFolder(""), undefined);
  // It is drawn as a path is: its hidden code points written out, its letters kept.
  assert.equal(sessionFolder("ctx 7% · caf\u00e9/\u202Ex y"), "café/[U+202E]x y");
});
