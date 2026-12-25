/**
 * A call's line by its fields (turn work design 2.6, 2.7 and 2.9): its form, its title and words as marked, its mark and end words, its
 * output and its preview's body. The model's cases and the markup's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { elapsed } from "../../../app/pages/shared/reading/naming.ts";
import { lineState, type WorkLine } from "../../../app/pages/shared/reading/thread.ts";
import {
  agentDetails,
  backgroundWords,
  bodyRow,
  bounded,
  callCount,
  callsWords,
  canOpen,
  endWords,
  formWords,
  headWords,
  hookRows,
  isStop,
  lineForm,
  lineMark,
  lineStateWords,
  messageWords,
  numbersLines,
  OUTPUT_LINES,
  opensAgent,
  outputCutHolds,
  outputShown,
  previewCutHolds,
  rowsDrawn,
  rowWords,
  shownTitle,
  stepHides,
  stepParts,
  tooltip,
  underHead,
} from "../../../app/pages/shared/rows/line.ts";
import { Session, START } from "./session.ts";

/** The line a session holds after the bot writes it with `fields`. */
function workLine(title: string, fields: Record<string, unknown> = {}): WorkLine {
  const s = new Session();
  s.line(title, fields);
  return s.firstLine;
}

const of = (fields: Record<string, unknown> = {}) =>
  workLine("Agent(look)", { task: true, ...fields }).fields;
const call = (title: string, fields: Record<string, unknown> = {}) =>
  workLine(title, fields).fields;

/** A background command's line opened in progress, then closed by an edit `seconds` after its start. */
function closedTask(
  status: string,
  seconds: number | undefined,
  fields: Record<string, unknown> = {},
): WorkLine {
  const s = new Session();
  // The second message the session takes is the edit, written at its position's second: the line's end.
  const editTime = START + (s.position + 1) * 1000;
  const all = {
    task: true,
    ...(seconds !== undefined && { startedAt: editTime - seconds * 1000 }),
    ...fields,
  };
  const ref = s.line("Run: sleep 300", { ...all, status: "in_progress", output: null });
  s.edit(ref, "Run: sleep 300", { ...all, status });
  return s.firstLine;
}

test("the time a line has run is counted like the terminal", () => {
  assert.deepEqual([-3000, 12_900, 65_000, 3_725_000].map(elapsed), [
    "0s",
    "12s",
    "1m 05s",
    "1h 02m",
  ]);
});

test("a background command's closed line says the time it took, and whether it failed", () => {
  assert.deepEqual(endWords(closedTask("complete", 300)), { time: "5m 00s", failed: false });
  assert.deepEqual(endWords(closedTask("error", 12)), { time: "12s", failed: true });
  assert.deepEqual(endWords(closedTask("complete", 3725)), { time: "1h 02m", failed: false });
  assert.deepEqual(endWords(closedTask("complete", 0)), { time: "0s", failed: false });
  assert.deepEqual(endWords(closedTask("complete", undefined)), { failed: false });
  assert.deepEqual(endWords(closedTask("error", undefined)), { failed: true });
});

test("every other closed line says nothing at its end", () => {
  assert.equal(endWords(closedTask("complete", 5, { task: false })), undefined);
  assert.equal(endWords(closedTask("complete", 5, { agent: "look" })), undefined);
  assert.equal(endWords(closedTask("complete", 5, { agent: "" })), undefined);
  assert.equal(endWords(closedTask("complete", 5, { message: true })), undefined);
  assert.equal(endWords(closedTask("error", 5, { output: "Stopped" })), undefined);
  assert.equal(endWords(closedTask("complete", 5, { output: "Stopped" })), undefined);
  assert.equal(
    endWords(closedTask("error", 300, { output: "Stopped: the bot restarted" })),
    undefined,
  );
  assert.equal(endWords(closedTask("in_progress", 5)), undefined);
  // A skill, a file or a message is no command that runs: its row says nothing at its end.
  for (const kind of ["read", "write", "skill", "agent", "message"])
    for (const status of ["complete", "error"] as const)
      assert.equal(endWords(closedTask(status, 5, { kind })), undefined, `${kind} ${status}`);
  // A background command keeps it, and so does the task line of an older bot, which has no kind.
  assert.equal(endWords(closedTask("complete", 300, { kind: "shell" }))?.time, "5m 00s");
  assert.equal(endWords(closedTask("error", 12, { kind: "shell" }))?.failed, true);
  assert.deepEqual(
    endWords(closedTask("error", 300, { output: "Background command failed with exit code 1" })),
    { time: "5m 00s", failed: true },
  );
});

const RUNS = "Running in background";
const RAN = "Ran in background";

test("a line in the background says so for its icon, not as words", () => {
  const running = workLine("Bash: sleep 300", {
    task: true,
    status: "in_progress",
    details: RUNS,
  });
  assert.equal(backgroundWords(running), RUNS);
  assert.equal(rowWords(running.fields, "call"), undefined);
  assert.equal(tooltip(running.fields, "call"), "Bash(sleep 300)");
  // The words other readers take stay (the Sessions board).
  assert.equal(headWords(running.fields, "call"), RUNS);
  // An agent's stand on a row of their own, under its model and effort.
  const agent = workLine("Agent: look", {
    task: true,
    status: "in_progress",
    agent: "look",
    agentType: "implementer",
    model: "Sonnet 5.5",
    details: RUNS,
  });
  assert.equal(backgroundWords(agent), RUNS);
  assert.equal(agentDetails(agent.fields, "agent-asked"), undefined);
  assert.equal(rowWords(agent.fields, "agent-asked"), "\u00b7 Sonnet 5.5");
  // Any other details are words.
  const other = workLine("Bash", { details: `${RUNS} of the bots` });
  assert.equal(backgroundWords(other), undefined);
  assert.equal(rowWords(other.fields, "call"), `${RUNS} of the bots`);
});

