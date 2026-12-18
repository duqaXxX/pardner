/**
 * `guideText`: the guide is made of parts, each shown only when the pair declares what it
 * describes. `FULL_GUIDE` is the guide with the plain agent's and Memory chat's names in it, written
 * out; the parts are never used to build an expectation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type GuideOffer, guideText } from "../../src/core/guide.ts";
import { EVERYTHING_OFFERED } from "../support/guide-offer.ts";
import { MEMORY_NAMES } from "../support/names.ts";

const FULL_GUIDE = [
  "**pardner**",
  "This channel runs Plain on your Mac, in one folder, and answers you alone. One Memory chat thread is one Plain session: a top-level message starts a new one, and a reply inside its thread continues it, even days later.",
  "",
  "**Get started**",
  "1. `/bind` lists the folders Plain trusts, with a Bind button each; `/bind <folder>` binds one by its path relative to your allowed root: `/bind my-project`. Plain must trust that folder first: open `plain` there once in the terminal and accept. `/bind` works only as a top-level message in the channel. `/unbind` takes the folder away again; its threads keep theirs.",
  "2. Write a message in the channel: it opens a session, and its reply appears in a thread of its own, growing as Plain works, with a line for each tool it uses. Reply inside that thread to continue the same session.",
  "",
  "**Commands**",
  "Plain's commands start with `/`, as in the terminal: `/echo hello`, `/count one two`. They run inside a session's thread, where `/help` lists every command that session offers, and `/help <text>` filters the list; typed in the channel, `/help` lists pardner's own words instead. `/restart` is refused inside a thread (one thread is one session): start a fresh session with a new top-level message instead.",
  "",
  "**Approvals and questions**",
  "When Plain asks permission, the request shows what will run, with **Approve** and **Deny**; a very long one shows its start and its end and says how much it leaves out. A question from Plain comes with **Answer**, which opens a short form, and **Skip**.",
  "",
  "**Sessions**",
  "`/status` typed in the channel lists the folder and every session still live, each linked to its thread; inside a thread it shows that session's directory, mode and the session's values. `/stop` typed in the channel stops every running session and its background tasks; inside a thread it stops only that one. `/resume`, typed in the channel only, lists this folder's twenty newest sessions, from the terminal too, each with the start of its id and a **Resume** button; `/resume <id>` (that start is enough), or `/resume <title>` for a session that has one, resumes it in the thread of your `/resume` message. Inside a thread, `/memory` lists the memory files its session loaded and `/skills` the skills it can use, read only. Inside a thread, `/fork <prompt>` copies its session into a new thread of the channel, which starts on the prompt while this one goes on, as the terminal's `/fork` does. To continue a session in the terminal, run the `Terminal:` command `/status` shows in its thread, or send `/terminal` there, which moves a running turn too. Write from one side at a time: a terminal left open does not see what you write here, and is reopened before you write there again.",
  "",
  "**Files**",
  "`/open`, sent inside a session's thread, offers the files changed in that session and a search over the folder's files; choosing one shares it into the thread, where Memory chat opens it in its file viewer, with Markdown rendered. `/open <path>` opens that file, and `/open <words>` the file whose path contains them, or lists the files that do. The search reads the folder from disk and leaves out what `.gitignore` excludes inside a git repository. A file over 1 MB is not opened.",
  "",
  "**Changes**",
  "`/diff`, sent inside a session's thread, lists the files that differ from HEAD in its git repository, untracked ones included, with the lines added and removed; **Diff** on a row shares that file's diff into the thread, where Memory chat opens it in its file viewer. Once the session has edited files, a selector also shows the edits of one turn. It works in a repository you trusted.",
  "",
  "**Going back**",
  "`/rewind`, sent inside a session's thread, lists the session's prompts. Pick one to restore the code to how it was when you sent it, the conversation to before it, or both; the replies you went back over stay in the thread, folded under **Removed by rewind**, and the prompt is posted again to send. It waits until nothing runs.",
  "",
  "**Next prompt**",
  "`/next`, sent inside a session's thread, shows the prompt Plain suggests after a turn, with **Send** and **Cancel**: **Send** sends those words as your own prompt. The suggestion is forgotten when you send a prompt, a `!command` or a command for Plain, when a turn starts, or when the session closes.",
  "",
  "**Bypass permissions**",
  "`/bypass-permissions on`, sent inside a session's thread, lets Plain run every tool without asking in that session, until `/bypass-permissions off`; a restart of pardner keeps it. The thread's header shows ⚡ bypass permissions on while it is on. Sent during plan mode, it keeps the plan and turns bypass on for after you approve it.",
  "",
  "**Plan mode**",
  "`/plan`, sent inside a session's thread, makes Plain plan before it acts: it proposes a plan and asks you to approve it. While it plans, shell commands can still run without asking when auto mode is available, and an edit you approve is written. Approving the plan or `/plan off` leaves plan mode; with bypass on, the work after the approval runs without asking. It belongs to the running session: a restart of pardner or an idle close puts the session back in its normal mode.",
  "",
  "**What new threads start with**",
  "Typed in the channel, outside a thread, `/model <name>`, `/effort <level>`, `/advisor <name>|off`, `/bypass-permissions on|off` and `/plan on|off` set what the next threads of that channel start with. Each channel keeps its own, and threads already open keep theirs.",
  "",
  "**Tags**",
  "`/tag <name>`, sent inside a session's thread, marks it: Memory chat shows `[name]` at the start of the thread's first message, and where Plain can tag a session it gets the same tag. The name is 1 to 40 letters, digits, `.`, `_` or `-`; a new `/tag` replaces the old one. `/untag` takes the tag away. A thread whose session has not started yet is marked in Memory chat alone.",
  "",
  "**Pins**",
  "`/pin`, sent inside a session's thread, pins its first message in Memory chat, which keeps the thread at hand. `/unpin` takes the pin away, however it was made. A tag and a pin are independent.",
  "",
  "**Shell commands**",
  "`!command`, sent inside a session's thread, is the terminal's `!command`: pardner shows it with **Run** and **Cancel**, then runs it with Bash in the session's folder and shows its output; Plain gets the command and its output, and answers. `/stop` stops a command that runs.",
  "",
  "**Deleting a thread**",
  "`/delete-thread`, sent inside a session's thread, asks you to confirm, then deletes every message of the thread from Memory chat, yours and the bot's. The session stays in Plain: `/resume` lists it again. A thread that is working or waiting for you is not deleted: `/stop` it first.",
  "",
  "**Cleaning a channel**",
  "`/clean-channel`, sent in the channel, says how many threads would go and stay and asks you to confirm, then deletes them from Memory chat with what sits outside them. The sessions stay in Plain: `/resume` lists them again.",
  "",
  "**Updates**",
  "`/pardner` shows the version that runs and the latest one. `/pardner update`, typed in the channel, offers the latest version with a button that installs it: running turns finish first, then pardner restarts on the new version. `/pardner restart` restarts it without installing anything. Both work only while pardner runs as a service.",
  "",
  "`/guide` shows this text again.",
].join("\n");

const EVERYTHING = EVERYTHING_OFFERED;

const FULL_LINES = FULL_GUIDE.split("\n");

function linesOf(offer: Partial<GuideOffer>): string[] {
  return guideText(MEMORY_NAMES, { ...EVERYTHING, ...offer }).split("\n");
}

/** The lines the variant lost and the lines it gained, in their order, blank lines apart. */
function difference(variant: readonly string[]): { removed: string[]; added: string[] } {
  const kept = new Set(variant);
  const had = new Set(FULL_LINES);
  return {
    removed: FULL_LINES.filter((line) => line !== "" && !kept.has(line)),
    added: variant.filter((line) => line !== "" && !had.has(line)),
  };
}

