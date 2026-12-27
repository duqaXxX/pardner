/**
 * The Claude back end's wire records into session events, on the recorded streams. The expected
 * values are read off the recordings: `test/fixtures/sdk/*.jsonl`, Claude Code 2.1.286, with
 * `compact`, `auto-compact` and `auto-compact-report-turn` on 2.1.292. The shapes no recording
 * holds (a server tool's blocks, a stream that names no message) are the ones the Python SDK's
 * message parser reads, claude-agent-sdk 0.2.165.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fileChange,
  kindOf,
  TRANSLATED_KINDS,
  Translator,
  UNREAD_KINDS,
} from "../../../src/agent/claude/translate.ts";
import type { SessionEvent, SessionEventType } from "../../../src/agent/seam.ts";
import { type JsonObject, sdkRecordings, sdkRecords } from "../../support/fixtures.ts";
import {
  type EventOf,
  recordedEvents as events,
  eventsOf as of,
  translated,
  splitTurns as turns,
} from "../../support/replay.ts";

/** The events of each record of a recording, by one translator that was told `sent`. */
function perRecord(name: string, sent: readonly string[] = []): SessionEvent[][] {
  const translator = new Translator();
  for (const promptId of sent) translator.promptSent(promptId);
  return sdkRecords(name).map((record) => translator.translate(record));
}

function types(all: readonly SessionEvent[]): SessionEventType[] {
  return all.map((event) => event.type);
}

/** The record at `index` of a recording, which must exist. */
function record(name: string, index: number): JsonObject {
  const found = sdkRecords(name)[index];
  assert.ok(found, `${name} has no record ${index}`);
  return found;
}

const PROJECT = "/home/dev/project";
const HAIKU = "claude-haiku-4-5-20251001";

// Every recording, every kind.

test("every recording translates without throwing", () => {
  for (const name of sdkRecordings()) {
    assert.doesNotThrow(() => events(name), name);
  }
});

test("every recorded kind is translated or named as one the daemon does not read", () => {
  const known = new Set<string>([...TRANSLATED_KINDS, ...UNREAD_KINDS]);
  const unknown = new Set<string>();
  for (const name of sdkRecordings()) {
    for (const wire of sdkRecords(name)) {
      const kind = kindOf(wire);
      if (kind === null || !known.has(kind)) unknown.add(`${name}: ${kind}`);
    }
  }
  assert.deepEqual([...unknown], []);
});

test("every translated kind gives an event in some recording", () => {
  const silent = new Set<string>(TRANSLATED_KINDS);
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    perRecord(name).forEach((made, index) => {
      if (made.length > 0) silent.delete(kindOf(wire[index]) ?? "");
    });
  }
  assert.deepEqual([...silent], []);
});

test("every kind named as unread is in some recording and gives no event", () => {
  const unseen = new Set<string>(UNREAD_KINDS);
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    perRecord(name).forEach((made, index) => {
      const kind = kindOf(wire[index]) ?? "";
      if (!unseen.has(kind) && !UNREAD_KINDS.includes(kind)) return;
      unseen.delete(kind);
      assert.deepEqual(made, [], `${name} record ${index}, ${kind}`);
    });
  }
  assert.deepEqual([...unseen], []);
});

test("a record of a kind nobody knows gives no event", () => {
  const translator = new Translator();
  assert.deepEqual(translator.translate({ type: "hologram", session_id: "s" }), []);
  assert.deepEqual(translator.translate({ type: "system", subtype: "hologram" }), []);
  assert.deepEqual(translator.translate({ type: "stream_event", event: { type: "hologram" } }), []);
});

test("what is not a record gives no event", () => {
  const translator = new Translator();
  for (const value of [null, undefined, "text", 7, [], [{ type: "result" }], {}, { type: 7 }]) {
    assert.deepEqual(translator.translate(value), []);
    assert.equal(kindOf(value), null);
  }
});

// The session and its turns.

test("an init names the session and the agent's version", () => {
  assert.deepEqual(perRecord("clear")[0], [
    {
      type: "session_started",
      sessionId: "a06ebfdf-566b-468a-bbc0-1bab7996651a",
      agentVersion: "2.1.286",
    },
  ]);
});

test("a cleared conversation goes on under a new session id", () => {
  const all = events("clear");
  const before = "a06ebfdf-566b-468a-bbc0-1bab7996651a";
  const after = "ada657bf-b140-4863-944c-dbad24b5dc14";
  assert.deepEqual(
    of(all, "session_started").map((event) => event.sessionId),
    [before, after],
  );
  assert.deepEqual(
    of(all, "turn_ended").map((event) => event.sessionId),
    [before, after],
  );
});

test("a turn's end carries its last text, who started it and the tokens of each model", () => {
  assert.deepEqual(of(events("tools"), "turn_ended"), [
    {
      type: "turn_ended",
      sessionId: "cce8a58a-5d75-487b-a79a-2f38a183fea7",
      startedBy: "owner",
      finalText: 'The notes.txt file contains two entries: "alpha" and "beta".',
      ending: "done",
      steps: 3,
      // Recorded on 2.1.286, before results echoed their prompt.
      answers: [],
      tokens: {
        [HAIKU]: { input: 936, output: 328, cacheRead: 26480, cacheCreation: 4645 },
      },
      cost: 0.014513999999999999,
    },
  ]);
});

test("a turn's end carries the running cost, null for a result that may carry zeroed values", () => {
  const cost = (change: JsonObject) => {
    const [ended] = new Translator()
      .translate({ ...record("tools", -1 + sdkRecords("tools").length), ...change })
      .filter((event) => event.type === "turn_ended");
    return ended?.type === "turn_ended" ? ended.cost : "none";
  };
  assert.equal(cost({ total_cost_usd: 1.84 }), 1.84);
  assert.equal(cost({ total_cost_usd: 0 }), 0, "a success at 0 is the new total, after /clear");
  assert.equal(cost({ total_cost_usd: 1.84, startup_failure_reason: "config_file_invalid" }), null);
  assert.equal(cost({ total_cost_usd: 0, is_error: true }), null);
  assert.equal(cost({ total_cost_usd: 2.5, is_error: true }), 2.5, "an error with a real total");
  assert.equal(cost({ total_cost_usd: null }), null);
});

test("a turn's end carries the login's end only for a real date of 1970 or later", () => {
  const ends = (change: JsonObject) => {
    const [ended] = new Translator()
      .translate({ ...record("tools", -1 + sdkRecords("tools").length), ...change })
      .filter((event) => event.type === "turn_ended");
    return ended?.type === "turn_ended" ? ended.credentialEndsAt : "none";
  };
  assert.equal(ends({ credential_expires_at: "2026-12-15T16:19:59.863622+00:00" }), 1797351599863);
  assert.equal(ends({ credential_expires_at: "2026-12-15T16:19:59Z" }), 1797351599000);
  assert.equal(ends({ credential_expires_at: "1970-01-01T00:00:00Z" }), 0);
  assert.equal(ends({}), undefined, "a result without the field");
  assert.equal(ends({ credential_expires_at: null }), undefined);
  assert.equal(ends({ credential_expires_at: 1797351599863 }), undefined, "a number is no date");
  assert.equal(ends({ credential_expires_at: "2026-12-15T25:00:00Z" }), undefined, "no such hour");
  assert.equal(ends({ credential_expires_at: "2026-12-15T10:00:00+99:00" }), undefined);
  assert.equal(ends({ credential_expires_at: "Dec 15 2026" }), undefined, "not ISO 8601");
  assert.equal(ends({ credential_expires_at: "2026-12-15T10:00:00" }), undefined, "no zone");
  assert.equal(ends({ credential_expires_at: "1969-12-31T23:59:59Z" }), undefined, "before 1970");
  assert.equal(ends({ credential_expires_at: "0001-01-01T00:00:00Z" }), undefined);
  assert.equal(ends({ credential_expires_at: "+275760-09-14T00:00:00Z" }), undefined);
});

test("a turn's end names the prompt it answered, a command's with no step too", () => {
  const replayed = sdkRecords("effort-model-commands")
    .filter((wire) => wire.type === "user" && wire.isReplay === true)
    .map((wire) => [wire.uuid]);
  const ended = of(events("effort-model-commands"), "turn_ended");
  assert.deepEqual(
    ended.map((event) => event.steps),
    [0, 0, 0, 1],
  );
  assert.deepEqual(
    ended.map((event) => event.answers),
    replayed,
  );
});

test("a turn's end falls back to the one prompt uuid a result without the list echoes", () => {
  const { user_message_uuids: _, ...older } = record("effort-model-commands", 2);
  const [ended] = new Translator().translate(older).filter((event) => event.type === "turn_ended");
  assert.deepEqual(ended?.type === "turn_ended" ? ended.answers : null, [older.user_message_uuid]);
});

test("a turn that ran no model has no tokens", () => {
  const [first, second] = of(events("clear"), "turn_ended");
  assert.deepEqual(Object.keys(first?.tokens ?? {}), [HAIKU]);
  assert.deepEqual(second?.tokens, {});
  assert.equal(second?.finalText, "");
});

test("a turn the agent starts to report a task says so", () => {
  assert.deepEqual(
    of(events("background"), "turn_ended").map((event) => event.startedBy),
    ["owner", "agent"],
  );
});

// A CronCreate job and its first run (recorded 2026-11-13, SDK 0.3.322, #270): the run's
// `command_lifecycle` `started` carries `wakeup_source`, and its result names no prompt.
test("a scheduled run's turn is the agent's, the turn that scheduled it the owner's", () => {
  assert.deepEqual(
    of(events("scheduled-run"), "turn_ended").map((event) => event.startedBy),
    ["owner", "agent"],
  );
});

// A scheduled run says it began (E1 design 3.1): the `started` that carries `wakeup_source` gives
// `scheduled_run_started`, before the run's first record; no other state or start does.
test("a scheduled run's start gives scheduled_run_started before the run's first event", () => {
  const wire = sdkRecords("scheduled-run");
  const made = perRecord("scheduled-run");
  const started = wire.findIndex((w) => w.type === "command_lifecycle" && w.wakeup_source);
  assert.ok(started > 0);
  assert.deepEqual(made[started], [{ type: "scheduled_run_started" }]);
  wire.forEach((w, index) => {
    if (w.type === "command_lifecycle" && index !== started) assert.deepEqual(made[index], []);
  });
  const next = made.findIndex((events, index) => index > started && events.length > 0);
  assert.ok(next > started, "the run has events after its start");
  assert.equal(
    types(events("scheduled-run")).filter((t) => t === "scheduled_run_started").length,
    1,
  );
});

test("a start with no wakeup, or an empty one, gives no scheduled_run_started", () => {
  const [started] = runRecords();
  assert.ok(started);
  const bare = { ...started };
  delete bare.wakeup_source;
  assert.deepEqual(new Translator().translate(bare), []);
  assert.deepEqual(new Translator().translate({ ...started, wakeup_source: "" }), []);
});

test("no recording but the scheduled run says a run started", () => {
  for (const name of sdkRecordings()) {
    if (name === "scheduled-run") continue;
    assert.ok(!types(events(name)).includes("scheduled_run_started"), name);
  }
});

/** The records of the scheduled run alone, from its `started` to its `completed`. */
function runRecords(): JsonObject[] {
  const all = sdkRecords("scheduled-run");
  const from = all.findIndex((wire) => wire.type === "command_lifecycle" && wire.wakeup_source);
  assert.ok(from > 0);
  return all.slice(from);
}

test("a woken turn whose result names a prompt the daemon sent stays the owner's", () => {
  const records = runRecords().map((wire) =>
    wire.type === "result" ? { ...wire, user_message_uuid: "prompt-1" } : wire,
  );
  const translator = new Translator();
  translator.promptSent("prompt-1");
  assert.deepEqual(
    of(translated(records, translator), "turn_ended").map((event) => event.startedBy),
    ["owner"],
  );
});

