/**
 * `pardner relay push-key`, the relay's side (push design 7): one APNs key per environment with its
 * key id, team id and topic, in the relay's folder, mode 0600. Every key here is made by the test.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "../../src/relay/directory.ts";
import { run } from "../../src/relay/main.ts";
import { PushKeyRefused, readPushKey, storePushKey } from "../../src/relay/push-keys.ts";
import { MODES, POSIX } from "../support/files.ts";
import { tempDirSync } from "../support/temp.ts";
import { KEY_ID, keyFile, TEAM_ID, TOPIC } from "./apns-support.ts";
import { makeRelayDir } from "./support.ts";

function relayFolder() {
  const dir = tempDirSync("pardner-test-relay-");
  makeRelayDir(dir);
  return dir;
}

const given = (path: string) => ({
  environment: "sandbox",
  keyFile: path,
  keyId: KEY_ID,
  teamId: TEAM_ID,
  topic: TOPIC,
});

/** The names `push-key` may leave in the folder. */
const apnsFiles = (dir: string) => readdirSync(dir).filter((n) => n.startsWith("apns-"));

test(
  "push-key stores one key per environment, mode 0600, and a second store replaces it",
  POSIX,
  () => {
    const dir = relayFolder();
    const source = tempDirSync("pardner-test-relay-");
    const first = keyFile(source, "first.pem");
    assert.equal(
      storePushKey(dir, given(first.path)),
      `the sandbox APNs key is stored for ${TOPIC}`,
    );
    const second = keyFile(source, "second.pem");
    storePushKey(dir, { ...given(second.path), keyId: "ROTATED123" });
    storePushKey(dir, { ...given(first.path), environment: "production" });
    assert.deepEqual(apnsFiles(dir), ["apns-production.json", "apns-sandbox.json"]);
    for (const name of apnsFiles(dir)) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
    const stored = readPushKey(dir, "sandbox");
    assert.deepEqual(stored?.key, {
      keyId: "ROTATED123",
      teamId: TEAM_ID,
      topic: TOPIC,
      pem: second.pem,
    });
    assert.equal(readPushKey(dir, "production")?.key.pem, first.pem);
  },
);

test("a key whose folder cannot be flushed is stored, and push-key says so", MODES, (t) => {
  const dir = relayFolder();
  const key = keyFile(tempDirSync("pardner-test-relay-"));
  // Written into and passed through, never opened to be flushed: the rename happens, the flush fails.
  chmodSync(dir, 0o300);
  t.after(() => chmodSync(dir, 0o700));
  assert.equal(storePushKey(dir, given(key.path)), `the sandbox APNs key is stored for ${TOPIC}`);
  assert.equal(readPushKey(dir, "sandbox")?.key.pem, key.pem);
});

test("an environment with no key file reads as none", () => {
  assert.equal(readPushKey(relayFolder(), "sandbox"), undefined);
});

test("the key files are known to the relay's start: nothing warns of an unknown file", () => {
  const dir = relayFolder();
  const source = tempDirSync("pardner-test-relay-");
  storePushKey(dir, given(keyFile(source).path));
  storePushKey(dir, { ...given(keyFile(source).path), environment: "production" });
  writeFileSync(join(dir, "apns-sandbox.json.tmp"), "half");
  const warnings: string[] = [];
  const log = { info: () => {}, warning: (l: string) => warnings.push(l), error: () => {} };
  assert.equal(inspect(dir, log).state, "whole");
  assert.deepEqual(warnings, []);
});

test("a path with spaces, dots and letters past ASCII is read, and a half file of a stopped store is replaced", () => {
  const dir = relayFolder();
  const folder = join(tempDirSync("pardner-test-relay-"), "chiavi di prova.d é");
  mkdirSync(folder);
  writeFileSync(join(dir, "apns-sandbox.json.tmp"), "half");
  storePushKey(dir, given(keyFile(folder, "Auth Key.é.pem").path));
  assert.deepEqual(apnsFiles(dir), ["apns-sandbox.json"]);
});

