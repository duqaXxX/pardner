/**
 * A panel request (design 4): a kind 2 with `panel`, routed before the `open` branch to
 * `ChatInbound.panelFiles` or `panelOpen` for the channel and thread `about` names, whatever channel
 * it came in, and answered by the request's kind 5 with one blob, or a sentence and no blob. Only a
 * channel of the owner's alone is served.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { idOf, toHex } from "../../../src/chat/relay/hex.ts";
import type { FilesPanel } from "../../../src/chat/seam.ts";
import { Party } from "../../protocol/sequence.ts";
import * as texts from "../../support/github-host.ts";
import { E1, inc, OWNER_ALONE, OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const ABOUT = { channel: "ab".repeat(16), thread: "cd".repeat(32) + "ef".repeat(8) };
const SHA = "ab".repeat(20);
const PANEL: FilesPanel = {
  folder: "/work",
  repository: "owner/name",
  branch: "main",
  scope: "thread",
  partial: false,
  entries: [{ path: "a.ts", size: 3, changed: true }],
};

const asked = async (content: object) => {
  const r = rig();
  r.prompt({ open: true, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => q.draft.kind === 5);
const said = (r: Awaited<ReturnType<typeof asked>>) =>
  JSON.parse(answers(r)[0]?.draft.content ?? "{}");

test("a files request is served for about, never reaching openFile or the core's message", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["files", ABOUT]]);
  assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "files", false]);
  assert.equal(content.modified, undefined);
  assert.equal(a.draft.name, undefined, "no row, no name");
  assert.equal(a.draft.files?.length, 1);
  assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), PANEL);
  assert.equal(r.decisions.size, 1, "decided in the write of the answer");
});

test("an about with no thread is served for the channel alone", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", open: true, panel: "files", about: { channel: ABOUT.channel } });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["files", { channel: ABOUT.channel }]]);
});

test("an open request opens a path for about and answers its bytes, name and change time", async () => {
  const r = rig();
  r.panels.run = async () => ({
    name: "a.ts",
    title: "src/a.ts",
    content: Buffer.from("const a = 1;\n"),
    modified: 1_700_000_000_000,
  });
  r.prompt({ text: "/open src/a.ts", open: true, panel: "open", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["open", ABOUT, "src/a.ts"]]);
  assert.deepEqual(r.opening.asked, [], "not the thread's own /open");
  const content = said(r);
  assert.deepEqual(
    [content.markdown, content.panel, content.modified, content.session],
    ["", "open", 1_700_000_000_000, false],
  );
  const [a] = answers(r);
  assert.deepEqual(
    [a?.draft.files?.[0]?.name, Buffer.from(a?.draft.files?.[0]?.bytes ?? []).toString()],
    ["a.ts", "const a = 1;\n"],
  );
});

test("a refusal is a sentence, no blob and no row", async () => {
  const r = rig();
  r.panels.run = async () => ({ refusal: texts.PANEL_NO_FOLDER });
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  const [a] = answers(r);
  const content = JSON.parse(a?.draft.content ?? "{}");
  assert.deepEqual([content.markdown, content.panel], [texts.PANEL_NO_FOLDER, undefined]);
  assert.equal(a?.draft.files, undefined);
  assert.equal(a?.draft.name, undefined, "an open refusal makes no row");
  assert.equal(r.decisions.size, 1);
});

test("an about that is no channel, or names a thread that is no message, is refused before the core", async () => {
  for (const about of [
    undefined,
    null,
    "x",
    {},
    { channel: 5 },
    { channel: "XYZ" },
    { channel: "abc" }, // not whole bytes
    { channel: "AB".repeat(4) }, // ids are lowercase
    { channel: ABOUT.channel, thread: "ab" },
    { channel: ABOUT.channel, thread: 7 },
  ]) {
    const r = await asked({ text: "/files", panel: "files", about });
    assert.deepEqual(r.panels.asked, [], JSON.stringify(about));
    assert.equal(said(r).markdown, texts.PANEL_NO_FOLDER, JSON.stringify(about));
  }
});

test("a subfolder's name in about reaches each of the GitHub panel's five requests", async () => {
  for (const [repository, content] of [
    ["demo", { text: "/github", panel: "github" }],
    ["caffè e tè.old", { text: "/commit", panel: "commit", sha: SHA }],
    ["..", { text: "/github-item", panel: "github-item", item: "issue", number: 7 }],
    ["x", { text: "/issue-templates", panel: "issue-templates" }],
    ["x".repeat(255), { text: "/issue", panel: "issue", title: "T", body: "B" }],
  ] as const) {
    const about = { channel: ABOUT.channel, repository };
    const r = await asked({ ...content, about });
    assert.deepEqual(
      r.panels.asked.map(([panel, given]) => [panel, given]),
      [[content.panel, about]],
      content.panel,
    );
  }
});

test("a repository in about that is no name of 1 to 255 characters is refused before the core, as a malformed thread is", async () => {
  for (const repository of [7, null, "", "x".repeat(256), ["demo"], { name: "demo" }, true]) {
    for (const panel of ["github", "commit", "github-item", "issue-templates", "issue"]) {
      const r = await asked({
        text: `/${panel}`,
        panel,
        sha: SHA,
        item: "issue",
        number: 7,
        title: "T",
        body: "B",
        about: { channel: ABOUT.channel, repository },
      });
      const what = `${panel} ${JSON.stringify(repository)}`;
      assert.deepEqual(r.panels.asked, [], what);
      assert.equal(said(r).markdown, texts.PANEL_NO_FOLDER, what);
    }
  }
});

test("a panel the bot does not serve, a bad word and a core that throws are refusals", async () => {
  for (const content of [
    { text: "/zip", panel: "zip", about: ABOUT },
    { text: "/files", panel: 5, about: ABOUT },
    { text: "/files", panel: "", about: ABOUT },
    { text: "/files", panel: null, about: ABOUT },
    { text: "files", panel: "open", about: ABOUT }, // not `/open <path>`
    { text: "/open", panel: "open", about: ABOUT }, // no path
  ]) {
    const r = await asked(content);
    assert.deepEqual(r.panels.asked, [], JSON.stringify(content));
    assert.equal(said(r).markdown, "The bot did not run this prompt.", JSON.stringify(content));
    assert.equal(r.messages.length, 0);
  }
  const r = rig();
  r.panels.run = async () => {
    throw new Error("boom");
  };
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(said(r).markdown, "The bot did not run this prompt.");
});

test("a panel prompt never reaches the core's message, with or without open", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(r.messages.length, 0);
  assert.equal(r.panels.asked.length, 1);
});

test("a relay that takes no blob answers with its reason and the prompt is decided", async () => {
  for (const says of ["too-large", "refused", "not-queued"] as const) {
    const r = rig();
    r.files.says = says;
    r.panels.run = async () => PANEL;
    r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
    await r.feed();
    await r.echo();
    await wait();
    const [a] = answers(r);
    const content = JSON.parse(a?.draft.content ?? "{}");
    // A sentence of its own for the list: it names no file, and not one called `files`.
    assert.match(content.markdown, /^The list of files could not be shared: .+\.$/);
    assert.doesNotMatch(content.markdown, /`/);
    // As every refusal of a panel: no session in the thread, so the app draws a message.
    assert.deepEqual([content.session, content.panel], [false, undefined], says);
    assert.equal(a?.draft.files, undefined);
    assert.equal(r.decisions.size, 1);
  }
});

test("a relay that refuses an opened file names the file, as the click's refusal does", async () => {
  const r = rig();
  r.files.says = "too-large";
  r.panels.run = async () => ({ name: "a.ts", title: "src/a.ts", content: Buffer.from("x") });
  r.prompt({ text: "/open src/a.ts", open: true, panel: "open", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  const content = said(r);
  assert.match(content.markdown, /^`src\/a\.ts` could not be shared: it is too large/);
  assert.deepEqual([content.session, content.panel], [false, undefined]);
});

test("a panel request is answered in a channel of the owner's alone, and refused with no blob where another person is a member or the channel is not read", async () => {
  const requests = [
    { text: "/files", open: true, panel: "files", about: ABOUT },
    { text: "/open src/a.ts", open: true, panel: "open", about: ABOUT },
    { text: "/github", open: true, panel: "github", about: ABOUT },
    { text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "B", by: "A" },
    { text: "/issue", open: true, panel: "issue-templates", about: ABOUT },
    { text: "/commit", open: true, panel: "commit", about: ABOUT, sha: SHA },
    { text: "/item", open: true, panel: "github-item", about: ABOUT, item: "pull", number: 7 },
  ];
  for (const [log, served] of [
    [OWNER_ALONE, true],
    [OWNER_AND_ANOTHER, false],
    [undefined, false],
  ] as const) {
    for (const content of requests) {
      const r = rig();
      r.members.log = log ? [...log] : undefined;
      r.panels.run = async () => PANEL;
      r.prompt(content);
      await r.feed();
      await r.echo();
      await wait();
      const [a] = answers(r);
      assert.ok(a, JSON.stringify(content));
      const body = JSON.parse(a.draft.content);
      if (served) {
        assert.equal(r.panels.asked.length, 1);
        assert.equal(body.panel, content.panel);
        assert.equal(a.draft.files?.length, 1);
      } else {
        assert.deepEqual(r.panels.asked, [], "the core is not asked");
        assert.deepEqual(
          [body.markdown, body.panel, body.session],
          [texts.PANEL_NOT_ALONE, undefined, false],
        );
        assert.equal(a.draft.files, undefined, "no blob is sent");
        assert.equal(a.draft.name, undefined, "no row");
        assert.equal(r.decisions.size, 1, "decided in the write of the answer");
        assert.equal(r.messages.length, 0);
      }
    }
  }
  // A panel the bot does not serve is refused for the same reason in a shared channel.
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.prompt({ text: "/zip", open: true, panel: "zip", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(said(r).markdown, texts.PANEL_NOT_ALONE);
});

test("a github request is served for about and answered with its JSON as github.json, no row, no session", async () => {
  const r = rig();
  r.panels.run = async () => ({ repository: "o/r", prs: [], issues: [], commits: [], errors: [] });
  r.prompt({ text: "/github", open: true, panel: "github", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["github", ABOUT]]);
  assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "github", false]);
  assert.equal(a.draft.name, undefined);
  assert.equal(a.draft.files?.[0]?.name, "github.json");
  assert.equal(
    JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()).repository,
    "o/r",
  );
});

test("the lists of a repository on no known code host go as commits.json, and a relay that refuses them is answered naming no host", async () => {
  const answer = {
    repository: "gitlab.com/alice/demo",
    host: null,
    prs: [],
    issues: [],
    commits: [],
    errors: [],
  };
  const content = { text: "/github", open: true, panel: "github", about: ABOUT };
  const taken = rig();
  taken.panels.run = async () => answer;
  taken.prompt(content);
  await taken.feed();
  await taken.echo();
  await wait();
  const [sent] = answers(taken);
  assert.equal(sent?.draft.files?.[0]?.name, "commits.json");
  assert.equal(JSON.parse(sent?.draft.content ?? "{}").panel, "github");

  const r = rig();
  r.files.says = "refused";
  r.panels.run = async () => answer;
  r.prompt(content);
  await r.feed();
  await r.echo();
  await wait();
  const [refusal] = answers(r);
  assert.match(
    JSON.parse(refusal?.draft.content ?? "{}").markdown,
    /^The commits could not be shared: .+\.$/,
  );
});

test("an issue request hands its title, text and the owner's name to the core and answers the number and address", async () => {
  const r = rig();
  r.panels.run = async () => ({ number: 4, url: "https://github.com/o/r/issues/4" });
  r.prompt({
    text: "/issue",
    open: true,
    panel: "issue",
    about: ABOUT,
    title: "--web",
    body: "line one\nline two",
    by: "Alice Example",
  });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [
    ["issue", ABOUT, { title: "--web", body: "line one\nline two", by: "Alice Example" }],
  ]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "issue", false]);
  assert.equal(a.draft.files?.[0]?.name, "issue.json");
  assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), {
    number: 4,
    url: "https://github.com/o/r/issues/4",
  });
});

test("an issue request without a name is passed without one; a title, text or name that is no string is never passed on", async () => {
  const r = rig();
  r.panels.run = async () => ({ number: 4, url: "u" });
  r.prompt({ text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "" });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["issue", ABOUT, { title: "T", body: "" }]]);
  for (const fields of [
    {},
    { title: "T" },
    { body: "B" },
    { title: 5, body: "B" },
    { title: "T", body: ["B"] },
    { title: "T", body: "B", by: 7 },
    { title: null, body: "B" },
  ]) {
    const bad = await asked({ text: "/issue", panel: "issue", about: ABOUT, ...fields });
    assert.deepEqual(bad.panels.asked, [], JSON.stringify(fields));
    assert.equal(said(bad).markdown, "The bot did not run this prompt.", JSON.stringify(fields));
  }
});

test("a refusal of the core's for github or issue is a sentence, no blob", async () => {
  for (const content of [
    { text: "/github", open: true, panel: "github", about: ABOUT },
    { text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "B" },
  ]) {
    const r = rig();
    r.panels.run = async () => ({ refusal: texts.GITHUB_NO_GH });
    r.prompt(content);
    await r.feed();
    await r.echo();
    await wait();
    const [a] = answers(r);
    const body = JSON.parse(a?.draft.content ?? "{}");
    assert.deepEqual(
      [body.markdown, body.panel, body.session],
      [texts.GITHUB_NO_GH, undefined, false],
    );
    assert.equal(a?.draft.files, undefined);
  }
});

test("a relay that takes no blob answers a github, an issue or an issue-templates request with its own sentence", async () => {
  for (const [content, pattern] of [
    [
      { text: "/github", open: true, panel: "github", about: ABOUT },
      /^The GitHub lists could not be shared: .+\.$/,
    ],
    [
      { text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "B" },
      /^The issue was created, but its address could not be shared: .+\. Check the repository/,
    ],
    [
      { text: "/issue", open: true, panel: "issue-templates", about: ABOUT },
      /^The GitHub lists could not be shared: .+\.$/, // nothing was created: not the issue's sentence
    ],
  ] as const) {
    const r = rig();
    r.files.says = "refused";
    r.panels.run = async () => ({ number: 1, url: "u" });
    r.prompt(content);
    await r.feed();
    await r.echo();
    await wait();
    const body = JSON.parse(answers(r)[0]?.draft.content ?? "{}");
    assert.match(body.markdown, pattern);
    assert.deepEqual([body.session, body.panel], [false, undefined]);
  }
});

test("a github or issue request from a device that is not the owner's never reaches the core and gets no answer; the owner's own, after it, does", async () => {
  for (const request of [
    { text: "/github", open: true, panel: "github", about: ABOUT },
    { text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "B" },
    { text: "/issue", open: true, panel: "issue-templates", about: ABOUT },
  ]) {
    const r = rig();
    r.panels.run = async () => ({ number: 4, url: "u" });
    const stranger = new Party();
    stranger.say({
      kind: 2,
      to: r.bot.id,
      content: JSON.stringify({ ...request, about: { channel: "cd".repeat(16) } }),
    });
    stranger.flush(r.seq, E1, inc);
    r.prompt(request);
    await r.feed();
    await r.echo();
    await wait();
    assert.deepEqual(
      r.panels.asked.map(([word, about]) => [word, about]),
      [[request.panel, ABOUT]],
      "the owner's request alone is asked of the core",
    );
    assert.equal(answers(r).length, 1, "one answer, the owner's: none for the stranger's");
  }
});

test("a github or issue answer, a refusal and a failure carry their thread in the header and none in the body", async () => {
  const requests = [
    { text: "/github", open: true, panel: "github", about: ABOUT },
    { text: "/issue", open: true, panel: "issue", about: ABOUT, title: "T", body: "B" },
  ];
  // Each request's success has its own shape: the panel's lists for github, the new issue for issue.
  const success = (panel: string) =>
    panel === "github"
      ? {
          repository: "o/r",
          defaultBranch: "main",
          readAt: 0,
          prs: [],
          issues: [],
          commits: [],
          errors: [],
        }
      : { number: 4, url: "u" };
  const cores = [
    async (panel: string) => success(panel),
    async () => ({ refusal: texts.GITHUB_NO_GH }),
    async () => {
      throw new Error("down");
    },
  ];
  for (const request of requests) {
    for (const core of cores) {
      // In a thread: the header's, as the app wrote it. A top-level request: its own id, the thread it starts.
      for (const inThread of [true, false]) {
        const r = rig();
        let thread: string | undefined;
        if (inThread) {
          r.prompt({ text: "hello" });
          await r.feed();
          await r.echo();
          thread = r.messages[0]?.ref.thread;
          assert.ok(thread, "the first prompt reached the core and opened a thread");
          r.queued.length = 0;
        }
        r.panels.run = () => core(request.panel);
        r.prompt(thread === undefined ? request : { ...request, thread });
        await r.feed();
        await r.echo();
        await wait();
        const [a] = answers(r);
        assert.ok(a);
        const own =
          toHex(a.draft.re?.device ?? new Uint8Array()) +
          toHex(a.draft.re?.name ?? new Uint8Array());
        assert.equal(
          a.draft.thread && idOf(a.draft.thread),
          thread ?? own,
          JSON.stringify(request),
        );
        assert.equal(Object.hasOwn(JSON.parse(a.draft.content), "thread"), false);
      }
    }
  }
});

const TEMPLATES = {
  blank: { allowed: true, maintainersOnly: false },
  contacts: [],
  templates: [],
  repository: "o/r",
};

test("an issue-templates request is served for about and answered with its JSON as issue-templates.json, no row, no session", async () => {
  const r = rig();
  r.panels.run = async () => TEMPLATES;
  r.prompt({ text: "/issue", open: true, panel: "issue-templates", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["issue-templates", ABOUT]]);
  assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual(
    [content.markdown, content.panel, content.session],
    ["", "issue-templates", false],
  );
  assert.equal(a.draft.name, undefined);
  assert.equal(a.draft.files?.[0]?.name, "issue-templates.json");
  assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), TEMPLATES);
});

test("a refusal of the core's for issue-templates is a sentence, no blob", async () => {
  const r = rig();
  r.panels.run = async () => ({ refusal: texts.GITHUB_NO_GH });
  r.prompt({ text: "/issue", open: true, panel: "issue-templates", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  const [a] = answers(r);
  const body = JSON.parse(a?.draft.content ?? "{}");
  assert.deepEqual(
    [body.markdown, body.panel, body.session],
    [texts.GITHUB_NO_GH, undefined, false],
  );
  assert.equal(a?.draft.files, undefined);
});

test("an issue request hands its template and answers to the core; a template or answers of any other shape is never passed on, and never an issue without them", async () => {
  const answers = { "1": "text", "2": ["a", "b"], "3": [true, false], "4": [] };
  const r = rig();
  r.panels.run = async () => ({ number: 4, url: "u" });
  r.prompt({
    text: "/issue",
    open: true,
    panel: "issue",
    about: ABOUT,
    title: "T",
    body: "",
    template: { file: "issue report.yaml", oid: "ab".repeat(20) },
    answers,
  });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [
    [
      "issue",
      ABOUT,
      {
        title: "T",
        body: "",
        template: { file: "issue report.yaml", oid: "ab".repeat(20) },
        answers,
      },
    ],
  ]);
  for (const fields of [
    { template: "bug.yml" },
    { template: null },
    { template: [] },
    { template: { file: "a.yml" } },
    { template: { oid: "x" } },
    { template: { file: 5, oid: "x" } },
    { template: { file: "a.yml", oid: 5 } },
    { template: { file: "a.yml", oid: "x" }, answers: "text" },
    { template: { file: "a.yml", oid: "x" }, answers: null },
    { template: { file: "a.yml", oid: "x" }, answers: ["a"] },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": 5 } },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": null } },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": { a: 1 } } },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": ["a", true] } },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": [1] } },
    { template: { file: "a.yml", oid: "x" }, answers: { "1": [["a"]] } },
    { answers: "text" },
  ]) {
    const bad = await asked({
      text: "/issue",
      panel: "issue",
      about: ABOUT,
      title: "T",
      body: "",
      ...fields,
    });
    assert.deepEqual(bad.panels.asked, [], JSON.stringify(fields));
    assert.equal(said(bad).markdown, "The bot did not run this prompt.", JSON.stringify(fields));
  }
});

test("an issue request with an empty answers object, or a template alone, is passed as it is", async () => {
  const r = rig();
  r.panels.run = async () => ({ number: 4, url: "u" });
  r.prompt({
    text: "/issue",
    open: true,
    panel: "issue",
    about: ABOUT,
    title: "T",
    body: "B",
    template: { file: "a.md", oid: "x" },
    answers: {},
  });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [
    ["issue", ABOUT, { title: "T", body: "B", template: { file: "a.md", oid: "x" }, answers: {} }],
  ]);
});

test("a commit request hands its hash to the core before the open branch and answers its JSON as commit.json, no row, no session", async () => {
  const r = rig();
  const detail = { sha: SHA, parents: [], files: [], filesCut: false };
  r.panels.run = async () => detail;
  r.prompt({ text: "/commit", open: true, panel: "commit", about: ABOUT, sha: SHA });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["commit", ABOUT, SHA]]);
  assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "commit", false]);
  assert.equal(a.draft.name, undefined);
  assert.equal(a.draft.files?.[0]?.name, "commit.json");
  assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), detail);
});

test("a commit request with no string hash, and one to a bot built without panelCommit, are not run", async () => {
  for (const fields of [{}, { sha: 5 }, { sha: null }, { sha: [SHA] }]) {
    const r = await asked({ text: "/commit", panel: "commit", about: ABOUT, ...fields });
    assert.deepEqual(r.panels.asked, [], JSON.stringify(fields));
    assert.equal(said(r).markdown, "The bot did not run this prompt.", JSON.stringify(fields));
  }
  const r = rig();
  delete (r.target as { panelCommit?: unknown }).panelCommit;
  r.prompt({ text: "/commit", open: true, panel: "commit", about: ABOUT, sha: SHA });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  assert.equal(said(r).markdown, "The bot did not run this prompt.");
});

test("a refusal of the core's for a commit is a sentence, no blob; a relay that takes no blob says why in the commit's own words", async () => {
  const refusal = texts.COMMIT_NOT_FOUND;
  const refusing = rig();
  refusing.panels.run = async () => ({ refusal });
  refusing.prompt({ text: "/commit", open: true, panel: "commit", about: ABOUT, sha: SHA });
  await refusing.feed();
  await refusing.echo();
  await wait();
  const body = said(refusing);
  assert.deepEqual([body.markdown, body.panel, body.session], [refusal, undefined, false]);
  assert.equal(answers(refusing)[0]?.draft.files, undefined);
  for (const says of ["too-large", "refused", "not-queued"] as const) {
    const r = rig();
    r.files.says = says;
    r.panels.run = async () => ({ sha: SHA });
    r.prompt({ text: "/commit", open: true, panel: "commit", about: ABOUT, sha: SHA });
    await r.feed();
    await r.echo();
    await wait();
    const content = said(r);
    assert.match(content.markdown, /^The commit could not be shared: .+\.$/, says);
    assert.deepEqual([content.session, content.panel], [false, undefined], says);
  }
});

test("a github-item request hands its kind and number to the core and answers its JSON as github-item.json, no row, no session", async () => {
  for (const item of ["issue", "pull"]) {
    const r = rig();
    const detail = { item, number: 7, title: "T" };
    r.panels.run = async () => detail;
    r.prompt({ text: "/item", open: true, panel: "github-item", about: ABOUT, item, number: 7 });
    await r.feed();
    await r.echo();
    await wait();
    assert.deepEqual(r.panels.asked, [["github-item", ABOUT, [item, 7]]], item);
    assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
    const [a] = answers(r);
    assert.ok(a);
    const content = JSON.parse(a.draft.content);
    assert.deepEqual(
      [content.markdown, content.panel, content.session],
      ["", "github-item", false],
    );
    assert.equal(a.draft.files?.[0]?.name, "github-item.json");
    assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), detail);
  }
});

test("a github-item request with another kind or no safe positive integer number is not run, and neither is one to a bot built without panelGithubItem; the word issue still creates an issue", async () => {
  const bad = [
    {},
    { item: "issue" },
    { number: 7 },
    { item: "commit", number: 7 },
    { item: "ISSUE", number: 7 },
    { item: ["issue"], number: 7 },
    { item: "issue", number: 0 },
    { item: "issue", number: -1 },
    { item: "pull", number: 1.5 },
    { item: "pull", number: "7" },
    { item: "pull", number: null },
    { item: "pull", number: Number.MAX_SAFE_INTEGER + 1 },
    { item: "pull", number: 1e21 },
  ];
  for (const fields of bad) {
    const r = await asked({ text: "/item", panel: "github-item", about: ABOUT, ...fields });
    assert.deepEqual(r.panels.asked, [], JSON.stringify(fields));
    assert.equal(said(r).markdown, "The bot did not run this prompt.", JSON.stringify(fields));
  }
  const last = await asked({
    text: "/item",
    panel: "github-item",
    about: ABOUT,
    item: "issue",
    number: Number.MAX_SAFE_INTEGER,
  });
  assert.deepEqual(last.panels.asked, [["github-item", ABOUT, ["issue", Number.MAX_SAFE_INTEGER]]]);
  const r = rig();
  delete (r.target as { panelGithubItem?: unknown }).panelGithubItem;
  r.prompt({
    text: "/item",
    open: true,
    panel: "github-item",
    about: ABOUT,
    item: "issue",
    number: 7,
  });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, []);
  assert.equal(said(r).markdown, "The bot did not run this prompt.");
  // The word `issue` is the one that creates an issue: a request for `issue` with an item's fields is no card.
  const made = await asked({
    text: "/item",
    panel: "issue",
    about: ABOUT,
    item: "issue",
    number: 7,
  });
  assert.deepEqual(made.panels.asked, []);
});

test("a refusal of the core's for an item is a sentence, no blob; a relay that takes no blob says why in the card's own words", async () => {
  const refusal = texts.GITHUB_ITEM_OTHER_KIND;
  const refusing = rig();
  refusing.panels.run = async () => ({ refusal });
  refusing.prompt({
    text: "/item",
    open: true,
    panel: "github-item",
    about: ABOUT,
    item: "issue",
    number: 7,
  });
  await refusing.feed();
  await refusing.echo();
  await wait();
  const body = said(refusing);
  assert.deepEqual([body.markdown, body.panel, body.session], [refusal, undefined, false]);
  assert.equal(answers(refusing)[0]?.draft.files, undefined);
  for (const says of ["too-large", "refused", "not-queued"] as const) {
    const r = rig();
    r.files.says = says;
    r.panels.run = async () => ({ item: "issue", number: 7 });
    r.prompt({
      text: "/item",
      open: true,
      panel: "github-item",
      about: ABOUT,
      item: "issue",
      number: 7,
    });
    await r.feed();
    await r.echo();
    await wait();
    const content = said(r);
    assert.match(content.markdown, /^The card could not be shared: .+\.$/, says);
    assert.deepEqual([content.session, content.panel], [false, undefined], says);
  }
});
