/** What a page asks of the main process to show a reply whole (`reply/open.ts`), within what the contract takes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { opensReply } from "../../../desktop/pages/reply/open.ts";
import { fakeHost } from "../fake-host.ts";

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** The window's content the opener asked for, on a fake host that checks shapes as the real one does. */
async function asked(title: string, output = "x") {
  const { host, calls } = fakeHost({ openWindow: undefined });
  const refused: string[] = [];
  opensReply({
    openWindow: (argument) =>
      host.openWindow(argument).catch((error: Error) => {
        refused.push(error.message);
        throw error;
      }),
  })({ title, output });
  await turn();
  const [call] = calls;
  assert.ok(call, "the window was asked");
  const { content } = call.argument as { content: { title: string; output: string } };
  return { content, refused };
}

test("a reply is opened with its title and its whole output", async () => {
  const { content, refused } = await asked("Agent replied", "The **whole** reply");
  assert.deepEqual(content, {
    kind: "reply",
    title: "Agent replied",
    output: "The **whole** reply",
  });
  assert.deepEqual(refused, []);
});

test("a title past 512 characters is cut, never inside a character", async () => {
  for (const [title, kept] of [
    ["a".repeat(512), "a".repeat(512)],
    ["a".repeat(513), "a".repeat(512)],
    [`${"a".repeat(511)}😀`, "a".repeat(511)],
    [`${"a".repeat(510)}😀b`, `${"a".repeat(510)}😀`],
    ["", ""],
  ] as const) {
    const { content, refused } = await asked(title);
    assert.equal(content.title, kept, `a title of ${title.length}`);
    assert.deepEqual(refused, []);
  }
});

test("an output past what the contract takes opens nothing, and nothing is left unhandled", async () => {
  assert.deepEqual((await asked("t", "a".repeat(1_048_576))).refused, []);
  const { refused } = await asked("t", "a".repeat(1_048_577));
  assert.equal(refused.length, 1);
  assert.match(refused[0] ?? "", /window:open \(wrong shape\)/);
});
