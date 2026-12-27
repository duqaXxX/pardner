/**
 * The update signing key's script and the passphrase prompt (self-update design, section 6). Every folder is a scratch one and the
 * passphrase is the test's own; no real key or folder under `~/.config` is touched.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  KEYCHAIN_ITEM,
  loadSigningKey,
  makeSigningKey,
  publicLineOf,
  storeInKeychain,
} from "../../../desktop/build/app-signing-key.ts";
import { promptHidden } from "../../../desktop/build/passphrase.ts";
import { keyIdOf } from "../../../desktop/main/app-manifest.ts";
import { tempDirSync } from "../../support/temp.ts";

const PASSPHRASE = ["scratch", "passphrase", "of", "the", "test"].join("-");

test("the key is an encrypted PKCS#8 file of mode 600 in a folder of mode 700, and the public line is its own", () => {
  const folder = join(tempDirSync("pardner-test-key-"), "release");
  const made = makeSigningKey(folder, "current", PASSPHRASE);
  assert.equal(made.path, join(folder, "current.pem"));
  assert.equal(statSync(made.path).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  const pem = readFileSync(made.path, "utf8");
  assert.ok(pem.includes("ENCRYPTED PRIVATE KEY"), "the PEM is encrypted");
  const key = loadSigningKey(pem, PASSPHRASE);
  const spki = createPublicKey(key).export({ type: "spki", format: "der" });
  assert.equal(made.publicKey, spki.toString("base64"));
  assert.equal(made.keyId, keyIdOf(spki).toString("hex"));
  assert.equal(key.asymmetricKeyDetails?.namedCurve, "prime256v1");
});

test("a wrong passphrase, an empty one and none are refused when the key is read", () => {
  const made = makeSigningKey(tempDirSync("pardner-test-key-"), "current", PASSPHRASE);
  const pem = readFileSync(made.path, "utf8");
  assert.throws(() => loadSigningKey(pem, `${PASSPHRASE}x`));
  assert.throws(() => loadSigningKey(pem, ""));
  assert.throws(() => loadSigningKey(pem, undefined as unknown as string));
});

test("a second run refuses to overwrite a key, whatever its passphrase, and leaves it as it was", () => {
  const folder = tempDirSync("pardner-test-key-");
  const first = makeSigningKey(folder, "current", PASSPHRASE);
  const before = readFileSync(first.path);
  assert.throws(
    () => makeSigningKey(folder, "current", `${PASSPHRASE} another`),
    /never overwrites/,
  );
  assert.deepEqual(readFileSync(first.path), before);
  // `next` is its own file.
  makeSigningKey(folder, "next", PASSPHRASE);
  assert.deepEqual(readdirSync(folder).sort(), ["current.pem", "next.pem"]);
});

test("a link at the path is refused too, and nothing is written through it", () => {
  const folder = tempDirSync("pardner-test-key-");
  const target = join(folder, "elsewhere.pem");
  symlinkSync(target, join(folder, "current.pem"));
  assert.throws(() => makeSigningKey(folder, "current", PASSPHRASE), /never overwrites/);
  assert.equal(existsSync(target), false);
});

test("an empty passphrase and a name that is not lowercase words are refused before a file is made", () => {
  const folder = tempDirSync("pardner-test-key-");
  assert.throws(() => makeSigningKey(folder, "current", ""), /empty/);
  for (const name of ["", "../current", "Current", "a/b", ".pem", "current.pem", "x".repeat(33)])
    assert.throws(() => makeSigningKey(folder, name, PASSPHRASE), /lowercase words/, name);
  assert.deepEqual(readdirSync(folder), []);
});

test("a passphrase under 20 characters is refused before a file is made, 20 is not; the message says they are generated", () => {
  const folder = tempDirSync("pardner-test-key-");
  for (const short of ["x", "a".repeat(19), "é".repeat(19), "😀".repeat(19)])
    assert.throws(
      () => makeSigningKey(folder, "current", short),
      /at least 20 characters.*generated/s,
      short,
    );
  assert.deepEqual(readdirSync(folder), []);
  assert.ok(makeSigningKey(folder, "current", "a".repeat(20)).path.endsWith("current.pem"));
  // Twenty characters, not twenty bytes: a passphrase of 20 multi-byte characters is fine.
  assert.ok(makeSigningKey(folder, "next", "é".repeat(20)).path.endsWith("next.pem"));
});

test("a folder that exists with any group or other permission is refused, and nothing is written", () => {
  for (const mode of [0o750, 0o705, 0o755, 0o770, 0o777, 0o701]) {
    const folder = join(tempDirSync("pardner-test-key-"), "release");
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, mode);
    assert.throws(
      () => makeSigningKey(folder, "current", PASSPHRASE),
      /mode.*700/,
      mode.toString(8),
    );
    assert.deepEqual(readdirSync(folder), [], mode.toString(8));
  }
  // A folder that is already 700 (or tighter) is fine.
  const tight = join(tempDirSync("pardner-test-key-"), "release");
  mkdirSync(tight, { mode: 0o700 });
  assert.ok(makeSigningKey(tight, "current", PASSPHRASE).path.startsWith(tight));
});

/** A terminal that is fed bytes by the test and records what was written to the screen and the raw mode. */
function terminal() {
  const input = Object.assign(new EventEmitter(), {
    isTTY: true,
    raw: [] as boolean[],
    setRawMode(on: boolean) {
      this.raw.push(on);
    },
    pause() {},
    resume() {},
  });
  const screen: string[] = [];
  return {
    input,
    screen,
    io: { input: input as never, output: { write: (text: string) => screen.push(text) } },
  };
}

