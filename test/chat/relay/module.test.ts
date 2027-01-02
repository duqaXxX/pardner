import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type { ChatInbound } from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { ConfigError } from "../../../src/core/port.ts";
import { decodeFrame, type Frame, FrameCutter } from "../../../src/protocol/frames.ts";
import { installedVersion } from "../../../src/version.ts";
import { platform } from "../../relay/support.ts";
import { fakeRelay } from "../../support/scripted-device/fake-relay.ts";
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

test("messages rule 6: the module's bot says the version that runs, before its proof", async () => {
  const cutter = new FrameCutter();
  const sent: Frame[] = [];
  let proved = () => {};
  const proof = new Promise<void>((resolve) => (proved = resolve));
  const fake = await fakeRelay(platform, (_reply, _count, data) => {
    cutter.push(data);
    for (let cut = cutter.next(false); cut.ok && cut.value; cut = cutter.next(false)) {
      const frame = decodeFrame(cut.value, false, "relay");
      assert.ok(frame.ok);
      sent.push(frame.value);
      if (frame.value.type === "prove-active") proved();
    }
  });
  const dir = tempDirSync("pardner-test-home-");
  await pair(dir, new Uint8Array(32).fill(3), fake.key);
  const provider = await relayChat().build({
    variables: { RELAY_ADDRESS: `127.0.0.1:${fake.port}` },
    configDir: dir,
    scratchDir: join(dir, "uploads"),
  } as unknown as ChatContext);
  try {
    await provider.start({} as ChatInbound);
    await proof;
    assert.deepEqual(sent[0], { type: "my-version", version: installedVersion() });
  } finally {
    await provider.stop();
    await provider.close();
    fake.close();
  }
});