test("a finished line that ran in the background keeps the icon", () => {
  for (const status of ["complete", "error"] as const) {
    assert.equal(backgroundWords(closedTask(status, 5)), RAN, status);
    assert.equal(backgroundWords(closedTask(status, undefined)), RAN, `${status}, not timed`);
    // An agent's line keeps its start only where its task went to the background.
    assert.equal(backgroundWords(closedTask(status, 5, { agent: "look", kind: "agent" })), RAN);
    // A line closed with the words still on it (the owner's stop cut the launch).
    assert.equal(backgroundWords(closedTask(status, 5, { details: RUNS })), RAN);
  }
  const no = (fields: Record<string, unknown>, seconds: number | null = 5) =>
    assert.equal(
      backgroundWords(closedTask("complete", seconds ?? undefined, fields)),
      undefined,
      JSON.stringify(fields),
    );
  // An agent the call waited for has no start, and one that never went to a task is no task.
  no({ agent: "look", kind: "agent" }, null);
  no({ agent: "look", kind: "agent", task: false });
  no({ agent: "look", kind: "message", message: true });
  no({ agent: "look", kind: "agent", output: "Stopped" });
  no({ output: "Stopped" });
  no({ task: false });
  no({ kind: "skill" });
  no({ step: true });
  assert.equal(backgroundWords(closedTask("in_progress", 5)), undefined, "running, no words");
});

test("a line the bot marks `background` says so while it runs and after, whatever else it holds", () => {
  const marked = (fields: Record<string, unknown>) =>
    workLine("Explore", { background: true, ...fields });
  for (const fields of [
    { task: true, details: "$ sleep 300" },
    { task: true, agent: "look", agentType: "Explore", kind: "agent" },
    { task: true, agent: "look", kind: "agent", message: true },
    { kind: "skill" },
    { step: true },
    {},
  ]) {
    for (const status of ["pending", "in_progress"])
      assert.equal(backgroundWords(marked({ ...fields, status })), RUNS, JSON.stringify(fields));
    for (const status of ["complete", "error"])
      assert.equal(backgroundWords(marked({ ...fields, status })), RAN, JSON.stringify(fields));
  }
  // A stopped one ran there too.
  assert.equal(backgroundWords(marked({ status: "error", output: "Stopped" })), RAN);
  // Its other details stay words.
  assert.equal(rowWords(marked({ details: "$ sleep 300" }).fields, "call"), "$ sleep 300");
});

test("the mark and the end words agree on what is a stop", () => {
  for (const output of ["Stopped", "Stopped: the bot restarted", "Stopped: x"])
    assert.ok(isStop(output), output);
  const others = [
    undefined,
    "",
    "Background command failed with exit code 1",
    "The call Stopped early",
    "Stopped waiting for lock",
    "Stopped container abc",
  ];
  for (const output of others) assert.ok(!isStop(output), String(output));
  const mark = (status: string, output?: string) =>
    lineMark(of({ status, ...(output !== undefined && { output }) }));
  assert.equal(mark("error", "Stopped: the bot restarted"), "stopped");
  assert.equal(mark("error", "Stopped"), "stopped");
  assert.equal(mark("error", "Stopped waiting for lock"), "failed");
  assert.equal(mark("error", "exit code 1"), "failed");
  assert.equal(mark("error"), "failed");
  assert.equal(mark("complete", "Stopped"), "call");
  assert.equal(mark("in_progress"), "call");
});

test("the form of a line is chosen by its fields, and the words of an agent's row are the app's own", () => {
  assert.equal(lineForm(of()), "call");
  assert.equal(lineForm(of({ agent: "look" })), "agent-asked");
  assert.equal(lineForm(of({ agent: "look", message: true })), "agent-replied");
  assert.equal(lineForm(of({ message: true })), "message");
  assert.equal(lineForm(of({ agent: "" })), "agent-asked");
  assert.equal(formWords("agent-asked"), "Asked an agent");
  assert.equal(formWords("agent-asked", true), undefined, "a newer bot names the agent's type");
  assert.equal(formWords("agent-replied"), "Agent replied", "an older bot's reply line");
  assert.equal(formWords("agent-replied", true), undefined, "a newer bot's card has its own title");
  assert.equal(formWords("call"), undefined);
  assert.equal(formWords("message"), undefined);
});

test("the calls of an agent are counted once it is closed", () => {
  assert.equal(callsWords(1), "1 call");
  assert.equal(callsWords(4), "4 calls");
  const count = (fields: Record<string, unknown>) => callCount(of(fields));
  assert.equal(count({ agent: "look", calls: 3 }), "3 calls");
  assert.equal(count({ agent: "look", status: "error", calls: 1 }), "1 call");
  assert.equal(count({ agent: "look", status: "in_progress", calls: 3 }), undefined);
  assert.equal(count({ agent: "look", status: "pending", calls: 3 }), undefined);
  assert.equal(count({ agent: "look", calls: 0 }), undefined);
  assert.equal(count({ agent: "look", calls: -2 }), undefined);
  assert.equal(count({ agent: "look", message: true, calls: 3 }), undefined);
  assert.equal(count({ calls: 3 }), undefined);
});

test("a newer bot's agent says its calls on its end line, so its head counts none", () => {
  const count = (fields: Record<string, unknown>) => callCount(of(fields));
  assert.equal(count({ agent: "look", agentType: "Agent", calls: 3 }), undefined);
  assert.equal(
    count({ agent: "look", agentType: "implementer", status: "error", calls: 3 }),
    undefined,
  );
  assert.equal(
    count({ agent: "look", calls: 3 }),
    "3 calls",
    "an older bot's line keeps its count",
  );
});

