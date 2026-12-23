import assert from "node:assert/strict";
import { test } from "node:test";
import { Translator } from "../../src/agent/claude/translate.ts";
import type {
  AgentRecord,
  QuestionRequest,
  RecordEntry,
  SessionEvent,
} from "../../src/agent/seam.ts";

// The shapes below are those measured on Claude Code 2.1.304 with SDK 0.3.304 (2026-10-21,
// `actions/scripts/2026-10-21-measure-420-*.ts`); the content is synthetic.
const scenes = () => import("../../probe/scenes.ts");

const INIT = { type: "system", subtype: "init", apiKeySource: "none", permissionMode: "default" };
const LOGGED_OUT = {
  type: "assistant",
  error: "authentication_failed",
  message: { model: "<synthetic>", content: [{ type: "text", text: "Not logged in" }] },
  parent_tool_use_id: null,
  is_api_error_message: true,
};
const ERROR_RESULT = {
  type: "result",
  subtype: "success",
  is_error: true,
  result: "Not logged in",
  terminal_reason: "api_error",
  num_turns: 1,
  modelUsage: {},
};

test("the mode of a settings file is judged against a session that names none", async () => {
  const { judgeSettingsMode } = await scenes();
  assert.deepEqual(judgeSettingsMode("default", "acceptEdits"), {
    caused: true,
    holds: true,
    detail: "",
    seen: {},
  });
  const other = judgeSettingsMode("default", "default");
  assert.equal(other.caused, true);
  assert.equal(other.holds, false);
  assert.match(other.detail, /default/);
  // The control reports another mode: the mode did not come from the file alone.
  assert.equal(judgeSettingsMode("plan", "acceptEdits").caused, false);
  assert.equal(judgeSettingsMode(undefined, undefined).caused, false);
});

test("a logged-out turn is read as an authentication failure by the back end", async () => {
  const { judgeLoggedOut } = await scenes();
  const seen = judgeLoggedOut([INIT, LOGGED_OUT, ERROR_RESULT]);
  assert.equal(seen.caused, true);
  assert.equal(seen.holds, true);
  // The error record without its category: the daemon would not show the login instructions.
  const { error: _error, ...plain } = LOGGED_OUT;
  const lost = judgeLoggedOut([INIT, plain, ERROR_RESULT]);
  assert.equal(lost.caused, true);
  assert.equal(lost.holds, false);
  // Another category does not read as a failed login.
  const other = judgeLoggedOut([INIT, { ...LOGGED_OUT, error: "model_not_found" }, ERROR_RESULT]);
  assert.equal(other.holds, false);
  assert.match(other.detail, /model_not_found/);
  // A turn that did not fail: a login reached the session, nothing was learned.
  const fine = judgeLoggedOut([INIT, { type: "result", subtype: "success", is_error: false }]);
  assert.equal(fine.caused, false);
  assert.equal(judgeLoggedOut([]).caused, false);
});

const REFUSED: SessionEvent[] = [
  {
    type: "agent_error",
    kind: "other",
    category: "model_not_found",
    text: "There is an issue with the selected model",
    parentCallId: null,
  },
  {
    type: "turn_ended",
    sessionId: "s",
    startedBy: "owner",
    finalText: "",
    ending: "error",
    steps: 1,
    tokens: {},
  } as SessionEvent,
];

test("an API error is judged on the agent error and the turn's ending", async () => {
  const { judgeApiError } = await scenes();
  const seen = judgeApiError(REFUSED);
  assert.deepEqual(seen, {
    caused: true,
    holds: true,
    detail: "",
    seen: { category: "model_not_found" },
  });
  // An error result with no text of its own to show: the daemon has nothing to give the owner.
  const empty = judgeApiError([
    { ...(REFUSED[0] as object), text: "" } as SessionEvent,
    REFUSED[1] as SessionEvent,
  ]);
  assert.equal(empty.caused, true);
  assert.equal(empty.holds, false);
  // The turn ended well: the API took the model, nothing was learned.
  const fine = judgeApiError([{ ...(REFUSED[1] as object), ending: "done" } as SessionEvent]);
  assert.equal(fine.caused, false);
});

