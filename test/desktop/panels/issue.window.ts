/**
 * The New issue window's page in a real window:
 * the chooser, a form's fields, Return and Create, the issue's link, hostile text, Escape, and a window with nothing to write. The
 * page runs on the fake host as an `issue` window, so it hears what the router lets such a window hear: the Panels channel's views and the
 * link's own, nothing of another channel. The rules are `issue.test.ts`'s. The templates are the fixture the bot's code writes. Synthetic
 * content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ArgOf, Content, Json } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { enter, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { EVIL_FIELD } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, names, PREFS, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(520, 700);
});
after(() => page.close());

const PANELS = hexOf(0x50, 32);
const BOT = 3;
const CONTENT: Content = {
  kind: "issue",
  channel: PANELS,
  bot: hexOf(BOT, 32),
  about: { channel: hexOf(1, 32) },
  repository: "alice/demo",
  host: "GitHub",
};
const CASES = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
  ) as { cases: { name: string; blob: Record<string, unknown> }[] }
).cases;
const recorded = (name: string) =>
  CASES.find((one) => one.name === name)?.blob as { templates: object[] };
const TEMPLATES = recorded("issue-templates");
const OPENED = { number: 21, url: "https://github.com/alice/demo/issues/21" };

const bytes = (value: unknown): Fixtures => ({
  fetchFile: { is: "file", bytes: new TextEncoder().encode(JSON.stringify(value)) },
});
const ANSWERS: Fixtures = {
  prefs: PREFS,
  windowContent: CONTENT,
  sync: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
  openLink: undefined,
  closeWindow: undefined,
  fitWindow: undefined,
};

const CARD = ".pd-issue-card";
const TITLE = 'input[aria-label="Issue title"]';
const TEXT = 'textarea[aria-label="Issue text"]';
const CREATE = 'button[aria-label="Create the issue"]';
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const says = (words: string) =>
  page.until(`document.querySelector(".pd-issue").textContent.includes(${literal(words)})`, 10_000);

type Sent = Extract<ArgOf<"channels:send">["message"], { is: "control" }>;
const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);
const requests = (n: number) =>
  waitFor(`request ${n}`, async () => (await sends()).length >= n, 10_000);

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

/** The window of `CONTENT`, its bot serving `panels` and named Mini, the person named `person`; each request is sent under `name`. */
async function open(
  templates: unknown = TEMPLATES,
  { panels = ["github", "issue-templates"], person = "Ana", name = 0x40, content = CONTENT } = {},
) {
  await page.load(
    "issue.html",
    {
      ...ANSWERS,
      windowContent: content,
      ...bytes(templates),
      send: { is: "queued", name: hexOf(name, 16) },
    },
    { kind: "issue", content },
  );
  await page.until("document.querySelector('#root > *') !== null");
  await page.emit("link:devices", devices());
  await tell(page, {
    is: "profile",
    value: { bot: filled(BOT, 32), profile: { name: "Mini", panels } } as unknown as Json,
  });
  await tell(page, names([], person));
}

let position = 100;
/** The relay's echo of the last request, sent under `name`, and the bot's `answer` to it, with a file unless it says something. */
async function answer(name: number, reply: { markdown: string; panel?: string }) {
  const message = (await sends()).at(-1) as Sent;
  const made = writeDraft(platform, message);
  assert.equal(made.is, "draft");
  const view = (options: Parameters<typeof messageView>[0]): MessageView => ({
    ...messageView(options),
    channel: filled(0x50, 32),
  });
  position += 3;
  const echo = view({
    row: "control",
    text: made.is === "draft" ? made.draft.content : "",
    sender: 2,
    name,
    to: BOT,
    position,
  });
  const file = reply.markdown === "";
  // The bot's start of the control, which its answer names.
  const start = view({
    row: "started",
    text: {},
    sender: BOT,
    name: name ^ 0x40,
    re: [2, name],
    position: position + 1,
  });
  const said = view({
    row: "control-answer",
    text: reply,
    sender: BOT,
    name: name ^ 0xff,
    re: [BOT, name ^ 0x40],
    position: position + 2,
    ...(file && { files: [fileView(name, `${reply.panel}.json`, "application/octet-stream")] }),
  });
  await tell(page, { is: "delivered", views: [echo, start, said] as unknown as Json[] });
}