test("a newer bot's agent head is its type, its task, its model and its effort", () => {
  const f = of({
    agent: "Fix the fold",
    agentType: "implementer",
    model: "Sonnet 5.5",
    effort: "high",
  });
  assert.equal(lineForm(f), "agent-asked");
  assert.deepEqual(shownTitle(f, "agent-asked", undefined), {
    verb: "implementer",
    subject: "Fix the fold",
  });
  assert.equal(headWords(f, "agent-asked"), "\u00b7 Sonnet 5.5 \u00b7 high");
  assert.equal(
    tooltip(f, "agent-asked"),
    "implementer(Fix the fold)\n\u00b7 Sonnet 5.5 \u00b7 high",
  );
  const noEffort = of({ agent: "Fix the fold", agentType: "implementer", model: "Sonnet 5.5" });
  assert.equal(headWords(noEffort, "agent-asked"), "\u00b7 Sonnet 5.5");
  const bare = of({ agent: "Fix the fold", agentType: "Agent" });
  assert.equal(headWords(bare, "agent-asked"), undefined);
  assert.deepEqual(shownTitle(bare, "agent-asked", undefined), {
    verb: "Agent",
    subject: "Fix the fold",
  });
  const older = of({ agent: "Fix the fold", model: "Sonnet 5.5" });
  assert.deepEqual(shownTitle(older, "agent-asked", undefined), { verb: "Asked an agent" });
  assert.equal(headWords(older, "agent-asked"), "Fix the fold", "no type: today's head");
});

test("a type and a task are drawn as words, their marks written out", () => {
  const f = of({ agent: "fix\u202Ethe fold", agentType: "impl\u202E", model: "Son\u202Enet" });
  const { verb, subject } = shownTitle(f, "agent-asked", undefined);
  assert.equal(verb, "impl[U+202E]");
  assert.equal(subject, "fix[U+202E]the fold");
  assert.equal(headWords(f, "agent-asked"), "\u00b7 Son[U+202E]net");
});

test("an agent's reply is its card's title, with no first line of its output", () => {
  const f = call("Message from @look", {
    agent: "look",
    agentType: "look",
    message: true,
    output: "**Counts**: 3 files",
  });
  assert.equal(headWords(f, "agent-replied"), undefined);
  assert.equal(tooltip(f, "agent-replied"), "Message from @look");
  assert.deepEqual(shownTitle(f, "agent-replied", undefined), { verb: "Message from @look" });
});

// An agent's report is its end, and a resumed agent is named: both titled `type(task)`.
test("a report's row and a resumed agent's are drawn as a launch row, the time after the report", () => {
  const report = of({
    title: "Report from issue-reader(Digest issues: all)",
    agent: "Digest issues: all",
    agentType: "issue-reader",
    message: true,
    details: "\u00b7 46s \u00b7 4 calls",
  });
  assert.deepEqual(shownTitle(report, "agent-replied", undefined), {
    verb: "Report from issue-reader",
    subject: "Digest issues: all",
  });
  assert.equal(rowWords(report, "agent-replied"), "\u00b7 46s \u00b7 4 calls");
  const resumed = of({
    title: "Resumed issue-reader(Digest issues)",
    agentType: "issue-reader",
    step: true,
  });
  assert.deepEqual(shownTitle(resumed, "call", undefined), {
    verb: "Resumed issue-reader",
    subject: "Digest issues",
  });
  assert.equal(opensAgent(resumed), false);
  // A sentence of the daemon's that ends in a parenthesis, with no type, is drawn whole.
  const sentence = of({ title: "Background command (build) completed (exit 0)", step: true });
  assert.deepEqual(shownTitle(sentence, "call", undefined), {
    verb: "Background command (build) completed (exit 0)",
  });
});

test("a described command leaves the command to the opened row", () => {
  const command = { details: "$ git log --oneline", detail: { input: "git log --oneline" } };
  const words = (fields: Record<string, unknown>) => rowWords(of(fields), "call");
  assert.equal(words({ title: "List recent commits", ...command }), undefined);
  assert.equal(words({ title: "Check: recent commits", ...command }), undefined);
  // With no description the title is the command, and the row keeps it.
  assert.equal(words({ title: "Bash: git log --oneline", ...command }), "$ git log --oneline");
  // A line a click shows nothing of keeps it too.
  assert.equal(
    words({ title: "List recent commits", details: command.details }),
    "$ git log --oneline",
  );
  assert.equal(headWords(of({ title: "List", ...command }), "call"), "$ git log --oneline");
});

test("an agent's task is its head and its details stand apart", () => {
  const f = of({ agent: "Run ls", details: "Bash: ls -la\nRead: a.txt" });
  assert.equal(headWords(f, "agent-asked"), "Run ls");
  assert.equal(agentDetails(f, "agent-asked"), "Bash: ls -la\nRead: a.txt");
  assert.equal(agentDetails(f, "call"), undefined);
  assert.equal(agentDetails(of({ agent: "Run ls" }), "agent-asked"), undefined);
});

const STACKED = `e${"\u0301".repeat(31)}`;
const WRITTEN = `e${"\u0301".repeat(30)}[U+0301]`;

test("a call line writes the marks of a Character after the 30th (#280)", () => {
  assert.equal(
    tooltip(call("Run: a", { details: `$ ${STACKED}` }), "call"),
    `Run(a)\n$ ${WRITTEN}`,
  );
  assert.equal(tooltip(call("Read"), "call", `/a/${STACKED}`), `/a/${WRITTEN}`);
  assert.equal(headWords(call("Bash", { details: `${STACKED} done` }), "call"), `${WRITTEN} done`);
});

