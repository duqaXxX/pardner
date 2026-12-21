/**
 * What the New issue window knows of the templates: the bot's answers decoded from the
 * fixture the bot's own code writes, a form's starting answers, when Create may be on, and the answers by index. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  choiceOf,
  type IssueField,
  type IssueTemplate,
  type IssueTemplates,
  isAnswered,
  isComplete,
  isTicked,
  offers,
  questions,
  readOpened,
  readTemplates,
  startAnswers,
  templatePage,
  textOf,
  wireOf,
  withChoice,
  withText,
  withTick,
} from "../../../desktop/pages/panels/issue/templates.ts";

interface Case {
  name: string;
  blob?: unknown;
}
const { cases } = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../chat/relay/panel-answers.json"), "utf8"),
) as { cases: Case[] };
const recorded = (name: string): unknown => cases.find((one) => one.name === name)?.blob;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** The templates the bot's code wrote, decoded. */
const TEMPLATES = readTemplates(bytes(recorded("issue-templates"))) as IssueTemplates;
const [BUG, QUESTION] = TEMPLATES.templates as [IssueTemplate, IssueTemplate];

const field = (more: Partial<IssueField> & Pick<IssueField, "index" | "kind">): IssueField => ({
  label: "Label",
  description: "",
  options: [],
  boxes: [],
  multiple: false,
  required: false,
  ...more,
});
const form = (...fields: IssueField[]): IssueTemplate => ({
  file: "f.yml",
  oid: "1".repeat(40),
  kind: "form",
  name: "F",
  description: "",
  fields,
});

test("the bot's answer is decoded in GitHub's order with every field it sent", () => {
  assert.deepEqual(TEMPLATES.blank, { allowed: true, maintainersOnly: true });
  assert.equal(TEMPLATES.repository, "alice/demo");
  assert.deepEqual(
    TEMPLATES.templates.map((one) => [one.file, one.kind, one.name]),
    [
      ["bug.yml", "form", "Bug report"],
      ["question.md", "markdown", "Question"],
    ],
  );
  assert.equal(QUESTION.title, "[Question] ");
  assert.equal(QUESTION.body, "## Your question\n\nSay what you tried.\n");
  assert.deepEqual(
    BUG.fields?.map((one) => [one.index, one.kind, one.required]),
    [
      [0, "markdown", false],
      [1, "input", true],
      [2, "input", false],
      [3, "textarea", true],
      [4, "textarea", false],
      [5, "textarea", false],
      [6, "checkboxes", false],
    ],
  );
  assert.equal(BUG.fields?.[1]?.placeholder, "1.2.3, or 79fc27b");
  assert.equal(BUG.fields?.[2]?.value, "macOS");
  assert.deepEqual(BUG.fields?.[6]?.boxes, [
    { label: "This issue holds no token, real id or personal path.", required: true },
  ]);
  assert.equal(TEMPLATES.contacts.length, 1);
  assert.deepEqual(readOpened(bytes(recorded("a blank issue"))), {
    number: 21,
    url: "https://github.com/alice/demo/issues/21",
  });
});

test("the optional fields the bot says the window cannot draw are decoded, and a bot that sends none says none", () => {
  const read = readTemplates(
    bytes(recorded("issue-templates with a field the window cannot draw")),
  );
  assert.deepEqual(read?.templates[0]?.unfilled, [{ index: 1, label: "Screens and logs" }]);
  assert.deepEqual(
    read?.templates[0]?.fields?.map((one) => one.index),
    [0, 2],
  );
  assert.equal(BUG.unfilled, undefined);
  const blob = recorded("issue-templates") as { templates: Record<string, unknown>[] };
  const wrong = { ...blob.templates[0], unfilled: [{ index: 1 }] };
  assert.equal(readTemplates(bytes({ ...blob, templates: [wrong] })), undefined);
});

