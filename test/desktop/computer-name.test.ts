/**
 * The computer's name `app:info` answers (P1 design 3.3 gives it to the link's `init` too, which
 * nothing sends yet): the Mac's
 * `ComputerName` from `scutil`, with the machine's host name when `scutil` fails, is silent or is
 * slow. The real `scutil` is read on a Mac only; a Mac that is not this one is compared by hand
 * (`PARDNER_COMPARE_SWIFT_NAME=1`, below).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { test } from "node:test";
import {
  computerName,
  computerNameOnce,
  MAX_COMPUTER_NAME,
  runWithin,
  userName,
  userNameOnce,
} from "../../desktop/main/computer-name.ts";

const SCUTIL = "/usr/sbin/scutil";
const mac = process.platform === "darwin";

/** `computerName` over a `scutil` that answers `out` (or fails), recording how it was asked. */
function asked(out: string | Error, host = () => "host.example") {
  const calls: { file: string; args: string[]; timeout: number }[] = [];
  const run = async (file: string, args: string[], timeout: number) => {
    calls.push({ file, args, timeout });
    if (out instanceof Error) throw out;
    return out;
  };
  return { calls, name: () => computerName({ run, hostname: host }) };
}

test("scutil is asked for the ComputerName with fixed arguments and a time limit of 2 s", async () => {
  const { calls, name } = asked("My Mac\n");
  assert.equal(await name(), "My Mac");
  assert.deepEqual(calls, [{ file: SCUTIL, args: ["--get", "ComputerName"], timeout: 2000 }]);
});

test("the name is what scutil printed, less the line's end and the spaces round it, with its inner spaces and non-ASCII letters whole", async () => {
  assert.equal(await asked("  Café  du Mac \u{1F600}\r\n").name(), "Café  du Mac \u{1F600}");
});

test("the host name stands in when scutil fails, prints nothing, or prints only blanks", async () => {
  for (const out of [new Error("ENOENT"), "", "\n", " \t\r\n"])
    assert.equal(await asked(out).name(), "host.example", JSON.stringify(String(out)));
});

const bytesOf = (name: string) => Buffer.byteLength(name, "utf8");

test("a name past 64 UTF-8 bytes is cut between characters, never inside one, as the frozen app's fitName cuts it", async () => {
  // 4 bytes each: 16 fit, a 17th would pass 64.
  const long = "\u{1F600}".repeat(40);
  assert.equal(await asked(long).name(), "\u{1F600}".repeat(16));
  // 3 bytes each: 21 fit (63 bytes), the 22nd would make 66.
  assert.equal(await asked("\u20AC".repeat(30)).name(), "\u20AC".repeat(21));
  assert.equal(await asked("x".repeat(65)).name(), "x".repeat(64));
  assert.equal(await asked("x".repeat(64)).name(), "x".repeat(64));
  // The host name is cut as well.
  assert.equal(await asked("", () => "h".repeat(70)).name(), "h".repeat(64));
  // Whatever the cut leaves fits the join's name: 1 to 64 code points, 1 to 64 bytes.
  for (const unit of ["x", "\u00E9", "\u20AC", "\u{1F600}"]) {
    const name = await asked(unit.repeat(100)).name();
    assert.ok(bytesOf(name) <= MAX_COMPUTER_NAME && [...name].length <= 64 && name.length > 0);
  }
});

test("a joined emoji across the cut goes whole, as fitName drops a whole Character", async () => {
  // 57 letters and a family of three (18 bytes, joined by U+200D): the cluster passes 64 and goes whole.
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  assert.equal(await asked(`${"x".repeat(57)}${family}`).name(), "x".repeat(57));
  // A flag of two regional indicators (8 bytes) after 60 letters goes whole too, never half a flag.
  assert.equal(await asked(`${"x".repeat(60)}\u{1F1EE}\u{1F1F9}`).name(), "x".repeat(60));
  // A cluster that fits stays whole.
  assert.equal(await asked(`${"x".repeat(46)}${family}`).name(), `${"x".repeat(46)}${family}`);
});

test("the cut name is trimmed again: a space the cut leaves at its end goes", async () => {
  // 63 letters, a space, and more: the cut keeps 64 bytes, the last of them the space.
  assert.equal(await asked(`${"x".repeat(63)} yyy`).name(), "x".repeat(63));
  assert.equal(await asked(`${"x".repeat(60)}    yyy`).name(), "x".repeat(60));
});

test("a name that is still empty after both sources is a word, never an empty string", async () => {
  assert.equal(await asked("", () => "").name(), "Mac");
});