test("every head's tooltip holds its title and its details in full", () => {
  const f = call("Bash", { details: "ls -la /srv/example/project && cat a.txt" });
  assert.equal(tooltip(f, "call"), "Bash\nls -la /srv/example/project && cat a.txt");
  assert.equal(tooltip(call("Run: ls"), "call"), "Run(ls)");
  assert.equal(
    tooltip(f, "call", "/a/b/c.swift"),
    "/a/b/c.swift\nls -la /srv/example/project && cat a.txt",
  );
  assert.equal(
    tooltip(of({ agent: "look at the tests" }), "agent-asked"),
    "Asked an agent\nlook at the tests",
  );
  const hidden = call("Run: a\u202Eb\u200B", { details: "$ a\u202Eb\u200B" });
  assert.equal(tooltip(hidden, "call"), "Run(a[U+202E]b[U+200B])\n$ a[U+202E]b[U+200B]");
  assert.equal(
    tooltip(f, "call", "/a/\u202Ec.swift"),
    "/a/[U+202E]c.swift\nls -la /srv/example/project && cat a.txt",
  );
  const preview = { title: "Update(a.txt)", summary: "Added 2 lines", body: "+a\n+b" };
  assert.equal(tooltip(call("Edit", { preview }), "call"), "Update(a.txt)\nAdded 2 lines");
});

test("a head's title marks its verb as prose and its subject as code", () => {
  const hidden = call("Print a\u202Eb to the log");
  assert.deepEqual(shownTitle(hidden, "call", undefined), { verb: "Print a[U+202E]b to the log" });
  assert.equal(tooltip(hidden, "call"), "Print a[U+202E]b to the log");
  const prose = call("Print \u2764\uFE0F to the log");
  assert.equal(shownTitle(prose, "call", undefined).verb, "Print \u2764\uFE0F to the log");
  const run = call("Run \u2764\uFE0F: echo a\uFE0F\u202Eb", { details: "$ echo a\uFE0F\u202Eb" });
  assert.deepEqual(shownTitle(run, "call", undefined), {
    verb: "Run \u2764\uFE0F",
    subject: "echo a[U+FE0F][U+202E]b",
  });
  assert.equal(
    tooltip(run, "call"),
    "Run \u2764\uFE0F(echo a[U+FE0F][U+202E]b)\n$ echo a[U+FE0F][U+202E]b",
  );
});

test("a head's title writes the call's path from the bound folder, and an agent's row has the app's words", () => {
  const path = "/srv/example/project/a.txt";
  const f = call(`Read: ${path}`, { path });
  assert.equal(shownTitle(f, "call", "/srv/example/project").subject, "a.txt");
  assert.equal(tooltip(f, "call"), `Read(${path})`, "the tooltip keeps the whole path");
  assert.deepEqual(shownTitle(of({ agent: "x" }), "agent-asked", undefined), {
    verb: "Asked an agent",
  });
});

const subject = (title: string, fields: Record<string, unknown> = {}) =>
  shownTitle(call(title, fields), "call", undefined).subject;

test("a subject is code only when it is the call's path or its command", () => {
  const query = "WebSearch: best \u2764\uFE0F emoji \u202Ex";
  assert.equal(subject(query), "best \u2764\uFE0F emoji [U+202E]x");
  assert.equal(subject("WebSearch: best \u2764\uFE0F emoji"), "best \u2764\uFE0F emoji");
  const path = "/srv/example/a\uFE0F\u202Eb.txt";
  assert.equal(subject(`Read: ${path}`, { path }), "/srv/example/a[U+FE0F][U+202E]b.txt");
  assert.equal(
    subject(`Read: ${path.slice(0, -6)}…`, { path }),
    "/srv/example/a[U+FE0F][U+202E]b.txt",
  );
  const command = "Bash: ls \uFE0F\u202Egp.txt";
  assert.equal(
    subject(command, { details: "$ ls \uFE0F\u202Egp.txt" }),
    "ls [U+FE0F][U+202E]gp.txt",
  );
  assert.equal(
    subject(command, { details: "$ ls \uFE0F\u202Egp.txt and more" }),
    "ls [U+FE0F][U+202E]gp.txt",
  );
  assert.equal(subject("Bash: ls \uFE0F", { details: "$ other" }), "ls \uFE0F");
});

test("a subject cut inside a Character is still the command or the path", () => {
  const x = "x".repeat(58);
  const cut = subject(`Bash: rm -rf ./a\u200B/b ${x}\u0D4E…`, {
    details: `$ rm -rf ./a\u200B/b ${x}\u0D4Eyyyyyyyyyy`,
    status: "pending",
  });
  assert.ok(cut?.includes("[U+200B]"));
  let path = "/srv/a\u200B/";
  while ([...path].length < 72) path += "x";
  path += "a\uFE0Ftail.txt";
  const title = `${[...`Read: ${path}`].slice(0, 79).join("")}…`;
  assert.ok(subject(title, { path, status: "pending" })?.includes("[U+200B]"));
});

test("a head's details are marked by what they are", () => {
  const bash = call("Bash: ls", { details: "$ ls \u202Egp.txt" });
  assert.equal(headWords(bash, "call"), "$ ls [U+202E]gp.txt");
  assert.equal(tooltip(bash, "call"), "Bash(ls)\n$ ls [U+202E]gp.txt");
  assert.equal(
    headWords(call("Bash: echo", { details: "$ echo \u2764\uFE0F" }), "call"),
    "$ echo \u2764[U+FE0F]",
  );
  assert.equal(
    headWords(call("Fetch", { details: "Reading \u2764\uFE0F pages \u202E" }), "call"),
    "Reading \u2764\uFE0F pages [U+202E]",
  );
  const asked = of({
    agent: "look \u2764\uFE0F at \u202Ex",
    details: "Bash: ls \u2764\uFE0F\u202E\nRead: a.txt",
  });
  assert.equal(headWords(asked, "agent-asked"), "look \u2764\uFE0F at [U+202E]x");
  assert.equal(agentDetails(asked, "agent-asked"), "Bash: ls \u2764\uFE0F[U+202E]\nRead: a.txt");
  const said = call("Message from @x\u2764\uFE0F\u202E", {
    agent: "x",
    agentType: "x",
    message: true,
    output: "y",
  });
  assert.equal(
    shownTitle(said, "agent-replied", undefined).verb,
    "Message from @x\u2764\uFE0F[U+202E]",
  );
  const preview = {
    title: "Write(a.txt)",
    summary: "Wrote 2 lines to /srv/a\uFE0F\u202Eb.txt",
    body: "x",
  };
  assert.equal(
    headWords(call("Write", { preview }), "call"),
    "Wrote 2 lines to /srv/a[U+FE0F][U+202E]b.txt",
  );
});