test("a locked template has no fields, and an answer with an unknown type or of no shape is no answer", () => {
  const blob = recorded("issue-templates") as { templates: Record<string, unknown>[] };
  const locked: Record<string, unknown> = { ...blob.templates[0], locked: "upload" };
  delete locked.fields;
  const read = readTemplates(bytes({ ...blob, templates: [locked] }));
  assert.equal(read?.templates[0]?.locked, "upload");
  assert.equal(read?.templates[0]?.fields, undefined);
  const unknown = {
    ...blob.templates[0],
    fields: [{ ...field({ index: 0, kind: "input" }), type: "upload" }],
  };
  assert.equal(readTemplates(bytes({ ...blob, templates: [unknown] })), undefined);
  for (const wrong of [
    null,
    [],
    "x",
    { ...blob, blank: { allowed: "yes" } },
    { ...blob, contacts: undefined },
  ])
    assert.equal(readTemplates(bytes(wrong)), undefined);
  assert.equal(readTemplates(new Uint8Array([0xff, 0xfe])), undefined);
  // A field's options of the other kind's shape, and a number that is no integer.
  const boxes = {
    index: 0,
    type: "dropdown",
    label: "",
    description: "",
    required: false,
    options: [{ label: "a", required: false }],
  };
  assert.equal(
    readTemplates(bytes({ ...blob, templates: [{ ...blob.templates[0], fields: [boxes] }] })),
    undefined,
  );
  for (const wrong of [{ number: 1.5, url: "u" }, { number: 1 }, { url: "u" }, 7])
    assert.equal(readOpened(bytes(wrong)), undefined);
});

test("the window offers a chooser only when there is something to choose from", () => {
  assert.equal(offers(TEMPLATES), true);
  assert.equal(offers({ ...TEMPLATES, templates: [] }), true, "a contact link alone");
  assert.equal(offers({ ...TEMPLATES, contacts: [], templates: [] }), false);
});

test("a locked row opens GitHub's page of its file with the name encoded, only for a well formed repository", () => {
  const odd = { ...QUESTION, file: "a b/é?&.md" };
  assert.equal(
    templatePage(odd, "alice/demo"),
    "https://github.com/alice/demo/issues/new?template=a%20b%2F%C3%A9%3F%26.md",
  );
  for (const repository of [
    undefined,
    "",
    "alice",
    "a/b/c",
    "a/..",
    "-a/b",
    "a b/c",
    "javascript:x/y",
  ])
    assert.equal(templatePage(QUESTION, repository), undefined, String(repository));
});

test("a form starts with its values, its preselected options and nothing ticked", () => {
  const answers = startAnswers(BUG);
  assert.equal(textOf(answers, BUG.fields?.[2] as IssueField), "macOS");
  assert.equal(textOf(answers, BUG.fields?.[1] as IssueField), "");
  assert.equal(isTicked(answers, BUG.fields?.[6] as IssueField, 0), false);
  const menu = field({ index: 0, kind: "dropdown", options: ["a", "b"], preselected: 1 });
  assert.equal(choiceOf(startAnswers(form(menu)), menu), 1);
});

test("a multiple dropdown starts with its default ticked, and an unset or out of range default selects nothing", () => {
  const many = field({
    index: 0,
    kind: "dropdown",
    options: ["a", "b"],
    multiple: true,
    preselected: 1,
  });
  const started = startAnswers(form(many));
  assert.deepEqual([isTicked(started, many, 0), isTicked(started, many, 1)], [false, true]);
  for (const preselected of [undefined, 2, -1]) {
    const one = field({
      index: 0,
      kind: "dropdown",
      options: ["a"],
      ...(preselected !== undefined && { preselected }),
    });
    assert.equal(choiceOf(startAnswers(form(one)), one), undefined);
    const several = { ...one, multiple: true };
    assert.equal(isTicked(startAnswers(form(several)), several, 0), false);
  }
});

