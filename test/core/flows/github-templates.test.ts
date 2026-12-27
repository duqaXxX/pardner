/**
 * The New issue window's two chat-seam calls (`panelIssueTemplates`, and `panelIssue` with a
 * `template` and `answers`): the repository's templates read with one `gh api graphql` run, and an
 * issue made from one, its body built by the bot. gh is the fake script of `test/support/fake-gh.ts`
 * (no network, no token), git the real one; only a trusted repository is run in.
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { test } from "node:test";
import type { CreatedIssue, IssueAnswers, IssueTemplates } from "../../../src/chat/seam.ts";
import { TEMPLATE_QUERY } from "../../../src/code-host/github/issue-templates.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { setLevel, setWriter } from "../../../src/log.ts";
import { type Behavior, fakeGh, withoutGh } from "../../support/fake-gh.ts";
import * as texts from "../../support/github-host.ts";
import {
  BUG_FORM,
  CONFIG,
  FEATURE_FORM,
  graphqlOf,
  oidOf,
  QUESTION_MD,
  type TemplateFile,
} from "../../support/issue-templates.ts";
import { githubWorld, REPO, refused, trustedRepo } from "./github-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";

const SECOND = 1000;
const CREATED = "https://github.com/alice/demo/issues/21";
const FILES: TemplateFile[] = [
  { name: "bug.yml", text: BUG_FORM },
  { name: "config.yml", text: CONFIG },
  { name: "feature.yml", text: FEATURE_FORM },
  { name: "question.md", text: QUESTION_MD },
];
const ALL: Record<string, Behavior> = {
  api: { stdout: graphqlOf(FILES) },
  label: {
    stdout: JSON.stringify([
      { name: "bug" },
      { name: "Enhancement" },
      { name: "help wanted" },
      { name: "question" },
    ]),
  },
  issue: { stdout: `${CREATED}\n` },
};

async function world(
  t: Parameters<typeof githubWorld>[0],
  behaviors: Record<string, Behavior> = ALL,
) {
  const gh = fakeGh(t, behaviors);
  const made = await githubWorld(t);
  trustedRepo(made.agent, made.work);
  const templates = async () => {
    const answer = await made.inbound.panelIssueTemplates?.(made.about);
    assert.ok(answer);
    return answer;
  };
  const create = async (
    title: string,
    template?: { file: string; oid: string },
    answers?: IssueAnswers,
    body = "",
  ) => {
    const answer = await made.inbound.panelIssue?.(made.about, {
      title,
      body,
      by: "Alice Example",
      ...(template === undefined ? {} : { template }),
      ...(answers === undefined ? {} : { answers }),
    });
    assert.ok(answer);
    return answer;
  };
  return { gh, ...made, templates, create };
}
const FEATURE = { file: "feature.yml", oid: oidOf(FEATURE_FORM) };
const BUG = { file: "bug.yml", oid: oidOf(BUG_FORM) };
const QUESTION = { file: "question.md", oid: oidOf(QUESTION_MD) };
const BUG_ANSWERS: IssueAnswers = { "1": "1.2.3", "3": "It broke.", "6": [true] };
const calls = (gh: ReturnType<typeof fakeGh>, subcommand: string) =>
  gh.calls().filter((call) => call.args[0] === subcommand);

test("the templates are one gh api graphql run in the channel's folder, the repository as variables, and the answer is the window's JSON", async (t) => {
  const { gh, work, templates } = await world(t);
  const answer = (await templates()) as IssueTemplates;
  assert.deepEqual(
    gh.calls().map((call) => [call.args, call.cwd]),
    [
      [
        [
          "api",
          "graphql",
          "--hostname",
          "github.com",
          "-f",
          "owner=alice",
          "-f",
          "name=demo",
          "-f",
          `query=${TEMPLATE_QUERY}`,
        ],
        realpathSync(work),
      ],
    ],
  );
  assert.equal(answer.repository, "alice/demo");
  assert.deepEqual(
    answer.templates.map((template) => [template.file, template.kind, template.name]),
    [
      ["bug.yml", "form", "Bug report"],
      ["feature.yml", "form", "Feature request"],
      ["question.md", "markdown", "Question"],
    ],
  );
  assert.deepEqual(answer.blank, { allowed: true, maintainersOnly: true });
  assert.equal(answer.contacts.length, 1);
  assert.equal(answer.templates[0]?.oid, oidOf(BUG_FORM));
});

test("an owner named with digits, and a name with dots, reach gh as the strings they are", async (t) => {
  const gh = fakeGh(t, ALL);
  const { agent, work, inbound, about } = await githubWorld(t);
  trustedRepo(agent, work, "https://github.com/123/a.b-c.git");
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), null);
  assert.deepEqual(gh.calls()[0]?.args.slice(4, 8), ["-f", "owner=123", "-f", "name=a.b-c"]);
});

test("a repository with no templates folder, or no templates in it, is the blank form", async (t) => {
  const { templates, gh } = await world(t, { api: { stdout: graphqlOf(null, "READ") } });
  assert.deepEqual(await templates(), {
    blank: { allowed: true, maintainersOnly: false },
    contacts: [],
    templates: [],
    repository: "alice/demo",
  });
  gh.behave({ api: { stdout: graphqlOf([{ name: "README.md", text: "How to file an issue." }]) } });
  assert.deepEqual(((await templates()) as IssueTemplates).templates, []);
});

test("a repository the agent never trusted is refused and gh never runs; nor does it without a remote or gh", async (t) => {
  const gh = fakeGh(t, ALL);
  const { agent, work, inbound, about } = await githubWorld(t);
  trustedRepo(agent, work);
  agent.trusted.clear();
  assert.equal(
    refused(await inbound.panelIssueTemplates?.(about)),
    named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES),
  );
  assert.equal(
    refused(
      await inbound.panelIssue?.(about, { title: "A", body: "", template: FEATURE, answers: {} }),
    ),
    named(texts.GITHUB_UNTRUSTED, PLAIN_NAMES),
  );
  assert.deepEqual(gh.calls(), []);
  agent.trusted.add(work);
  gh.behave({ api: { code: 1, stderr: "none of the git remotes configured\n" } });
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), texts.GITHUB_NO_REMOTE);
});

test("a gh that is missing, signed out, failing, printing too much or printing no repository is a refusal, and the window falls back", async (t) => {
  const { templates, gh } = await world(t);
  gh.behave({ api: { code: 4, stderr: "run: gh auth login\n" } });
  assert.equal(
    refused(await templates()),
    fill(texts.GITHUB_SIGNED_OUT, { code: 4, line: "run: gh auth login" }),
  );
  gh.behave({ api: { code: 1, stderr: "boom\nmore\n" } });
  assert.equal(
    refused(await templates()),
    fill(texts.GITHUB_RUN_FAILED, { code: 1, line: "boom" }),
  );
  gh.behave({ api: { flood: "stdout" } });
  assert.equal(refused(await templates()), "gh printed more than 16 MB and was stopped.");
  for (const stdout of ["", "not json", "[]", '{"data":{"repository":null}}', '{"errors":[]}']) {
    gh.behave({ api: { stdout } });
    assert.equal(refused(await templates()), texts.GITHUB_RUN_UNREADABLE, stdout);
  }
});

test("a gh that does not answer in 20 seconds is a refusal, and the child is killed", async (t) => {
  const { templates, gh, world: w } = await world(t, { api: { hang: true } });
  const pending = templates();
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length === 0) {
    assert.ok(Date.now() < deadline, "gh started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await w.clock.advance(20);
  assert.equal(refused(await pending), fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: 20 }));
});

test("with no gh on the machine the window is refused with the no-gh sentence", async (t) => {
  const { agent, work, inbound, about } = await githubWorld(t);
  trustedRepo(agent, work);
  withoutGh(t);
  assert.equal(refused(await inbound.panelIssueTemplates?.(about)), texts.GITHUB_NO_GH);
});

test("nothing of a template or of what gh printed is logged", async (t) => {
  const MARKER = "mk-template-7c2e";
  const written: string[] = [];
  const earlier = setWriter((line) => written.push(line));
  setLevel("DEBUG");
  t.after(() => {
    setWriter(earlier);
    setLevel("INFO");
  });
  const files = [
    { name: "a.yml", text: `name: ${MARKER}\ndescription: d\nbody: []\nlabels: ${MARKER}\n` },
    { name: "bad.yml", text: `name: ${MARKER}\nx: &${MARKER} 1\n` },
  ];
  const { gh, templates, create } = await world(t, {
    api: { stdout: graphqlOf(files) },
    label: { code: 1, stderr: `${MARKER}\n` },
  });
  await templates();
  await create(`t ${MARKER}`, { file: "a.yml", oid: oidOf(files[0]?.text ?? "") }, {});
  gh.behave({ api: { code: 1, stdout: MARKER, stderr: `${MARKER}\n` } });
  await templates();
  await create(`t ${MARKER}`, { file: "a.yml", oid: "x" }, {});
  for (const line of written) assert.ok(!line.includes(MARKER), line);
});

test("an issue from a Markdown template: the owner's text, its labels the repository has (any case) and its assignees", async (t) => {
  const { gh, create, work } = await world(t);
  const answer = (await create(
    "Where is it",
    QUESTION,
    undefined,
    "My own text.\n",
  )) as CreatedIssue;
  assert.deepEqual(answer, { number: 21, url: CREATED });
  assert.deepEqual(
    gh.calls().map((call) => call.args.slice(0, 2)),
    [
      ["api", "graphql"],
      ["label", "list"],
      ["issue", "create"],
    ],
  );
  assert.deepEqual(calls(gh, "label")[0]?.args, [
    "label",
    "list",
    "--repo",
    REPO,
    "--limit",
    "1000",
    "--json",
    "name",
  ]);
  const [issue] = calls(gh, "issue");
  assert.deepEqual(issue?.args, [
    "issue",
    "create",
    "--repo",
    REPO,
    "--title",
    "Where is it",
    "--label",
    "question",
    "--label",
    "help wanted",
    "--assignee",
    "carol",
    "--body-file",
    "-",
  ]);
  assert.equal(issue?.cwd, realpathSync(work));
  assert.equal(issue?.stdin, "My own text.\n\nOpened from Pardner by Alice Example\n");
});

test("an issue from a form: the body is built from the answers and the owner's body is not used; labels from a list in the file", async (t) => {
  const { gh, create } = await world(t);
  assert.deepEqual(await create("Broken", BUG, BUG_ANSWERS, "ignored"), {
    number: 21,
    url: CREATED,
  });
  const [issue] = calls(gh, "issue");
  assert.deepEqual(issue?.args.slice(4, -2), ["--title", "Broken", "--label", "bug"]);
  assert.equal(
    issue?.stdin,
    `${[
      "### Version or commit\n\n1.2.3",
      "### Platform\n\n_No response_",
      "### What you did\n\nIt broke.",
      "### What happened\n\n```text\n\n```",
      "### Notes\n\n_No response_",
      "### Before you submit\n\n- [x] This issue holds no token, real id or personal path.",
    ].join("\n\n")}\n\nOpened from Pardner by Alice Example\n`,
  );
});

test("a form's labels given as a block list and its assignees as a comma string are passed, each as its own argument", async (t) => {
  const { gh, create } = await world(t);
  await create("Idea", FEATURE, { "0": "App" });
  assert.deepEqual(calls(gh, "issue")[0]?.args.slice(4, -2), [
    "--title",
    "Idea",
    "--label",
    "Enhancement",
    "--label",
    "help wanted",
    "--assignee",
    "alice",
    "--assignee",
    "bob",
  ]);
});

test("a label the repository does not have is left out, a repository with none gets no --label, and a template with none asks for none", async (t) => {
  const { gh, create } = await world(t, {
    ...ALL,
    label: { stdout: JSON.stringify([{ name: "Enhancement" }]) },
  });
  await create("Idea", FEATURE, { "0": "App" });
  assert.deepEqual(
    calls(gh, "issue")[0]?.args.filter((_arg, at, all) => all[at - 1] === "--label"),
    ["Enhancement"],
    "the repository's own spelling",
  );
  gh.behave({ ...ALL, label: { stdout: "[]" } });
  await create("Idea", FEATURE, { "0": "App" });
  assert.equal(calls(gh, "issue")[1]?.args.includes("--label"), false);
  const none = { name: "q.md", text: "---\nname: Plain template\n---\nBody" };
  gh.behave({ api: { stdout: graphqlOf([none]) }, issue: { stdout: `${CREATED}\n` } });
  await create("Plain", { file: "q.md", oid: oidOf(none.text) }, undefined, "text");
  assert.equal(calls(gh, "label").length, 2, "no label list for a template with no labels");
});

test("a label or assignee with a comma is never passed: gh would split it into two", async (t) => {
  const text = '---\nname: Commas\nlabels: ["a,b", ok]\nassignees: ["x,y", zed]\n---\nBody';
  const { gh, create } = await world(t, {
    api: { stdout: graphqlOf([{ name: "c.md", text }]) },
    label: { stdout: JSON.stringify([{ name: "a,b" }, { name: "ok" }]) },
    issue: { stdout: `${CREATED}\n` },
  });
  await create("T", { file: "c.md", oid: oidOf(text) });
  assert.deepEqual(calls(gh, "issue")[0]?.args.slice(4, -2), [
    "--title",
    "T",
    "--label",
    "ok",
    "--assignee",
    "zed",
  ]);
});

test("a label list that fails or is no list refuses before anything is created", async (t) => {
  const { gh, create } = await world(t);
  for (const label of [
    { code: 1, stderr: "boom\n" },
    { stdout: "not json" },
    { stdout: '{"name":"x"}' },
    { code: 4, stderr: "gh auth login\n" },
  ]) {
    gh.behave({ ...ALL, label });
    assert.equal(refused(await create("T", QUESTION, undefined, "x")), texts.ISSUE_LABELS_FAILED);
  }
  assert.equal(calls(gh, "issue").length, 0);
});

test("a label list that does not answer in 20 seconds refuses with the same sentence and nothing is created", async (t) => {
  const { gh, create, world: w } = await world(t, { ...ALL, label: { hang: true } });
  const pending = create("T", QUESTION, undefined, "x");
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length === 0) {
    assert.ok(Date.now() < deadline, "the label run started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await w.clock.advance(20);
  assert.equal(refused(await pending), texts.ISSUE_LABELS_FAILED);
  assert.equal(calls(gh, "issue").length, 0);
});

test("a template that changed since the chooser, or is gone, is refused and nothing is created", async (t) => {
  const { gh, create } = await world(t);
  const sentence = texts.ISSUE_TEMPLATE_CHANGED;
  assert.equal(refused(await create("T", { ...FEATURE, oid: "0".repeat(40) }, {})), sentence);
  assert.equal(refused(await create("T", { file: "gone.yml", oid: FEATURE.oid }, {})), sentence);
  assert.equal(
    refused(await create("T", { file: "../feature.yml", oid: FEATURE.oid }, {})),
    sentence,
  );
  assert.equal(
    refused(await create("T", { file: "config.yml", oid: oidOf(CONFIG) }, {})),
    sentence,
  );
  gh.behave({ ...ALL, api: { stdout: graphqlOf(null) } });
  assert.equal(refused(await create("T", FEATURE, {})), sentence);
  assert.equal(calls(gh, "issue").length, 0);
});

test("the template is read again for the request: an edit between the chooser and Create changes the oid", async (t) => {
  const { gh, templates, create } = await world(t);
  const listed = ((await templates()) as IssueTemplates).templates.find(
    (x) => x.file === "feature.yml",
  );
  assert.ok(listed);
  gh.behave({
    ...ALL,
    api: {
      stdout: graphqlOf(
        FILES.map((f) => (f.name === "feature.yml" ? { ...f, text: `${f.text}# edited\n` } : f)),
      ),
    },
  });
  assert.equal(
    refused(await create("T", { file: listed.file, oid: listed.oid }, { "0": "App" })),
    texts.ISSUE_TEMPLATE_CHANGED,
  );
});

test("answers that do not belong to the template, and required fields with no answer, are refused with their own sentences", async (t) => {
  const { gh, create } = await world(t);
  assert.equal(
    refused(await create("T", BUG, { ...BUG_ANSWERS, "9": "x" })),
    texts.ISSUE_ANSWERS_MISMATCH,
  );
  assert.equal(
    refused(await create("T", BUG, { ...BUG_ANSWERS, "1": ["x"] })),
    texts.ISSUE_ANSWERS_MISMATCH,
  );
  assert.equal(
    refused(await create("T", BUG, { "3": "x", "6": [true] })),
    texts.ISSUE_ANSWER_REQUIRED,
  );
  assert.equal(
    refused(await create("T", BUG, { ...BUG_ANSWERS, "6": [false] })),
    texts.ISSUE_ANSWER_REQUIRED,
  );
  assert.equal(
    refused(await create("T", BUG)),
    texts.ISSUE_ANSWER_REQUIRED,
    "a form with no answers at all",
  );
  assert.equal(
    refused(await create("T", QUESTION, { "0": "x" })),
    texts.ISSUE_ANSWERS_MISMATCH,
    "answers for a Markdown template",
  );
  assert.equal(
    refused(await create("T", undefined, { "0": "x" })),
    texts.ISSUE_ANSWERS_MISMATCH,
    "answers with no template",
  );
  assert.equal(calls(gh, "issue").length, 0);
});

test("a template the window cannot fill is refused as unreadable, even when asked for", async (t) => {
  const locked = {
    name: "u.yml",
    text: "name: Up\ndescription: d\nbody:\n  - type: upload\n    attributes:\n      label: S\n    validations:\n      required: true\n",
  };
  const { gh, create } = await world(t, { ...ALL, api: { stdout: graphqlOf([locked]) } });
  assert.equal(
    refused(await create("T", { file: "u.yml", oid: oidOf(locked.text) }, {})),
    texts.ISSUE_TEMPLATE_UNREADABLE,
  );
  assert.equal(calls(gh, "issue").length, 0);
});

test("a template that cannot be read now, because gh failed, is the failure's sentence, and nothing is created", async (t) => {
  const { gh, create, world: w } = await world(t, { ...ALL, api: { code: 1, stderr: "boom\n" } });
  assert.equal(
    refused(await create("T", QUESTION, undefined, "x")),
    fill(texts.GITHUB_RUN_FAILED, { code: 1, line: "boom" }),
  );
  gh.behave({ ...ALL, api: { hang: true } });
  const pending = create("T", QUESTION, undefined, "x");
  const deadline = Date.now() + 10 * SECOND;
  while (gh.pids().length === 0) {
    assert.ok(Date.now() < deadline, "gh started");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await w.clock.advance(20);
  assert.equal(refused(await pending), fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: 20 }));
  assert.equal(calls(gh, "issue").length, 0);
});

test("an assignee GitHub refuses fails gh, and the issue's first line of gh is the owner's sentence", async (t) => {
  const { create } = await world(t, {
    ...ALL,
    issue: { code: 1, stderr: "could not assign user: 'bob' not found\nmore\n" },
  });
  assert.equal(
    refused(await create("Idea", FEATURE, { "0": "App" })),
    fill(texts.ISSUE_FAILED, { code: 1, line: "could not assign user: 'bob' not found" }),
  );
});

test("an issue with no template is as before: no api run, no label run, the title and the body", async (t) => {
  const { gh, create } = await world(t);
  assert.deepEqual(await create("Plain", undefined, undefined, "text"), {
    number: 21,
    url: CREATED,
  });
  assert.deepEqual(
    gh.calls().map((call) => call.args),
    [["issue", "create", "--repo", REPO, "--title", "Plain", "--body-file", "-"]],
  );
  assert.equal(gh.calls()[0]?.stdin, "text\n\nOpened from Pardner by Alice Example\n");
});

test("a bad title is refused before any gh run, with a template too", async (t) => {
  const { gh, create } = await world(t);
  assert.equal(
    refused(await create("  ", FEATURE, {})),
    fill(texts.ISSUE_BAD_TITLE, { limit: 256 }),
  );
  assert.deepEqual(gh.calls(), []);
});

test("a template file name with spaces is matched as it is, and a form of a .yaml file is made like one of .yml", async (t) => {
  const text =
    "name: Spaced\ndescription: d\nbody:\n  - type: input\n    attributes:\n      label: Q\n";
  const { gh, create } = await world(t, {
    ...ALL,
    api: { stdout: graphqlOf([{ name: "issue report.yaml", text }]) },
  });
  await create("T", { file: "issue report.yaml", oid: oidOf(text) }, { "0": "yes" });
  assert.equal(
    calls(gh, "issue")[0]?.stdin,
    "### Q\n\nyes\n\nOpened from Pardner by Alice Example\n",
  );
});
