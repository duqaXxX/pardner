/**
 * The body of an issue made from a form, built as GitHub builds it (issue templates design 3, "How
 * the body is built as GitHub would", measured on real issues 2026-12-04): each element is `### label`,
 * a blank line, the answer; and the checks of the answers against the form.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueAnswers } from "../../../src/chat/seam.ts";
import { buildBody } from "../../../src/code-host/github/issue-body.ts";
import { readFolder } from "../../../src/code-host/github/issue-templates.ts";
import { BUG_FORM, FEATURE_FORM, graphqlOf } from "../../support/issue-templates.ts";

const elementsOf = (text: string) => {
  const template = readFolder(graphqlOf([{ name: "a.yml", text }]))?.templates[0];
  assert.ok(template);
  return template.elements;
};
const BUG = elementsOf(BUG_FORM);
const FEATURE = elementsOf(FEATURE_FORM);
const one = (element: string, extra = "") =>
  elementsOf(
    `name: F\ndescription: d\nbody:\n  - type: ${element}\n    attributes:\n      label: L\n${extra}`,
  );
const bodyOf = (elements: ReturnType<typeof elementsOf>, answers: IssueAnswers = {}) => {
  const built = buildBody(elements, answers);
  assert.ok("body" in built, JSON.stringify(built));
  return built.body;
};
const refusalOf = (elements: ReturnType<typeof elementsOf>, answers: IssueAnswers = {}) => {
  const built = buildBody(elements, answers);
  assert.ok("refusal" in built, JSON.stringify(built));
  return built.refusal;
};

test("each element is a heading, a blank line and the answer; an empty optional one answers _No response_; a note adds nothing", () => {
  assert.equal(
    bodyOf(BUG, {
      "1": "1.2.3",
      "3": "It broke.\nTwice.",
      "6": [true],
    }),
    [
      "### Version or commit\n\n1.2.3",
      "### Platform\n\n_No response_",
      "### What you did\n\nIt broke.\nTwice.",
      "### What happened\n\n```text\n\n```",
      "### Notes\n\n_No response_",
      "### Before you submit\n\n- [x] This issue holds no token, real id or personal path.",
    ].join("\n\n"),
  );
});

test("a textarea with render is always a fenced block of that language, empty included; the language is kept as its text", () => {
  const render = (value: string, answer?: string) =>
    bodyOf(
      one("textarea", `      render: ${value}\n`),
      answer === undefined ? {} : { "0": answer },
    );
  assert.equal(render("bash", "ls -l"), "### L\n\n```bash\nls -l\n```");
  assert.equal(render("bash"), "### L\n\n```bash\n\n```");
  assert.equal(render("'true'", "x"), "### L\n\n```true\nx\n```");
  assert.equal(render("3", "x"), "### L\n\n```3\nx\n```");
  assert.equal(
    render("bash", "ls\n\n"),
    "### L\n\n```bash\nls\n```",
    "the end of the answer is trimmed",
  );
  assert.equal(
    render("'a b`c'", "x"),
    "### L\n\n```abc\nx\n```",
    "no space or backtick in the info string",
  );
});

test("a value with backticks is fenced by a longer one, so that it stays what the owner typed", () => {
  const fenced = (value: string) => bodyOf(one("textarea", "      render: text\n"), { "0": value });
  assert.equal(fenced("a ``` b"), "### L\n\n````text\na ``` b\n````");
  assert.equal(fenced("`x`"), "### L\n\n```text\n`x`\n```");
  assert.equal(fenced("`````x"), "### L\n\n``````text\n`````x\n``````");
});

test("a value of many backtick runs is fenced without spreading them (400 KB, 200,000 runs, under the 1 MiB frame)", () => {
  const render = one("textarea", "      render: text\n");
  const built = bodyOf(render, { "0": `${"` ".repeat(200_000)}\`\`\`\`` });
  assert.ok(built.startsWith("### L\n\n`````text\n"), built.slice(0, 40));
  assert.ok(built.endsWith("\n`````"));
  const longest = bodyOf(render, { "0": `${"` ".repeat(200_000)}\`\`\`` });
  assert.ok(longest.startsWith("### L\n\n````text\n"), "one run of three is the longest here");
});

test("checkboxes list every option, ticked or not; with none ticked all are unticked, never _No response_", () => {
  const boxes = one(
    "checkboxes",
    "      options:\n        - label: One\n        - label: Two\n        - label: Three\n",
  );
  assert.equal(
    bodyOf(boxes, { "0": [true, false, true] }),
    "### L\n\n- [x] One\n- [ ] Two\n- [x] Three",
  );
  assert.equal(bodyOf(boxes), "### L\n\n- [ ] One\n- [ ] Two\n- [ ] Three");
  assert.equal(
    bodyOf(boxes, { "0": [false, false, false] }),
    "### L\n\n- [ ] One\n- [ ] Two\n- [ ] Three",
  );
});

test("a dropdown is its value; a multiple one joins its values with a comma, in the order of the options", () => {
  assert.equal(
    bodyOf(FEATURE, { "0": "App", "1": ["Other", "Small"] })
      .split("\n\n")
      .slice(0, 4)
      .join("\n\n"),
    "### Area\n\nApp\n\n### Kinds\n\nSmall, Other",
  );
  assert.equal(
    bodyOf(FEATURE, { "0": "App", "1": [] }).includes("### Kinds\n\n_No response_"),
    true,
  );
  assert.equal(bodyOf(FEATURE, { "0": "App" }).includes("### Kinds\n\n_No response_"), true);
  assert.equal(
    bodyOf(FEATURE, { "0": "App" }).endsWith("### Why\n\n_No response_"),
    true,
    "a value in the form is not an answer",
  );
});

test("the answer of a one-line field is published on one line", () => {
  const elements = elementsOf(
    "name: F\ndescription: d\nbody:\n  - type: input\n    attributes:\n      label: L\n",
  );
  assert.equal(
    bodyOf(elements, { "0": "first\r### Injected\nsecond" }),
    "### L\n\nfirst ### Injected second",
  );
});

test("an element with no label has no heading; a label of several lines is one line", () => {
  assert.equal(
    bodyOf(
      elementsOf(
        "name: F\ndescription: d\nbody:\n  - type: input\n    attributes:\n      description: d\n",
      ),
      { "0": "x" },
    ),
    "x",
  );
  assert.equal(
    bodyOf(
      one("input").map((e) => ({ ...e, label: "A\n  B" })),
      { "0": "x" },
    ),
    "### A B\n\nx",
  );
});

test("no label or choice of the form holds a line break of any kind", () => {
  const form = elementsOf(
    [
      "name: F",
      "description: d",
      "body:",
      "  - type: upload",
      "    attributes:",
      '      label: "Screens\\rand\\r\\rlogs"',
      "  - type: input",
      "    attributes:",
      '      label: "In\\r\\nfull"',
      "  - type: dropdown",
      "    attributes:",
      '      label: "Pick"',
      '      options: ["a\\rthree", "b\\nfour"]',
      "  - type: dropdown",
      "    attributes:",
      '      label: "Picks"',
      "      multiple: true",
      '      options: ["c\\rfive", "d"]',
      "  - type: checkboxes",
      "    attributes:",
      '      label: "Ticks"',
      "      options:",
      '        - label: "e\\rsix"',
      "",
    ].join("\n"),
  );
  const body = bodyOf(form, { "1": "x", "2": "a\rthree", "3": ["c\rfive", "d"] });
  assert.equal(
    body,
    [
      "### Screens and logs\n\n_No response_",
      "### In full\n\nx",
      "### Pick\n\na three",
      "### Picks\n\nc five, d",
      "### Ticks\n\n- [ ] e six",
    ].join("\n\n"),
  );
  assert.ok(!body.includes("\r"));
});

test("a field the window has no control for, left optional, is _No response_", () => {
  const form = elementsOf(
    "name: F\ndescription: d\nbody:\n  - type: upload\n    attributes:\n      label: Screens\n  - type: input\n    attributes:\n      label: Two\n",
  );
  assert.equal(bodyOf(form, { "1": "x" }), "### Screens\n\n_No response_\n\n### Two\n\nx");
});

test("a required field with no answer, or only blanks, is refused", () => {
  assert.equal(refusalOf(BUG, { "3": "x" }), "required", "version is required and missing");
  assert.equal(refusalOf(BUG, { "1": "v", "3": "  \n " }), "required");
  assert.equal(refusalOf(BUG, { "1": "", "3": "x" }), "required");
  assert.equal(refusalOf(FEATURE, {}), "required", "a dropdown with no choice");
  assert.equal(refusalOf(FEATURE, { "0": "" }), "required");
  const requiredMultiple = one(
    "dropdown",
    "      multiple: true\n      options: [a, b]\n    validations:\n      required: true\n",
  );
  assert.equal(refusalOf(requiredMultiple, { "0": [] }), "required");
  assert.equal(bodyOf(requiredMultiple, { "0": ["b"] }), "### L\n\nb");
});

test("a required checkbox option must be ticked, and none ticked is a refusal only for what is required", () => {
  assert.equal(refusalOf(BUG, { "1": "v", "3": "x", "6": [false] }), "required");
  assert.equal(
    refusalOf(BUG, { "1": "v", "3": "x" }),
    "required",
    "no answer for the group: unticked",
  );
  const mixed = one(
    "checkboxes",
    "      options:\n        - label: A\n        - label: B\n          required: true\n",
  );
  assert.equal(refusalOf(mixed, { "0": [true, false] }), "required");
  assert.equal(bodyOf(mixed, { "0": [false, true] }), "### L\n\n- [ ] A\n- [x] B");
  const group = one(
    "checkboxes",
    "      options:\n        - label: A\n        - label: B\n    validations:\n      required: true\n",
  );
  assert.equal(refusalOf(group, { "0": [false, false] }), "required");
  assert.equal(bodyOf(group, { "0": [false, true] }), "### L\n\n- [ ] A\n- [x] B");
});

// Answers that do not belong to the form: a key that is no answerable element, a value of the wrong type.
const MISMATCH: [string, IssueAnswers][] = [
  ["a key of no element", { "1": "v", "3": "x", "9": "y" }],
  ["a key that is not an index", { "1": "v", "3": "x", one: "y" }],
  ["an index with a leading zero", { "1": "v", "3": "x", "01": "y" }],
  ["a negative index", { "1": "v", "3": "x", "-1": "y" }],
  ["an answer to a note", { "0": "x", "1": "v", "3": "x" }],
  ["a list for an input", { "1": ["v"], "3": "x" }],
  ["a boolean list for a textarea", { "1": "v", "3": [true] }],
  ["a string for checkboxes", { "1": "v", "3": "x", "6": "yes" }],
  ["too many ticks", { "1": "v", "3": "x", "6": [true, true] }],
  ["a string list for checkboxes", { "1": "v", "3": "x", "6": ["x"] }],
  ["the empty list for checkboxes", { "1": "v", "3": "x", "6": [] }],
];
for (const [name, answers] of MISMATCH) {
  test(`mismatch: ${name}`, () => {
    assert.equal(refusalOf(BUG, answers), "answers");
  });
}

test("mismatch: a dropdown's value must be one of its options, a multiple one a list of them, and a single one no list", () => {
  assert.equal(refusalOf(FEATURE, { "0": "Nowhere" }), "answers");
  assert.equal(refusalOf(FEATURE, { "0": ["App"] }), "answers", "a list for a single dropdown");
  assert.equal(
    refusalOf(FEATURE, { "0": "App", "1": "Small" }),
    "answers",
    "a string for a multiple one",
  );
  assert.equal(refusalOf(FEATURE, { "0": "App", "1": ["Small", "Nowhere"] }), "answers");
  assert.equal(refusalOf(FEATURE, { "0": "App", "1": [true] }), "answers");
  assert.equal(
    bodyOf(FEATURE, { "0": "App", "1": ["Small", "Small"] }).includes("Small\n"),
    true,
    "a repeat is one",
  );
});

test("mismatch: an answer to a field the window left out is refused", () => {
  const form = elementsOf(
    "name: F\ndescription: d\nbody:\n  - type: upload\n    attributes:\n      label: Screens\n",
  );
  assert.equal(refusalOf(form, { "0": "x" }), "answers");
});

test("a form with nothing to answer builds an empty body", () => {
  const note = elementsOf(
    "name: F\ndescription: d\nbody:\n  - type: markdown\n    attributes:\n      value: hi\n",
  );
  assert.equal(bodyOf(note), "");
});

test("a label of 60,000 spaces takes a linear time", () => {
  const started = performance.now();
  const body = bodyOf(
    one("input").map((element) => ({
      ...element,
      label: `${" ".repeat(60_000)}x\n${" ".repeat(60_000)}`,
    })),
    { "0": "a" },
  );
  assert.equal(body, "### x\n\na");
  assert.ok(performance.now() - started < 1000);
});
