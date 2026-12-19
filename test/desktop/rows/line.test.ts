/**
 * A call's line by its fields (turn work design 2.6, 2.7 and 2.9): its form, its title and words as marked, its mark and end words, its
 * output and its preview's body. The model's cases and the markup's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { elapsed } from "../../../desktop/pages/shared/reading/naming.ts";
import { lineState, type WorkLine } from "../../../desktop/pages/shared/reading/thread.ts";
import {
  agentDetails,
  bodyRow,
  bounded,
  callCount,
  callsWords,
  endWords,
  formWords,
  headWords,
  hookRows,
  isStop,
  lineForm,
  lineMark,
  lineStateWords,
  numbersLines,
  OUTPUT_LINES,
  replyContent,
  shownTitle,
  tooltip,
  underHead,
} from "../../../desktop/pages/shared/rows/line.ts";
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

test("a background command's closed line says done or failed with the time it took", () => {
  assert.deepEqual(endWords(closedTask("complete", 300)), {
    text: "✓ Done · 5m 00s",
    failed: false,
  });
  assert.deepEqual(endWords(closedTask("error", 12)), { text: "× Failed · 12s", failed: true });
  assert.equal(endWords(closedTask("complete", 3725))?.text, "✓ Done · 1h 02m");
  assert.equal(endWords(closedTask("complete", undefined))?.text, "✓ Done");
  assert.equal(endWords(closedTask("error", undefined))?.text, "× Failed");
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
  assert.equal(
    endWords(closedTask("error", 300, { output: "Background command failed with exit code 1" }))
      ?.text,
    "× Failed · 5m 00s",
  );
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

test("a reply's content is the whole output and its title, for a card of words alone", () => {
  const output = `# Result\n${"line\n".repeat(400)}`;
  const reply = call("Message from @look", {
    agent: "look",
    agentType: "look",
    message: true,
    output,
  });
  assert.deepEqual(replyContent(reply), { title: "Message from @look", output });
  // An older bot's reply line names no type: its window keeps the words the app wrote for it.
  const older = call("Message from look", { agent: "look", message: true, output });
  assert.deepEqual(replyContent(older), { title: "Agent replied", output });
  assert.deepEqual(shownTitle(older, "agent-replied", undefined), { verb: "Agent replied" });
  assert.equal(replyContent(of({ message: true, output: "x" }))?.title, "Agent(look)");
  assert.equal(replyContent(of({ output: "x" })), undefined);
  assert.equal(replyContent(of({ agent: "look", message: true })), undefined);
  const stacked = call(`${STACKED} \u202E`, { message: true, output: "x" });
  assert.equal(replyContent(stacked)?.title, `${WRITTEN} [U+202E]`);
});

test("under a head with no preview stands a message's Show, or a failed call's output", () => {
  assert.deepEqual(underHead(of({ message: true, output: "x" })), {
    is: "show",
    reply: { title: "Agent(look)", output: "x" },
  });
  assert.deepEqual(underHead(of({ status: "error", output: "boom" })), {
    is: "output",
    text: "boom",
  });
  const long = Array.from({ length: 41 }, () => "e").join("\n");
  assert.deepEqual(underHead(of({ status: "error", output: long })), {
    is: "output",
    text: bounded(long),
  });
  assert.deepEqual(
    underHead(of({ agent: "x", message: true, status: "error", output: "boom" })),
    { is: "output", text: "boom" },
    "an agent's reply is opened by its head",
  );
  assert.equal(underHead(of({ output: "x" })), undefined);
  assert.equal(underHead(of({ status: "error" })), undefined);
  assert.equal(underHead(of({ message: true })), undefined);
  const preview = { title: "t", summary: "", body: "" };
  assert.equal(underHead(of({ status: "error", output: "boom", preview })), undefined);
});

test("a line's state is said in the app's words", () => {
  const line = workLine("Bash", { status: "in_progress", startedAt: 1000 });
  assert.deepEqual(lineStateWords(line, { is: "running", since: 1000 }, 66_000), {
    text: "Running · 1m 05s",
    tone: "agent",
  });
  assert.deepEqual(lineStateWords(line, { is: "running" }, 66_000), {
    text: "Running",
    tone: "agent",
  });
  assert.deepEqual(lineStateWords(line, { is: "waiting" }, 0), {
    text: "Waiting for you",
    tone: "agent",
  });
  assert.deepEqual(lineStateWords(line, { is: "interrupted" }, 0), {
    text: "Interrupted",
    tone: "muted",
  });
  assert.equal(lineStateWords(line, { is: "written" }, 0), undefined);
  const done = closedTask("complete", 300);
  const failed = closedTask("error", 12);
  const s = new Session();
  s.line("Bash");
  assert.deepEqual(lineState(s.thread, s.firstLine), { is: "written" });
  assert.deepEqual(lineStateWords(done, { is: "written" }, 0), {
    text: "✓ Done · 5m 00s",
    tone: "ok",
  });
  assert.deepEqual(lineStateWords(failed, { is: "written" }, 0), {
    text: "× Failed · 12s",
    tone: "failed",
  });
});

// MARK: a preview's body

const bodyOf = (body: string) => {
  const preview = call("Edit", { preview: { title: "t", summary: "", body } }).preview;
  assert.ok(preview);
  return preview;
};
const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");

test("a body of up to 30 lines is one row drawn whole, with no footer", () => {
  assert.deepEqual(bodyRow(bodyOf(numbered(30)), 0, false), {
    text: numbered(30),
    first: true,
    last: true,
  });
  assert.equal(bodyRow(bodyOf(`${numbered(30)}\n`), 0, false)?.footer, undefined);
});

test("a long body shows its first 24 lines and its footer closed, every row open", () => {
  const preview = bodyOf(numbered(450));
  assert.deepEqual(bodyRow(preview, 0, false), {
    text: numbered(24),
    first: true,
    last: true,
    footer: "Show all 450 lines",
  });
  assert.equal(bodyRow(preview, 1, false), undefined, "a closed body draws no later row");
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
  assert.deepEqual(underHead(f), { is: "output", text: "boom" });
});