/** The chooser, its templates answered. */
async function chooser(templates: unknown = TEMPLATES, person = "Ana", content = CONTENT) {
  await open(templates, { person, content });
  await says("Waiting for Mini…");
  await requests(1);
  await answer(0x40, { markdown: "", panel: "issue-templates" });
  await page.until(has(CARD));
}

test("a window that was given no repository offers no page of GitHub for a locked template", async () => {
  // What a code host that is not GitHub leaves out: its pages are not ones the app builds.
  const { repository: _, ...content } = CONTENT as Extract<Content, { kind: "issue" }>;
  const locked = TEMPLATES.templates.map((one) => ({
    ...one,
    locked: "upload",
    fields: undefined,
  }));
  await chooser({ ...TEMPLATES, templates: locked }, "Ana", { ...content, host: "Forge" });
  assert.equal(await count(page, ".pd-issue-locked"), TEMPLATES.templates.length);
  assert.equal(await count(page, '.pd-issue-locked [role="link"]'), 0);
  // The title's line names that host's credentials.
  await page.click('button[aria-label="Blank issue"]');
  await page.until(has(TITLE));
  assert.equal(
    (await texts(".pd-field-hint"))[0],
    "Opened in the channel's repository with Mini's Forge credentials.",
  );
});

test("a window that was given no host's name names none", async () => {
  const { host: _, ...content } = CONTENT as Extract<Content, { kind: "issue" }>;
  await chooser(TEMPLATES, "Ana", content);
  await page.click('button[aria-label="Blank issue"]');
  await page.until(has(TITLE));
  assert.equal((await texts(".pd-field-hint"))[0], "Opened in alice/demo with Mini's credentials.");
});

test("the chooser lists the templates, a locked one with GitHub's page, the blank issue and a contact; each choice changes the window", async () => {
  const locked = TEMPLATES.templates.map((one, at) =>
    at === 0 ? { ...one, locked: "upload", fields: undefined } : one,
  );
  await chooser({ ...TEMPLATES, templates: [...locked, TEMPLATES.templates[0]] });
  assert.deepEqual(await texts(".pd-issue-label"), ["Choose a template"]);
  assert.deepEqual(await texts(`${CARD} .pd-issue-name`), [
    "Bug report",
    "Question",
    "Bug report",
    "Blank issue",
    "Report a security vulnerability",
  ]);
  assert.deepEqual(await texts(".pd-issue-locked .pd-issue-about"), [
    "Something differs from what the docs say.",
    "This template needs a field that cannot be filled here.",
  ]);
  assert.deepEqual(await texts('.pd-issue-locked [role="link"]'), ["Open on GitHub"]);
  assert.match(await page.text(`${CARD}:nth-child(4)`), /Maintainers only/);
  assert.equal(await count(page, TITLE), 0, "nothing to write before a choice");

  // The locked row's link asks first, with GitHub's page of its file.
  await page.click('.pd-issue-locked [role="link"]');
  await page.until(has("dialog[open]"));
  assert.match(
    await page.text("dialog[open]"),
    /https:\/\/github\.com\/alice\/demo\/issues\/new\?template=bug\.yml/,
  );
  await page.press("Escape");
  await page.until(gone("dialog[open]"));
  assert.equal((await calls(page, "closeWindow")).length, 0, "Escape answered the question alone");

  await page.click(`${CARD}:nth-child(2)`);
  await page.until(has(TITLE));
  assert.equal(await page.eval(`document.querySelector(${literal(TITLE)}).value`), "[Question] ");
  assert.equal(
    await page.eval(`document.querySelector(${literal(TEXT)}).value`),
    "## Your question\n\nSay what you tried.\n",
  );
  assert.deepEqual(await texts(".pd-field-hint"), [
    "Opened in alice/demo with Mini's GitHub credentials.",
    "Markdown. The last line says: Opened from Pardner by Ana.",
  ]);
  await page.click(".pd-issue-again");
  await page.until(has(CARD));

  // The form's fields in place of the text, with its note, `Required` and the last line.
  await page.click(`${CARD}:nth-child(3)`);
  await page.until(has(".pd-issue-fields"));
  assert.equal(await count(page, TEXT), 0);
  assert.deepEqual(await texts(".pd-issue-fields .pd-field-title"), [
    "Version or commit",
    "Platform",
    "What you did",
    "What happened",
    "Notes",
    "Before you submit",
  ]);
  assert.match(await page.text(".pd-issue-note"), /^This repository is public\./);
  assert.deepEqual(await texts(".pd-issue-fields .pd-issue-head .pd-issue-muted"), [
    "Required",
    "Required",
  ]);
  assert.match(await page.text(".pd-issue-box"), /Required$/);
  // A click on the words beside a box ticks it, so they show the hand too (#133).
  assert.equal(await page.style(".pd-issue-box", "cursor"), "pointer");
  assert.equal(await page.eval(`document.querySelector(${literal(CREATE)}).disabled`), true);
  assert.deepEqual(await problems(page), []);
});