const ASKED: QuestionRequest = {
  type: "question",
  callId: "toolu_1",
  toolName: "AskUserQuestion",
  title: null,
  questions: [
    {
      header: "Colour",
      text: "Which colour?",
      multiSelect: false,
      options: [
        { label: "Teal", description: "", preview: null },
        { label: "Amber", description: "", preview: null },
      ],
    },
  ],
};

function answered(output: string | null, isError = false): SessionEvent[] {
  return [
    {
      type: "call_ended",
      callId: "toolu_1",
      isError,
      output,
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ];
}

test("a question is judged on its options and on the answer the call returns", async () => {
  const { judgeQuestion } = await scenes();
  const sentence =
    'Your questions have been answered: "Which colour?"="Teal". You can now continue.';
  assert.equal(judgeQuestion([ASKED], answered(sentence)).holds, true);
  // The answer given is not in the result: updatedInput did not reach the call.
  const lost = judgeQuestion([ASKED], answered("Your questions have been answered."));
  assert.equal(lost.caused, true);
  assert.equal(lost.holds, false);
  assert.equal(judgeQuestion([ASKED], answered(sentence, true)).holds, false);
  // One option only: the form would not offer a choice.
  const [only] = ASKED.questions;
  const single = {
    ...ASKED,
    questions: [{ ...only, options: only?.options.slice(0, 1) }],
  } as QuestionRequest;
  assert.equal(judgeQuestion([single], answered(sentence)).holds, false);
  // Claude never asked, or the call never ended: nothing was learned.
  assert.equal(judgeQuestion([], []).caused, false);
  assert.equal(judgeQuestion([ASKED], []).caused, false);
});

function sent(to: string, output: string): SessionEvent[] {
  return [
    {
      type: "task_started",
      taskId: "a886070fe4225f0c4",
      kind: "subagent",
      taskType: "local_agent",
      description: "d",
      callId: "toolu_0",
      agentType: null,
      effort: null,
      background: true,
      parentTaskId: null,
    },
    {
      type: "task_ended",
      taskId: "a886070fe4225f0c4",
      status: "completed",
      summary: "READY",
      durationMs: 900,
      calls: null,
      callId: "toolu_0",
      report: null,
      reportSent: false,
      foldNamed: true,
    },
    {
      type: "call_started",
      callId: "toolu_2",
      toolName: "SendMessage",
      input: { to, message: "again", type: "message" },
      parentCallId: null,
    },
    {
      type: "call_ended",
      callId: "toolu_2",
      isError: false,
      output,
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ];
}

test("a message to an ended subagent is judged on the line its result carries", async () => {
  const { judgeResumed } = await scenes();
  const result =
    '{"success":true,"message":"Resuming agent a886070","resumedAgentId":"a886070fe4225f0c4"}';
  assert.equal(judgeResumed(sent("a886070fe4225f0c4", result)).holds, true);
  // The result no longer says the agent resumes.
  const quiet = judgeResumed(sent("a886070fe4225f0c4", '{"success":true}'));
  assert.equal(quiet.caused, true);
  assert.equal(quiet.holds, false);
  // The message went to an agent that was never seen ending: no ended subagent was messaged.
  assert.equal(judgeResumed(sent("someone-else", result)).caused, false);
  assert.equal(judgeResumed([]).caused, false);
});

test("a guard flipped makes the judge answer otherwise", async () => {
  const { judgeApiError, judgeLoggedOut, judgeQuestion, judgeResumed } = await scenes();
  // judgeApiError: an agent error beside a turn that did not end in error does not hold ...
  const ended = (ending: string) =>
    ({
      type: "turn_ended",
      sessionId: "s",
      startedBy: "owner",
      finalText: "",
      ending,
      steps: 1,
      tokens: {},
    }) as SessionEvent;
  const failure = REFUSED[0] as SessionEvent;
  const soft = judgeApiError([failure, ended("done")]);
  assert.equal(soft.caused, true);
  assert.equal(soft.holds, false);
  // ... and an error ending with no agent error to show does not hold either.
  const bare = judgeApiError([ended("error")]);
  assert.equal(bare.caused, true);
  assert.equal(bare.holds, false);
  // Nothing refused: not caused.
  assert.equal(judgeApiError([ended("done")]).caused, false);

  // judgeResumed: a subagent that ended after the message was sent is not an ended subagent.
  const result = '{"success":true,"message":"Resuming agent a886070"}';
  const [started, over, call, back] = sent("a886070fe4225f0c4", result) as SessionEvent[];
  assert.equal(judgeResumed([started, call, back, over] as SessionEvent[]).caused, false);
  // The agent ends again after it resumed: its first end is the one that precedes the message.
  const again = { ...(over as object) } as SessionEvent;
  assert.equal(judgeResumed([started, over, call, back, again] as SessionEvent[]).holds, true);
  // A call that failed does not hold, whatever it says.
  const failed = { ...(back as object), isError: true } as SessionEvent;
  const errored = judgeResumed([started, over, call, failed] as SessionEvent[]);
  assert.equal(errored.caused, true);
  assert.equal(errored.holds, false);

  // judgeQuestion: an empty first label never counts as an answer given, even when quoted.
  const [only] = ASKED.questions;
  const blank = {
    ...ASKED,
    questions: [
      {
        ...only,
        options: [{ label: "", description: "", preview: null }, ...(only?.options ?? [])],
      },
    ],
  } as QuestionRequest;
  // The same with the empty label last: every option needs one.
  const tail = {
    ...ASKED,
    questions: [
      {
        ...only,
        options: [
          ...(only?.options.slice(0, 1) ?? []),
          { label: "", description: "", preview: null },
        ],
      },
    ],
  } as QuestionRequest;
  assert.equal(judgeQuestion([tail], answered('"Which colour?"="Teal"')).holds, false);
  const quoted = 'Your questions have been answered: "Which colour?"="". Go on.';
  assert.equal(judgeQuestion([blank], answered(quoted)).holds, false);
  // The answer must be the pair as the tool words it, not any mention of the label.
  const loose = judgeQuestion([ASKED], answered('You may like Teal or Amber, said "Teal".'));
  assert.equal(loose.caused, true);
  assert.equal(loose.holds, false);

  // judgeLoggedOut: an authentication error with no text has nothing to show the owner.
  const silent = { ...LOGGED_OUT, message: { model: "<synthetic>", content: [] } };
  const empty = judgeLoggedOut([INIT, silent, ERROR_RESULT]);
  assert.equal(empty.caused, true);
  assert.equal(empty.holds, false);
});

test("a folder's trust is judged on the notice the untrusted folder draws", async () => {
  const { judgeTrust } = await scenes();
  const notice = [
    "Ignoring 1 permissions.allow entry from .claude/settings.json: this workspace has not been trusted. Run Claude Code interactively here once.\n",
  ];
  assert.deepEqual(judgeTrust([], notice), { caused: true, holds: true, detail: "", seen: {} });
  // The trusted folder draws it too: the record is not honoured.
  const same = judgeTrust(notice, notice);
  assert.equal(same.caused, true);
  assert.equal(same.holds, false);
  // The control: the untrusted folder says nothing, so the notice proves nothing.
  assert.equal(judgeTrust([], []).caused, false);
  assert.equal(judgeTrust(notice, []).caused, false);
});

test("a shell card needs the command line its call's input carries", async () => {
  const { judgeShellCard } = await scenes();
  const call = (input: Record<string, unknown>): SessionEvent => ({
    type: "call_started",
    callId: "toolu_1",
    toolName: "Bash",
    input,
    parentCallId: null,
  });
  const run = call({ command: "echo ok > probe-ran.txt", description: "x" }) as Extract<
    SessionEvent,
    { type: "call_started" }
  >;
  assert.equal(judgeShellCard(true, run, true, "").holds, true);
  const bare = call({ description: "x" }) as typeof run;
  const missing = judgeShellCard(true, bare, true, "");
  assert.equal(missing.caused, true);
  assert.equal(missing.holds, false);
  assert.equal(judgeShellCard(true, run, false, "").holds, false);
  assert.equal(judgeShellCard(false, undefined, false, "none").caused, false);
});

// The records of a background subagent that starts a background command, in the shapes recorded
// on 2026-10-24 (2.1.309; `subagent-handback` for the note and the report apart, the child's
// start as `test/agent/claude/sessions/sessions.test.ts` has it); the content is synthetic.
const NOTE =
  'This agent\'s report was delivered to you as a message from "a1" (its SubagentHandback call). Read it there; it is not repeated here.\n';
const agentStart = {
  type: "system",
  subtype: "task_started",
  task_id: "a1",
  tool_use_id: "toolu_agent",
  description: "Start a sleep",
  subagent_type: "general-purpose",
  is_backgrounded: true,
  task_type: "local_agent",
};
const childStart = {
  type: "system",
  subtype: "task_started",
  task_id: "b1",
  tool_use_id: "toolu_child",
  description: "Sleep 20",
  task_type: "local_bash",
  is_backgrounded: true,
  parent_task_id: "a1",
  owned_by_subagent: true,
};
const notification = (taskId: string, toolUseId: string, over: object) => ({
  type: "system",
  subtype: "task_notification",
  task_id: taskId,
  tool_use_id: toolUseId,
  status: "completed",
  output_file: "/tmp/x.output",
  ...over,
});
const agentNote = (words: string) =>
  notification("a1", "toolu_agent", {
    summary: NOTE,
    handback: "send",
    handback_report: { text: words },
  });
const childEnd = notification("b1", "toolu_child", {
  summary: 'Background command "Sleep 20" completed (exit code 0)',
});

/** The message that carries a subagent's report to its parent, with or without the flag. */
const handBack = (flagged: boolean) => ({
  type: "user",
  message: { role: "user", content: "Another Claude session sent a message: ..." },
  origin: {
    kind: "peer",
    from: "a1",
    senderTaskId: "a1",
    name: "general-purpose",
    body: "[Subagent hand-back] The report follows:\n  slept",
    ...(flagged && { handback: true }),
  },
});

function played(raw: object[]): SessionEvent[] {
  const translator = new Translator();
  return raw.flatMap((record) => translator.translate(record));
}

test("a subagent still running its command at the first notification is waiting, then done", async () => {
  const { handbackFacts, judgeHandback } = await scenes();
  const auto = [
    agentStart,
    childStart,
    agentNote("started"),
    childEnd,
    agentNote("slept"),
    handBack(true),
  ];
  const facts = handbackFacts(played(auto), auto);
  assert.equal(facts.flagged, true);
  assert.deepEqual(facts.notifications, [
    { form: "note", handback: "send", reportText: true, running: 1 },
    { form: "note", handback: "send", reportText: true, running: 0 },
  ]);
  assert.equal(facts.started, 1);
  assert.equal(facts.settled, true);

  const bypass = [
    agentStart,
    childStart,
    notification("a1", "toolu_agent", { summary: "It started and ended." }),
  ];
  const plain = handbackFacts(played(bypass), bypass);
  assert.deepEqual(plain.notifications, [
    { form: "words", handback: null, reportText: false, running: 1 },
  ]);

  assert.equal(plain.lastReport, true);
  assert.equal(plain.sent, false);
  assert.equal(facts.sent, true);

  const done = judgeHandback({ bypass: plain, auto: facts });
  assert.equal(done.caused, true);
  assert.equal(done.holds, true);
  assert.deepEqual(Object.keys(done.seen), ["bypass", "auto"]);
  // The facts hold no summary text and no id.
  assert.ok(!JSON.stringify(done.seen).includes("a1"));
  assert.ok(!JSON.stringify(done.seen).includes("slept"));
});

test("an auto mode hand-back without origin.handback does not hold", async () => {
  const { handbackFacts, judgeHandback } = await scenes();
  const raw = [
    agentStart,
    childStart,
    agentNote("started"),
    childEnd,
    agentNote("slept"),
    handBack(false),
  ];
  const facts = handbackFacts(played(raw), raw);
  assert.equal(facts.flagged, false);
  const judged = judgeHandback({ bypass: facts, auto: facts });
  assert.equal(judged.holds, false);
  assert.match(judged.detail, /origin\.handback/);
});

test("a subagent that started no background task is not a caused hand-back", async () => {
  const { handbackFacts, judgeHandback } = await scenes();
  const none = [agentStart, agentNote("started")];
  const facts = handbackFacts(played(none), none);
  assert.equal(facts.started, 0);
  const judged = judgeHandback({ bypass: facts, auto: facts });
  assert.equal(judged.caused, false);
  assert.match(judged.detail, /started no background task/);
  assert.equal(handbackFacts([], []).notifications.length, 0);
});

test("an auto mode end with no hand-back does not hold", async () => {
  const { handbackFacts, judgeHandback } = await scenes();
  // The summary is the agent's words and no report apart: the back end reads a report, but it
  // is not a sent one.
  const bare = [
    agentStart,
    childStart,
    notification("a1", "toolu_agent", { summary: "It started." }),
    childEnd,
    notification("a1", "toolu_agent", { summary: "It slept." }),
  ];
  const facts = handbackFacts(played(bare), bare);
  const judged = judgeHandback({ bypass: facts, auto: facts });
  assert.equal(judged.caused, true);
  assert.equal(judged.holds, false);
  assert.match(judged.detail, /auto/);
  // A last end with no words at all fails in the mode it happens in.
  const empty = [agentStart, childStart, notification("a1", "toolu_agent", { summary: "" })];
  const emptyFacts = handbackFacts(played(empty), empty);
  const silent = judgeHandback({ bypass: emptyFacts, auto: facts });
  assert.equal(silent.holds, false);
  assert.match(silent.detail, /bypass/);
});

test("a subagent first notified after its own task ended shows no wait: not caused", async () => {
  const { handbackFacts, judgeHandback } = await scenes();
  const late = [
    agentStart,
    childStart,
    childEnd,
    notification("a1", "toolu_agent", { summary: "It started and ended." }),
  ];
  const facts = handbackFacts(played(late), late);
  assert.deepEqual(
    facts.notifications.map((notice) => notice.running),
    [0],
  );
  const judged = judgeHandback({ bypass: facts, auto: facts });
  assert.equal(judged.caused, false);
  assert.match(judged.detail, /had ended at every notification/);
});

// P52 and P53: the events of a Bash call whose PreToolUse hook exited 1 and PostToolUse hook exited 2.
const bashCall = (callId: string, parentCallId: string | null) =>
  ({ type: "call_started", callId, toolName: "Bash", input: {}, parentCallId }) as SessionEvent;
const hookFailed = (callId: string, hook: string, line: string) =>
  ({ type: "hook_failed", hook, callId, line, text: line }) as SessionEvent;
const BOTH = (callId: string) => [
  hookFailed(callId, "PreToolUse:Bash", "pre hook says no"),
  hookFailed(callId, "PostToolUse:Bash", "post hook says no"),
];

test("P52 holds when both hooks of the call are told with their words, and P53 for a subagent's call", async () => {
  const { judgeAgentHookFailures, judgeHookFailures } = await scenes();
  const own = judgeHookFailures([bashCall("c1", null), ...BOTH("c1")]);
  assert.equal(own.holds, true);
  assert.deepEqual(own.seen, { hooks: ["PostToolUse:Bash", "PreToolUse:Bash"] });
  assert.equal(
    judgeAgentHookFailures([bashCall("c1", null), bashCall("c2", "a1"), ...BOTH("c2")]).holds,
    true,
  );
});

test("P52 and P53 are broken by a missing hook, a prefix left on, another call's id, and are not caused without a call", async () => {
  const { judgeAgentHookFailures, judgeHookFailures } = await scenes();
  const [pre, post] = BOTH("c1") as [SessionEvent, SessionEvent];
  for (const events of [
    [bashCall("c1", null), pre],
    [bashCall("c1", null), pre, hookFailed("c1", "PostToolUse:Bash", "[cmd]: post hook says no")],
    [bashCall("c1", null), ...BOTH("other")],
    [bashCall("c1", null), pre, post, post],
  ]) {
    const seen = judgeHookFailures(events);
    assert.equal(seen.caused, true);
    assert.equal(seen.holds, false);
  }
  // A failure on the session's own call is not the subagent's, and the reverse.
  assert.equal(judgeAgentHookFailures([bashCall("c1", null), ...BOTH("c1")]).caused, false);
  assert.equal(judgeHookFailures([bashCall("c2", "a1"), ...BOTH("c2")]).caused, false);
  assert.equal(judgeHookFailures([]).caused, false);
});

// P54: a subagent that writes, edits and launches its own agent, is sent a message while it runs
// and another once it ended; its session's events, its record as read and the record's lines.
const SENT = { running: "Also run echo SWIFT.", ended: "Run echo TERN." };
const event = (fields: object) => fields as SessionEvent;
const agentTask = (taskId: string, callId: string, parentTaskId: string | null = null) =>
  event({
    type: "task_started",
    taskId,
    run: `s/${taskId}`,
    kind: "subagent",
    callId,
    background: true,
    parentTaskId,
  });
const taskOver = (taskId: string) => event({ type: "task_ended", taskId });
const used = (
  callId: string,
  toolName: string,
  input: object,
  parentCallId: string | null = "L",
  isError = false,
): SessionEvent[] => {
  const run = parentCallId === null ? {} : { run: "s/a1" };
  return [
    event({ type: "call_started", callId, toolName, input, parentCallId, ...run }),
    event({ type: "call_ended", callId, isError, parentCallId, ...run }),
  ];
};
const SEND = (callId: string, message: string, to = "a1", isError = false) =>
  used(callId, "SendMessage", { to, message }, null, isError);
const LAUNCH = used("L", "Agent", { prompt: "Do the steps." }, null);
const RUN_EVENTS: SessionEvent[] = [
  ...LAUNCH,
  agentTask("a1", "L"),
  ...used("b1", "Bash", { command: "ping" }),
  ...used("w1", "Write", { file_path: "/w/bird.txt", content: "alpha\n" }),
  ...used("e1", "Edit", { file_path: "/w/bird.txt", old_string: "alpha", new_string: "delta" }),
  ...used("n1", "Agent", { prompt: "Reply WREN." }),
  agentTask("a2", "n1", "a1"),
  taskOver("a2"),
  ...SEND("m1", SENT.running),
  ...used("b2", "Bash", { command: "echo SWIFT" }),
  taskOver("a1"),
  ...SEND("m2", SENT.ended),
  ...used("b3", "Bash", { command: "echo TERN" }),
  taskOver("a1"),
];
type CallEntry = Extract<RecordEntry, { type: "call" }>;
const entry = (callId: string, over: Partial<CallEntry> = {}, change: object | null = null) =>
  ({
    type: "call",
    callId,
    toolName: "Bash",
    input: {},
    result: { isError: false, output: "x", fileChange: change, model: null },
    ...over,
  }) as CallEntry;
const CREATED = { path: "/w/bird.txt", kind: "created", hunks: [], content: "alpha\n" };
const EDITED = {
  path: "/w/bird.txt",
  kind: "edited",
  content: null,
  hunks: [{ oldStart: 0, newStart: 0, lines: ["-alpha", "+delta"], unnumbered: true }],
};
const NESTED = { name: "d", type: null, effort: null, run: "s/a2" };
const RECORD: AgentRecord = {
  entries: [
    { type: "prompt", text: "Do the steps." },
    entry("b1"),
    entry("w1", {}, CREATED),
    entry("e1", {}, EDITED),
    entry("n1", { agent: NESTED, background: true }),
    { type: "instruction", text: SENT.running },
    entry("b2"),
    { type: "text", text: "READY" },
    { type: "instruction", text: SENT.ended },
    entry("b3"),
    { type: "text", text: "AGAIN" },
  ],
  tokens: 2 * 117,
  start: 1,
  end: 2,
  model: "m",
  effort: "medium",
  folder: "/w",
};
const USAGE = {
  input_tokens: 2,
  cache_creation_input_tokens: 10,
  cache_read_input_tokens: 100,
  output_tokens: 5,
};
const request = (id: string, usage: object = USAGE, content: object[] = []) => ({
  type: "assistant",
  message: { id, usage, content },
});
// A request's usage repeats on each entry of its message.
const RAW = [request("m1"), request("m1"), request("m2")];
const judged = async (
  over: { events?: SessionEvent[]; record?: AgentRecord | null; raw?: unknown[] } = {},
) =>
  (await scenes()).judgeAgentRecord(
    over.events ?? RUN_EVENTS,
    over.record === undefined ? RECORD : over.record,
    over.raw ?? RAW,
    "/w",
  );
const NO_RESULT_KEPT = { Agent: false, Bash: false, Edit: false, Write: false };

test("P54 holds when the record gives everything the window reads", async () => {
  const seen = await judged();
  assert.deepEqual([seen.caused, seen.holds, seen.detail], [true, true, ""]);
  assert.deepEqual(seen.seen, { toolUseResult: NO_RESULT_KEPT });
});

test("P54 says which tools' results the record keeps `toolUseResult` for", async () => {
  const content = [{ type: "tool_use", id: "n1", name: "Agent" }];
  const answer = {
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "n1" }] },
    toolUseResult: { agentId: "a2" },
  };
  const seen = await judged({ raw: [...RAW, request("m2", USAGE, content), answer] });
  assert.deepEqual(seen.seen, { toolUseResult: { ...NO_RESULT_KEPT, Agent: true } });
});