test("a woken turn whose result names only an id the daemon never sent is the agent's", () => {
  const records = runRecords().map((wire) =>
    wire.type === "result" ? { ...wire, user_message_uuid: "wakeup-own-id" } : wire,
  );
  assert.deepEqual(
    of(translated(records), "turn_ended").map((event) => event.startedBy),
    ["agent"],
  );
});

test("a wakeup started before the running turn's result marks the run, not that turn", () => {
  const all = sdkRecords("scheduled-run");
  const firstResult = all.findIndex((wire) => wire.type === "result");
  const woken = all.find((wire) => wire.type === "command_lifecycle" && wire.wakeup_source);
  assert.ok(woken && firstResult > 0);
  const run = runRecords().slice(1);
  const crossed = [...all.slice(0, firstResult), woken, all[firstResult], ...run];
  const translator = new Translator();
  const replayed = all.find((wire) => wire.type === "user" && wire.isReplay === true);
  if (replayed) translator.promptSent(replayed.uuid as string);
  assert.deepEqual(
    of(translated(crossed, translator), "turn_ended").map((event) => event.startedBy),
    ["owner", "agent"],
  );
});

test("a start with no wakeup after a woken one makes the next result the owner's again", () => {
  const [started, ...rest] = runRecords();
  assert.ok(started);
  const owner = { ...started, wakeup_source: undefined, command_uuid: "prompt-2" };
  delete owner.wakeup_source;
  assert.deepEqual(
    of(translated([started, owner, ...rest]), "turn_ended").map((event) => event.startedBy),
    ["owner"],
  );
});

test("a woken run's result leaves nothing behind for the next turn", () => {
  const records = runRecords();
  const next = records.map((wire) => (wire.type === "command_lifecycle" ? null : wire));
  const translator = new Translator();
  const ends = of(
    translated([...records, ...next.filter((wire) => wire !== null)], translator),
    "turn_ended",
  );
  assert.deepEqual(
    ends.map((event) => event.startedBy),
    ["agent", "owner"],
  );
});

test("an interrupted turn ends as interrupted, with no last text", () => {
  const [ended] = of(events("interrupt"), "turn_ended");
  assert.equal(ended?.ending, "interrupted");
  assert.equal(ended?.finalText, null);
  assert.equal(ended?.startedBy, "owner");
});

test("an interrupted report turn is still the agent's", () => {
  const ended = of(events("prompt-replay-stop-queued"), "turn_ended");
  assert.deepEqual(
    ended.map((event) => [event.startedBy, event.ending]),
    [
      ["owner", "done"],
      ["agent", "interrupted"],
      ["owner", "done"],
      ["owner", "done"],
    ],
  );
});

test("a turn the agent reports as failed ends as an error", () => {
  const [ended] = of(events("auth-failed"), "turn_ended");
  assert.equal(ended?.ending, "error");
  assert.equal(ended?.finalText, "Not logged in · Please run /login");
});

test("an origin of the owner's own is the owner's turn", () => {
  // `human` is the Python SDK's `MessageOriginKind` for the owner's prompt (0.2.165); the
  // recordings carry no origin on such a turn.
  const translator = new Translator();
  const result = record("clear", 15);
  const [ended] = of(translator.translate({ ...result, origin: { kind: "human" } }), "turn_ended");
  assert.equal(ended?.startedBy, "owner");
  const [malformed] = of(translator.translate({ ...result, origin: { kind: 7 } }), "turn_ended");
  assert.equal(malformed?.startedBy, "owner");
});

// Text.

test("a streamed message gives its start, its text as it is written and its end", () => {
  const made = perRecord("clear");
  assert.deepEqual(made[2], [{ type: "message_started", parentCallId: null }]);
  assert.deepEqual(made[9], [{ type: "text_started" }]);
  assert.deepEqual(made[10], [{ type: "text_delta", text: "ok" }]);
  assert.deepEqual(made[14], [{ type: "message_ended", parentCallId: null }]);
  // Thinking, the signature of a block and a block's end show nothing.
  for (const index of [3, 5, 6, 7, 8, 12, 13]) assert.deepEqual(made[index], [], `record ${index}`);
});

test("a message the stream announced gives no text once its stream has ended either", () => {
  // No recording has this order: the record always comes while its stream is open. The id is
  // what tells then.
  const translator = new Translator();
  translator.translate(record("clear", 2));
  translator.translate(record("clear", 10));
  translator.translate(record("clear", 14));
  assert.deepEqual(translator.translate(record("clear", 11)), []);
});

test("a text no stream announced arrives whole", () => {
  const made = perRecord("usage");
  assert.equal(made[1]?.length, 1);
  const [whole] = of(made[1] ?? [], "text");
  assert.ok(whole?.text.startsWith("You are currently using your subscription"));
  assert.equal(whole?.text, whole?.text.trim());
});

test("a command's own output comes whole before the streamed text of its turn", () => {
  const all = events("goal");
  const written = all.filter((event) => event.type === "text" || event.type === "text_delta");
  assert.deepEqual(written[0], {
    type: "text",
    text: "Goal set: Reply with the single word tick once in each turn, until you have said it three times in total. Never use a tool.",
  });
  assert.deepEqual(
    written.slice(1).map((event) => (event.type === "text_delta" ? event.text : null)),
    [
      "Acknowledge",
      "d. I'll rep",
      'ly with "ti',
      'ck" once pe',
      "r turn unti",
      "l I've said",
      " it three t",
      "imes.\n\ntick",
      "tick",
      "tick",
    ],
  );
});

test("each text of a streamed message is announced before its first piece", () => {
  // Three messages in one turn, each with one text: the renderer breaks the paragraph there.
  const kinds = types(events("goal")).filter(
    (type) => type === "text_started" || type === "text_delta" || type === "message_started",
  );
  assert.deepEqual(kinds, [
    "message_started",
    "text_started",
    ...Array<SessionEventType>(8).fill("text_delta"),
    "message_started",
    "text_started",
    "text_delta",
    "message_started",
    "text_started",
    "text_delta",
  ]);
});

test("an empty piece of text is left out", () => {
  const translator = new Translator();
  translator.translate(record("clear", 2));
  const delta = record("clear", 10);
  const empty = { ...delta, event: { type: "content_block_delta", delta: { type: "text_delta" } } };
  assert.deepEqual(translator.translate(empty), []);
});

test("a whole text is held back while a streamed message is unfinished", () => {
  // Its text may be the stream's, sent again whole after a failed stream.
  const translator = new Translator();
  translator.translate(record("clear", 2));
  assert.deepEqual(translator.translate(record("usage", 1)), []);
  translator.translate(record("clear", 14));
  assert.equal(translator.translate(record("usage", 1)).length, 1);
});

test("a whole text is held back once a stream named no message", () => {
  const translator = new Translator();
  const start = record("clear", 2);
  const unnamed = { ...start, event: { type: "message_start", message: {} } };
  assert.deepEqual(translator.translate(unnamed), [
    { type: "message_started", parentCallId: null },
  ]);
  translator.translate(record("clear", 14));
  assert.deepEqual(translator.translate(record("usage", 1)), []);
});

test("a turn's end forgets the stream it leaves unfinished", () => {
  // An interrupted stream has no stop: the next turn's command output must still show.
  const translator = new Translator();
  translator.translate(record("clear", 2));
  translator.translate(record("clear", 15));
  assert.equal(translator.translate(record("usage", 1)).length, 1);
});

test("a message with no words gives no text", () => {
  const translator = new Translator();
  const blank = record("usage", 1);
  const message = { ...(blank.message as JsonObject), content: [{ type: "text", text: " \n\t" }] };
  assert.deepEqual(translator.translate({ ...blank, message }), []);
});

test("a subagent's text, which arrives whole, is left out", () => {
  const made = perRecord("subagent");
  assert.deepEqual(made[76], []);
});

test("a text reaches the core once, streamed or whole and never both", () => {
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    const made = perRecord(name);
    // Each stretch between two ends of turn: the synthetic recordings reuse a message id.
    let streamed = new Set<string>();
    let whole = new Set<string>();
    let writing: string | null = null; // the id the last top-level `message_start` announced
    made.forEach((group, index) => {
      const entry = wire[index];
      const inner = entry?.type === "stream_event" ? (entry.event as JsonObject) : null;
      if (inner?.type === "message_start" && !entry?.parent_tool_use_id) {
        writing = ((inner.message as JsonObject | undefined)?.id as string | undefined) ?? null;
      }
      for (const event of group) {
        if (event.type === "text_delta" && writing !== null) streamed.add(writing);
        if (event.type === "text") {
          const id = String((entry?.message as JsonObject | undefined)?.id);
          assert.ok(!whole.has(id), `${name} record ${index}: whole twice`);
          assert.ok(!streamed.has(id), `${name} record ${index}: streamed and whole`);
          whole.add(id);
        }
      }
      if (entry?.type === "result") {
        streamed = new Set();
        whole = new Set();
      }
    });
  }
});

test("the streamed pieces of a message spell the text its record repeats", () => {
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    let pieces = "";
    perRecord(name).forEach((group, index) => {
      for (const event of group) {
        if (event.type === "text_started") pieces = "";
        if (event.type === "text_delta") pieces += event.text;
      }
      const entry = wire[index];
      if (entry?.type !== "assistant" || entry.parent_tool_use_id || "error" in entry) return;
      const [block] = (entry.message as JsonObject).content as JsonObject[];
      // A text record that gave no event is one the stream had already written.
      if (block?.type !== "text" || group.length > 0) return;
      assert.equal(pieces, block.text, `${name} record ${index}`);
    });
  }
});

// Calls.

test("a call starts with its tool's name and its input as the agent sent it", () => {
  const made = perRecord("tools");
  assert.deepEqual(made[19], [
    {
      type: "call_started",
      callId: "toolu_01Xdzy1JrqnyQh4m9GkKaQvo",
      toolName: "Bash",
      input: { command: "ls", description: "List files in current directory" },
      parentCallId: null,
    },
  ]);
  assert.deepEqual(made[53], [
    {
      type: "call_started",
      callId: "toolu_01LnSiTbh8GtkisVrbigeaKe",
      toolName: "Read",
      input: { file_path: `${PROJECT}/notes.txt` },
      parentCallId: null,
    },
  ]);
});