test("Return in the title creates the issue once; the answer is a link that asks, and Create is gone", async () => {
  await chooser();
  await page.click(`${CARD}:nth-child(3)`);
  await page.until(has(TITLE));
  await page.set({ send: { is: "queued", name: hexOf(0x41, 16) }, ...bytes(OPENED) });
  // Return in the text adds a line.
  await page.click(TEXT);
  await enter(page);
  assert.equal(await page.eval(`document.querySelector(${literal(TEXT)}).value`), "\n");
  await page.click(TITLE);
  await page.type("Idea");
  await enter(page);
  await says("Waiting for Mini…");
  await enter(page);
  await page.click(CREATE);
  await requests(2);
  const [, issue] = await sends();
  assert.deepEqual(
    [issue?.is, issue?.panel, issue?.title, issue?.body, issue?.by, issue?.channel],
    ["control", "issue", "Idea", "\n", "Ana", PANELS],
  );
  await answer(0x41, { markdown: "", panel: "issue" });
  await page.until(has(".pd-issue-opened"));
  assert.equal(await page.text(".pd-issue-opened"), "Opened issue #21");
  assert.equal(await count(page, CREATE), 0);
  await page.click(TITLE);
  await enter(page);
  await page.click('.pd-issue-opened [role="link"]');
  await page.until(has("dialog[open]"));
  assert.match(await page.text("dialog[open]"), /issues\/21/);
  assert.equal((await sends()).length, 2, "nothing more was sent");
});

test("hostile names, descriptions, labels, options and the bot's refusal are text: no element, no script", async () => {
  const evil = EVIL_FIELD;
  const field = (index: number, type: string, more: object) => ({
    index,
    type,
    label: evil,
    description: evil,
    required: false,
    ...more,
  });
  const form = {
    file: "evil.yml",
    oid: "1".repeat(40),
    kind: "form",
    name: evil,
    description: evil,
    fields: [
      field(0, "markdown", { label: "", value: evil }),
      field(1, "input", { placeholder: evil }),
      field(2, "dropdown", { options: [evil, evil] }),
      field(3, "dropdown", { options: [evil], multiple: true }),
      field(4, "checkboxes", { options: [{ label: evil, required: true }] }),
      // Two fields of one index: each is drawn, and no key of React warns.
      field(4, "textarea", { placeholder: evil }),
    ],
  };
  await chooser(
    {
      ...TEMPLATES,
      templates: [form],
      contacts: [{ name: evil, url: "https://example.com/x", about: evil }],
    },
    evil,
  );
  await page.click(CARD);
  await page.until(has(".pd-issue-fields"));
  await page.set({ send: { is: "queued", name: hexOf(0x42, 16) } });
  await page.click(TITLE);
  await page.type("t");
  await page.click(".pd-issue-box:has(.pd-issue-muted) input");
  await page.click(CREATE);
  await requests(2);
  await answer(0x42, { markdown: `${evil} on the bot's machine` });
  await page.until(has(".pd-issue-refused"));
  assert.match(
    await page.text(".pd-issue-refused"),
    /<img src=x onerror=__pwn\('field'\)> on Mini's machine/,
  );
  assert.match(await page.text(".pd-issue-fields"), /<img src=x/);
  assert.equal(await count(page, ".pd-issue img"), 0);
  assert.deepEqual(await page.eval("globalThis.__hits ?? []"), []);
  assert.deepEqual(await problems(page), []);
});