test("the prompt echoes nothing, honours the backspace and restores the terminal", async () => {
  const { input, screen, io } = terminal();
  const asked = promptHidden("Passphrase: ", io);
  input.emit("data", "ab");
  input.emit("data", "\u007fc");
  input.emit("data", "dè\r");
  assert.equal(await asked, "acdè");
  assert.deepEqual(
    screen,
    ["Passphrase: ", "\n"],
    "only the question and the end of the line reach the screen",
  );
  assert.deepEqual(input.raw, [true, false]);
  assert.equal(input.listenerCount("data"), 0);
});

test("an arrow, a delete key and a lone escape store nothing, also when a sequence is split across chunks", async () => {
  const { input, io } = terminal();
  const asked = promptHidden("? ", io);
  input.emit("data", "a\u001b[Db\u001b[1;5Cc\u001b[3~");
  input.emit("data", "d\u001b");
  input.emit("data", "[");
  input.emit("data", "A");
  input.emit("data", "e\u001bf");
  input.emit("data", "\u001b\r");
  // `ESC` alone is dropped and the key after it is typed; a sequence ends at its final byte, whatever follows.
  assert.equal(await asked, "abcdef");
});

test("a multi-byte character split across two chunks is one character", async () => {
  const { input, io } = terminal();
  const asked = promptHidden("? ", io);
  const bytes = Buffer.from("aè😀\r", "utf8");
  for (let at = 0; at < bytes.length; at += 1) input.emit("data", bytes.subarray(at, at + 1));
  assert.equal(await asked, "aè😀");
});

test("Ctrl-C ends the prompt, Ctrl-D too when nothing is typed, and the terminal is restored", async () => {
  for (const [typed, ending] of [
    ["ab\u0003", "cancelled"],
    ["\u0004", "cancelled"],
  ] as const) {
    const { input, io } = terminal();
    const asked = promptHidden("? ", io);
    input.emit("data", typed);
    await assert.rejects(asked, new RegExp(ending));
    assert.deepEqual(input.raw, [true, false]);
  }
});

test("the prompt refuses when the input is not a terminal", async () => {
  const { input, io } = terminal();
  input.isTTY = false;
  await assert.rejects(promptHidden("? ", io), /no terminal/);
});