test("P54 judges the Write and the Edit by the words the stream gave them, whatever the model chose", async () => {
  const worded = RUN_EVENTS.map((event) => {
    if (event.type !== "call_started") return event;
    if (event.callId === "w1") return { ...event, input: { ...event.input, content: "Alpha.\n" } };
    if (event.callId === "e1") {
      return { ...event, input: { ...event.input, old_string: "Alpha\n", new_string: "gamma\n" } };
    }
    return event;
  });
  const record = ofCall("w1", {
    result: {
      isError: false,
      output: "x",
      fileChange: { ...CREATED, content: "Alpha.\n" },
      model: null,
    },
  });
  const edited = { ...EDITED, hunks: [{ ...EDITED.hunks[0], lines: ["-Alpha", "+gamma"] }] };
  const seen = await judged({
    events: worded,
    record: {
      ...record,
      entries: record.entries.map((one) =>
        one.type === "call" && one.callId === "e1"
          ? { ...one, result: { isError: false, output: "x", fileChange: edited, model: null } }
          : one,
      ) as AgentRecord["entries"],
    },
  });
  assert.deepEqual([seen.caused, seen.holds, seen.detail], [true, true, ""]);
});

/** The record with each entry `change` picks replaced, or dropped when it gives null. */
const changed = (change: (entry: RecordEntry) => RecordEntry | null | undefined): AgentRecord => ({
  ...RECORD,
  entries: RECORD.entries.flatMap((one) => {
    const next = change(one);
    return next === null ? [] : [next ?? one];
  }),
});
const ofCall = (callId: string, over: object) =>
  changed((one) =>
    one.type === "call" && one.callId === callId ? { ...one, ...over } : undefined,
  );