test("an optional field the window cannot draw is shown with its label, as left empty, in its place in the form", async () => {
  const { templates } = recorded("issue-templates with a field the window cannot draw");
  const [upload] = templates as [{ unfilled: { index: number; label: string }[] }];
  const long = "x".repeat(2000);
  const form = { ...upload, unfilled: [...upload.unfilled, { index: 3, label: long }] };
  await chooser({ ...TEMPLATES, templates: [form] });
  await page.click(CARD);
  await page.until(has(".pd-issue-fields"));
  assert.deepEqual(await texts(".pd-issue-fields .pd-field-title"), [
    "Version",
    "Screens and logs",
    "Notes",
    long,
  ]);
  assert.deepEqual(await texts(".pd-issue-unfilled .pd-field-hint"), [
    "Left empty: this field cannot be filled in here.",
    "Left empty: this field cannot be filled in here.",
  ]);
  assert.equal(await count(page, ".pd-issue-unfilled input, .pd-issue-unfilled textarea"), 0);
  assert.equal(
    await page.eval(
      `(() => { const e = document.querySelector(".pd-issue-fields"); return e.scrollWidth <= e.clientWidth; })()`,
    ),
    true,
    "a long label wraps",
  );
  assert.deepEqual(await problems(page), []);
});

test("Escape closes the window, and a window opened with nothing to write closes", async () => {
  await chooser();
  await page.press("Escape");
  await waitFor("the close", async () => (await calls(page, "closeWindow")).length === 1);
  await page.load(
    "issue.html",
    { ...ANSWERS, windowContent: null },
    { kind: "issue", content: CONTENT },
  );
  await waitFor("the close", async () => (await calls(page, "closeWindow")).length === 1);
});

test("a long list scrolls instead of growing the window, and the text grows from 6 lines to 12", async () => {
  const many = Array.from({ length: 30 }, (_, at) => ({
    ...TEMPLATES.templates[1],
    name: `Template ${at}`,
  }));
  await chooser({ ...TEMPLATES, templates: many });
  const box = () =>
    page.eval<[number, number]>(
      `(() => { const e = document.querySelector(".pd-issue-scroll"); return [e.clientHeight, e.scrollHeight]; })()`,
    );
  const [shown, whole] = await box();
  assert.ok(shown <= 360 && whole > shown, `${shown} of ${whole}`);
  await page.click(`${CARD}:nth-child(30)`);
  await page.until(has(TEXT));
  const lines = () =>
    page.eval<number>(
      `(() => { const e = document.querySelector(${literal(TEXT)}); return e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight); })()`,
    );
  const start = await lines();
  await page.click(TEXT);
  for (let at = 0; at < 8; at++) await enter(page);
  const grown = await lines();
  for (let at = 0; at < 20; at++) await enter(page);
  const most = await lines();
  assert.ok(start >= 6 && start < 8, `starts at ${start} lines`);
  assert.ok(grown > start + 3, `grows to ${grown} lines`);
  assert.ok(most >= 12 && most < 14, `stops at ${most} lines`);
});
