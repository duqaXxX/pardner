/**
 * The session's data line read by its parts and what the thread's head gives
 * it to read: the bot's line with the session's cost appended for an account with no plan.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ThreadSettings } from "../../../desktop/pages/shared/reading/session-settings.ts";
import { sessionFacts, sessionLine } from "../../../desktop/pages/shared/usage/session-facts.ts";
import { linear } from "../../support/linear-time.ts";

const model = (text: string) => ({ is: "model", text }) as const;
const plain = (text: string) => ({ is: "plain", text }) as const;
const advisor = (text: string) => ({ is: "advisor", text }) as const;
const tokens = (text: string) => ({ is: "tokens", text }) as const;
const context = (percent: number) => ({ is: "context", percent }) as const;
const branch = (name: string, added: number, removed: number) =>
  ({ is: "branch", name, added, removed }) as const;
/** A thread's settings as its bot reports them; in bypass mode `bypass` is on. */
const says = (
  mode: "normal" | "plan" | "bypass",
  bypass = mode === "bypass",
  runs?: string,
): ThreadSettings => ({
  choice: { model: "opus", effort: "high", mode },
  bypass,
  ...(runs !== undefined && { runs }),
});

const parts = (line: string) => sessionFacts(line).parts;

test("the session line separates its facts", () => {
  assert.deepEqual(parts("Sonnet · effort low · main (+0,-0) · ctx 7% · 457.4k tokens"), [
    model("Sonnet"),
    plain("effort low"),
    branch("main", 0, 0),
    context(7),
    tokens("457.4k tokens"),
  ]);
});

test("the parts keep their order, and the model is the one to bold", () => {
  assert.deepEqual(
    parts("⚡ bypass · Opus 5.5 · effort low · main (+1,-2) · ctx 7% · 12k tokens · demo"),
    [
      plain("⚡ bypass"),
      model("Opus 5.5"),
      plain("effort low"),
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
    parts("⏸ plan · effort high"),
    [plain("⏸ plan"), plain("effort high")],
    "no model known",
  );
});

test("the advisor is a fact of the thread's settings, drawn after the model and once", () => {
  const facts = (line: string | undefined, name?: string) => sessionFacts(line, name).parts;
  assert.deepEqual(facts("⚡ bypass · Opus 5.5 · effort low · main (+1,-2)", "Haiku"), [
    plain("⚡ bypass"),
    model("Opus 5.5"),
    advisor("advisor Haiku"),
    plain("effort low"),
    branch("main", 1, 2),
  ]);
  assert.deepEqual(
    facts("Opus 5.5 · advisor Haiku · effort low", "Haiku"),
    [model("Opus 5.5"), advisor("advisor Haiku"), plain("effort low")],
    "the turn-end message's own `advisor` part is no second copy",
  );
  assert.deepEqual(
    facts("Opus 5.5 · advisor Haiku · effort low"),
    [model("Opus 5.5"), plain("effort low")],
    "a thread whose settings name none shows none, whatever the text says",
  );
  assert.deepEqual(facts("advisor Opus · Sonnet"), [model("Sonnet")]);
  assert.deepEqual(facts("⏸ plan · effort high", "Haiku"), [
    plain("⏸ plan"),
    advisor("advisor Haiku"),
    plain("effort high"),
  ]);
  assert.deepEqual(facts(undefined, "Haiku"), [advisor("advisor Haiku")], "no line yet");
  assert.deepEqual(facts(undefined), []);
  assert.deepEqual(
    facts("effort high", "Haiku"),
    [advisor("advisor Haiku"), plain("effort high")],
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
  const planned = "⏸ plan · Opus 5.5 · effort low";
  assert.deepEqual(facts(planned, "normal").parts, [model("Opus 5.5"), plain("effort low")]);
  assert.equal(facts(planned, "normal").text, "Opus 5.5 · effort low", "the tooltip says it too");
  assert.deepEqual(facts(planned, "bypass").parts, [
    plain("⚡ bypass"),
    model("Opus 5.5"),
    plain("effort low"),
  ]);
  assert.deepEqual(facts(planned, "plan").parts, facts(planned).parts, "once, not twice");
  assert.deepEqual(facts("⚡ bypass · Opus 5.5", "plan").parts, [
    plain("⏸ plan"),
    model("Opus 5.5"),
  ]);
  assert.deepEqual(facts("Opus 5.5", "plan").parts, [plain("⏸ plan"), model("Opus 5.5")]);
  assert.deepEqual(facts(undefined, "plan").parts, [plain("⏸ plan")], "no line yet");
  assert.deepEqual(facts(undefined, "normal").parts, []);
  assert.deepEqual(facts("⏸ plan", "normal").parts, [], "nothing left to draw");
  assert.deepEqual(
    sessionFacts("⚡ bypass · effort high", "Haiku", says("plan"), true).parts,
    [plain("⏸ plan"), advisor("advisor Haiku"), plain("effort high")],
    "the advisor stays after the marks when no model is known",
  );
  const counted = facts("⏸ plan · ctx 7% · 12k tokens", "normal");
  assert.equal(counted.firstRight, 0, "the right side starts where the parts left it");
  assert.deepEqual(parts(planned)[0], plain("⏸ plan"), "a thread with no settings is as written");
});

test("settings older than the session's line give no mark: the line's own marks are drawn (#514)", () => {
  const bypassed = "⚡ bypass · effort high";
  assert.deepEqual(sessionFacts(bypassed, undefined, says("normal")).parts, [
    plain("⚡ bypass"),
    plain("effort high"),
  ]);
  assert.deepEqual(sessionFacts(bypassed, undefined, says("plan")).parts, [
    plain("⚡ bypass"),
    plain("effort high"),
  ]);
  assert.deepEqual(sessionFacts("Opus 5.5", undefined, says("plan")).parts, [model("Opus 5.5")]);
});

test("plan with bypass after it has both marks in one", () => {
  const mark = plain("⏸ plan, then ⚡ bypass");
  assert.deepEqual(sessionFacts("⏸ plan · Opus 5.5", undefined, says("plan", true), true).parts, [
    mark,
    model("Opus 5.5"),
  ]);
  assert.deepEqual(sessionFacts("effort high", "Haiku", says("plan", true), true).parts, [
    mark,
    advisor("advisor Haiku"),
    plain("effort high"),
  ]);
  assert.deepEqual(
    sessionFacts("⏸ plan, then ⚡ bypass · Opus 5.5", undefined, says("plan"), true).parts,
    [plain("⏸ plan"), model("Opus 5.5")],
    "the line's own mark of the pair is dropped like the others",
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("normal", true), true).parts,
    [model("Opus 5.5")],
    "bypass stored while another mode runs is no mark",
  );
});

test("a Normal thread names the mode in force when its bot says it, and nothing when it does not (#328)", () => {
  const auto = says("normal", false, "auto");
  const mark = plain("Normal (auto)");
  const facts = sessionFacts("⏸ plan · Opus 5.5 · effort low", undefined, auto, true);
  assert.deepEqual(facts.parts, [mark, model("Opus 5.5"), plain("effort low")]);
  assert.equal(facts.text, "Normal (auto) · Opus 5.5 · effort low", "the tooltip says it too");
  assert.deepEqual(sessionFacts(undefined, undefined, auto, true).parts, [mark], "no line yet");
  assert.deepEqual(sessionFacts("effort high", "Haiku", auto, true).parts, [
    mark,
    advisor("advisor Haiku"),
    plain("effort high"),
  ]);
  assert.deepEqual(sessionFacts("Opus 5.5", undefined, says("normal"), true).parts, [
    model("Opus 5.5"),
  ]);
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("plan", false, "plan"), true).parts,
    [plain("⏸ plan"), model("Opus 5.5")],
    "the name is Normal's alone",
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("bypass", true, "bypass"), true).parts,
    [plain("⚡ bypass"), model("Opus 5.5")],
  );
  assert.deepEqual(
    sessionFacts("Opus 5.5", undefined, says("normal", false, "au\u202Eto"), true).parts[0],
    plain("Normal (au[U+202E]to)"),
    "a name nobody trusted is marked",
  );
});

