import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { ConfigError } from "../../../src/core/port.ts";
import { tempDirSync } from "../../support/temp.ts";
import { pair } from "./pair.ts";

test("a start needs the configuration directory and the relay's address, and no key or person id in .env", async () => {
  const dir = tempDirSync("pardner-test-home-");
  await pair(dir, new Uint8Array(32).fill(3), new Uint8Array(32).fill(7));
  const entry = relayChat();
  assert.deepEqual(entry.required, ["RELAY_ADDRESS"]);
  const context = (variables: Record<string, string>, configDir?: string) =>
    ({
      variables,
      scratchDir: join(dir, "uploads"),
      ...(configDir ? { configDir } : {}),
    }) as unknown as ChatContext;
  const good = { RELAY_ADDRESS: "127.0.0.1:4433" };
  await assert.rejects(entry.build(context(good)), ConfigError);
  await assert.rejects(entry.build(context({}, dir)), /RELAY_ADDRESS/);
  await (await entry.build(context(good, dir))).close();
});

test("the entry takes PARDNER_BOT_HANDLE and no longer PARDNER_BOT_NAME", () => {
  const { optional } = relayChat();
  assert.ok(optional.includes("PARDNER_BOT_HANDLE"));
  assert.ok(!optional.includes("PARDNER_BOT_NAME"));
});