test("Create waits for every required field and each required option", () => {
  let answers = startAnswers(BUG);
  const [, version, , steps, , , boxes] = BUG.fields as IssueField[];
  assert.equal(isComplete(answers, BUG), false);
  answers = withText(answers, version as IssueField, "1.2.3");
  answers = withText(answers, steps as IssueField, "It broke.");
  assert.equal(isComplete(answers, BUG), false, "the required box");
  answers = withTick(answers, boxes as IssueField, 0, true);
  assert.equal(isComplete(answers, BUG), true);
});

test("a required text is blank for the characters JavaScript's trim() removes, and no others", () => {
  const input = field({ index: 0, kind: "input", required: true });
  const answered = (text: string) =>
    isAnswered(withText(startAnswers(form(input)), input, text), input);
  for (const blank of ["", " \t\n", "   ﻿　  \u000b\u000c"])
    assert.equal(answered(blank), false, JSON.stringify(blank));
  for (const kept of ["​", "\u0085", "x"]) assert.equal(answered(kept), true, JSON.stringify(kept));
});

test("a dropdown with an empty or repeated option keeps each row apart", () => {
  const menu = field({ index: 0, kind: "dropdown", options: ["", "a", "a"] });
  let answers = startAnswers(form(menu));
  answers = withChoice(answers, menu, 2);
  assert.equal(choiceOf(answers, menu), 1, "a repeated value reads as its first place");
  answers = withChoice(answers, menu, 0);
  assert.equal(choiceOf(answers, menu), undefined, 'an option written "" reads as none');
  assert.equal(textOf(withChoice(answers, menu, undefined), menu), "");
});

test("a required group needs one tick, a required dropdown a choice, and an optional field or a note nothing", () => {
  const group = field({
    index: 0,
    kind: "checkboxes",
    required: true,
    boxes: [
      { label: "a", required: false },
      { label: "b", required: false },
    ],
  });
  const menu = field({ index: 1, kind: "dropdown", required: true, options: ["a"] });
  const many = field({
    index: 2,
    kind: "dropdown",
    required: true,
    multiple: true,
    options: ["a"],
  });
  const note = field({ index: 3, kind: "markdown", label: "", value: "Read me" });
  const optional = field({ index: 4, kind: "textarea" });
  const template = form(group, menu, many, note, optional);
  let answers = startAnswers(template);
  assert.deepEqual(
    questions(template).map((one) => isAnswered(answers, one)),
    [false, false, false, true],
  );
  answers = withTick(answers, group, 1, true);
  answers = withChoice(answers, menu, 0);
  answers = withTick(answers, many, 0, true);
  assert.equal(isComplete(answers, template), true);
  assert.equal(isAnswered(answers, note), true);
});

test("the answers go by decimal index as a string, the chosen values, or a tick for each option; a tick outside the options changes nothing", () => {
  const text = field({ index: 3, kind: "input" });
  const menu = field({ index: 10, kind: "dropdown", options: ["x", "y"] });
  const many = field({ index: 11, kind: "dropdown", multiple: true, options: ["p", "q", "r"] });
  const boxes = field({
    index: 12,
    kind: "checkboxes",
    boxes: [
      { label: "a", required: false },
      { label: "b", required: false },
    ],
  });
  const note = field({ index: 0, kind: "markdown", label: "", value: "n" });
  const template = form(note, text, menu, many, boxes);
  let answers = startAnswers(template);
  answers = withText(answers, text, "t");
  answers = withChoice(answers, menu, 1);
  answers = withTick(answers, many, 0, true);
  answers = withTick(answers, many, 2, true);
  answers = withTick(answers, boxes, 1, true);
  assert.equal(withTick(answers, boxes, 2, true), answers);
  assert.equal(withTick(answers, text, 0, true), answers);
  assert.deepEqual(wireOf(answers, template), {
    "3": "t",
    "10": "y",
    "11": ["p", "r"],
    "12": [false, true],
  });
});