function line(startsWith: string): string {
  const found = FULL_LINES.find((candidate) => candidate.startsWith(startsWith));
  assert.ok(found !== undefined, startsWith);
  return found;
}

const STEP_ONE = line("1. `/bind`");
const COMMANDS = ["**Commands**", line("Plain's commands start")];
const APPROVALS = line("When Plain asks permission");
const SESSIONS = line("`/status` typed in the channel");
const FILES = ["**Files**", line("`/open`, sent inside")];
const CHANGES = ["**Changes**", line("`/diff`, sent inside")];
const REWIND = ["**Going back**", line("`/rewind`, sent inside")];
const NEXT = ["**Next prompt**", line("`/next`, sent inside")];
const BYPASS = ["**Bypass permissions**", line("`/bypass-permissions on`")];
const PLAN = ["**Plan mode**", line("`/plan`, sent inside")];
const DEFAULTS_HEAD = "Typed in the channel, outside a thread, ";
const DEFAULTS_TAIL =
  " set what the next threads of that channel start with. Each channel keeps its own, and threads already open keep theirs.";
const DEFAULTS_ALL = `${DEFAULTS_HEAD}\`/model <name>\`, \`/effort <level>\`, \`/advisor <name>|off\`, \`/bypass-permissions on|off\` and \`/plan on|off\`${DEFAULTS_TAIL}`;
const TAGS = ["**Tags**", line("`/tag <name>`, sent inside")];
const PINS = ["**Pins**", line("`/pin`, sent inside")];
const DELETE = ["**Deleting a thread**", line("`/delete-thread`, sent inside")];
const SHELL = ["**Shell commands**", line("`!command`, sent inside")];

test("with everything offered the guide is the one the owner reads today", () => {
  assert.equal(guideText(MEMORY_NAMES, EVERYTHING), FULL_GUIDE);
});

