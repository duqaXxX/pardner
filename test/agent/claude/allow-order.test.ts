/**
 * The order of an approval's allow and a mode call on the process's stdin, through the SDK's own
 * `query()` on a process made of two streams. A call written before the allow loses the mode
 * (measured on SDK 0.3.356), so the core keeps its lock until one turn of the event loop after
 * the handler returns: this holds only while the SDK writes the answer in that turn. A release
 * that changes it fails here.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { type SpawnedProcess, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeSession, type QueryFunction } from "../../../src/agent/claude/session.ts";
import type { JsonObject } from "../../support/fixtures.ts";

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** A Claude Code process that answers the control requests and notes the modes written to it. */
class FakeProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly wire: string[] = [];
  readonly allowed: Promise<void>;
  killed = false;
  exitCode: number | null = null;

  constructor() {
    super();
    const { promise, resolve } = Promise.withResolvers<void>();
    this.allowed = promise;
    createInterface({ input: this.stdin }).on("line", (text) => {
      const message = JSON.parse(text) as JsonObject;
      if (message.type === "control_response") {
        const answer = (message.response as { response?: JsonObject }).response;
        const [update] = (answer?.updatedPermissions ?? []) as JsonObject[];
        this.wire.push(`allow ${update?.mode}`);
        resolve();
      }
      if (message.type !== "control_request") return;
      const request = message.request as JsonObject;
      if (request.subtype === "set_permission_mode") this.wire.push(`call ${request.mode}`);
      const response =
        request.subtype === "initialize"
          ? {
              commands: [],
              models: [],
              agents: [],
              output_style: "default",
              available_output_styles: [],
              account: {},
            }
          : { mode: request.mode };
      setImmediate(() =>
        this.say({
          type: "control_response",
          response: { subtype: "success", request_id: message.request_id, response },
        }),
      );
    });
  }

  say(value: unknown): void {
    this.stdout.write(line(value));
  }

  kill(): boolean {
    this.killed = true;
    this.exitCode = 0;
    this.stdout.end();
    this.emit("exit", 0, null);
    return true;
  }
}

test("a mode call made one turn of the event loop after an approval is computed is written after its allow", {
  timeout: 15_000,
}, async (t) => {
  const child = new FakeProcess();
  const query: QueryFunction = (params) =>
    sdkQuery({
      ...params,
      options: {
        ...params.options,
        spawnClaudeCodeProcess: () => child as unknown as SpawnedProcess,
      },
    });
  const called = Promise.withResolvers<void>();
  const session: ClaudeSession = new ClaudeSession(
    {
      folder: "/srv/alice/app",
      resume: null,
      settingsSources: [],
      model: null,
      effort: null,
      chrome: false,
      variables: {},
    },
    {
      permission: async () => {
        setImmediate(() => {
          called.resolve(session.setPermissionMode("plan").then(() => {}));
        });
        return { allow: true, mode: "default" };
      },
      question: async () => ({ answered: false, message: "skipped" }),
    },
    query,
  );
  t.after(() => session.close());
  void (async () => {
    for await (const _ of session.events);
  })();
  await session.ready();
  child.say({
    type: "control_request",
    request_id: "r1",
    request: {
      subtype: "can_use_tool",
      tool_name: "ExitPlanMode",
      input: { plan: "1. change it" },
      tool_use_id: "toolu_1",
    },
  });
  await child.allowed;
  await called.promise;
  assert.deepEqual(child.wire, ["allow default", "call plan"]);
});
