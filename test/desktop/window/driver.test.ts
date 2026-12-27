/**
 * The two halves of a driven app, with no Electron: the command loop (`driver-loop.ts`) on streams of its own, and the sender
 * (`driver-sender.ts`) on a process that answers what the test writes. `evidence.window.ts` has real windows.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { type TestContext, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import type { WebContents } from "electron";
import { setFailuresFolder } from "../../support/failures.ts";
import { AsyncEvent, FakeClock } from "../../support/fake-clock.ts";
import { tempDirSync } from "../../support/temp.ts";
import { answer, type Commands } from "./driver-loop.ts";
import { captureOpen, drive } from "./driver-sender.ts";
import type { Outcome } from "./run.ts";
import { waitFor } from "./wait.ts";
import { decode, encode, REPLY } from "./wire.ts";

function evidence(t: TestContext): string {
  const folder = tempDirSync("pardner-test-driver-");
  setFailuresFolder(t, folder);
  return folder;
}

/** The loop on `commands`, with one page to capture: `send` writes a command's line, `replies` holds what it answered. */
function loop(commands: Commands, options: { clock?: FakeClock } = {}) {
  const [input, output] = [new PassThrough(), new PassThrough()];
  const replies: { id: number; value?: unknown; error?: string }[] = [];
  createInterface({ input: output }).on("line", (line) => {
    assert.ok(line.startsWith(REPLY), line);
    replies.push(decode(line.slice(REPLY.length)) as (typeof replies)[number]);
  });
  const page = {
    id: 1,
    isDestroyed: () => false,
    isCrashed: () => false,
    getURL: () => "app://main/",
    capturePage: async () => ({ isEmpty: () => false, toPNG: () => Buffer.from("png") }),
    executeJavaScript: async () => "<html></html>",
  };
  const done = answer(
    commands,
    { getAllWebContents: () => [page as unknown as WebContents] },
    { ...options, input, output },
  );
  let last = 0;
  const send = (op: string, args?: unknown, limitS?: number) => {
    input.write(`${encode({ id: ++last, op, args, limitS })}\n`);
    return last;
  };
  const replied = async (id: number) => {
    await waitFor(`the reply ${id}`, () => replies.some((reply) => reply.id === id), 10_000);
    return replies.find((reply) => reply.id === id);
  };
  return { send, replied, replies, input, done };
}

test("the loop answers one command at a time, in order, and ends at close", async () => {
  const gate = new AsyncEvent();
  const app = loop({
    slow: () => gate.wait().then(() => "slow"),
    fast: () => "fast",
    throws: () => {
      throw new Error("inside");
    },
  });
  const [slow, fast] = [app.send("slow"), app.send("fast")];
  await turn();
  assert.equal(app.replies.length, 0);
  gate.set();
  assert.equal((await app.replied(fast))?.value, "fast");
  assert.deepEqual(
    app.replies.map((reply) => reply.id),
    [slow, fast],
  );
  assert.equal((await app.replied(app.send("throws")))?.error, "Error: inside");
  assert.equal((await app.replied(app.send("nothing")))?.error, "Error: no op nothing");
  await app.replied(app.send("close"));
  await app.done;
});

test("a command that has not answered 120 s after its start fails, and the next one is answered", async () => {
  const clock = new FakeClock();
  const gate = new AsyncEvent();
  const app = loop(
    { first: () => gate.wait(), hangs: () => new Promise(() => {}), fast: () => 1 },
    { clock },
  );
  app.send("first");
  const [hangs, fast] = [app.send("hangs"), app.send("fast")];
  await turn();
  // The time a command waited in the queue is not its own.
  await clock.advance(119);
  gate.set();
  await clock.advance(0);
  await clock.advance(119);
  assert.equal(app.replies.length, 1);
  await clock.advance(1);
  assert.equal((await app.replied(hangs))?.error, "Error: hangs: no answer in 120000 ms");
  assert.equal((await app.replied(fast))?.value, 1);
});