test("the mode in force stays under a newer line with no mark, since unchanged settings are not written again", () => {
  const auto = says("normal", false, "auto");
  assert.deepEqual(sessionFacts("Opus 5.5 · effort low", undefined, auto).parts, [
    plain("Normal (auto)"),
    model("Opus 5.5"),
    plain("effort low"),
  ]);
  assert.deepEqual(sessionFacts("⚡ bypass · Opus 5.5", undefined, auto).parts, [
    plain("⚡ bypass"),
    model("Opus 5.5"),
  ]);
  assert.deepEqual(sessionFacts("⏸ plan · Opus 5.5", undefined, auto).parts, [
    plain("⏸ plan"),
    model("Opus 5.5"),
  ]);
});

test("a part the row does not know stays as written", () => {
  const found = parts("⚡ bypass · Opus 5.5 · feature/x (+12,-3) · API · $1.84 this session");
  assert.deepEqual(
    found.filter((part) => part.is === "plain"),
    [plain("⚡ bypass"), plain("API"), plain("$1.84 this session")],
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
    plain(`⚡ ${written}`),
    model(written),
    plain(`effort ${written}`),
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
    "⚡ bypass · Opus 5.5 · advisor Opus · effort low · main (+1,-2) · ctx 7% · 12k tokens";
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
    "⏸ plan · Opus 5.5",
    "Opus 5.5 · effort high",
    "Opus 5.5 · effort high · ctx 34%",
    "Sonnet · ctx 7% · 457.4k tokens",
    "Sonnet · effort low · main (+0,-0)",
    "Sonnet · git not trusted",
    "Sonnet · main",
  ])
    assert.equal(drawn(line), line);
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
