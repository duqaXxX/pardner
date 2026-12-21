import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentBackend, Repository } from "../../../src/agent/seam.ts";
import { parseCommand } from "../../../src/core/commands.ts";
import {
  checkDirectory,
  resolveDirectory,
  strictVerdictBy,
  terminalLine,
  trustedBy,
  untrustedLines,
  verdictBy,
} from "../../../src/core/sessions/directory.ts";
import {
  DirectoryMissing,
  DirectoryUnreadable,
  DirectoryUntrusted,
} from "../../../src/core/sessions/errors.ts";
import * as texts from "../../../src/core/texts.ts";
import { assertMarked } from "../../support/memory-chat/marking.ts";

/** Only what `trustedBy` reads of a back end. */
function agent(folderTrust: boolean, folderTrusted?: (folder: string) => Promise<boolean>) {
  return { capabilities: { folderTrust }, folderTrusted } as unknown as AgentBackend;
}

test("an agent with no record of trust trusts every folder", async () => {
  assert.equal(await trustedBy(agent(false))("/work"), true);
});

test("an agent that keeps a record answers for each folder", async () => {
  const trusted = trustedBy(agent(true, async (folder) => folder === "/work"));
  assert.equal(await trusted("/work"), true);
  assert.equal(await trusted("/other"), false);
});

test("an agent that declares a record but no lookup trusts no folder", async () => {
  assert.equal(await trustedBy(agent(true))("/work"), false);
});

/** A back end that keeps a record of trust, with the two lookups `verdictBy` reads. */
function trusting(
  untrusted: (folder: string) => Promise<Repository | null>,
  trusted: (folder: string) => Promise<Repository | null> = async () => null,
) {
  return {
    capabilities: { folderTrust: true },
    trustedRepository: trusted,
    untrustedRepository: untrusted,
  } as unknown as AgentBackend;
}

const REPOSITORY: Repository = {
  root: "/work",
  key: "/work",
  gitDir: "/work/.git",
  insideGitDir: false,
};

test("the verdict is untrusted where only the trust is missing", async () => {
  const verdict = await verdictBy(trusting(async () => REPOSITORY))("/work");
  assert.deepEqual(verdict, { untrusted: REPOSITORY });
});

test("a repository with no git dir is never reported as not trusted", async () => {
  const bare = { ...REPOSITORY, gitDir: null };
  assert.equal(await verdictBy(trusting(async () => bare))("/work"), null);
});

test("a trust lookup that throws reads as no verdict", async () => {
  const failing = trusting(async () => {
    throw new Error("lookup failed");
  });
  assert.equal(await verdictBy(failing)("/work"), null);
});

test("the strict verdict gives the same answers and rejects where the lookup throws", async () => {
  const failing = trusting(async () => {
    throw new Error("lookup failed");
  });
  await assert.rejects(strictVerdictBy(failing)("/work"), /lookup failed/);
  assert.deepEqual(await strictVerdictBy(trusting(async () => REPOSITORY))("/work"), {
    untrusted: REPOSITORY,
  });
  assert.deepEqual(
    await strictVerdictBy(
      trusting(
        async () => null,
        async () => REPOSITORY,
      ),
    )("/work"),
    { trusted: REPOSITORY },
  );
});

test("an agent with no record of trust never gives a verdict", async () => {
  const none = { capabilities: { folderTrust: false } } as unknown as AgentBackend;
  assert.equal(await verdictBy(none)("/work"), null);
});

// The app's set-up window (`bindForm`, `desktop/pages/requests/setup/model.ts`) sends a listed folder whose
// name starts or ends with a space as `./<name>` or `<name>/`, since `/bind` strips the spaces around its
// argument: these are the forms it relies on, and the plain form that shows why it needs them.
test("/bind takes a folder with a space at an end in the `./` and `/` forms the app sends", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-bind-spaces-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of [" lead", "trail ", " both ", "\u3000wide"]) mkdirSync(join(root, name));
  mkdirSync(join(root, "~", "x"), { recursive: true });
  /** The folder `/bind <argument>` names under `root`, or the reason it names none. */
  const bound = (argument: string): string => {
    const command = parseCommand(`/bind ${argument}`);
    assert.equal(command?.kind, "bind");
    const path = command?.kind === "bind" ? command.path : "";
    const answer = resolveDirectory(path, root);
    return "directory" in answer ? answer.directory : answer.refused;
  };
  assert.equal(bound("./ lead"), join(root, " lead"));
  assert.equal(bound("trail /"), join(root, "trail "));
  assert.equal(bound("./ both /"), join(root, " both "));
  assert.equal(bound("./\u3000wide"), join(root, "\u3000wide"));
  assert.equal(bound("./~/x"), join(root, "~", "x"));
  assert.equal(bound("./~"), join(root, "~"));
  // The plain forms read as other folders: the reason for the forms above.
  assert.equal(bound("trail "), "missing");
  assert.equal(bound(" lead"), "missing");
});

// A folder is shown as the chat's own code span: the template holds no backticks around it, and
// no escape reaches the value.
const MARKED = (text: string): string => `<c>${text}</c>`;
const FOLDER = "/work/my_project";
const NAMES: texts.Names = {
  agent: "Plain",
  author: "Plain",
  cli: "plain",
  chat: "Chat",
  examples: "`/echo hello`",
  login: "signin",
  logout: "signout",
  newSession: ["restart"],
};

test("the directory errors write the folder with the chat's code and no backtick of their own around it", () => {
  const missing = new DirectoryMissing(FOLDER, MARKED).message;
  assert.equal(missing, texts.fill(texts.DIRECTORY_MISSING, { directory: MARKED(FOLDER) }));
  assertMarked(missing, [FOLDER]);
  const unreadable = new DirectoryUnreadable(FOLDER, MARKED).message;
  assert.equal(unreadable, texts.fill(texts.DIRECTORY_UNREADABLE, { directory: MARKED(FOLDER) }));
  assertMarked(unreadable, [FOLDER]);
  const untrusted = new DirectoryUntrusted(FOLDER, NAMES, MARKED).message;
  assertMarked(untrusted, [FOLDER]);
  assert.ok(untrusted.includes(`\`${NAMES.cli}\``), "the agent's command stays in its backticks");
});

test("checkDirectory hands its code to the error it throws", async () => {
  await assert.rejects(
    checkDirectory(join(tmpdir(), "pardner-test-no-such-folder"), async () => true, NAMES, MARKED),
    (error: unknown) =>
      error instanceof DirectoryMissing &&
      error.message.includes(`<c>${join(tmpdir(), "pardner-test-no-such-folder")}</c>`),
  );
});

test("the terminal line and the lines of the repositories to trust write each shell line with the chat's code", () => {
  const line = terminalLine(
    "cd {directory} && plain --resume {session}",
    "/work/a b",
    "id-1",
    MARKED,
  );
  assert.equal(line, "Terminal: <c>cd '/work/a b' && plain --resume id-1</c>");
  const lines = untrustedLines("cd {directory} && plain", ["/work/x", "/work/y`z"], NAMES, MARKED);
  assert.deepEqual(lines.slice(1), [
    "<c>cd /work/x && plain</c>",
    "<c>cd '/work/y`z' && plain</c>",
  ]);
});