test("the guide never has two blank lines in a row, whatever is left out", () => {
  for (const key of Object.keys(EVERYTHING) as (keyof GuideOffer)[]) {
    assert.ok(
      !linesOf({ [key]: false })
        .join("\n")
        .includes("\n\n\n"),
      key,
    );
  }
  const nothing = Object.fromEntries(Object.keys(EVERYTHING).map((key) => [key, false]));
  const bare = guideText(MEMORY_NAMES, nothing as unknown as GuideOffer);
  assert.ok(!bare.includes("\n\n\n"));
  assert.ok(bare.startsWith("**pardner**\n") && bare.endsWith("`/guide` shows this text again."));
});

test("without folderTrust the first step names no trust", () => {
  const { removed, added } = difference(linesOf({ folderTrust: false }));
  assert.deepEqual(removed, [STEP_ONE]);
  assert.deepEqual(added, [
    "1. `/bind` lists the folders under your allowed root, with a Bind button each; `/bind <folder>` binds one by its path relative to your allowed root: `/bind my-project`. `/bind` works only as a top-level message in the channel. `/unbind` takes the folder away again; its threads keep theirs.",
  ]);
});

test("without bypass the Bypass section leaves out, and the defaults name the other words", () => {
  const { removed, added } = difference(linesOf({ bypass: false }));
  assert.deepEqual(removed, [...BYPASS, DEFAULTS_ALL]);
  assert.deepEqual(added, [
    `${DEFAULTS_HEAD}\`/model <name>\`, \`/effort <level>\`, \`/advisor <name>|off\` and \`/plan on|off\`${DEFAULTS_TAIL}`,
  ]);
});

test("without plan the Plan mode section is gone", () => {
  const { removed, added } = difference(linesOf({ plan: false }));
  assert.deepEqual(removed, [...PLAN, DEFAULTS_ALL]);
  assert.deepEqual(added, [
    `${DEFAULTS_HEAD}\`/model <name>\`, \`/effort <level>\`, \`/advisor <name>|off\` and \`/bypass-permissions on|off\`${DEFAULTS_TAIL}`,
  ]);
});

test("without a word for the model or the effort the section names the others", () => {
  const model = difference(linesOf({ modelWord: null }));
  assert.deepEqual(model.removed, [DEFAULTS_ALL]);
  assert.deepEqual(model.added, [
    `${DEFAULTS_HEAD}\`/effort <level>\`, \`/advisor <name>|off\`, \`/bypass-permissions on|off\` and \`/plan on|off\`${DEFAULTS_TAIL}`,
  ]);
  const effort = difference(linesOf({ effortWord: null }));
  assert.deepEqual(effort.added, [
    `${DEFAULTS_HEAD}\`/model <name>\`, \`/advisor <name>|off\`, \`/bypass-permissions on|off\` and \`/plan on|off\`${DEFAULTS_TAIL}`,
  ]);
});

test("without a word for the advisor the section names the others", () => {
  const { removed, added } = difference(linesOf({ advisorWord: null }));
  assert.deepEqual(removed, [DEFAULTS_ALL]);
  assert.deepEqual(added, [
    `${DEFAULTS_HEAD}\`/model <name>\`, \`/effort <level>\`, \`/bypass-permissions on|off\` and \`/plan on|off\`${DEFAULTS_TAIL}`,
  ]);
});

test("with nothing to set the section is gone", () => {
  const { removed, added } = difference(
    linesOf({
      modelWord: null,
      effortWord: null,
      advisorWord: null,
      bypass: false,
      plan: false,
    }),
  );
  assert.ok(removed.includes(DEFAULTS_ALL));
  assert.ok(removed.includes("**What new threads start with**"));
  assert.ok(!added.some((added) => added.includes("start with")));
});

test("without commands the Commands section is gone", () => {
  const { removed, added } = difference(linesOf({ commands: false }));
  assert.deepEqual(removed, COMMANDS);
  assert.deepEqual(added, []);
});

test("without questions the section is titled and worded for approvals alone", () => {
  const { removed, added } = difference(linesOf({ questions: false }));
  assert.deepEqual(removed, ["**Approvals and questions**", APPROVALS]);
  assert.deepEqual(added, [
    "**Approvals**",
    "When Plain asks permission, the request shows what will run, with **Approve** and **Deny**; a very long one shows its start and its end and says how much it leaves out.",
  ]);
  assert.ok(APPROVALS.startsWith(added[1] ?? ""), "the first sentence is the same");
});

test("without backgroundTasks the stop sentence names no background task", () => {
  const { removed, added } = difference(linesOf({ backgroundTasks: false }));
  assert.deepEqual(removed, [SESSIONS]);
  assert.deepEqual(added, [SESSIONS.replace(" and its background tasks", "")]);
});

