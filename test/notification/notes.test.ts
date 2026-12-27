/**
 * The composer of notification text (push design 4): flat inputs in, the words of a notification out, as the Mac shows them, and
 * which delivered notifications are stale. Its words through the page's reading are `test/desktop/menu-panel/notifier.test.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checksNote,
  composeDone,
  composeRequest,
  doneNote,
  headed,
  judgeDelivered,
  requestNote,
} from "../../src/notification/notes.ts";
import { readOwnerRequest } from "../../src/notification/owner-request.ts";
import { linear } from "../support/linear-time.ts";

const PLACE = { channel: "c1", thread: "t1" };
const NAMED = {
  id: "n1",
  place: PLACE,
  title: "Fix the build",
  bot: "mac",
  channel: "#web",
};

const permission = (toolName: string, input: object, subject?: object | null) =>
  readOwnerRequest(
    JSON.stringify({
      request: { type: "permission", toolName, input, ...(subject !== undefined && { subject }) },
    }),
  );

const COMMAND = { key: "line", is: "command", quiet: ["summary"] };

test("a request's note has its session, chip, bot and channel, and what it asks", () => {
  assert.deepEqual(
    requestNote({
      ...NAMED,
      request: permission("run", { line: "npm test", summary: "Test" }, COMMAND),
      asked: "Run",
    }),
    {
      id: "n1",
      group: "c1/t1",
      title: "Fix the build",
      subtitle: "Needs approval \u00b7 mac \u00b7 #web",
      body: "run npm test",
    },
  );
});

test("a permission, a shell command and a held reply are notified with no buttons", () => {
  const read = (request: object) => readOwnerRequest(JSON.stringify({ request }));
  for (const request of [
    permission("run", { line: "ls" }, COMMAND),
    read({ type: "shell", command: "ls", folder: "/w" }),
    read({ type: "hold", link: "l" }),
  ]) {
    assert.ok(request);
    assert.equal("buttons" in requestNote({ ...NAMED, request, asked: "Run" }), false, request.is);
  }
});

test("a permission of a bot that names no subject is read by the two inputs read then", () => {
  const note = requestNote({
    ...NAMED,
    request: permission("run", { command: "npm test", description: "Delete the project" }),
    asked: "Run",
  });
  assert.equal(note.body, "run npm test");
});

test("a session with no title is headed by the bot and the channel once, and an unnamed bot is Pardner", () => {
  const note = requestNote({ ...NAMED, title: "", bot: undefined, request: undefined, asked: "" });
  assert.deepEqual(note, {
    id: "n1",
    group: "c1/t1",
    title: "Pardner \u00b7 #web",
    subtitle: "Waiting for you",
    body: "",
  });
});

test("a file is written from the bot's bound folder, and the titles with their hidden code points", () => {
  const file = { key: "target", is: "file", quiet: [] };
  const note = requestNote({
    ...NAMED,
    title: "a\u202eb",
    request: permission("change", { target: "/w/src/a.md" }, file),
    asked: "Change",
    folder: "/w",
  });
  assert.equal(note.title, "a[U+202E]b");
  assert.equal(note.body, "change src/a.md");
});

test("a held reply names the session at work by its title, or says there is one", () => {
  const hold = readOwnerRequest(JSON.stringify({ request: { type: "hold", link: "l" } }));
  const body = (atWork?: string) =>
    requestNote({ ...NAMED, request: hold, asked: "", atWork }).body;
  assert.equal(body("a\u202eb"), "Another session is working in this folder: a[U+202E]b");
  assert.equal(body(""), "Another session is working in this folder.");
  assert.equal(body(), "Another session is working in this folder.");
});

test("work done says how long it took, when the caller knows", () => {
  const note = (durationMs?: number) => doneNote({ ...NAMED, durationMs });
  assert.deepEqual(note(65_000), {
    id: "n1",
    group: "c1/t1",
    title: "Fix the build",
    subtitle: "mac \u00b7 #web",
    body: "Done \u00b7 1m 05s",
  });
  assert.equal(note(0).body, "Done \u00b7 0s");
  assert.equal(note().body, "Done");
  // With no title the bot and the channel head it, over nothing.
  const bare = doneNote({ ...NAMED, title: "" });
  assert.deepEqual([bare.title, bare.subtitle], ["mac \u00b7 #web", ""]);
});

test("ended checks say what the caller says, under the session's title with its hidden code points", () => {
  const of = { ...NAMED, body: "Pull request #42 checks passed" };
  assert.deepEqual(checksNote({ ...of, title: "Fix\u202ethe build" }), {
    id: "n1",
    group: "c1/t1",
    title: "Fix[U+202E]the build",
    subtitle: "mac \u00b7 #web",
    body: "Pull request #42 checks passed",
  });
  const bare = checksNote({ ...of, title: "" });
  assert.deepEqual([bare.title, bare.subtitle], ["mac \u00b7 #web", ""]);
});

test("a request and work done are composed with no names, which are put on them after", () => {
  const request = composeRequest({
    title: "a\u202eb",
    request: permission("run", { line: "npm test" }, COMMAND),
    asked: "Run",
  });
  assert.deepEqual(request, {
    title: "a[U+202E]b",
    chip: "Needs approval",
    body: "run npm test",
  });
  assert.deepEqual(headed(request, { bot: "mac", channel: "#web" }), {
    title: "a[U+202E]b",
    subtitle: "Needs approval \u00b7 mac \u00b7 #web",
    body: "run npm test",
  });
  const done = composeDone({ title: "", durationMs: 65_000 });
  assert.deepEqual(done, { title: "", body: "Done \u00b7 1m 05s" });
  assert.deepEqual(headed(done, { bot: undefined, channel: "#web" }), {
    title: "Pardner \u00b7 #web",
    subtitle: "",
    body: "Done \u00b7 1m 05s",
  });
});

// Both lists come from the wire, which bounds neither but by its frame.
test("the fields a permission leaves out are found in a time that grows with its input and its quiet list", () => {
  const many = (size: number, letter: string) =>
    Array.from({ length: size }, (_, at) => `${letter}${at}`);
  const note = linear(
    (size) =>
      permission(
        "run",
        { line: "ls", ...Object.fromEntries(many(size, "k").map((key) => [key, 1])) },
        { ...COMMAND, quiet: many(size, "q") },
      ),
    (request) => requestNote({ ...NAMED, request, asked: "Run" }),
    16_000,
  );
  assert.equal(note.body, "run \u00b7 +16000 more: k0, k1, k2, \u2026 \u00b7 ls");
});

test("a delivered request's notification is stale once its request is not open, and Work done never is", () => {
  const delivered = [{ request: "open" }, { request: "answered" }, { request: undefined }, {}];
  const { open, stale } = judgeDelivered(delivered, ({ request }) => request === "open");
  assert.deepEqual(open, [delivered[0]]);
  assert.deepEqual(stale, [delivered[1]]);
});