const told = (message: string, text: string | null) =>
  changed((one) =>
    one.type === "instruction" && one.text === message
      ? text === null
        ? null
        : { ...one, text }
      : undefined,
  );
const WRAPPED = (words: string) =>
  `The coordinator sent this while you were working:\n${words}\n\nAddress it.`;

test("P54 is broken by any part the record does not give, and says which", async () => {
  const unnamed = (type: string) =>
    RUN_EVENTS.map((one) =>
      one.type === type && "parentCallId" in one ? event({ ...one, run: undefined }) : one,
    );
  const { output_tokens: output, ...renamed } = USAGE;
  const result = { isError: false, output: "x", fileChange: null, model: null };
  const cases: [string, Parameters<typeof judged>[0]][] = [
    ["prompt", { record: changed((one) => (one.type === "prompt" ? null : undefined)) }],
    ["prompt", { record: { ...RECORD, entries: [...RECORD.entries].reverse() } }],
    ["running message", { record: told(SENT.running, null) }],
    ["running message", { record: told(SENT.running, WRAPPED(SENT.running)) }],
    ["ended message", { record: told(SENT.ended, null) }],
    // A wrapper Claude Code changed is not taken off: the words are inside, and it is not them.
    ["ended message", { record: told(SENT.ended, WRAPPED(SENT.ended)) }],
    ["calls", { record: ofCall("b3", { result: null }) }],
    [
      "calls",
      { record: changed((one) => (one.type === "call" && one.callId === "b1" ? null : undefined)) },
    ],
    // No `agent_id`: the subagent ran and its events name no run.
    ["runs", { events: unnamed("call_started") }],
    ["runs", { events: unnamed("call_ended") }],
    ["write", { record: ofCall("w1", { result }) }],
    ["edit", { record: ofCall("e1", { result }) }],
    ["nested run", { record: ofCall("n1", { agent: { ...NESTED, run: null, awaited: true } }) }],
    ["nested run", { record: ofCall("n1", { agent: { ...NESTED, run: "s/other" } }) }],
    ["background", { record: ofCall("n1", { background: undefined }) }],
    ["texts", { record: changed((one) => (one.type === "text" ? null : undefined)) }],
    ["tokens", { record: { ...RECORD, tokens: 2 * 112 } }],
    // A sub-key of `usage` under another name: the reader's sum is short and the judge's is too.
    [
      "tokens",
      {
        record: { ...RECORD, tokens: 2 * 112 },
        raw: [
          request("m1", { ...renamed, out: output }),
          request("m2", { ...renamed, out: output }),
        ],
      },
    ],
    ["tokens", { record: { ...RECORD, tokens: 0 }, raw: [] }],
    ["times", { record: { ...RECORD, end: null } }],
    ["model", { record: { ...RECORD, model: null } }],
    ["effort", { record: { ...RECORD, effort: null } }],
    ["folder", { record: { ...RECORD, folder: "/elsewhere" } }],
  ];
  for (const [part, over] of cases) {
    const seen = await judged(over);
    assert.deepEqual([seen.caused, seen.holds], [true, false], part);
    const missing = seen.detail.replace("the record does not give: ", "").split(", ");
    assert.ok(missing.includes(part), `${part}: ${seen.detail}`);
  }
  const unread = await judged({ record: null });
  assert.deepEqual([unread.caused, unread.holds], [true, false]);
  assert.match(unread.detail, /no record/);
});