test("a long output is cut at a line's end with the count of the rest", () => {
  const output = Array.from({ length: 50 }, (_, i) => `e${i + 1}`).join("\n");
  const cut = bounded(output);
  assert.equal(cut.split("\n").length, OUTPUT_LINES + 1);
  assert.ok(cut.endsWith("… +10 lines"));
  assert.equal(bounded("short"), "short");
  assert.equal(bounded(""), "");
  assert.equal(bounded("x".repeat(100_000)), `${"x".repeat(4000)}…`);
  assert.equal(bounded("x".repeat(4000)), "x".repeat(4000), "the limit is whole");
  assert.equal(bounded("x".repeat(4001)), `${"x".repeat(4000)}…`);
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  assert.equal(bounded(family.repeat(4001)), `${family.repeat(4000)}…`, "cut between Characters");
});

test("a final line end is no hidden line", () => {
  const forty = Array.from({ length: OUTPUT_LINES }, (_, i) => `e${i + 1}`).join("\n");
  assert.equal(bounded(`${forty}\n`), forty);
  assert.ok(bounded(`${forty}\nmore\n`).endsWith("… +1 lines"));
});

test("a message's words are its whole output, and no other line has any", () => {
  const output = `# Result\n${"line\n".repeat(400)}`;
  assert.equal(messageWords(of({ message: true, output })), output);
  assert.equal(messageWords(of({ agent: "look", message: true, output })), output);
  assert.equal(messageWords(of({ output: "x" })), undefined);
  assert.equal(messageWords(of({ message: true })), undefined);
});

/** A preview's fields, `n` numbered lines, `at` of them saying `needle`. */
const previewOf = (n: number, at: number) => ({
  preview: {
    title: "Write(/work/report.md)",
    summary: "Wrote lines",
    body: Array.from({ length: n }, (_, i) => `${i + 1} ${i === at ? "a needle" : "text"}`).join(
      "\n",
    ),
    language: "",
  },
  path: "/work/report.md",
});

test("a search's words open a step only where it hides them: a title's alone leave it closed", () => {
  const hides = (fields: Record<string, unknown>, words: string) => stepHides(of(fields), words);
  assert.equal(hides(previewOf(9, 7), "report.md"), false, "in the title alone");
  assert.equal(hides(previewOf(9, 7), "NEEDLE"), true);
  assert.equal(
    hides(previewOf(2, 0), "needle"),
    true,
    "a short preview is hidden while closed too",
  );
  assert.equal(hides(previewOf(9, 7), "8"), false, "a line's number is no word of it");
  const diff = { title: "Update(a)", summary: "", body: "+  1 the needle", language: "diff" };
  assert.equal(hides({ preview: diff }, "needle"), true);
  assert.equal(hides({ detail: { input: "ls -la" }, kind: "shell" }, "$ ls"), true, "as drawn");
  assert.equal(hides({ detail: { output: "a needle" } }, "needle"), true);
  const message = { message: true, output: "With a **fallback** font." };
  assert.equal(hides(message, "fallback font"), true, "across the Markdown's marks, as drawn");
  assert.equal(hides(message, "**fallback**"), true, "as written, as the search matches it");
  const sent = { detail: { input: "Run **again** please", prose: true } };
  assert.equal(hides(sent, "again please"), true);
  assert.equal(hides(message, "absent"), false);
  assert.equal(hides(message, ""), false);
  assert.equal(hides({ status: "error", output: "a needle" }, "needle"), false, "under the head");
});

test("the cut of an output and of a preview hides what stands past it", () => {
  const ten = Array.from({ length: 10 }, (_, i) => `row ${i + 1}.`).join("\n");
  assert.equal(outputCutHolds(ten, false, "row 4."), false);
  assert.equal(outputCutHolds(ten, false, "row 5."), true);
  // A failed call's closed output is its first line and its last 3.
  assert.equal(outputCutHolds(ten, true, "row 1."), false);
  assert.equal(outputCutHolds(ten, true, "row 5."), true);
  assert.equal(outputCutHolds(ten, true, "row 8."), false);
  assert.equal(outputCutHolds("a\nb", false, "b"), false);
  assert.equal(previewCutHolds(of(previewOf(9, 3)).preview, "needle"), false, "the 4th line");
  assert.equal(previewCutHolds(of(previewOf(9, 4)).preview, "needle"), true, "the 5th");
  assert.equal(previewCutHolds(of(previewOf(9, 4)).preview, "report"), false);
  assert.equal(previewCutHolds(undefined, "needle"), false);
});