test("the Keychain save runs `security -i` with the add command on stdin: the passphrase is in no argument", () => {
  const seen: { file: string; args: readonly string[]; input: string }[] = [];
  storeInKeychain(PASSPHRASE, (file, args, input) => {
    seen.push({ file, args, input });
    return 0;
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.file, "/usr/bin/security");
  assert.deepEqual(seen[0]?.args, ["-i"]);
  assert.equal(
    seen[0]?.input,
    `add-generic-password -a pardner-release -s ${KEYCHAIN_ITEM} -w ${PASSPHRASE} -U\n`,
  );
  assert.equal(KEYCHAIN_ITEM, "pardner-release-passphrase");
  assert.ok(!(seen[0]?.args ?? []).join(" ").includes(PASSPHRASE));
});

test("a passphrase with a character that `security -i` could read differently is not stored, and nothing runs", () => {
  for (const passphrase of [
    "",
    "has a space inside it",
    'quote"inside-the-passphrase',
    "quote'inside-the-passphrase",
    "back\\slash-in-the-passphrase",
    "line\nbreak-in-the-passphrase",
    "semi;colon-in-the-passphrase",
    "hash#sign-in-the-passphrase",
    "accent-è-in-the-passphrase",
  ])
    assert.throws(
      () =>
        storeInKeychain(passphrase, () => {
          throw new Error("security ran");
        }),
      (error: Error) =>
        /by hand/.test(error.message) && !error.message.includes(passphrase || "\0"),
      JSON.stringify(passphrase),
    );
});

test("a `security` that fails is an error without the passphrase in it", () => {
  assert.throws(
    () => storeInKeychain(PASSPHRASE, () => 45),
    (error: Error) => /exit 45/.test(error.message) && !error.message.includes(PASSPHRASE),
  );
});

test("exit 36 says the session cannot reach the Keychain and what to do, without the passphrase", () => {
  assert.throws(
    () => storeInKeychain(PASSPHRASE, () => 36),
    (error: Error) =>
      /exit 36/.test(error.message) &&
      /unlock-keychain/.test(error.message) &&
      /by hand, with .*add-generic-password/.test(error.message) &&
      !error.message.includes(PASSPHRASE),
  );
});

test("another secret goes into the item it names, and the messages name it, not the passphrase", () => {
  const named = { item: "pardner-other-item", what: "other secret" };
  const seen: string[] = [];
  storeInKeychain(
    "c2VjcmV0",
    (_file, _args, input) => {
      seen.push(input);
      return 0;
    },
    named,
  );
  assert.deepEqual(seen, [
    "add-generic-password -a pardner-release -s pardner-other-item -w c2VjcmV0 -U\n",
  ]);
  for (const [secret, code] of [
    ["has a space", 0],
    ["c2VjcmV0", 36],
    ["c2VjcmV0", 45],
  ] as const)
    assert.throws(
      () => storeInKeychain(secret, () => code, named),
      (error: Error) =>
        !/passphrase/.test(error.message) &&
        !error.message.includes(secret) &&
        (code === 45 || /pardner-other-item/.test(error.message)) &&
        (code === 45 || /other secret/.test(error.message)),
    );
});

test("the public line of a key made earlier is the one it printed, and a wrong passphrase gives none", () => {
  const made = makeSigningKey(tempDirSync("pardner-test-key-"), "shown", PASSPHRASE);
  const pem = readFileSync(made.path, "utf8");
  assert.equal(publicLineOf(pem, PASSPHRASE), made.publicKey);
  assert.throws(() => publicLineOf(pem, `${PASSPHRASE}x`));
});

test("show names a key that does not exist or a name it cannot read, before it asks for any passphrase", () => {
  const script = new URL("../../../desktop/build/app-signing-key.ts", import.meta.url).pathname;
  const folder = tempDirSync("pardner-test-key-");
  for (const [name, said] of [
    ["nxt", /does not exist/],
    ["../x", /lowercase words/],
  ] as const) {
    const run = spawnSync(process.execPath, [script, "show", name, folder], {
      encoding: "utf8",
      timeout: 20_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, said);
    assert.equal(run.stdout, "");
  }
});