test("without sessionListing the Sessions section says nothing of /resume", () => {
  const { removed, added } = difference(linesOf({ sessionListing: false }));
  assert.deepEqual(removed, [SESSIONS]);
  const from = SESSIONS.indexOf(" `/resume`, typed in the channel only");
  const to = SESSIONS.indexOf(" Inside a thread, `/memory`");
  assert.ok(from > 0 && to > from);
  assert.deepEqual(added, [SESSIONS.slice(0, from) + SESSIONS.slice(to)]);
  assert.ok(
    added[0]?.includes("inside a thread it stops only that one. Inside a thread, `/memory`"),
  );
});

test("without loadedContext the Sessions section says nothing of /memory and /skills", () => {
  const { removed, added } = difference(linesOf({ loadedContext: false }));
  assert.deepEqual(removed, [SESSIONS]);
  const from = SESSIONS.indexOf(" Inside a thread, `/memory`");
  const to = SESSIONS.indexOf(" Inside a thread, `/fork");
  assert.ok(from > 0 && to > from);
  assert.deepEqual(added, [SESSIONS.slice(0, from) + SESSIONS.slice(to)]);
});

test("without forks the Sessions section says nothing of /fork", () => {
  const { removed, added } = difference(linesOf({ forks: false }));
  assert.deepEqual(removed, [SESSIONS]);
  const from = SESSIONS.indexOf(" Inside a thread, `/fork");
  const to = SESSIONS.indexOf(" To continue a session in the terminal");
  assert.ok(from > 0 && to > from);
  assert.deepEqual(added, [SESSIONS.slice(0, from) + SESSIONS.slice(to)]);
});

test("without updates the Updates section is gone", () => {
  const { removed, added } = difference(linesOf({ updates: false }));
  assert.deepEqual(removed, ["**Updates**", line("`/pardner` shows the version that runs")]);
  assert.deepEqual(added, []);
});

test("without fileUpload the Files section is gone", () => {
  const { removed, added } = difference(linesOf({ fileUpload: false }));
  assert.deepEqual(removed, FILES);
  assert.deepEqual(added, []);
});

test("a chat that shares a file with no picker gets the typed `/open <path>` text and no search", () => {
  const { removed, added } = difference(linesOf({ filePicker: false }));
  assert.deepEqual(removed, FILES.slice(1));
  assert.deepEqual(added, [
    "`/open <path>`, sent inside a session's thread, sends that file into the thread when a call of the session read, created or changed it, or when it is inside the session's folder. A file over 1 MB is not sent.",
  ]);
});

test("without diff the Changes section is gone", () => {
  const { removed, added } = difference(linesOf({ diff: false }));
  assert.deepEqual(removed, CHANGES);
  assert.deepEqual(added, []);
});

test("without rewind the Going back section is gone", () => {
  const { removed, added } = difference(linesOf({ rewind: false }));
  assert.deepEqual(removed, REWIND);
  assert.deepEqual(added, []);
});

test("without next the Next prompt section is gone", () => {
  const { removed, added } = difference(linesOf({ next: false }));
  assert.deepEqual(removed, NEXT);
  assert.deepEqual(added, []);
});

test("without threadTags the Tags section is gone", () => {
  const { removed, added } = difference(linesOf({ threadTags: false }));
  assert.deepEqual(removed, TAGS);
  assert.deepEqual(added, []);
});

test("without threadPins the Pins section is gone", () => {
  const { removed, added } = difference(linesOf({ threadPins: false }));
  assert.deepEqual(removed, PINS);
  assert.deepEqual(added, []);
});

test("without shell the Shell commands section is gone", () => {
  const { removed, added } = difference(linesOf({ shell: false }));
  assert.deepEqual(removed, SHELL);
  assert.deepEqual(added, []);
});

test("without channelClean the Cleaning a channel section is gone", () => {
  const { removed, added } = difference(linesOf({ channelClean: false }));
  assert.deepEqual(removed, [
    "**Cleaning a channel**",
    line("`/clean-channel`, sent in the channel"),
  ]);
  assert.deepEqual(added, []);
});

test("without threadDelete the Deleting a thread section is gone", () => {
  const { removed, added } = difference(linesOf({ threadDelete: false }));
  assert.deepEqual(removed, DELETE);
  assert.deepEqual(added, []);
});

// The thread asks nothing before its first message: the guide names no setup step, so a channel's
// defaults, typed in the channel, are the one place the starting values are set.
test("the guide has two steps to start and names no setup card", () => {
  const lines = linesOf({});
  assert.deepEqual(
    lines.filter((candidate) => /^\d\. /.test(candidate)).map((candidate) => candidate.slice(0, 2)),
    ["1.", "2."],
  );
  assert.ok(!lines.join("\n").includes("**Start**"));
});