test("under a head with no preview stands a failed call's output, until its detail holds it", () => {
  assert.equal(underHead(of({ status: "error", output: "boom" })), "boom");
  const long = Array.from({ length: 41 }, () => "e").join("\n");
  assert.equal(underHead(of({ status: "error", output: long })), bounded(long));
  assert.equal(
    underHead(of({ agent: "x", message: true, status: "error", output: "boom" })),
    "boom",
    "an agent's reply that failed says it while closed",
  );
  assert.equal(underHead(of({ message: true, output: "x" })), undefined, "a message is opened");
  assert.equal(underHead(of({ message: true, status: "error", output: "x" })), undefined);
  assert.equal(underHead(of({ output: "x" })), undefined);
  assert.equal(underHead(of({ status: "error" })), undefined);
  assert.equal(underHead(of({ message: true })), undefined);
  const preview = { title: "t", summary: "", body: "" };
  assert.equal(underHead(of({ status: "error", output: "boom", preview })), undefined);
  // The detail holds the error: no line under the closed head says it twice.
  const failed = { status: "error", output: "boom" };
  assert.equal(underHead(of({ ...failed, detail: { output: "boom\nand more" } })), undefined);
  assert.equal(underHead(of({ ...failed, detail: { input: "ls" } })), "boom", "no output in it");
});

test("a row opens on a detail, a preview with lines, or a message's words", () => {
  const opens = (fields: Record<string, unknown>) => canOpen(of(fields));
  assert.ok(opens({ detail: { input: "ls" } }));
  assert.ok(opens({ detail: { output: "a" } }));
  assert.ok(opens({ preview: { title: "Write(a)", summary: "", body: "1 a" } }));
  assert.ok(opens({ message: true, output: "the words" }), "a message received");
  assert.ok(opens({ agent: "look", message: true, output: "the reply" }), "an agent's reply");
  for (const [fields, why] of [
    [{}, "nothing to show"],
    [{ status: "error", output: "boom" }, "the error stands under the head already"],
    [
      { agent: "look", agentType: "look" },
      "an agent's launch shows its own view, never a step opened in place",
    ],
    [{ message: true }, "a message with no words"],
    [{ preview: { title: "Write(a)", summary: "", body: "" } }, "an empty preview"],
    [{ preview: { title: "Asked", summary: "", body: "x", record: true } }, "a record"],
    [{ path: "/a.txt", kind: "read" }, "a read step: its path opens the file"],
  ] as const)
    assert.equal(opens(fields), false, why);
});

test("a step's output shows its first 4 lines, a failed call's its first line and its last 3", () => {
  const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");
  assert.deepEqual(outputShown(ten, false, false), {
    text: "line 1\nline 2\nline 3\nline 4",
    more: true,
  });
  assert.deepEqual(outputShown(ten, true, false), {
    text: "line 1\nline 8\nline 9\nline 10",
    more: true,
  });
  assert.deepEqual(outputShown(ten, false, true), { text: ten, more: true });
  assert.deepEqual(outputShown(ten, true, true), { text: ten, more: true });
  const four = "a\nb\nc\nd";
  for (const failed of [false, true])
    assert.deepEqual(outputShown(four, failed, false), { text: four, more: false });
  // A final line end opens no line, so it pushes nothing out of the 4 or the last 3.
  assert.deepEqual(outputShown(`${four}\n\n`, false, false), { text: four, more: false });
  assert.deepEqual(outputShown(`${ten}\n`, true, false), {
    text: "line 1\nline 8\nline 9\nline 10",
    more: true,
  });
  assert.deepEqual(outputShown("\n\n", false, false), { text: "", more: false });
  assert.deepEqual(outputShown("a\u200Bb", false, false), { text: "a[U+200B]b", more: false });
});

test("a line's state is its time alone, and a word where the time does not say it", () => {
  const line = workLine("Bash", { status: "in_progress", startedAt: 1000 });
  assert.deepEqual(lineStateWords(line, { is: "running", since: 1000 }, 66_000), {
    time: "1m 05s",
  });
  assert.deepEqual(lineStateWords(line, { is: "running", since: 0 }, 5000), { time: "5s" });
  assert.equal(lineStateWords(line, { is: "running" }, 66_000), undefined);
  assert.deepEqual(lineStateWords(line, { is: "waiting" }, 0), {
    word: { text: "Waiting for you", tone: "waiting" },
  });
  assert.deepEqual(lineStateWords(line, { is: "interrupted" }, 0), {
    word: { text: "Interrupted", tone: "muted" },
  });
  assert.equal(lineStateWords(line, { is: "written" }, 0), undefined);
  const s = new Session();
  s.line("Bash");
  assert.deepEqual(lineState(s.thread, s.firstLine), { is: "written" });
  const written = (status: string, seconds: number | undefined) =>
    lineStateWords(closedTask(status, seconds), { is: "written" }, 0);
  const failed = { text: "failed", tone: "failed" };
  assert.deepEqual(written("complete", 300), { time: "5m 00s" });
  assert.deepEqual(written("error", 12), { time: "12s", word: failed });
  assert.equal(written("complete", undefined), undefined);
  assert.deepEqual(written("error", undefined), { word: failed });
});

// MARK: a preview's body

const bodyOf = (body: string) => {
  const preview = call("Edit", { preview: { title: "t", summary: "", body } }).preview;
  assert.ok(preview);
  return preview;
};
const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");

test("a preview of up to 4 lines is drawn whole, with no footer", () => {
  assert.deepEqual(bodyRow(bodyOf(numbered(4)), 0, false), {
    text: numbered(4),
    first: true,
    last: true,
  });
  assert.equal(bodyRow(bodyOf(`${numbered(4)}\n`), 0, false)?.footer, undefined);
});