test("push-key refuses what it cannot use, writes nothing, and never says what a key file holds", () => {
  const dir = relayFolder();
  const source = tempDirSync("pardner-test-relay-");
  const good = keyFile(source);
  const file = (name: string, text: string) => {
    writeFileSync(join(source, name), text);
    return join(source, name);
  };
  const exported = (type: "rsa" | "ec", curve?: string) =>
    (type === "rsa"
      ? generateKeyPairSync("rsa", { modulusLength: 2048 })
      : generateKeyPairSync("ec", { namedCurve: curve as string })
    ).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const inside = "words-of-the-file";
  const cases: [string, Partial<ReturnType<typeof given>>, RegExp][] = [
    ["environment", { environment: "development" }, /--environment is sandbox or production/],
    ["no environment", { environment: "" }, /--environment/],
    ["key id of 9", { keyId: "KEY123456" }, /--key-id is 10 letters or digits/],
    ["key id of 11", { keyId: "KEY12345678" }, /--key-id/],
    ["key id with a dash", { keyId: "KEY-234567" }, /--key-id/],
    ["team id", { teamId: "TEAM" }, /--team-id is 10 letters or digits/],
    ["team id past ASCII", { teamId: "TÉAM123456" }, /--team-id/],
    ["empty topic", { topic: "" }, /--topic is a bundle identifier/],
    ["topic with a space", { topic: "com.example app" }, /--topic/],
    ["topic of 256", { topic: "a".repeat(256) }, /--topic/],
    ["no file", { keyFile: join(source, "missing") }, /the key file cannot be read \(code=ENOENT/],
    ["a folder", { keyFile: source }, /the key file cannot be read/],
    ["empty file", { keyFile: file("empty", "") }, /not a private P-256 key/],
    ["no key", { keyFile: file("text", inside) }, /not a private P-256 key/],
    ["RSA", { keyFile: file("rsa", exported("rsa")) }, /not a private P-256 key/],
    ["P-384", { keyFile: file("p384", exported("ec", "secp384r1")) }, /not a private P-256 key/],
    [
      "a public key",
      {
        keyFile: file("pub", good.publicKey.export({ type: "spki", format: "pem" }) as string),
      },
      /not a private P-256 key/,
    ],
  ];
  for (const [name, over, message] of cases) {
    assert.throws(
      () => storePushKey(dir, { ...given(good.path), ...over }),
      (error: Error) => {
        assert.ok(error instanceof PushKeyRefused, name);
        assert.match(error.message, message, name);
        assert.doesNotMatch(error.message, new RegExp(`${inside}|PRIVATE`), name);
        return true;
      },
    );
  }
  assert.deepEqual(apnsFiles(dir), []);
});

test("push-key refuses a folder that holds no relay, and makes none", () => {
  const empty = tempDirSync("pardner-test-relay-");
  const source = tempDirSync("pardner-test-relay-");
  for (const dir of [empty, join(empty, "missing")]) {
    assert.throws(
      () => storePushKey(dir, given(keyFile(source).path)),
      (error: Error) => error instanceof PushKeyRefused && /holds no relay/.test(error.message),
    );
  }
  assert.deepEqual(readdirSync(empty), []);
  assert.equal(existsSync(join(empty, "missing")), false);
});

test("the push-key command says what it stored and exits 0; a refusal is logged and exits 1", async () => {
  const dir = relayFolder();
  const key = keyFile(tempDirSync("pardner-test-relay-"));
  const out: string[] = [];
  const lines: string[] = [];
  const deps = { out: (t: string) => void out.push(t), err: (l: string) => void lines.push(l) };
  const argv = (path: string) => [
    "push-key",
    "--dir",
    dir,
    "--environment",
    "production",
    "--key",
    path,
    "--key-id",
    KEY_ID,
    "--team-id",
    TEAM_ID,
    "--topic",
    TOPIC,
  ];
  assert.equal(await run(argv(key.path), deps), 0);
  assert.deepEqual(out, [`the production APNs key is stored for ${TOPIC}\n`]);
  assert.equal(readFileSync(join(dir, "apns-production.json"), "utf8").includes(KEY_ID), true);
  assert.equal(await run(argv(join(dir, "missing")), deps), 1);
  assert.match(lines.at(-1) as string, /ERROR relay: the key file cannot be read/);
});

test("push-key says which flag is missing, given twice or unknown; init and serve take none of its flags", async () => {
  const lines: string[] = [];
  const deps = { out: () => {}, err: (l: string) => void lines.push(l) };
  const flags = [
    ["--environment", "sandbox"],
    ["--key", "k"],
    ["--key-id", KEY_ID],
    ["--team-id", TEAM_ID],
    ["--topic", TOPIC],
  ];
  const all = flags.flat();
  const refused = async (argv: string[], reason: string) => {
    assert.equal(await run(argv, deps), 1, argv.join(" "));
    assert.ok(lines.at(-1)?.endsWith(`ERROR relay: ${reason}`), `${lines.at(-1)}: ${reason}`);
  };
  const push = (...more: string[]) => ["push-key", "--dir", "/x", ...more];
  for (const [name] of flags) {
    const without = flags.filter((pair) => pair[0] !== name).flat();
    await refused(push(...without), `push-key needs ${name}`);
  }
  await refused(push(...all, "--listen", "a:1"), "push-key takes no --listen");
  await refused(push(...all, "now"), 'unknown argument "now"');
  await refused(push(...all, "--force", "yes"), 'unknown argument "--force"');
  await refused(push(...all, "--topic", "b"), "--topic is given twice");
  // The owner's own `--dir` does not replace the instance's, which the command line puts first.
  await refused(push(...all, "--dir", "/y"), "--dir is given twice");
  await refused(push("--environment"), "--environment needs a value");
  await refused(["push-key", "--dir", "relative", ...all], "--dir is required and absolute");
  for (const argv of [
    ["init", "--dir", "/x", "--address", "a:1", "--topic", TOPIC],
    ["serve", "--dir", "/x", "--listen", "a:1", "--key", "k"],
  ]) {
    assert.equal(await run(argv, deps), 1, argv.join(" "));
    assert.match(lines.at(-1) as string, /usage: .*push-key --dir/, argv.join(" "));
  }
});