test("capture is answered as its line arrives, while a command hangs, and the command then fails at the limit it came with", async (t) => {
  const folder = evidence(t);
  const clock = new FakeClock();
  const app = loop({ hangs: () => new Promise(() => {}) }, { clock });
  const hangs = app.send("hangs", undefined, 3);
  const capture = app.send("capture", "while a command hangs");
  assert.equal((await app.replied(capture))?.error, undefined);
  assert.equal(app.replies.length, 1, "the command still hangs");
  assert.deepEqual(
    readdirSync(folder)
      .map((file) => file.replace(/^.*\./, ""))
      .sort(),
    ["html", "png", "txt"],
  );
  await clock.advance(3);
  assert.equal((await app.replied(hangs))?.error, "Error: hangs: no answer in 3000 ms");
  await app.replied(app.send("close"));
  await app.done;
  assert.equal(app.replies.length, 3, "capture has one reply");
});

test("a limit that came with one command bounds no other", async () => {
  const clock = new FakeClock();
  const gate = new AsyncEvent();
  const app = loop({ short: () => 1, slow: () => gate.wait().then(() => "slow") }, { clock });
  app.send("short", undefined, 3);
  const slow = app.send("slow");
  await turn();
  await clock.advance(119);
  gate.set();
  assert.equal((await app.replied(slow))?.value, "slow");
  await app.replied(app.send("close"));
  await app.done;
});

test("the loop ends when stdin closes", async () => {
  const app = loop({ fast: () => 1 });
  app.send("fast");
  app.input.end();
  await app.done;
  assert.equal(app.replies.length, 1);
});

/** The sender on a stand-in process: `asked` holds the commands it wrote, `end` ends the run. */
function sender(clock = new FakeClock()) {
  const [stdin, stdout] = [new PassThrough(), new PassThrough()];
  const asked: { id: number; op: string; args: unknown }[] = [];
  createInterface({ input: stdin }).on("line", (line) =>
    asked.push(decode(line) as (typeof asked)[number]),
  );
  let over: (outcome: Outcome) => void = () => {};
  const done = new Promise<Outcome>((resolve) => {
    over = resolve;
  });
  const driven = drive({ child: { stdin, stdout } as unknown as ChildProcess, done }, "app", clock);
  const end = async () => {
    over({ result: "over" } as Outcome);
    await driven.ended;
  };
  const reply = (message: object) => stdout.write(`${REPLY}${encode(message)}\n`);
  return { ...driven, asked, end, reply, clock };
}

test("every app still open is asked to capture, and one that ended is not", async (t) => {
  const folder = evidence(t);
  const [one, two, gone] = [sender(), sender(), sender()];
  t.after(() => Promise.all([one.end(), two.end()]));
  await gone.end();
  const taken = captureOpen("a title");
  await waitFor("the captures", () => one.asked.length === 1 && two.asked.length === 1, 10_000);
  for (const app of [one, two]) {
    assert.deepEqual(
      { op: app.asked[0]?.op, args: app.asked[0]?.args },
      { op: "capture", args: "a title" },
    );
    app.reply({ id: app.asked[0]?.id });
  }
  await taken;
  assert.deepEqual(gone.asked, []);
  assert.deepEqual(readdirSync(folder), []);
});

test("a main process that hangs is waited for 20 s by a capture, which says so in the log and does not fail", async (t) => {
  const folder = evidence(t);
  const app = sender();
  t.after(() => app.end());
  let over = false;
  const taken = captureOpen("a hung main process").then(() => {
    over = true;
  });
  await app.clock.advance(19);
  assert.equal(over, false);
  await app.clock.advance(1);
  await taken;
  assert.equal(
    readFileSync(join(folder, "log.txt"), "utf8"),
    "a hung main process | not captured: capture: no answer in 20000 ms\n",
  );
});

test("a reply is the answer of its command, and a run that ends fails what is unanswered", async () => {
  const app = sender();
  const [first, second] = [app.send("one"), app.send("two")];
  second.catch(() => {});
  await waitFor("the commands", () => app.asked.length === 2, 10_000);
  app.reply({ id: app.asked[0]?.id, value: 1 });
  assert.equal(await first, 1);
  await app.end();
  await assert.rejects(second, /the app ended: "over"/);
  await assert.rejects(app.send("three"), /the app ended: "over"/);
});