test("a call ends with its result's text", () => {
  const made = perRecord("tools");
  assert.deepEqual(made[24], [
    {
      type: "call_ended",
      callId: "toolu_01Xdzy1JrqnyQh4m9GkKaQvo",
      isError: false,
      output: "notes.txt",
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ]);
  // A Read's result names a file too, in another shape: it is no change to one.
  assert.deepEqual(made[57], [
    {
      type: "call_ended",
      callId: "toolu_01LnSiTbh8GtkisVrbigeaKe",
      isError: false,
      output: "1\talpha\n2\tbeta\n3\t",
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ]);
});

test("a failed call ends as an error with what the tool said", () => {
  const made = perRecord("tool-error");
  assert.deepEqual(made[50], [
    {
      type: "call_ended",
      callId: "toolu_01YYyHT3cAveY6vGoBUSEazb",
      isError: true,
      output: `File does not exist. Note: your current working directory is ${PROJECT}.`,
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ]);
  assert.deepEqual(of(made[65] ?? [], "call_ended")[0]?.output, "Exit code 1");
});

test("a result written in parts ends its call with their texts, a line each", () => {
  const [ended] = of(perRecord("subagent")[31] ?? [], "call_ended");
  assert.equal(ended?.callId, "toolu_013vuT1tVKbAduiW9vAf1YWk");
  assert.equal(ended?.isError, false);
  assert.ok(ended?.output?.startsWith("Async agent launched successfully."));
  // One part: a second would start on a line of its own.
  const translator = new Translator();
  const wire = record("subagent", 31);
  const [block] = (wire.message as JsonObject).content as JsonObject[];
  const content = [
    { type: "text", text: "one" },
    "skipped",
    { type: "tool_reference" },
    { type: "text", text: "two" },
  ];
  const message = { role: "user", content: [{ ...block, content }] };
  assert.equal(
    of(translator.translate({ ...wire, message }), "call_ended")[0]?.output,
    "one\n\ntwo",
  );
});

test("a result that is not all the call printed says it is cut", () => {
  const translator = new Translator();
  const wire = record("tools", 24);
  const [block] = (wire.message as JsonObject).content as JsonObject[];
  const cut = (content: string) => {
    const message = { role: "user", content: [{ ...block, content }] };
    const [ended] = of(translator.translate({ ...wire, message }), "call_ended");
    return ended?.cut;
  };
  // Measured on Claude Code 2.1.356: output saved to a file, and a failed command's middle cut out.
  const preview =
    "<persisted-output>\nOutput too large (32KB). Full output saved to: /tmp/x.txt\n\nPreview (first 2KB):\na\n</persisted-output>";
  assert.equal(cut(preview), true);
  assert.equal(cut("first\n\n... [12345 characters truncated] ...\n\nlast"), true);
  // Read in the program of 2.1.356, and not seen live: a preview nothing saved, the end left off.
  assert.equal(cut("<truncated-output>\nOutput too large\n</truncated-output>"), true);
  assert.equal(cut("first\n... [output truncated - 12KB removed]"), true);
  assert.equal(cut("first\n[output truncated: exceeded 5GB disk cap]\n"), true);
  assert.equal(cut("first\n[output omitted: it could not be written to disk]\n"), true);
  assert.equal(cut("first\nlast"), undefined);
  // A preview is the whole result: the tag further down is text a command printed.
  assert.equal(cut("first\n<persisted-output>\nlast"), undefined);
  assert.equal(cut("first\n<truncated-output>\nlast"), undefined);
  // The words within a line are what a command printed.
  assert.equal(cut('grep "<persisted-output>" x.ts'), undefined);
  assert.equal(cut("x ... [1 characters truncated] ..."), undefined);
});

test("a result with no text ends its call with none", () => {
  const translator = new Translator();
  const wire = record("tools", 24);
  const [block] = (wire.message as JsonObject).content as JsonObject[];
  const without = { tool_use_id: block?.tool_use_id as string, type: "tool_result" };
  const message = { role: "user", content: [without] };
  const [ended] = of(translator.translate({ ...wire, message }), "call_ended");
  assert.equal(ended?.output, null);
  assert.equal(ended?.isError, false);
});

test("a subagent's calls name the call that runs it", () => {
  const made = perRecord("subagent");
  const agent = "toolu_013vuT1tVKbAduiW9vAf1YWk";
  assert.deepEqual(made[72], [
    {
      type: "call_started",
      callId: "toolu_01NJC7PqCRjvqpuDbQxHDXTp",
      toolName: "Bash",
      input: {
        command: "ls -la",
        description: "List files and directories in current working directory",
      },
      parentCallId: agent,
    },
  ]);
  const [ended] = of(made[74] ?? [], "call_ended");
  assert.equal(ended?.callId, "toolu_01NJC7PqCRjvqpuDbQxHDXTp");
  assert.equal(ended?.parentCallId, agent);
  assert.ok(ended?.output?.startsWith("total 8\n"));
});

test("a command's result that names a background task says its call went to the background", () => {
  // `tool_use_result.backgroundTaskId` of a Bash result (`sdk-tools.d.ts`, SDK 0.3.352):
  // `background.jsonl` ran its command with `run_in_background`, `foreground.jsonl` none.
  const [launched, ...others] = of(events("background"), "call_ended");
  assert.equal(launched?.background, true);
  assert.equal(others.length, 0);
  for (const event of of(events("foreground"), "call_ended")) {
    assert.equal("background" in event, false, event.callId);
  }
});

test("an advisor's result says nothing, whatever its type", () => {
  // The other two shapes of an advisor's result (`BetaAdvisorToolResultBlock`, the Anthropic
  // TypeScript SDK's beta types).
  const contents = [
    { type: "advisor_result", text: "Check the bound.", stop_reason: "end_turn" },
    { type: "advisor_tool_result_error", error_code: "overloaded" },
  ];
  for (const content of contents) {
    const [ended] = of(
      translated([
        {
          type: "assistant",
          parent_tool_use_id: null,
          message: {
            id: "msg-1",
            role: "assistant",
            content: [{ type: "advisor_tool_result", tool_use_id: "srvtoolu_1", content }],
          },
        },
      ]),
      "call_ended",
    );
    assert.equal(ended?.output, null, content.type);
  }
});

test("a server tool's call starts and ends like any other", () => {
  // `advisor.jsonl` (Claude Code 2.1.312, 2026-10-28): one consultation of the advisor is a
  // `server_tool_use` block and an `advisor_tool_result` whose guidance is encrypted.
  const calls = events("advisor").filter(
    (event) => event.type === "call_started" || event.type === "call_ended",
  );
  assert.deepEqual(calls.slice(0, 2), [
    {
      type: "call_started",
      callId: "srvtoolu_01DhDTEACdzTetM9t8fazrgD",
      toolName: "advisor",
      input: {},
      parentCallId: null,
    },
    {
      type: "call_ended",
      callId: "srvtoolu_01DhDTEACdzTetM9t8fazrgD",
      isError: false,
      output: null,
      images: [],
      fileChange: null,
      model: null,
      parentCallId: null,
    },
  ]);
});

test("a call's end names a call that started", () => {
  // In every recording: none shows a result whose call the stream never carried.
  for (const name of sdkRecordings()) {
    const started = new Set<string>();
    for (const event of events(name)) {
      if (event.type === "call_started") started.add(event.callId);
      if (event.type === "call_ended")
        assert.ok(started.has(event.callId), `${name}: ${event.callId}`);
    }
  }
});

test("a call starts once", () => {
  for (const name of sdkRecordings()) {
    const started = of(events(name), "call_started").map((event) => event.callId);
    // The synthetic recordings of a subagent's failed request reuse one call id per turn.
    if (name.startsWith("subagent-api-error")) continue;
    assert.equal(new Set(started).size, started.length, name);
  }
});

// File changes.

test("a created file is a change with its content and no hunk", () => {
  const [ended] = of(perRecord("edit-write")[55] ?? [], "call_ended");
  assert.equal(ended?.callId, "toolu_01LNsPBgUNiNWFnk216PQs6q");
  assert.deepEqual(ended?.fileChange, {
    path: `${PROJECT}/new.txt`,
    kind: "created",
    hunks: [],
    content: "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n",
  });
});

test("an edit is a change with its hunks, each line under its sign", () => {
  const [ended] = of(perRecord("edit-write")[175] ?? [], "call_ended");
  assert.equal(ended?.callId, "toolu_01G23oPQ4Pz1p1Srsji7xLzs");
  assert.deepEqual(ended?.fileChange, {
    path: `${PROJECT}/notes.txt`,
    kind: "edited",
    hunks: [{ oldStart: 1, newStart: 1, lines: [" alpha", "-beta", "+gamma", " delta"] }],
    content: null,
  });
});

test("a write over an existing file is an edit", () => {
  const [ended] = of(perRecord("edit-write")[213] ?? [], "call_ended");
  assert.deepEqual(ended?.fileChange, {
    path: `${PROJECT}/notes.txt`,
    kind: "edited",
    hunks: [{ oldStart: 1, newStart: 1, lines: ["-alpha", "-gamma", "-delta", "+one", "+two"] }],
    content: null,
  });
});

test("a failed edit changed no file", () => {
  const [ended] = of(perRecord("edit-write")[137] ?? [], "call_ended");
  assert.equal(ended?.isError, true);
  assert.equal(ended?.fileChange, null);
  // The words of the terminal's failed Edit, with no wrapper (CLI 2.1.321, measured 2026-11-10).
  assert.equal(ended?.output, "String to replace not found in file.\nString: 2\tbeta");
});

// `subagent-message-bypass`, recorded on 2.1.316 with the TypeScript SDK 0.3.316 (#135): a failed
// SendMessage whose result the SDK wraps in the same tag.
test("a failed call's output crosses without the SDK's tag, in every recording", () => {
  const [ended] = of(perRecord("subagent-message-bypass")[65] ?? [], "call_ended");
  assert.equal(ended?.isError, true);
  assert.match(ended?.output ?? "", /^InputValidationError: SendMessage failed/);
  assert.doesNotMatch(ended?.output ?? "", /tool_use_error/);
  for (const name of sdkRecordings()) {
    for (const event of of(events(name), "call_ended")) {
      assert.doesNotMatch(event.output ?? "", /tool_use_error/, name);
    }
  }
});

test("the tag is stripped from a failed call's whole wrapper, in a string or a list of text parts", () => {
  const ended = (content: unknown, isError = true) => {
    const record = {
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content, is_error: isError }],
      },
    };
    return of(new Translator().translate(record), "call_ended")[0]?.output;
  };
  assert.equal(ended("<tool_use_error>Words</tool_use_error>"), "Words");
  assert.equal(ended("<tool_use_error>Words</tool_use_error>\n"), "Words");
  assert.equal(
    ended([{ type: "text", text: "<tool_use_error>Listed</tool_use_error>" }]),
    "Listed",
  );
  assert.equal(
    ended([
      { type: "text", text: "<tool_use_error>First" },
      { type: "text", text: "Second</tool_use_error>" },
    ]),
    "First\nSecond",
  );
  // Left as it is: no closing tag, text after the closing tag, a tag inside the words, a blank
  // wrapper, and a successful output that starts with the tag.
  assert.equal(ended("<tool_use_error>Cut off here"), "<tool_use_error>Cut off here");
  assert.equal(
    ended("<tool_use_error>Words</tool_use_error> more"),
    "<tool_use_error>Words</tool_use_error> more",
  );
  assert.equal(ended("plain <tool_use_error> text"), "plain <tool_use_error> text");
  assert.equal(ended("<tool_use_error></tool_use_error>"), "<tool_use_error></tool_use_error>");
  assert.equal(
    ended("<tool_use_error>Words</tool_use_error>", false),
    "<tool_use_error>Words</tool_use_error>",
  );
});

// Recorded 2026-10-14 on Claude Code 2.1.296 with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`.
test("what Claude Code says of its state crosses as working, waiting and idle", () => {
  const states = (name: string) => of(events(name), "state_changed").map((event) => event.state);
  // A background command: idle while it runs, working again for the report.
  assert.deepEqual(states("session-state-shell"), ["working", "idle", "working", "idle"]);
  // A background subagent: no idle before its report has ended.
  assert.deepEqual(states("session-state-agent"), ["working", "idle"]);
  assert.deepEqual(states("session-state-approval"), ["working", "waiting", "working", "idle"]);
});

test("a state Claude Code has no recorded word for gives no event", () => {
  const record = { type: "system", subtype: "session_state_changed", state: "constructor" };
  assert.deepEqual(new Translator().translate(record), []);
});

test("only the five calls that wrote a file carry a change, in every recording", () => {
  const changed: string[] = [];
  for (const name of sdkRecordings()) {
    for (const event of of(events(name), "call_ended")) {
      if (event.fileChange !== null) changed.push(`${name}: ${event.fileChange.kind}`);
    }
  }
  assert.deepEqual(changed, [
    "edit-write: created",
    "edit-write: edited",
    "edit-write: edited",
    "prompt-suggestion: edited",
    "session-state-approval: created",
  ]);
});

const EDIT = {
  filePath: `${PROJECT}/notes.txt`,
  structuredPatch: [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ["-a", "+b"] }],
};

