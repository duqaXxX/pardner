/**
 * The window of a subagent, end to end (#617): a real relay, alice's scripted device, the core's
 * own flows and the Claude module's reader and watch on a record file; alice fetches each answer's
 * blob, the second one sent when the file is written while her request is held.
 */
import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { agentRecord, watchAgentRecord } from "../../../../src/agent/claude/agent-record.ts";
import { projectKey } from "../../../../src/agent/claude/listing.ts";
import type { AgentPanel } from "../../../../src/chat/seam.ts";
import { openBlob } from "../../../../src/protocol/files.ts";
import { head, rowOf } from "../../../../src/protocol/items.ts";
import { hex } from "../../../chat/relay/relay-rig.ts";
import { DARWIN } from "../../../relay/process-support.ts";
import { platform } from "../../../relay/support.ts";
import { harnessFor, sdkMessages } from "../../../support/sessions.ts";
import { tempDir } from "../../../support/temp.ts";
import { relayWorld } from "./relay-session.ts";

const RUN = "11111111-2222-4333-8444-555555555555/a1b2c3d4e5f6a7b8c";

test("alice reads a subagent's transcript from the record on the bot's disk", DARWIN, async (t) => {
  const w = await relayWorld(t, { owner: true });
  t.after(w.cleanUp);
  const h = harnessFor(t, {}, w.setup)({ turns: [sdkMessages("tools")] });
  const projects = await tempDir("pardner-test-agent-panel-");
  // The fake back end reads no records: it gets the Claude module's reader and watch over a folder
  // of the test's.
  let reads = 0;
  Object.assign(h.backend, {
    agentRecord: (folder: string, run: string) => {
      reads += 1;
      return agentRecord(projects, folder, run);
    },
    watchAgentRecord: (folder: string, run: string, changed: () => void) =>
      watchAgentRecord(projects, folder, run, changed),
  });
  await w.attach(h);
  await w.connect();
  await w.begin("list the files");
  await w.until((read) => read.answers.length > 0);
  // The record is where Claude Code keeps it: under the thread's folder.
  const stored = h.state.thread(w.channel, w.thread);
  assert.ok(stored);
  const [session, agent] = RUN.split("/") as [string, string];
  const folder = join(projects, await projectKey(stored.directory), session, "subagents");
  await mkdir(folder, { recursive: true });
  const file = join(folder, `agent-${agent}.jsonl`);
  await writeFile(
    file,
    await readFile(new URL("../../../fixtures/agent-panel/record.jsonl", import.meta.url), "utf8"),
  );

  /** Sends the window's request; its answer is read from the blob once the bot gives it. */
  const ask = async (have?: string) => {
    const asked = await w.r.send(
      { ...head("control"), to: w.r.botId, incarnation: await w.r.incarnation() },
      {
        panel: "agent",
        about: { channel: w.channel, thread: w.thread },
        run: RUN,
        ...(have !== undefined && { have }),
      },
    );
    // The answer names the request's turn: its start names the request.
    const answered = async () => {
      const { messages } = await w.r.held();
      const named = (row: string, name: string) =>
        messages.find((m) => rowOf(m) === row && hex(m.re?.name ?? new Uint8Array()) === name);
      const start = named("started", asked.name);
      return start && named("control-answer", hex(start.name));
    };
    return async () => {
      await w.b.until(async () => (await answered()) !== undefined);
      const message = await answered();
      assert.ok(message);
      assert.equal(w.r.body(message).panel, "agent");
      const [blob] = w.r.files(message) ?? [];
      assert.ok(blob);
      assert.equal(blob.name, "agent.json");
      const got = await w.r.as((link) => link.getBlob(blob.blob));
      assert.equal(got.type, "blob");
      const { bytes } = got as { bytes: Uint8Array };
      const opened = openBlob(platform, blob.blob, blob.fileKey, bytes);
      assert.ok(opened.ok);
      return JSON.parse(Buffer.from(opened.value).toString("utf8")) as AgentPanel;
    };
  };
  const panel = await (await ask())();
  assert.deepEqual(
    panel.entries.map((entry) => (entry.is === "call" ? entry.line.title : entry.is)),
    ["prompt", "Print ALPHA", "Print BRAVO", "text", "instruction", "Print DELTA", "text"],
  );
  assert.deepEqual(
    [panel.base, panel.facts.ended, panel.facts.calls, panel.facts.folder],
    [0, true, 3, "/srv/example/project"],
  );

  // Asked again with what it holds, the bot holds the request until the file says more.
  const before = reads;
  const next = await ask(panel.have);
  await w.b.until(async () => reads > before);
  await appendFile(
    file,
    `${JSON.stringify({
      type: "assistant",
      timestamp: "2026-12-23T12:00:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "Written after the end." }] },
    })}\n`,
  );
  const after = await next();
  assert.deepEqual(after.entries.at(-1), { is: "text", text: "Written after the end." });
  assert.equal(after.base, panel.entries.length);
});