test("P54 is not caused when the model skipped a step or a message", async () => {
  const without = (...callIds: string[]) =>
    RUN_EVENTS.filter((one) => !("callId" in one && callIds.includes(String(one.callId))));
  const replaced = (callId: string, events: SessionEvent[]) => {
    const at = RUN_EVENTS.findIndex((one) => "callId" in one && one.callId === callId);
    return [...RUN_EVENTS.slice(0, at), ...events, ...RUN_EVENTS.slice(at + 2)];
  };
  // The first message sent only once the subagent had ended.
  const late = [...without("m1"), ...SEND("m1", SENT.running)];
  const cases: [RegExp, SessionEvent[]][] = [
    [/no subagent/, []],
    [/no subagent/, RUN_EVENTS.filter((one) => one !== LAUNCH[0])],
    [/did not end/, RUN_EVENTS.filter((one) => one.type !== "task_ended")],
    [/while the subagent ran/, without("m1")],
    [/while the subagent ran/, replaced("m1", SEND("m1", SENT.running, "a2"))],
    [/while the subagent ran/, replaced("m1", SEND("m1", SENT.running, "a1", true))],
    [/while the subagent ran/, late.filter((one) => !("callId" in one && one.callId === "m2"))],
    [/once it had ended/, without("m2")],
    [/Write/, without("w1")],
    [/Edit/, without("e1")],
    [/Agent/, without("n1")],
    [/Edit/, replaced("e1", used("e1", "Edit", {}, "L", true))],
  ];
  for (const [why, events] of cases) {
    const seen = await judged({ events });
    assert.deepEqual([seen.caused, seen.holds], [false, false], String(why));
    assert.match(seen.detail, why);
  }
});