test("a result in another shape than the measured one is no file change", () => {
  const [hunk] = EDIT.structuredPatch;
  const shapes: unknown[] = [
    null,
    undefined,
    "Error: Exit code 1",
    [],
    {},
    { ...EDIT, filePath: 7 },
    { structuredPatch: EDIT.structuredPatch },
    { ...EDIT, structuredPatch: [] },
    { ...EDIT, structuredPatch: "patch" },
    { ...EDIT, structuredPatch: ["-a"] },
    { ...EDIT, structuredPatch: [{ ...hunk, oldStart: "3" }] },
    { ...EDIT, structuredPatch: [{ ...hunk, newStart: 3.5 }] },
    { ...EDIT, structuredPatch: [{ ...hunk, lines: "-a" }] },
    { ...EDIT, structuredPatch: [{ ...hunk, lines: ["-a", 7] }] },
    { ...EDIT, structuredPatch: [{ ...hunk, lines: ["-a", ""] }] },
    { ...EDIT, structuredPatch: [{ ...hunk, lines: ["-a", "?b"] }] },
    { ...EDIT, structuredPatch: [hunk, { ...hunk, lines: ["*b"] }] },
    { type: "create", filePath: `${PROJECT}/new.txt`, structuredPatch: [] },
    { type: "create", filePath: `${PROJECT}/new.txt`, content: 7, structuredPatch: [hunk] },
    { type: "text", file: { filePath: `${PROJECT}/notes.txt`, content: "alpha\n" } },
  ];
  for (const shape of shapes) assert.equal(fileChange(shape), null, JSON.stringify(shape));
});

test("a note about the line above is a line of the hunk like the others", () => {
  const lines = ["-a", "\\ No newline at end of file", "+b"];
  const [hunk] = EDIT.structuredPatch;
  assert.deepEqual(fileChange({ ...EDIT, structuredPatch: [{ ...hunk, lines }] }), {
    path: `${PROJECT}/notes.txt`,
    kind: "edited",
    hunks: [{ oldStart: 3, newStart: 3, lines }],
    content: null,
  });
});

test("a created file keeps the hunks its result holds", () => {
  const created = { ...EDIT, type: "create", content: "b\n" };
  assert.deepEqual(fileChange(created), {
    path: `${PROJECT}/notes.txt`,
    kind: "created",
    hunks: [{ oldStart: 3, newStart: 3, lines: ["-a", "+b"] }],
    content: "b\n",
  });
  assert.deepEqual(fileChange({ ...created, structuredPatch: "patch" })?.hunks, []);
});

test("a result shared by several calls is no one's file change", () => {
  // One `tool_use_result` per message: it belongs to a result only when it is alone.
  const translator = new Translator();
  const wire = record("edit-write", 175);
  const [block] = (wire.message as JsonObject).content as JsonObject[];
  const second = { ...block, tool_use_id: "toolu_000" };
  const message = { role: "user", content: [block, second] };
  const ended = of(translator.translate({ ...wire, message }), "call_ended");
  assert.deepEqual(
    ended.map((event) => [event.callId, event.fileChange]),
    [
      ["toolu_01G23oPQ4Pz1p1Srsji7xLzs", null],
      ["toolu_000", null],
    ],
  );
});

// Tasks.

test("a background command is a task of the call that launched it", () => {
  const made = perRecord("background");
  const call = "toolu_01LiZwhcy5g12fYSVLgAq5TS";
  assert.deepEqual(made[28], [
    {
      type: "task_started",
      taskId: "bny2rux7d",
      kind: "command",
      taskType: "local_bash",
      description: "Sleep for 5 seconds then print done",
      callId: call,
      agentType: null,
      effort: null,
      background: true,
      parentTaskId: null,
    },
  ]);
  assert.deepEqual(made[45], [
    { type: "task_updated", taskId: "bny2rux7d", status: "completed", terminal: true },
  ]);
  assert.deepEqual(made[46], [
    {
      type: "task_ended",
      taskId: "bny2rux7d",
      status: "completed",
      summary: 'Background command "Sleep for 5 seconds then print done" completed (exit code 0)',
      durationMs: null,
      calls: null,
      callId: call,
      report: null,
      reportSent: false,
      foldNamed: false,
    },
  ]);
});

test("a subagent is a task with its progress and the time it took", () => {
  const made = perRecord("subagent");
  const call = "toolu_013vuT1tVKbAduiW9vAf1YWk";
  const task = "a42694cd437f15ed1";
  assert.deepEqual(made[30], [
    {
      type: "task_started",
      taskId: task,
      run: "e699fce5-0486-497c-a58e-b12a12187b48/a42694cd437f15ed1",
      kind: "subagent",
      taskType: "local_agent",
      description: "Run ls and report contents",
      callId: call,
      agentType: "general-purpose",
      effort: null,
      background: true,
      parentTaskId: null,
    },
  ]);
  assert.deepEqual(made[73], [
    {
      type: "task_progress",
      taskId: task,
      description: "Running List files and directories in current working directory",
      callId: call,
    },
  ]);
  const [ended] = of(made[79] ?? [], "task_ended");
  assert.equal(ended?.status, "completed");
  assert.equal(ended?.durationMs, 4886);
  assert.equal(ended?.callId, call);
  assert.ok(ended?.summary.startsWith("The current working directory is empty"));
});

test("a command a subagent starts names the subagent's task as its parent", () => {
  // subagent-resume-after-restart.jsonl: the command of a subagent continued in a new process.
  const started = perRecord("subagent-resume-after-restart")
    .flat()
    .filter((event) => event.type === "task_started");
  assert.deepEqual(
    started.map((event) => [event.taskId, event.kind, event.parentTaskId]),
    [
      ["af22137d3f2cf9aa4", "subagent", null],
      ["bu05w70lu", "command", "af22137d3f2cf9aa4"],
      ["af22137d3f2cf9aa4", "subagent", null],
    ],
  );
});

test("a task no call started names none", () => {
  const made = perRecord("skill-fork-command");
  assert.deepEqual(made[0], [
    {
      type: "task_started",
      taskId: "ac1ab5ef6df9df287",
      run: "5c07e35c-e305-4b08-96df-36fdea364ef7/ac1ab5ef6df9df287",
      kind: "subagent",
      taskType: "local_agent",
      description: "/list-files",
      callId: null,
      agentType: "general-purpose",
      effort: null,
      background: false,
      parentTaskId: null,
    },
  ]);
  assert.deepEqual(made[2], [
    {
      type: "task_ended",
      taskId: "ac1ab5ef6df9df287",
      status: "completed",
      summary: "/list-files",
      durationMs: null,
      calls: null,
      callId: null,
      report: null,
      reportSent: false,
      foldNamed: false,
    },
  ]);
});

test("a stopped task ends as stopped and a failed one as failed", () => {
  const [stopped] = of(events("interrupt"), "task_ended");
  assert.equal(stopped?.status, "stopped");
  assert.equal(stopped?.taskId, "byfb8zlap");
  const failed = events("subagent-api-error-foreground");
  assert.deepEqual(
    of(failed, "task_updated").map((event) => [event.status, event.terminal]),
    [["failed", true]],
  );
  assert.equal(of(failed, "task_ended")[0]?.status, "failed");
  assert.equal(of(failed, "call_ended")[0]?.isError, true);
});

test("a task of a kind the daemon has no word for crosses under the agent's own", () => {
  // `local_workflow` is a `task_type` the TypeScript SDK 0.3.296 names; no recording holds it.
  const translator = new Translator();
  const started = record("background", 28);
  const [other] = of(
    translator.translate({ ...started, task_type: "local_workflow" }),
    "task_started",
  );
  assert.deepEqual([other?.kind, other?.taskType], ["other", "local_workflow"]);
  const { task_type: _, ...untyped } = started;
  const [none] = of(translator.translate(untyped), "task_started");
  assert.deepEqual([none?.kind, none?.taskType], ["other", null]);
});

test("a task says whether it started in the background, and a subagent its type", () => {
  // `subagent_type` and `is_backgrounded` of `SDKTaskStartedMessage` (TypeScript SDK 0.3.296).
  const background = of(events("subagent"), "task_started");
  assert.deepEqual(
    background.map((event) => [event.agentType, event.background]),
    [["general-purpose", true]],
  );
  const foreground = of(events("subagent-foreground"), "task_started");
  assert.deepEqual(
    foreground.map((event) => [event.agentType, event.background]),
    [["general-purpose", false]],
  );
  // A frame with neither field, as a CLI older than them writes it.
  const { subagent_type: _type, is_backgrounded: _flag, ...bare } = record("subagent", 30);
  const [unsaid] = of(new Translator().translate(bare), "task_started");
  assert.deepEqual([unsaid?.agentType, unsaid?.background], [null, null]);
});

test("a task's change that is not its end is not terminal", () => {
  // No recording holds one: the patches are those `SDKTaskUpdatedMessage` declares (TypeScript
  // SDK 0.3.296), a `status` of `running` and an `is_backgrounded` with no status.
  const translator = new Translator();
  const updated = record("background", 45);
  const running = { ...updated, patch: { status: "running" } };
  assert.deepEqual(translator.translate(running), [
    { type: "task_updated", taskId: "bny2rux7d", status: null, terminal: false },
  ]);
  const backgrounded = { ...updated, patch: { is_backgrounded: true } };
  assert.deepEqual(translator.translate(backgrounded), [
    { type: "task_updated", taskId: "bny2rux7d", status: null, terminal: false },
  ]);
  for (const status of ["completed", "failed", "stopped", "killed"]) {
    const [event] = of(translator.translate({ ...updated, patch: { status } }), "task_updated");
    assert.equal(event?.terminal, true, status);
  }
});

test("every change of a task the recordings hold is its end", () => {
  for (const name of sdkRecordings()) {
    for (const event of of(events(name), "task_updated")) {
      assert.equal(event.terminal, true, `${name}: ${event.taskId}`);
    }
  }
});

test("every task that ends had started", () => {
  // A resumed process tells of tasks of the one before it (`stop-close-resume`).
  for (const name of sdkRecordings().filter((found) => found !== "stop-close-resume")) {
    const started = new Set<string>();
    for (const event of events(name)) {
      if (event.type === "task_started") started.add(event.taskId);
      if (event.type === "task_ended" || event.type === "task_updated") {
        assert.ok(started.has(event.taskId), `${name}: ${event.taskId}`);
      }
    }
  }
});

// Compaction, modes, limits.

test("a compaction on request starts, ends and then says what it saved", () => {
  const made = perRecord("compact").slice(73, 77);
  assert.deepEqual(made, [
    [{ type: "compaction_started" }],
    [{ type: "compaction_ended" }],
    [
      {
        type: "session_started",
        sessionId: "b40aff10-44ed-4a7b-9d3c-9cac84134264",
        agentVersion: "2.1.292",
      },
    ],
    [{ type: "compacted", tokensBefore: 20742, tokensAfter: 4995 }],
  ]);
});

test("the set of live background tasks is said whole, without the ambient ones", () => {
  const translator = new Translator();
  const one = record("session-state-shell", 17);
  assert.deepEqual(translator.translate(one), [{ type: "tasks_live", taskIds: ["barbmqsk1"] }]);
  assert.deepEqual(translator.translate(record("session-state-shell", 32)), [
    { type: "tasks_live", taskIds: [] },
  ]);
  // `ambient` as `SDKBackgroundTasksChangedMessage` declares it (sdk.d.ts 0.3.351).
  const [task] = one.tasks as JsonObject[];
  const watched = { ...one, tasks: [task, { ...task, task_id: "bwatcher1", ambient: true }] };
  assert.deepEqual(translator.translate(watched), [{ type: "tasks_live", taskIds: ["barbmqsk1"] }]);
  assert.deepEqual(translator.translate({ ...one, tasks: null }), []);
});

test("an automatic compaction comes before every frame of its turn that shows something", () => {
  const prompt = "8f957d15-1fb5-4203-be70-76ff210b7d09";
  const all = events("auto-compact", [prompt]);
  assert.deepEqual(types(all).slice(0, 6), [
    "session_started",
    "compaction_started",
    "compaction_ended",
    "prompt_taken",
    "compacted",
    "message_started",
  ]);
  assert.deepEqual(of(all, "compacted"), [
    { type: "compacted", tokensBefore: 67900, tokensAfter: 10598 },
  ]);
});