test("a longer preview shows its first 4 lines and Show all, every row open", () => {
  const preview = bodyOf(numbered(450));
  assert.deepEqual(bodyRow(preview, 0, false), {
    text: numbered(4),
    first: true,
    last: true,
    footer: "Show all 450 lines",
  });
  assert.equal(bodyRow(preview, 1, false), undefined, "a closed body draws no later row");
  assert.equal(rowsDrawn(preview, false), 1);
  assert.equal(rowsDrawn(preview, true), 3);
  const open = [0, 1, 2].map((index) => bodyRow(preview, index, true));
  assert.deepEqual(
    open.map((row) => [row?.first, row?.last, row?.footer]),
    [
      [true, false, undefined],
      [false, false, undefined],
      [false, true, "Show less"],
    ],
  );
  assert.equal(open.map((row) => row?.text).join("\n"), numbered(450));
  assert.equal(bodyRow(preview, 3, true), undefined);
  assert.equal(bodyRow(preview, -1, true), undefined);
  assert.equal(bodyRow(bodyOf(""), 0, true), undefined);
});

test("a preview the bot cut says how many of the file's lines it holds", () => {
  const cut = (held: number, more: string) => bodyOf(`${numbered(held)}\n${more}`);
  assert.equal(bodyRow(cut(10, "\u2026 +4 lines"), 0, false)?.footer, "Show 10 of 14 lines");
  assert.equal(bodyRow(cut(200, "\u2026 +1 line"), 0, false)?.footer, "Show 200 of 201 lines");
  assert.equal(
    bodyRow(cut(200, "\u2026 +12000 lines\n"), 0, false)?.footer,
    "Show 200 of 12200 lines",
  );
  assert.equal(bodyRow(cut(200, "\u2026 +4 lines"), 1, true)?.footer, "Show less");
  // The count of the rest is no line of the file, so 4 held lines are whole, and the count is drawn with them.
  assert.deepEqual(bodyRow(cut(4, "\u2026 +9 lines"), 0, false), {
    text: `${numbered(4)}\n\u2026 +9 lines`,
    first: true,
    last: true,
  });
  assert.equal(bodyRow(cut(5, "\u2026 +9 lines"), 0, false)?.text, numbered(4));
  // Words that only look like a count stay a line of the body.
  assert.equal(bodyRow(cut(10, "\u2026 +4 lines more"), 0, false)?.footer, "Show all 11 lines");
});

test("a body's row writes its invisible code points as their numbers", () => {
  assert.equal(
    bodyRow(bodyOf("+🟩 1 a\u200Bb\u202E\r"), 0, false)?.text,
    "+🟩 1 a[U+200B]b[U+202E]\r",
  );
});

const write = (summary: string, title = "Write(src/a.ts)") =>
  call("Write", {
    path: "/srv/p/src/a.ts",
    preview: { title, summary, body: "1 a", language: "" },
  });

test("a preview's title is drawn as its verb and its path, the path as code (G)", () => {
  assert.deepEqual(shownTitle(write("Wrote 1 line to src/a.ts"), "call", "/srv/p"), {
    verb: "Write",
    subject: "src/a.ts",
  });
  const hidden = write("Added 1 line", "Update(a\u202Eb.txt)");
  assert.deepEqual(shownTitle(hidden, "call", undefined), {
    verb: "Update",
    subject: "a[U+202E]b.txt",
  });
  assert.equal(tooltip(hidden, "call"), "Update(a[U+202E]b.txt)\nAdded 1 line");
});

test("the Write summary drops its path when the title already shows it (F)", () => {
  const f = write("Wrote 12 lines to src/a.ts");
  assert.equal(headWords(f, "call"), "Wrote 12 lines");
  assert.equal(tooltip(f, "call"), "Write(src/a.ts)\nWrote 12 lines");
  assert.equal(headWords(write("Wrote 1 line to src/a.ts"), "call"), "Wrote 1 line");
});

test("a summary stays whole when it names another path, none, or is all of the suffix", () => {
  assert.equal(headWords(write("Wrote 2 lines to src/b.ts"), "call"), "Wrote 2 lines to src/b.ts");
  assert.equal(
    headWords(write("Wrote 2 lines to ssrc/a.ts"), "call"),
    "Wrote 2 lines to ssrc/a.ts",
  );
  assert.equal(
    headWords(write("Added 1 line, removed 1 line"), "call"),
    "Added 1 line, removed 1 line",
  );
  assert.equal(headWords(write(" to src/a.ts"), "call"), " to src/a.ts", "nothing would be left");
  assert.equal(
    headWords(write("Wrote 2 lines to src/a.ts", "Write"), "call"),
    "Wrote 2 lines to src/a.ts",
    "a title with no path shows none",
  );
});

test("the path of a summary is written as code: hidden characters are numbered", () => {
  const f = write("Wrote 2 lines\u202E to src/a.ts");
  assert.equal(headWords(f, "call"), "Wrote 2 lines[U+202E]");
});

test("only a created file's body numbers its lines", () => {
  const preview = (more: Record<string, unknown>) => {
    const { preview } = call("Write", {
      preview: { title: "Write(a.txt)", summary: "", body: "1 a", language: "", ...more },
    });
    assert.ok(preview);
    return preview;
  };
  assert.equal(numbersLines(preview({})), true);
  assert.equal(numbersLines(preview({ language: "diff" })), false, "a diff has its own numbers");
  assert.equal(numbersLines(preview({ plain: true })), false, "plain words are no file");
  assert.equal(numbersLines(preview({ plain: true, record: true })), false);
  assert.equal(
    numbersLines(preview({ body: " 1 a\n 2 b\n10 c" })),
    false,
    "the numbers run 1, 2, 3",
  );
  assert.equal(
    numbersLines(preview({ body: " 1 a\n 2 b\n 3 c" })),
    true,
    "the core's padded numbers",
  );
  assert.equal(
    numbersLines(preview({ body: "1 a\n2 b\n… +3 lines" })),
    true,
    "the count of the lines not shown ends it",
  );
  assert.equal(numbersLines(preview({ body: "… +3 lines" })), false, "a count alone is no file");
  assert.equal(
    numbersLines(preview({ body: "404 not found" })),
    false,
    "a leading number that is no line's stays words",
  );
  assert.equal(
    numbersLines(preview({ body: "1 results\n2024 rows" })),
    false,
    "every line carries its own number",
  );
  assert.equal(numbersLines(preview({ body: "" })), false, "an empty body numbers none");
});

