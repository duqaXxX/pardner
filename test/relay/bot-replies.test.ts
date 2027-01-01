/**
 * Design 1, C2, C7 and C11: the daemon with the relay chat and the plain agent in a child process,
 * a real relay, and alice's device as the owner. Nothing runs Claude.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { REGISTRY } from "../../src/registry.ts";
import { hex, rig } from "../chat/relay/relay-rig.ts";
import { daemon, owner, pause, until, world } from "./bot-rig.ts";
import { DARWIN } from "./process-support.ts";

test("C11: the relay chat is the registry's one chat, recorded in state.json as relay", () => {
  assert.equal(REGISTRY.chat.name, "relay");
});

test(
  "C2: the owner binds a folder and gets the agent's reply as parts and one answer naming the prompt",
  DARWIN,
  async () => {
    const r = await rig();
    const w = world(r);
    const d = daemon(r, w, ["Done."]);
    const device = owner(r);
    try {
      await until(() => d.err().includes("relay: ") || d.out() !== "" || true, "the daemon", 100);
      await device.says(`/bind ${w.folder("work")}`);
      await until(
        async () => (await device.closed()).length > 0,
        `the bind to be said: ${d.err()}`,
      );
      const prompt = await device.says("hello");
      const answer = async () => (await device.closed()).filter((c) => c.prompt === prompt.name);
      await until(async () => (await answer()).length > 0, `the answer: ${d.err()}`);
      await pause(500);
      const answers = await answer();
      assert.equal(answers.length, 1, "one answer for the prompt");
      assert.equal(String(answers[0]?.body.texts).includes("Done."), true);
      assert.equal(answers[0]?.body.thread, prompt.thread);
      for (const part of await device.opened("piece"))
        assert.equal(part.prompt, prompt.name, "a piece names the turn's start");
      assert.equal(d.count("prompts"), 1, "the agent ran the prompt once");
    } finally {
      await d.kill("SIGINT");
      await r.stop();
    }
  },
);

test(
  "C7: two channels bound to two folders are busy at once: the second turn does not wait for the first",
  DARWIN,
  async () => {
    const r = await rig();
    const second = await r.open(4);
    const w = world(r);
    const d = daemon(r, w, ["hold", "quick"]);
    const one = owner(r);
    const two = owner(r, second.send);
    try {
      await one.says(`/bind ${w.folder("one")}`);
      await two.says(`/bind ${w.folder("two")}`);
      await until(
        async () => (await one.closed()).length >= 2,
        `both binds to be said: ${d.err()}`,
      );
      const first = await one.says("slow");
      await until(() => d.count("held") === 1, `the first turn held: ${d.err()}`);
      const quick = await two.says("fast");
      const answered = async () => (await one.closed()).map((c) => c.prompt);
      await until(
        async () => (await answered()).includes(quick.name),
        `the second channel's answer while the first turn is held: ${d.err()}`,
      );
      assert.equal(d.count("held"), 1, "the first turn is still held");
      assert.equal((await answered()).includes(first.name), false, "the held turn has no answer");
    } finally {
      await d.kill("SIGINT");
      await r.stop();
    }
  },
);

/** Two prompts in one thread: the second is queued behind the first. */
async function queued(second: string, script: string[]) {
  const r = await rig();
  const w = world(r);
  const d = daemon(r, w, script);
  const device = owner(r);
  try {
    await device.says(`/bind ${w.folder("work")}`);
    await until(async () => (await device.closed()).length > 0, `the bind: ${d.err()}`);
    const a = await device.says("first");
    const b = await device.says(second, a.thread);
    const both = async () =>
      (await device.closed()).filter((c) => c.prompt === a.name || c.prompt === b.name);
    await until(async () => (await both()).length === 2, `both answers: ${d.err()}`);
    await pause(500);
    const answers = (await both()).map((x) => ({
      re: x.prompt,
      start: hex(x.header.re?.name ?? new Uint8Array()),
      md: String(x.body.texts),
    }));
    return {
      a,
      b,
      answers,
      parts: await device.opened("piece"),
      done: () => Promise.all([d.kill("SIGINT"), r.stop()]),
    };
  } catch (error) {
    await Promise.all([d.kill("SIGINT"), r.stop()]);
    throw error;
  }
}

test("two prompts in one thread: each answer holds its own reply", DARWIN, async () => {
  const t = await queued("second", ["ONE", "TWO"]);
  try {
    assert.ok(t.answers.find((x) => x.re === t.a.name)?.md.includes("ONE"));
    const b = t.answers.find((x) => x.re === t.b.name)?.md ?? "";
    assert.ok(b.includes("TWO") && !b.includes("ONE"), b);
  } finally {
    await t.done();
  }
});

test(
  "a word queued between: the first reply's text is in the first answer and every part names an answer that exists",
  DARWIN,
  async () => {
    const t = await queued("/status", ["ONE"]);
    try {
      assert.ok(t.answers.find((x) => x.re === t.a.name)?.md.includes("ONE"));
      const closed = new Set(t.answers.map((x) => x.start));
      assert.ok(t.parts.length > 0, "the reply was written as parts");
      for (const part of t.parts)
        assert.ok(
          closed.has(hex(part.header.re?.name as Uint8Array)),
          "a piece names a turn that is closed",
        );
    } finally {
      await t.done();
    }
  },
);