test("a report turn that compacts first shows the compaction before its words", () => {
  const all = events("auto-compact-report-turn");
  const [, report] = turns(all);
  assert.deepEqual(types(report ?? []).slice(0, 8), [
    "task_updated",
    "task_ended",
    "tasks_live",
    "session_started",
    "compaction_started",
    "compaction_ended",
    "compacted",
    "message_started",
  ]);
  assert.deepEqual(of(all, "compacted"), [
    { type: "compacted", tokensBefore: 68175, tokensAfter: 10689 },
  ]);
});

test("a compaction that gives no counts is still said", () => {
  const translator = new Translator();
  const boundary = record("compact", 76);
  const { compact_metadata: _, ...bare } = boundary;
  assert.deepEqual(translator.translate(bare), [
    { type: "compacted", tokensBefore: null, tokensAfter: null },
  ]);
  const partial = { ...boundary, compact_metadata: { pre_tokens: 20742, post_tokens: "few" } };
  assert.deepEqual(translator.translate(partial), [
    { type: "compacted", tokensBefore: 20742, tokensAfter: null },
  ]);
});

test("a compaction starts once however often the agent says it is compacting", () => {
  const translator = new Translator();
  const compacting = record("compact", 73);
  assert.deepEqual(translator.translate(compacting), [{ type: "compaction_started" }]);
  assert.deepEqual(translator.translate(compacting), []);
  assert.deepEqual(translator.translate(record("compact", 74)), [{ type: "compaction_ended" }]);
  assert.deepEqual(translator.translate(record("compact", 74)), []);
});

test("a permission mode report does not end a compaction", () => {
  const translator = new Translator();
  translator.translate(record("compact", 73));
  assert.deepEqual(translator.translate(record("permission-mode-status", 0)), [
    { type: "mode_changed", mode: "bypassPermissions" },
  ]);
  assert.deepEqual(translator.translate(record("compact", 74)), [{ type: "compaction_ended" }]);
});

test("a status of another kind ends a compaction", () => {
  const translator = new Translator();
  translator.translate(record("compact", 73));
  assert.equal(record("compact", 1).status, "requesting");
  assert.deepEqual(translator.translate(record("compact", 1)), [{ type: "compaction_ended" }]);
});

test("a turn's end leaves no compaction behind", () => {
  // The core drops its own at the end of the turn: a second end would be one too many.
  const translator = new Translator();
  translator.translate(record("compact", 73));
  assert.deepEqual(types(translator.translate(record("compact", 79))), ["turn_ended"]);
  assert.deepEqual(translator.translate(record("compact", 74)), []);
  assert.deepEqual(translator.translate(record("compact", 73)), [{ type: "compaction_started" }]);
});

test("every compaction that starts ends, and a status frame alone says nothing", () => {
  for (const name of sdkRecordings()) {
    const all = events(name);
    assert.equal(of(all, "compaction_started").length, of(all, "compaction_ended").length, name);
  }
  assert.deepEqual(perRecord("clear")[1], []);
});

test("a permission mode the agent reports is a change of mode", () => {
  assert.deepEqual(perRecord("permission-mode-status"), [
    [{ type: "mode_changed", mode: "bypassPermissions" }],
    [{ type: "mode_changed", mode: "auto" }],
  ]);
});

test("a rate limit event says the cached limits are stale", () => {
  const made = perRecord("background");
  assert.equal(record("background", 4).type, "rate_limit_event");
  assert.deepEqual(made[4], [{ type: "limits_changed" }]);
});

// Prompts.

const REPLAYS: Readonly<Record<string, readonly string[]>> = {
  "prompt-replay-after-tools": [
    "dc59ce3f-b877-467b-9535-5a6fb31348b0",
    "4e799a6b-e0a9-4841-95b1-aa3b550b4c27",
    "b8405d56-8d14-41d9-a027-a09e1fdbd33b",
  ],
  "prompt-replay-at-init": [
    "33b2a126-789b-411f-93af-4cbacadf7cf6",
    "d54bbe7c-e036-4121-9cea-d9a3742f8c3c",
    "762ccb80-c5a4-429d-9976-d75f881ab266",
  ],
  "prompt-replay-before-notification": [
    "cc90a323-8661-45d6-ace7-cafed382fff6",
    "d0004825-a6e7-41ba-8580-04f39c6540c8",
    "b02397fb-75de-4211-a697-68e5cbf4e152",
  ],
  "prompt-replay-during-tool": [
    "4ef8c440-8292-4cbf-915c-1e94ca72c6c8",
    "eaea963d-d83d-4590-abfb-3a08240cbac8",
    "85f7619c-0926-4d3b-933f-34df46e93125",
  ],
  "prompt-replay-stop-queued": [
    "4a283d93-0990-4e11-99ed-815cb108f013",
    "42decd88-e1fb-4ad0-a509-8fe0832a29f2",
    "ff17e2b8-a01e-4227-83ba-92574bea3994",
  ],
};

for (const [name, sent] of Object.entries(REPLAYS)) {
  test(`a prompt the agent replays is taken, in the order it took them [${name}]`, () => {
    const all = events(name, sent);
    assert.deepEqual(
      of(all, "prompt_taken").map((event) => event.promptId),
      sent,
    );
  });
}

test("a prompt with a turn of its own is taken before that turn's first words", () => {
  for (const name of ["prompt-replay-after-tools", "prompt-replay-at-init"]) {
    const [first, report, second, third] = turns(events(name, REPLAYS[name]));
    for (const turn of [first, second, third]) {
      const kinds = types(turn ?? []).filter((type) => type !== "limits_changed");
      assert.deepEqual(
        kinds.slice(0, 3),
        ["session_started", "prompt_taken", "message_started"],
        name,
      );
    }
    assert.equal(of(report ?? [], "prompt_taken").length, 0, name);
    assert.equal(of(report ?? [], "turn_ended")[0]?.startedBy, "agent", name);
  }
});

test("a prompt taken into a running turn follows the result that took it in", () => {
  const name = "prompt-replay-during-tool";
  const [, report] = turns(events(name, REPLAYS[name]));
  const kinds = types(report ?? []);
  const taken = kinds.indexOf("prompt_taken");
  assert.equal(kinds[taken - 1], "call_ended");
  assert.equal(kinds.at(-1), "turn_ended");
  assert.equal(of(report ?? [], "turn_ended")[0]?.startedBy, "agent");
  assert.equal(of(report ?? [], "prompt_taken")[0]?.promptId, REPLAYS[name]?.[1]);
});

test("a prompt queued behind an interrupted turn is taken by the turn that follows", () => {
  const name = "prompt-replay-stop-queued";
  const [, report, next] = turns(events(name, REPLAYS[name]));
  assert.equal(of(report ?? [], "prompt_taken").length, 0);
  assert.equal(of(report ?? [], "turn_ended")[0]?.ending, "interrupted");
  assert.equal(of(next ?? [], "prompt_taken")[0]?.promptId, REPLAYS[name]?.[1]);
});

test("a replay of a prompt this session did not send gives no event", () => {
  for (const name of Object.keys(REPLAYS)) {
    assert.equal(of(events(name), "prompt_taken").length, 0, name);
  }
  // `/compact` comes back as its output, under an id the daemon never sent.
  const sent = [
    "12fadf24-cb50-46e5-961d-2f25cceb07fc",
    "eb24fc0a-65f1-41af-a20a-50594b50e1d6",
    "ead115be-94e7-4128-bee9-89438856d55e",
  ];
  const made = perRecord("compact", sent);
  assert.deepEqual(
    of(made.flat(), "prompt_taken").map((event) => event.promptId),
    sent,
  );
  assert.equal(record("compact", 78).isReplay, true);
  assert.deepEqual(made[78], []);
});

test("a taken prompt gives nothing else, whatever its record holds", () => {
  const translator = new Translator();
  const wire = record("tools", 24);
  translator.promptSent(wire.uuid as string);
  assert.deepEqual(translator.translate(wire), [
    { type: "prompt_taken", promptId: wire.uuid as string },
  ]);
});

test("what the agent tells itself between two messages gives no event", () => {
  // A hook's feedback, the summary after a compaction, the note of an interrupt, a subagent's
  // prompt: user records that are neither a prompt of the owner's nor a result.
  for (const [name, index] of [
    ["goal", 26],
    ["compact", 77],
    ["auto-compact", 6],
    ["interrupt", 33],
    ["skill-fork", 16],
  ] as const) {
    assert.equal(record(name, index).type, "user");
    assert.deepEqual(perRecord(name)[index], [], `${name} record ${index}`);
  }
});

// Errors.

test("a message about a failed login is an authentication error", () => {
  assert.deepEqual(perRecord("auth-failed")[2], [
    {
      type: "agent_error",
      kind: "authentication",
      category: "authentication_failed",
      text: "Not logged in · Please run /login",
      parentCallId: null,
    },
  ]);
});

test("a turn the login failed holds no word of the agent's and no call", () => {
  // What tells a resume prompt the agent did nothing with, so that its mark is given back (#632).
  const types: string[] = events("auth-failed").map((event) => event.type);
  assert.deepEqual(
    types.filter((type) => ["call_started", "text_delta", "text"].includes(type)),
    [],
  );
});

const API_ERRORS: readonly (readonly [string, "authentication" | "other", string, string])[] = [
  [
    "api-error-401",
    "authentication",
    "authentication_failed",
    "Failed to authenticate. API Error: 401 Synthetic authentication error.",
  ],
  ["server-error", "other", "server_error", "API Error: 529 Overloaded."],
];

for (const [name, kind, category, opening] of API_ERRORS) {
  test(`a failed request is an error under the agent's own category [${name}]`, () => {
    const all = events(name);
    const errors = of(all, "agent_error");
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.kind, kind);
    assert.equal(errors[0]?.category, category);
    assert.equal(errors[0]?.parentCallId, null);
    assert.ok(errors[0]?.text.startsWith(opening), errors[0]?.text);
    // The words are the error's alone: nothing writes them a second time before the result.
    assert.deepEqual(of(all, "text"), []);
    assert.deepEqual(of(all, "text_delta"), []);
    assert.equal(of(all, "turn_ended")[0]?.ending, "error");
    assert.equal(of(all, "turn_ended")[0]?.finalText, errors[0]?.text);
  });
}

test("a subagent's failed request is an error under the call that runs it", () => {
  const made = perRecord("subagent-api-error");
  assert.equal(made[21]?.length, 1);
  const [error] = of(made[21] ?? [], "agent_error");
  assert.equal(error?.kind, "other");
  assert.equal(error?.category, "server_error");
  assert.equal(error?.parentCallId, "toolu_synthetic161");
  assert.ok(error?.text.startsWith("API Error: 529 Overloaded."));
  // The turn that launched it had ended well, and the report turn does too.
  assert.deepEqual(
    of(made.flat(), "turn_ended").map((event) => event.ending),
    ["done", "done"],
  );
});

test("an error message gives no text and no call, whatever it holds", () => {
  const translator = new Translator();
  const wire = record("auth-failed", 2);
  const base = wire.message as JsonObject;
  const use = { type: "tool_use", id: "toolu_000", name: "Bash", input: {} };
  const content = [...(base.content as JsonObject[]), use];
  assert.deepEqual(types(translator.translate({ ...wire, message: { ...base, content } })), [
    "agent_error",
  ]);
});

test("an error message with no words is an error with none", () => {
  const translator = new Translator();
  const wire = record("auth-failed", 2);
  const message = { ...(wire.message as JsonObject), content: [] };
  const [error] = of(translator.translate({ ...wire, message }), "agent_error");
  assert.equal(error?.text, "");
  assert.equal(error?.kind, "authentication");
});

// Turns, over every recording.

test("every result gives exactly one end of turn", () => {
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    perRecord(name).forEach((made, index) => {
      const ends = of(made, "turn_ended").length;
      assert.equal(ends, wire[index]?.type === "result" ? 1 : 0, `${name} record ${index}`);
      // A command that set the effort says so first.
      const effort = of(made, "effort_changed").length;
      if (ends === 1) assert.equal(made.length, 1 + effort, `${name} record ${index}`);
    });
  }
});

