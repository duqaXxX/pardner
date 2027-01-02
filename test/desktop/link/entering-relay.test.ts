/**
 * Entering by one text (entry design 7 and 9) on the link against the relay over TLS: the first Mac sets up with the relay's
 * text, then lets in a second one that pasted its text. What no scripted relay shows: the knock, `added` and the log read hold.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { encodeEntryText } from "../../../src/protocol/entry-text.ts";
import { run } from "../../../src/relay/main.ts";
import { init, listeningOn } from "../../relay/process-support.ts";
import { DARWIN, platform } from "../../relay/support.ts";
import { macLink } from "../../support/mac-link.ts";
import { tempDirSync } from "../../support/temp.ts";

test("the relay's text sets up the first Mac, and a second enters by the text that Mac shows", {
  ...DARWIN,
  timeout: 60_000,
}, async (t) => {
  const dir = join(tempDirSync("pardner-test-relay-"), "relay");
  const { key, secret } = await init(dir);
  const lines: string[] = [];
  let signal = () => {};
  const serving = run(["serve", "--dir", dir, "--listen", "127.0.0.1:0"], {
    exec: () => {},
    err: (line) => void lines.push(line),
    signals: (handler) => {
      signal = handler;
      return () => {};
    },
  });
  const macs = [macLink("Studio"), macLink("Laptop")] as const;
  const [first, second] = macs;
  t.after(async () => {
    for (const mac of macs) await mac.pairing.stop();
    signal();
    await serving;
  });
  const port = await listeningOn(() => lines.join("\n"), serving);
  const address = `127.0.0.1:${port}`;

  await first.pairing.launch();
  const relayText = encodeEntryText(platform, { address, relay: key, secret });
  const asked = first.table["pairing:enter"]({ text: relayText, pasted: true, name: "Alice" }, 1);
  await first.phase("sheet");
  await first.table["pairing:sheet-answer"]({ confirmed: true }, 1);
  assert.deepEqual(await asked, {});
  await first.phase("paired");
  await first.wait(() => first.list()?.rows.length === 1, "the first Mac did not read its log");

  await second.pairing.launch();
  const text = await first.openEntry();
  assert.deepEqual(await second.table["pairing:enter"]({ text, pasted: true }, 1), {});
  const entering = () => {
    const phase = second.pairing.core.phase();
    return phase.is === "entering" ? phase : undefined;
  };
  await second.wait(() => entering()?.code !== undefined, "no code");
  assert.equal(await first.add(entering()?.code ?? ""), "Laptop");
  await second.wait(() => entering()?.asking === true, "not told added");
  await second.table["pairing:confirm-entry"](null, 1);
  await second.phase("paired");
  await first.wait(() => first.list().entry?.step === "connected", "not said connected");
  await second.wait(() => second.list()?.rows.length === 2, "the second Mac did not read the log");
});
