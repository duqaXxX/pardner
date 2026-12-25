/**
 * The relay's address: one table run through the two callers that read it, the bot's setup question and
 * the app's form, so that an address is taken by both or by neither; and the listen address, which the
 * command line and the relay each judge on their own side of a border.
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { test } from "node:test";
import { readRelay } from "../app/link/relay-address.ts";
import { relayChat } from "../src/chat/relay/module.ts";
import { parseArguments } from "../src/cli.ts";
import { DEFAULT_INSTANCE } from "../src/core/instance.ts";
import { nodePrimitives } from "../src/platform-node/primitives.ts";
import { run } from "../src/relay/main.ts";
import { tempDirSync } from "./support/temp.ts";

/** A point of P-256, for the form's second field. */
const KEY = createECDH("prime256v1").generateKeys("hex", "uncompressed");

const TAKEN: readonly (readonly [string, string, number])[] = [
  ["relay.example:8443", "relay.example", 8443],
  ["10.0.0.5:1", "10.0.0.5", 1],
  ["localhost:80", "localhost", 80],
  ["[::1]:65535", "::1", 65535],
  ["[2001:DB8::a]:443", "2001:DB8::a", 443],
  ["[fe80::1%en0]:5", "fe80::1%en0", 5],
  ["  h:1  ", "h", 1],
  ["my_host:9", "my_host", 9],
  ["_h_:9", "_h_", 9],
  ["h.example.:9", "h.example.", 9],
  ["h:000080", "h", 80],
];

const REFUSED = [
  "",
  "   ",
  "relay.example",
  "relay.example:0",
  "relay.example:65536",
  "relay.example:-1",
  "https://relay.example:8443",
  "relay.example:8443/",
  "re lay.example:8443",
  "[::1]",
  "[::1]:",
  "[h]:80",
  "::1:8443",
  "rélay.example:8443",
  ":8443",
  "-relay.example:8443",
  "relay-.example:8443",
  "-a.b:1",
  "a-:1",
  "a..b:1",
  "h..:1",
  ".h:1",
  ".:1",
  "[1.2.3.4]:5",
  "[1:2]:5",
  "h\n.x:1",
];

test("the bot and the app's form take and refuse the same relay addresses", async () => {
  const question = relayChat()
    .setup?.(DEFAULT_INSTANCE)
    .questions.find((one) => one.variable === "RELAY_ADDRESS");
  assert.ok(question);
  const bot = async (text: string) => !("refusal" in (await question.check(text)));
  const app = (text: string) => typeof readRelay(nodePrimitives, text, KEY) !== "string";
  const got: Record<string, { bot: boolean; app: boolean }> = {};
  const expected: typeof got = {};
  for (const [text] of TAKEN) expected[text] = { bot: true, app: true };
  for (const text of REFUSED) expected[text] = { bot: false, app: false };
  for (const text of Object.keys(expected)) got[text] = { bot: await bot(text), app: app(text) };
  assert.deepEqual(got, expected);
});

test("an address reads as its host, with no brackets, and its port", () => {
  for (const [text, host, port] of TAKEN) {
    const relay = readRelay(nodePrimitives, text, KEY);
    assert.ok(typeof relay !== "string", text);
    assert.deepEqual([relay.host, relay.port], [host, port], text);
  }
});

test("the command line and the relay take and refuse the same listen addresses", async () => {
  // A folder with no relay in it: the relay that takes the address waits for one, and the signal ends it.
  const dir = tempDirSync("pardner-test-listen-");
  const texts = [
    "h:1",
    "0.0.0.0:0",
    "[::1]:7443",
    " h:1",
    "h:65535",
    "h:65536",
    "h:000001",
    "h:123456",
    "h:",
    ":1",
    "h",
    "::1",
    "h:1x",
    "h:-1",
    "my_host:9",
    "-a.b:1",
  ];
  for (const text of texts) {
    const cli = parseArguments(["relay", "serve", "--listen", text]).kind === "relay";
    const said: string[] = [];
    await run(["serve", "--dir", dir, "--listen", text], {
      err: (line) => void said.push(line),
      signals: (stop) => {
        setImmediate(stop);
        return () => {};
      },
    });
    const relay = !said.some((line) => line.includes("--listen is required"));
    assert.equal(relay, cli, text);
  }
});