test("the first record of a turn that Python's session starts it on gives an event", () => {
  // A turn starts on the first stream event, assistant, user or result record that no prompt's
  // replay accounts for and no call runs, or on a compaction when a prompt is waiting. A turn
  // starts on an event, so that record must give one, or the reply would open late.
  const starting = new Set(["stream_event", "assistant", "user", "result"]);
  for (const name of sdkRecordings()) {
    const wire = sdkRecords(name);
    const sent = wire
      .filter((entry) => entry.type === "user" && entry.isReplay === true)
      .map((entry) => entry.uuid as string);
    let open = false;
    perRecord(name, sent).forEach((made, index) => {
      const entry = wire[index];
      const taken = made.some((event) => event.type === "prompt_taken");
      const compaction = made.some(
        (event) => event.type === "compaction_started" || event.type === "compacted",
      );
      const frame = starting.has(entry?.type as string) && !entry?.parent_tool_use_id && !taken;
      if (frame && !open) {
        assert.ok(made.length > 0, `${name} record ${index} starts a turn and gives no event`);
      }
      if (frame || compaction) open = true;
      if (entry?.type === "result") open = false;
    });
  }
});

// A background subagent's hand-back (`subagent-handback`, recorded on 2026-10-10 with
// `@anthropic-ai/claude-agent-sdk` 0.3.296, Claude Code 2.1.296, the owner's setting sources
// loaded). The subagent's report reaches the main agent as a `user` record whose `origin` is a
// peer with the task's id, which starts a turn; the task's own notification then gets a turn
// that does nothing: an `init`, then a `result` with `num_turns` 0 and no text.

test("a subagent's hand-back names the task whose report the turn is", () => {
  const all = events("subagent-handback");
  const started = of(all, "task_started").find((event) => event.taskType === "local_agent");
  assert.ok(started);
  assert.deepEqual(of(all, "report_started"), [{ type: "report_started", taskId: started.taskId }]);
  // Before the first word of the turn it opens, and after the turn before it has ended.
  const at = all.findIndex((event) => event.type === "report_started");
  const ended = all.findIndex((event) => event.type === "turn_ended");
  const worded = all.findIndex((event, index) => index > at && event.type === "text_started");
  assert.ok(ended < at && at < worded);
});

// Another of the owner's sessions writes (`peer-message`, recorded on 2026-10-28 with
// `@anthropic-ai/claude-agent-sdk` 0.3.312, Claude Code 2.1.312, the receiver idle and in
// bypass as the sender was). The record is replayed although it opens the turn from idle, with
// the envelope stripped into `origin.body`, and the turn's `result` carries the same origin.

test("another session's message is its body, before the first word of the turn it opens", () => {
  const all = events("peer-message");
  const said = of(all, "peer_message");
  assert.deepEqual(said, [
    {
      type: "peer_message",
      text:
        "Please run the migration tests on the branch I just pushed and reply with the single " +
        "word KESTREL.\nSecond line: a <b>tag</b>, a `code span` and the word here.",
    },
  ]);
  const at = all.findIndex((event) => event.type === "peer_message");
  const ended = all.findIndex((event) => event.type === "turn_ended");
  const worded = all.findIndex((event, index) => index > at && event.type === "text_started");
  assert.ok(ended < at && at < worded);
  assert.equal(of(all, "turn_ended").at(-1)?.startedBy, "agent");
});

test("a peer record with no body shows nothing, and a task's hand-back stays a report", () => {
  const translator = new Translator();
  const peer = (origin: JsonObject) =>
    translator.translate({
      type: "user",
      message: { role: "user", content: "Another Claude session sent a message: ..." },
      parent_tool_use_id: null,
      uuid: "u-1",
      isReplay: true,
      origin,
    });
  assert.deepEqual(peer({ kind: "peer", from: "uds:/tmp/cc-socks/1.sock" }), []);
  assert.deepEqual(peer({ kind: "peer", from: "x", senderTaskId: "t-1", body: "done" }), [
    { type: "report_started", taskId: "t-1" },
  ]);
});

test("a subagent's end carries its words apart from the note the summary is", () => {
  const all = events("subagent-handback");
  const ends = of(all, "task_ended");
  const agent = of(all, "task_started").find((event) => event.taskType === "local_agent");
  assert.ok(agent);
  const own = ends.find((event) => event.taskId === agent.taskId);
  assert.equal(own?.report, "subagent-ok");
  assert.equal(own?.reportSent, true);
  assert.ok(own?.summary.startsWith("This agent's report was delivered"));
  // A command says no words of a subagent's.
  assert.ok(ends.filter((event) => event.taskId !== agent.taskId).every((e) => e.report === null));
});

test("a hand-back with no text shows no words, never the note for Claude", () => {
  const records = sdkRecords("subagent-handback").map((record) =>
    record.type === "system" &&
    record.subtype === "task_notification" &&
    "handback_report" in record
      ? { ...record, handback_report: {} }
      : record,
  );
  const translator = new Translator();
  const all = records.flatMap((record) => translator.translate(record));
  const agent = of(all, "task_started").find((event) => event.taskType === "local_agent");
  const own = of(all, "task_ended").find((event) => event.taskId === agent?.taskId);
  assert.equal(own?.report, null);
});

test("an end that did not complete carries no words, a report handed back included", () => {
  const all = sdkRecords("subagent-handback");
  const agent = of(events("subagent-handback"), "task_started").find(
    (event) => event.taskType === "local_agent",
  );
  // `summary` alone for a run with no hand-back: the key the recording holds goes.
  const reportOf = (status: string, summary?: string) => {
    const translator = new Translator();
    const records = all.map((record) => {
      if (record.subtype !== "task_notification" || record.task_id !== agent?.taskId) return record;
      if (summary === undefined) return { ...record, status };
      const { handback_report: _, ...rest } = record;
      return { ...rest, status, summary };
    });
    const own = records.flatMap((record) => translator.translate(record));
    const end = of(own, "task_ended").find((event) => event.taskId === agent?.taskId);
    return [end?.status, end?.report, end?.reportSent];
  };
  for (const status of ["failed", "stopped", "killed"]) {
    // With no hand-back the summary is an error, or the task's description.
    assert.deepEqual(reportOf(status, "API Error: overloaded"), [status, null, false]);
    assert.deepEqual(reportOf(status), [status, null, false]);
  }
  assert.deepEqual(reportOf("completed", "Done."), ["completed", "Done.", false]);
});

test("a notification with a status the seam has no word for ends the task as completed", () => {
  const notification = sdkRecords("subagent-handback").find(
    (found) => found.type === "system" && found.subtype === "task_notification",
  );
  assert.ok(notification);
  const [ended] = of(
    new Translator().translate({ ...notification, status: "paused" }),
    "task_ended",
  );
  assert.equal(ended?.status, "completed");
});

test("a message from a peer that names no task of the session starts no report", () => {
  const peer = sdkRecords("subagent-handback").find(
    (found) => found.type === "user" && typeof found.origin === "object" && found.origin !== null,
  );
  assert.ok(peer);
  const origin = { ...(peer.origin as JsonObject) };
  delete origin.senderTaskId;
  // Another session's message: shown, never a report.
  assert.deepEqual(new Translator().translate({ ...peer, origin }), [
    { type: "peer_message", text: String(origin.body) },
  ]);
  assert.deepEqual(new Translator().translate({ ...peer, origin: { kind: "channel" } }), []);
});

test("a turn's end says how many steps the agent took, none for a turn that did nothing", () => {
  const ends = of(events("subagent-handback"), "turn_ended");
  assert.deepEqual(
    ends.map((event) => [event.startedBy, event.steps, event.finalText === ""]),
    [
      ["owner", 3, false],
      ["agent", 1, false],
      ["agent", 0, true],
      ["agent", 1, false],
    ],
  );
});

test("a result that names no count of steps reads as one that took some", () => {
  const result = sdkRecords("tools").find((found) => found.type === "result");
  assert.ok(result);
  const { num_turns: _, ...bare } = result;
  const [ended] = of(new Translator().translate(bare), "turn_ended");
  assert.equal(ended?.steps, null);
});

// A process resumed after `/stop` closed the one that ran a background subagent (// `stop-close-resume`, recorded on 2026-10-18 with `@anthropic-ai/claude-agent-sdk` 0.3.302,
// Claude Code 2.1.302 and the daemon's options, the owner's prompt sent as the process opened):
// the task's notification says `stopped`, a result with `num_turns` 0 and no text follows, and
// only then the turn of the prompt.