test("the name is looked up once per process, on first use, and every answer is that value", async () => {
  let looked = 0;
  const run = async () => {
    looked++;
    return looked === 1 ? "First\n" : "Second\n";
  };
  const once = computerNameOnce({ run, hostname: () => "h" });
  assert.equal(looked, 0, "nothing is read before the first use");
  // Calls that overlap share the one lookup.
  assert.deepEqual(await Promise.all([once(), once()]), ["First", "First"]);
  assert.equal(await once(), "First");
  assert.equal(looked, 1);
});

/** `userName` over an `id` that answers `out` (or fails), recording how it was asked. */
function askedUser(out: string | Error) {
  const calls: { file: string; args: string[]; timeout: number }[] = [];
  const run = async (file: string, args: string[], timeout: number) => {
    calls.push({ file, args, timeout });
    if (out instanceof Error) throw out;
    return out;
  };
  return { calls, name: () => userName({ run }) };
}

test("the user's full name is id -F's, trimmed, with a time limit of 2 s", async () => {
  const { calls, name } = askedUser("  Ana Maria d'Alt\u00e0 \n");
  assert.equal(await name(), "Ana Maria d'Alt\u00e0");
  assert.deepEqual(calls, [{ file: "/usr/bin/id", args: ["-F"], timeout: 2000 }]);
});

test("the user's name is empty when id fails or prints no letter, and cut to 64 bytes as the computer's", async () => {
  for (const out of [new Error("ENOENT"), "", "\n", "  \t "])
    assert.equal(await askedUser(out).name(), "", JSON.stringify(String(out)));
  assert.equal(await askedUser("\u{1F600}".repeat(40)).name(), "\u{1F600}".repeat(16));
  assert.equal(await askedUser("x".repeat(65)).name(), "x".repeat(64));
  assert.equal(await askedUser(`${"x".repeat(63)} yyy`).name(), "x".repeat(63));
});

test("the user's name is looked up once per process, on first use", async () => {
  let looked = 0;
  const once = userNameOnce({
    run: async () => `User ${++looked}\n`,
  });
  assert.equal(looked, 0);
  assert.deepEqual(await Promise.all([once(), once()]), ["User 1", "User 1"]);
  assert.equal(await once(), "User 1");
  assert.equal(looked, 1);
});

test("on a Mac the user's name is read from id with no failure", { skip: !mac }, async () => {
  // The name itself is not compared: it is the person's.
  const answered = await userName();
  assert.ok(bytesOf(answered) <= MAX_COMPUTER_NAME);
});

test("a program that outlives its limit is killed and its answer is an error", async () => {
  const started = Date.now();
  await assert.rejects(runWithin("/bin/sleep", ["30"], 150));
  assert.ok(Date.now() - started < 5000, "the limit ended it, not its own end");
  await assert.rejects(runWithin("/nonexistent/scutil", [], 1000));
});

test("a program's output is returned as text", async () => {
  assert.equal(await runWithin("/bin/echo", ["a b"], 2000), "a b\n");
});

test("on a Mac the answer is what scutil prints, or the host name when it prints nothing", {
  skip: !mac,
}, async () => {
  const printed = execFileSync(SCUTIL, ["--get", "ComputerName"], { encoding: "utf8" }).trim();
  const answered = await computerName();
  assert.ok(answered.length > 0);
  if (printed.length > 0 && bytesOf(printed) <= MAX_COMPUTER_NAME) assert.equal(answered, printed);
  else if (printed.length === 0) {
    // scutil printed nothing: the host name (cut like any name), else "Mac", and never `answered` itself.
    const host = hostname().trim() || "Mac";
    if (bytesOf(host) <= MAX_COMPUTER_NAME) assert.equal(answered, host);
    else assert.ok(host.startsWith(answered) && bytesOf(answered) <= MAX_COMPUTER_NAME);
  } else assert.ok(printed.startsWith(answered) && bytesOf(answered) <= MAX_COMPUTER_NAME);
});

// The design's claim that this equals Swift's `Host.current().localizedName` (the join form's name in the
// frozen app) is checked on a machine by `PARDNER_COMPARE_SWIFT_NAME=1 node --test test/desktop/computer-name.test.ts`:
// it asks `swift -e` (a second of the toolchain), so it stays off in CI, where a runner's names say nothing.
test("the name is Host.current().localizedName of the frozen Swift app", {
  skip: !mac || process.env.PARDNER_COMPARE_SWIFT_NAME !== "1",
}, async () => {
  const swift = execFileSync(
    "swift",
    ["-e", 'import Foundation; print(Host.current().localizedName ?? "")'],
    { encoding: "utf8", timeout: 300_000 },
  ).trim();
  const ours = await computerName();
  // Swift's `fitName` cuts what the form proposes to 64 bytes; the lookup itself cuts nothing.
  if (bytesOf(swift) <= MAX_COMPUTER_NAME) assert.equal(ours, swift);
  else assert.ok(swift.startsWith(ours));
});