test("a failed hook is a row of its words, with what it said behind a click", () => {
  const f = call("Bash(npm test)", {
    hookFailures: [
      {
        title: "PreToolUse:Bash hook failed",
        line: "TypeError: boom",
        text: "Traceback\nTypeError: boom",
        count: 1,
      },
      { title: "PostToolUse:Edit hook failed", line: "bad", text: "bad", count: 23 },
    ],
  });
  assert.deepEqual(hookRows(f), [
    {
      words: "PreToolUse:Bash hook failed: TypeError: boom",
      reply: {
        title: "PreToolUse:Bash hook failed",
        output: "```\nTraceback\nTypeError: boom\n```",
      },
    },
    {
      words: "PostToolUse:Edit hook failed \u00d723: bad",
      reply: { title: "PostToolUse:Edit hook failed", output: "```\nbad\n```" },
    },
  ]);
  assert.deepEqual(hookRows(call("Bash(ls)")), []);
});

test("a hook's window text is fenced longer than any backticks it holds, and its marks are written out", () => {
  const f = call("Bash(ls)", {
    hookFailures: [
      { title: "Pre\u202E hook failed", line: "a\u202Eb", text: "x ``` y\n`````", count: 1 },
    ],
  });
  const [row] = hookRows(f);
  assert.equal(row?.words, "Pre[U+202E] hook failed: a[U+202E]b");
  assert.equal(row?.reply?.title, "Pre[U+202E] hook failed");
  // The window shows the text verbatim: no mark is rewritten in it.
  assert.equal(row?.reply?.output, "``````\nx ``` y\n`````\n``````");
});

test("a row that counts the failures left out is words alone, nothing to open", () => {
  const f = call("Bash(ls)", {
    hookFailures: [{ title: "+3 more hook failures", line: "", text: "", count: 3 }],
  });
  assert.deepEqual(hookRows(f), [{ words: "+3 more hook failures" }]);
});

test("a hook failure on a failed call keeps the call's own output under it", () => {
  const f = call("Bash(ls)", {
    status: "error",
    output: "boom",
    hookFailures: [{ title: "t hook failed", line: "l", text: "l", count: 1 }],
  });
  assert.equal(underHead(f), "boom");
});

test("a step of the daemon's own is drawn whole, with no words of an end", () => {
  const notice = { task: true, step: true, fold: ["Finished {n} agent", "Finished {n} agents"] };
  const title = 'Agent "Review: the diff" finished \u00b7 1m';
  const step = workLine(title, notice);
  assert.deepEqual(shownTitle(step.fields, lineForm(step.fields), undefined), { verb: title });
  assert.equal(endWords(step), undefined);
  assert.equal(
    endWords(workLine('Agent "x" failed', { ...notice, status: "error", output: "boom" })),
    undefined,
  );
});

// As the bot writes them (test/golden/reply/monitor-ended-in-turn.json and skill-fork.json): a task
// with words to fold by, no agent, no start, no command, no file and no `step`.
test("a finished Monitor and a forked skill are calls, drawn with their subject; the Monitor, of no kind, says how it ended", () => {
  const monitor = {
    task: true,
    fold: ["Called {n} tool", "Called {n} tools"],
    output: 'Monitor "tick watch" stream ended',
  };
  const skill = {
    task: true,
    kind: "skill",
    fold: ["Used {n} skill", "Used {n} skills"],
    calls: 2,
    output: 'Skill "list-files" completed (forked execution).',
  };
  const drawn = (title: string, fields: Record<string, unknown>) => {
    const line = workLine(title, fields);
    const shownAs = shownTitle(line.fields, lineForm(line.fields), undefined);
    return [shownAs.verb, shownAs.subject, endWords(line)];
  };
  assert.deepEqual(drawn("Monitor: tick watch", monitor), [
    "Monitor",
    "tick watch",
    { failed: false },
  ]);
  assert.deepEqual(drawn("Monitor: tick watch", { ...monitor, status: "error" }), [
    "Monitor",
    "tick watch",
    { failed: true },
  ]);
  assert.deepEqual(drawn("Skill: list-files", skill), ["Skill", "list-files", undefined]);
});

test("an output line's end spaces are not drawn, so that they never count as a line cut short", () => {
  assert.deepEqual(outputShown("name   \nvalue\t \n   ", false, false), {
    text: "name\nvalue",
    more: false,
  });
});

test("a step's parts are in the order they are drawn, a closed one's those under its head", () => {
  const kinds = (open: boolean, fields: ReturnType<typeof of>) =>
    stepParts(fields, open).map((part) => part.is);
  const hooks = { hookFailures: [{ title: "t hook failed", line: "l", text: "l", count: 1 }] };
  const failed = call("Bash(ls)", { status: "error", output: "boom", ...hooks });
  assert.deepEqual(kinds(false, failed), ["hook", "error"]);
  const whole = call("Bash(ls)", {
    detail: { input: "ls", output: "a" },
    preview: { title: "Update(a)", summary: "", body: "+ b", language: "diff" },
    ...hooks,
  });
  assert.deepEqual(kinds(false, whole), ["hook"]);
  assert.deepEqual(kinds(true, whole), ["hook", "input", "output", "preview"]);
  // An opened message says its failure in its own words.
  const message = call("A note", { message: true, status: "error", output: "words" });
  assert.deepEqual(kinds(false, message), []);
  assert.deepEqual(kinds(true, message), ["words"]);
  const agent = of({ agent: "look", agentType: "Explore", details: "Read(a)" });
  assert.deepEqual(kinds(false, agent), ["agent"]);
});