test("a resumed process tells of the task it lost, then ends a turn that did nothing", () => {
  const all = events("stop-close-resume");
  const [ended] = of(all, "task_ended");
  assert.equal(ended?.status, "stopped");
  assert.match(ended?.summary ?? "", /didn't finish before the previous session ended/);
  assert.deepEqual(
    of(all, "turn_ended").map((event) => [event.startedBy, event.steps, event.finalText]),
    [
      ["agent", 0, ""],
      ["owner", 1, "OK"],
    ],
  );
  const notified = all.findIndex((event) => event.type === "task_ended");
  const empty = all.findIndex((event) => event.type === "turn_ended");
  assert.ok(notified < empty);
});

// A background subagent that ends while a turn runs, recorded on 2026-10-15 with
// `@anthropic-ai/claude-agent-sdk` 0.3.300, Claude Code 2.1.300 and the daemon's options: the
// turn that takes the notification replays it as a `user` record whose origin names the run
// (`task-end-in-turn-folded`); a turn that does not take it leaves nothing, and Claude Code
// opens a turn of its own for it (`task-end-in-turn-unfolded`).

test("a notification folded into a turn names the task whose run it reports", () => {
  const all = events("task-end-in-turn-folded");
  const agent = of(all, "task_started").find((event) => event.taskType === "local_agent");
  assert.ok(agent);
  assert.deepEqual(of(all, "notification_folded"), [
    { type: "notification_folded", taskId: agent.taskId },
  ]);
  // After the task's end and before the turn's: the core clears its wait on it there.
  const folded = all.findIndex((event) => event.type === "notification_folded");
  const ended = all.findIndex(
    (event) => event.type === "task_ended" && event.taskId === agent.taskId,
  );
  assert.ok(ended < folded && folded < all.findIndex((event) => event.type === "turn_ended"));
});

test("a task's end says whether its run is known, so a fold can be named", () => {
  const ends = (name: string) => of(events(name), "task_ended").map((event) => event.foldNamed);
  assert.deepEqual(ends("task-end-in-turn-unfolded"), [true, true]);
  // Recorded before Claude Code gave runs an id: nothing can be named.
  assert.deepEqual(ends("background"), [false]);
});

test("a task whose notification no turn took gives no folded notification", () => {
  assert.deepEqual(of(events("task-end-in-turn-unfolded"), "notification_folded"), []);
});

test("a Monitor's line folded into a turn names no run, so no task", () => {
  assert.deepEqual(of(events("background-forms"), "notification_folded"), []);
});

// A Monitor that ends while a turn runs, recorded on 2026-10-20 with
// `@anthropic-ai/claude-agent-sdk` 0.3.303, Claude Code 2.1.303 and the daemon's options. One
// that reaches its deadline ends `stopped`, and the turn takes the expiry as one of its lines, with
// no run (`monitor-expired-in-turn`); one whose command exits ends `completed`, and the turn takes
// its lines and then its notification, which names the run (`monitor-ended-in-turn`). Both start
// as `local_bash`.

test("a task that ends stopped cannot be named in a fold: none comes for it", () => {
  const all = events("monitor-expired-in-turn");
  const monitor = of(all, "task_started").find((event) => event.description === "idle watch");
  assert.ok(monitor);
  const ends = of(all, "task_ended").map((event) => [
    event.taskId === monitor.taskId,
    event.status,
    event.foldNamed,
  ]);
  assert.deepEqual(
    ends.filter(([own]) => own),
    [[true, "stopped", false]],
  );
  assert.ok(
    ends.filter(([own]) => !own).every(([, status, named]) => status !== "completed" || named),
  );
  assert.deepEqual(of(all, "notification_folded"), []);
});

test("a Monitor whose command exits in a turn is named by the fold of its notification", () => {
  const all = events("monitor-ended-in-turn");
  const monitor = of(all, "task_started").find((event) => event.description === "tick watch");
  assert.ok(monitor);
  const [ended] = of(all, "task_ended").filter((event) => event.taskId === monitor.taskId);
  assert.equal(ended?.foldNamed, true);
  assert.deepEqual(of(all, "notification_folded"), [
    { type: "notification_folded", taskId: monitor.taskId },
  ]);
});

// The model a call's agent ran on: `resolvedModel` of the Agent call's `tool_use_result`
// (Claude Code 2.1.286, `subagent`, `subagent-foreground`), whatever the model of the main thread:
// the head of an agent names its model always (agents design, Q2).

/** The `call_ended` events of a recording whose main thread ran on `model`. */
function agentEnds(name: string, model: string | null): EventOf<"call_ended">[] {
  const translator = new Translator();
  const ended: EventOf<"call_ended">[] = [];
  for (const wire of sdkRecords(name)) {
    let record = wire;
    if (model !== null && wire.type === "assistant" && wire.parent_tool_use_id === null) {
      record = { ...wire, message: { ...(wire.message as JsonObject), model } };
    }
    ended.push(...of(translator.translate(record), "call_ended"));
  }
  return ended;
}

test("a background agent's launch ends its call with the model the agent ran on, whatever the session's", () => {
  for (const model of ["claude-sonnet-5-5", null]) {
    const launched = agentEnds("subagent", model).find((e) => e.output?.startsWith("Async agent"));
    assert.equal(launched?.model, HAIKU, String(model));
  }
});

test("a foreground agent ends its call with the model it ran on, on the session's own model too", () => {
  for (const model of ["claude-sonnet-5-5", null]) {
    const ended = agentEnds("subagent-foreground", model).filter((e) => e.model !== null);
    assert.deepEqual(
      ended.map((e) => e.model),
      [HAIKU],
      String(model),
    );
  }
});

test("a result that names no model ends its call with none", () => {
  const translator = new Translator();
  for (const wire of sdkRecords("subagent")) {
    let record = wire;
    if (wire.tool_use_result !== undefined && wire.tool_use_result !== null) {
      const { resolvedModel: _gone, ...rest } = wire.tool_use_result as JsonObject;
      record = { ...record, tool_use_result: rest };
    }
    for (const event of of(translator.translate(record), "call_ended"))
      assert.equal(event.model, null);
  }
});

// `agent-effort.jsonl`: a background agent asked with `effort: "low"`, Claude Code 2.1.352,
// TypeScript SDK 0.3.352 (2026-12-19, scrubbed): the effort is in the Agent call's input alone.

test("a task takes the effort its Agent call asked for, by the call's id", () => {
  const [started] = of(events("agent-effort"), "task_started");
  assert.equal(started?.agentType, "implementer");
  assert.equal(started?.effort, "low");
});

test("a task whose call asked no effort, or a task of no call, has none", () => {
  const records = sdkRecords("agent-effort");
  const call = records[0] as JsonObject;
  const message = call.message as JsonObject;
  const [use = {}] = message.content as JsonObject[];
  const { effort: _gone, ...input } = use.input as JsonObject;
  const bare = { ...call, message: { ...message, content: [{ ...use, input }] } };
  const translator = new Translator();
  translator.translate(bare);
  assert.equal(of(translator.translate(records[1] as JsonObject), "task_started")[0]?.effort, null);
  const { tool_use_id: _call, ...orphan } = records[1] as JsonObject;
  assert.equal(of(new Translator().translate(orphan), "task_started")[0]?.effort, null);
  // Not a level: a number, a sentence, a word too long to be one.
  for (const effort of [3, "very high", "x".repeat(33), "", "high\n"]) {
    const odd = { ...use, input: { ...input, effort } };
    const other = new Translator();
    other.translate({ ...call, message: { ...message, content: [odd] } });
    assert.equal(
      of(other.translate(records[1] as JsonObject), "task_started")[0]?.effort,
      null,
      String(effort),
    );
  }
  // Every level `AgentInput.effort` declares is one.
  for (const effort of ["low", "medium", "high", "xhigh", "max"]) {
    const named = { ...use, input: { ...input, effort } };
    const other = new Translator();
    other.translate({ ...call, message: { ...message, content: [named] } });
    assert.equal(of(other.translate(records[1] as JsonObject), "task_started")[0]?.effort, effort);
  }
});

test("only an Agent call's effort goes to its task: another tool's input is not an agent's effort", () => {
  const records = sdkRecords("agent-effort");
  const call = records[0] as JsonObject;
  const message = call.message as JsonObject;
  const [use = {}] = message.content as JsonObject[];
  const translator = new Translator();
  translator.translate({ ...call, message: { ...message, content: [{ ...use, name: "Bash" }] } });
  assert.equal(of(translator.translate(records[1] as JsonObject), "task_started")[0]?.effort, null);
});

test("an effort of a call that ended is not given to a later task", () => {
  const records = sdkRecords("agent-effort");
  const translator = new Translator();
  for (const wire of records.slice(0, 3)) translator.translate(wire);
  const again = translator.translate(records[1] as JsonObject);
  assert.equal(of(again, "task_started")[0]?.effort, null);
});

test("a call's effort is read once, by its task: a call that never ends keeps none", () => {
  // `memory.efforts` would hold the entry of a call whose result never comes.
  const records = sdkRecords("agent-effort");
  const translator = new Translator();
  translator.translate(records[0] as JsonObject);
  assert.equal(
    of(translator.translate(records[1] as JsonObject), "task_started")[0]?.effort,
    "low",
  );
  assert.equal(of(translator.translate(records[1] as JsonObject), "task_started")[0]?.effort, null);
});

test("a task's end carries the calls the agent made, none when it reports none", () => {
  const [ended] = of(events("agent-effort"), "task_ended");
  assert.equal(ended?.calls, 1);
  const records = sdkRecords("agent-effort");
  const notification = records[4] as JsonObject;
  const { usage: _usage, ...bare } = notification;
  assert.equal(of(new Translator().translate(bare), "task_ended")[0]?.calls, null);
  const odd = { ...notification, usage: { tool_uses: "many", duration_ms: 5 } };
  assert.equal(of(new Translator().translate(odd), "task_ended")[0]?.calls, null);
});

// `effort-model-commands.jsonl`: `/effort low`, `/model haiku`, `/model sonnet` and an ordinary
// prompt, Claude Code 2.1.301, TypeScript SDK 0.3.301 (2026-10-16). The command turns end with a
// result that names the command in `local_command`; the level only the result's text says.

function resultEvents(wire: JsonObject): SessionEvent[] {
  return new Translator().translate(wire);
}

test("an effort command's result gives the level it set before the turn's end", () => {
  const made = resultEvents(record("effort-model-commands", 2));
  assert.deepEqual(types(made), ["effort_changed", "turn_ended"]);
  assert.deepEqual(of(made, "effort_changed"), [{ type: "effort_changed", level: "low" }]);
});

test("a model command's result says no level, the CLI's text naming none", () => {
  for (const index of [5, 8]) {
    assert.deepEqual(of(resultEvents(record("effort-model-commands", index)), "effort_changed"), [
      { type: "effort_changed", level: null },
    ]);
  }
});

test("an ordinary turn's result changes no effort", () => {
  assert.deepEqual(types(resultEvents(record("effort-model-commands", 11))), ["turn_ended"]);
});

for (const [command, text, level] of [
  ["effort", "Effort level set to auto (this session only)", "auto"],
  ["effort", "Set effort level to HIGH (this session only): Comprehensive", "high"],
  ["effort", "\u0085Set effort level to high", "high"],
  ["model", "Set model to Opus with xhigh effort", "xhigh"],
  ["model", "Set model to `Sonnet 5` for this session only", null],
] as const) {
  test(`a ${command} result [${text}] gives the level ${level}`, () => {
    const wire = { ...record("effort-model-commands", 2), local_command: command, result: text };
    assert.deepEqual(of(resultEvents(wire), "effort_changed"), [{ type: "effort_changed", level }]);
  });
}

for (const [command, text] of [
  // The command read a level instead of setting one, or failed.
  ["effort", "Current effort level: high"],
  ["model", "Model 'nope' not found"],
  ["effort", "﻿Set effort level to high"],
  // The text of any other turn is the model's, which what the agent read can shape.
  ["usage", "Set effort level to low (this session only): Quick"],
  [null, "Set effort level to low (this session only): Quick"],
] as const) {
  test(`a ${command} result [${text}] changes no effort`, () => {
    const { local_command: _, ...base } = record("effort-model-commands", 2);
    const wire =
      command === null
        ? { ...base, result: text }
        : { ...base, local_command: command, result: text };
    assert.deepEqual(of(resultEvents(wire), "effort_changed"), []);
  });
}

// A refusal and the model that answers instead: `model-refusal-fallback.jsonl` and
// `model-refusal-no-fallback.json` are written by hand to the shapes of `SDKModelRefusal*Message`
// in the SDK's `sdk.d.ts` (0.3.304); the words of the first were measured on Claude Code 2.1.302
// (2026-10-22), and the second holds the empty `content` measured on 2.1.258.

const FALLBACK_AT = 8;
const NO_FALLBACK_AT = 2;
const REFUSED_WORDS = (record("model-refusal-fallback", FALLBACK_AT).content as string).slice(
  0,
  40,
);

test("a fallback after a refusal gives the agent's words, the model asked and the retraction", () => {
  const made = perRecord("model-refusal-fallback")[FALLBACK_AT] as SessionEvent[];
  const refused = of(made, "model_refused");
  assert.equal(refused.length, 1);
  assert.equal(refused[0]?.text.slice(0, 40), REFUSED_WORDS);
  assert.ok(refused[0]?.text.endsWith("Details: `[cyber]`"));
  assert.deepEqual(
    { ...refused[0], text: "" },
    {
      type: "model_refused",
      text: "",
      originalModel: "claude-opus-5-5",
      category: "cyber",
      retracted: true,
    },
  );
});

test("a fallback of the session moves the model the turn-end message names", () => {
  const made = perRecord("model-refusal-fallback")[FALLBACK_AT] as SessionEvent[];
  assert.deepEqual(of(made, "model_changed"), [
    { type: "model_changed", model: "claude-opus-4-8" },
  ]);
});

test("a fallback of one agent alone leaves the model of the session", () => {
  const wire = { ...record("model-refusal-fallback", FALLBACK_AT), scope: "local" };
  assert.deepEqual(of(translated([wire]), "model_changed"), []);
  assert.equal(of(translated([wire]), "model_refused").length, 1);
});

test("a fallback from an older CLI, with no scope, is the session's", () => {
  const { scope: _, ...wire } = record("model-refusal-fallback", FALLBACK_AT);
  assert.deepEqual(of(translated([wire]), "model_changed"), [
    { type: "model_changed", model: "claude-opus-4-8" },
  ]);
});

test("a fallback that retracted nothing says so", () => {
  for (const retracted_message_uuids of [[], undefined]) {
    const wire = { ...record("model-refusal-fallback", FALLBACK_AT), retracted_message_uuids };
    assert.equal(of(translated([wire]), "model_refused")[0]?.retracted, false);
  }
});

test("a refusal with no fallback gives its fields, and no model change", () => {
  const made = perRecord("model-refusal-no-fallback")[NO_FALLBACK_AT];
  assert.deepEqual(made, [
    {
      type: "model_refused",
      text: "",
      originalModel: "claude-opus-5-5",
      category: "cyber",
      retracted: false,
    },
  ]);
});

test("a refusal names no category when the API gave none", () => {
  const wire = {
    ...record("model-refusal-no-fallback", NO_FALLBACK_AT),
    api_refusal_category: null,
  };
  assert.equal(of(translated([wire]), "model_refused")[0]?.category, null);
});

test("a refusal record with no original model gives no event", () => {
  const { original_model: _, ...wire } = record("model-refusal-no-fallback", NO_FALLBACK_AT);
  assert.deepEqual(translated([wire]), []);
});

// The agent's guess at the owner's next prompt (`prompt-suggestion`, recorded on 2026-11-08 with
// `@anthropic-ai/claude-agent-sdk` 0.3.319, Claude Code 2.1.319, `promptSuggestions` on, #151):
// none after the first turn, one after each later turn, a short time after its `result`.

test("a prompt suggestion is an event of its own, after the end of the turn it follows", () => {
  const all = events("prompt-suggestion");
  assert.deepEqual(
    of(all, "next_prompt").map((event) => event.text),
    ["commit this", "commit this"],
  );
  const kinds = types(all);
  const ends = kinds.flatMap((kind, at) => (kind === "turn_ended" ? [at] : []));
  const suggested = kinds.flatMap((kind, at) => (kind === "next_prompt" ? [at] : []));
  assert.equal(ends.length, 3);
  // The first turn has none; each later suggestion comes after an end and before the next turn.
  assert.ok(suggested.every((at) => ends.some((end) => end < at)));
  assert.ok((ends[1] ?? 0) < (suggested[0] ?? 0) && (suggested[0] ?? 0) < (ends[2] ?? 0));
  assert.ok((ends[2] ?? 0) < (suggested[1] ?? 0));
});

test("a prompt suggestion with no text gives no event", () => {
  const wire = sdkRecords("prompt-suggestion").find((entry) => entry.type === "prompt_suggestion");
  assert.ok(wire);
  assert.deepEqual(translated([{ ...wire, suggestion: "" }]), []);
  assert.deepEqual(translated([{ ...wire, suggestion: "  " }]), []);
});

// A Read of a PNG (`read-image.jsonl`, Claude Code 2.1.331 with the TypeScript SDK 0.3.330,
// 2026-11-24, E2 design 3.1): the result's `content` is a list with one base64 image block, and the
// call's `tool_use_result` is the Read tool's own shape, which is not read.
test("a result's base64 image block gives the call's image, decoded", () => {
  const ended = of(events("read-image"), "call_ended");
  assert.equal(ended.length, 1);
  const [call] = ended;
  assert.ok(call);
  assert.equal(call.callId, "toolu_01SyntheticImageRead");
  assert.equal(call.images.length, 1);
  const [image] = call.images;
  assert.ok(image);
  assert.equal(image.mediaType, "image/png");
  assert.ok(image.data instanceof Uint8Array);
  assert.equal(image.data.length, 113);
  assert.deepEqual([...image.data.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test("a call whose result holds no image has none", () => {
  for (const name of sdkRecordings()) {
    if (name === "read-image") continue;
    for (const call of of(events(name), "call_ended")) assert.deepEqual(call.images, [], name);
  }
});

function resultOf(content: unknown): SessionEvent[] {
  return new Translator().translate({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t-1", content }] },
    parent_tool_use_id: null,
    uuid: "00000000-0000-4000-8000-000000000001",
    session_id: "00000000-0000-4000-8000-000000000002",
  });
}

test("only a base64 source of an image type is an image", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
  const [event] = resultOf([
    { type: "text", text: "shot" },
    { type: "image", source: { type: "base64", media_type: "image/webp", data: png } },
    { type: "image", source: { type: "url", url: "https://example.test/a.png" } },
    { type: "image", source: { type: "base64", media_type: "application/pdf", data: png } },
    { type: "image", source: { type: "base64", data: png } },
    { type: "text", text: "after", source: { type: "base64", media_type: "image/png", data: png } },
  ]);
  assert.ok(event && event.type === "call_ended");
  assert.equal(event.output, "shot\n\n\n\n\nafter");
  assert.deepEqual(event.images, [
    { mediaType: "image/webp", data: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) },
  ]);
  assert.deepEqual((resultOf("plain")[0] as EventOf<"call_ended">).images, []);
});

// An MCP tool's call is worded as the terminal words it (Claude Code 2.1.332, measured 2026-11-27:
// `<server's name> - <tool> (MCP)`). The server names are those of the init of `read-image`
// (Claude Code 2.1.330, TypeScript SDK 0.3.330, `SDKSystemMessage.mcp_servers[].name`), since
// the call's own name carries them normalized.

/** The events of a call to `toolName` made after the init of `read-image`, which lists the servers. */
function mcpCall(toolName: string): EventOf<"call_started"> {
  const records = sdkRecords("read-image");
  const init = record("read-image", 5);
  const read = structuredClone(record("read-image", 41));
  const block = (read.message as { content: JsonObject[] }).content[0] as JsonObject;
  block.name = toolName;
  const [event] = of(translated([init, read]), "call_started");
  assert.ok(event, `no call in ${records.length} records`);
  return event;
}

test("a call to a claude.ai connector's tool is worded by the connector's name", () => {
  assert.equal(
    mcpCall("mcp__claude_ai_Example_Docs__batch").verb,
    "claude.ai Example Docs - batch (MCP)",
  );
});

test("a call to a plugin's tool is worded by the plugin server's name", () => {
  assert.equal(
    mcpCall("mcp__plugin_example-plugin_example__resolve-library-id").verb,
    "plugin:example-plugin:example - resolve-library-id (MCP)",
  );
});

test("a tool name that holds the separator keeps all of it", () => {
  assert.equal(
    mcpCall("mcp__claude_ai_Example_Docs__list__all").verb,
    "claude.ai Example Docs - list__all (MCP)",
  );
});

test("a call to a server the init did not list is worded by the name as written", () => {
  assert.equal(mcpCall("mcp__other_server__go").verb, "other_server - go (MCP)");
});

test("a call that names no server and no tool keeps its name", () => {
  for (const name of ["mcp__", "mcp__server", "mcp__server__", "Read"]) {
    assert.equal(mcpCall(name).verb, undefined, name);
  }
});

test("the daemon's own server keeps the tool's name", () => {
  assert.equal(mcpCall("mcp__pardner__share_file").verb, undefined);
});

test("a call before any init is worded by the name as written", () => {
  const [event] = of(
    translated([
      {
        ...structuredClone(record("read-image", 41)),
        message: {
          content: [
            { type: "tool_use", id: "t-1", name: "mcp__claude_ai_Example_Docs__batch", input: {} },
          ],
        },
      },
    ]),
    "call_started",
  );
  assert.equal(event?.verb, "claude_ai_Example_Docs - batch (MCP)");
});

// A call being prepared: the file a call writes, as the model writes its input (`edit-write.jsonl`, Claude Code 2.1.286).

test("a call that writes a file is told while its input is written, as soon as the path is whole", () => {
  const told = perRecord("edit-write").flatMap((group, index) =>
    of(group, "call_preparing").map((event) => ({ index, ...event })),
  );
  const call = (index: number, callId: string, toolName: string, file: string) => ({
    index,
    type: "call_preparing",
    callId,
    toolName,
    path: `${PROJECT}/${file}`,
  });
  // Each at the delta that closes the path's string, before the call's own record (51, 133, 171 and 209). The Read between
  // them writes no file.
  assert.deepEqual(told, [
    call(36, "toolu_01LNsPBgUNiNWFnk216PQs6q", "Write", "new.txt"),
    call(123, "toolu_01UGwcwQUu5z8LDz4ucFDRL4", "Edit", "notes.txt"),
    call(162, "toolu_01G23oPQ4Pz1p1Srsji7xLzs", "Edit", "notes.txt"),
    call(201, "toolu_01TQ1b4tnjwrCYfjLJguyfGF", "Write", "notes.txt"),
  ]);
});

/**
 * The events of a call of `edit-write.jsonl`'s first block (record 27) under the tool `name`, its input streamed as `chunks`
 * in deltas of the recorded shape (record 28). `parent` is the call of a subagent's stream.
 */
function prepared(
  chunks: readonly string[],
  name = "Write",
  parent: string | null = null,
): SessionEvent[] {
  const translator = new Translator();
  const start = record("edit-write", 27);
  const delta = record("edit-write", 28);
  const inner = start.event as JsonObject;
  const piece = delta.event as JsonObject;
  return [
    {
      ...start,
      parent_tool_use_id: parent,
      event: { ...inner, content_block: { ...(inner.content_block as JsonObject), name } },
    },
    ...chunks.map((partial_json) => ({
      ...delta,
      parent_tool_use_id: parent,
      event: { ...piece, delta: { type: "input_json_delta", partial_json } },
    })),
  ].flatMap((one) => translator.translate(one));
}

const pathsOf = (all: readonly SessionEvent[]) => of(all, "call_preparing").map((e) => e.path);

test("the path is read past the finished values of other keys, however the input is cut, once", () => {
  const input = JSON.stringify({
    replace_all: false,
    count: -1.5e3,
    none: null,
    note: 'a "quoted" word, a } and a ]',
    nested: { list: ["]", { "}": "{" }] },
    file_path: '/tmp/My Notes/caf\u00e9 "1".txt',
    content: "x",
  });
  const wanted = ['/tmp/My Notes/caf\u00e9 "1".txt'];
  assert.deepEqual(pathsOf(prepared([input])), wanted, "whole");
  assert.deepEqual(pathsOf(prepared([...input])), wanted, "a character a delta");
  // An escape cut in two, as `\u00e9` written by its code.
  assert.deepEqual(pathsOf(prepared(['{"file_path":"/a/\\', "u00", 'e9.txt"', "}"])), [
    "/a/\u00e9.txt",
  ]);
  assert.deepEqual(pathsOf(prepared(['{ "file_path" : "/a" ', ', "content": "b" }', ""])), ["/a"]);
});

test("a NotebookEdit's path is its notebook's, and a tool that writes no file is not told", () => {
  assert.deepEqual(pathsOf(prepared(['{"notebook_path":"/a.ipynb"}'], "NotebookEdit")), [
    "/a.ipynb",
  ]);
  for (const name of ["Read", "Bash", "Agent", "mcp__files__write"])
    assert.deepEqual(prepared(['{"file_path":"/a.txt"}'], name), [], name);
});

test("an input with no path as text, or with a value longer than a path before it, tells nothing", () => {
  const long = "x".repeat(5_000);
  const cases: Record<string, readonly string[]> = {
    "a long text first": [JSON.stringify({ content: long, file_path: "/a" })],
    "a long text first, piece by piece": ['{"content":"', long, '","file_path":"/a"}'],
    "a long list first": [JSON.stringify({ edits: [long], file_path: "/a" })],
    "a long path": [JSON.stringify({ file_path: `/${long}` })],
    "an empty path": ['{"file_path":""}'],
    "a blank path": ['{"file_path":"  "}'],
    "a path that is no text": ['{"file_path":7}'],
    "no path": ['{"content":"a"}'],
    "no object": ['["/a"]'],
    "a broken escape": ['{"file_path":"\\x"}'],
  };
  for (const [name, chunks] of Object.entries(cases)) assert.deepEqual(prepared(chunks), [], name);
  // The longest path a system takes is read.
  const path = `/${"x".repeat(4_000)}`;
  assert.deepEqual(pathsOf(prepared([JSON.stringify({ file_path: path })])), [path]);
});

test("a subagent's stream prepares no call of the session's", () => {
  assert.deepEqual(prepared(['{"file_path":"/a"}'], "Write", "toolu_parent"), []);
});

test("a turn cut mid-input tells no call, and nothing of its input joins the next message", () => {
  // The Write of `new.txt` cut before the delta that closes its path (record 36).
  const cut = (...after: readonly number[]) => {
    const translator = new Translator();
    return [3, 27, 28, 29, 30, 31, 32, 33, 34, 35, ...after].flatMap((index) =>
      of(translator.translate(record("edit-write", index)), "call_preparing"),
    );
  };
  assert.deepEqual(cut(), []);
  assert.deepEqual(cut(36).length, 1, "the same records, not cut");
  assert.deepEqual(cut(57, 36), [], "another message started");
  assert.deepEqual(cut(230, 36), [], "the turn ended");
  assert.deepEqual(cut(66, 36), [], "another block started");
});
