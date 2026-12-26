/**
 * The reader of a repository's issue templates (issue templates design 3): the folder as GitHub's
 * GraphQL answers for it, reduced to what the New issue window draws and to what the bot keeps
 * (labels, assignees, every element of a form). Templates have the shape the docs give, with
 * synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { offered, readFolder } from "../../../src/code-host/github/issue-templates.ts";
import {
  BUG_FORM,
  CONFIG,
  FEATURE_FORM,
  graphqlOf,
  QUESTION_MD,
  type TemplateFile,
} from "../../support/issue-templates.ts";

const REPOSITORY = "alice/demo";
const folder = (files: TemplateFile[] | null, permission: string | null = "ADMIN") => {
  const read = readFolder(graphqlOf(files, permission));
  assert.ok(read);
  return read;
};
const names = (files: TemplateFile[]) =>
  offered(folder(files), REPOSITORY).templates.map((template) => template.file);
const form = (name: string, body = "[]") => `name: ${name}\ndescription: d\nbody: ${body}\n`;
const FORM = (file: string): TemplateFile => ({ name: file, text: form("Some form") });

test("the folder of the repository is the list of its templates, YAML files before Markdown, with config.yml and the permission", () => {
  const read = folder([
    { name: "question.md", text: QUESTION_MD },
    { name: "config.yml", text: CONFIG },
    { name: "feature.yml", text: FEATURE_FORM },
    { name: "bug.yml", text: BUG_FORM },
  ]);
  const wire = offered(read, REPOSITORY);
  assert.deepEqual(
    wire.templates.map((template) => [template.file, template.kind, template.name]),
    [
      ["bug.yml", "form", "Bug report"],
      ["feature.yml", "form", "Feature request"],
      ["question.md", "markdown", "Question"],
    ],
  );
  assert.equal(wire.repository, REPOSITORY);
  assert.deepEqual(wire.blank, { allowed: true, maintainersOnly: true });
  assert.deepEqual(wire.contacts, [
    {
      name: "Report a security vulnerability",
      url: "https://example.com/security/advisories/new",
      about: "Privately, never in a public issue (see SECURITY.md).",
    },
  ]);
});

test("a form's fields are its elements by index, as the window draws them; labels and assignees stay in the bot", () => {
  const [bug, feature] = offered(
    folder([
      { name: "bug.yml", text: BUG_FORM },
      { name: "feature.yml", text: FEATURE_FORM },
    ]),
    REPOSITORY,
  ).templates;
  assert.ok(bug && feature);
  assert.equal(bug.description, "Something differs from what the docs say.");
  assert.equal(bug.title, undefined);
  assert.deepEqual(Object.keys(bug).sort(), [
    "description",
    "fields",
    "file",
    "kind",
    "name",
    "oid",
  ]);
  assert.deepEqual(bug.fields, [
    {
      index: 0,
      type: "markdown",
      label: "",
      description: "",
      value:
        "This repository is public. Leave out tokens and real ids,\npaths from your machine: replace them with placeholders.\n",
      required: false,
    },
    {
      index: 1,
      type: "input",
      id: "version",
      label: "Version or commit",
      description: "The output of `tool --version`, or the commit you installed from.",
      placeholder: "1.2.3, or 79fc27b",
      required: true,
    },
    {
      index: 2,
      type: "input",
      id: "platform",
      label: "Platform",
      description: "",
      value: "macOS",
      required: false,
    },
    {
      index: 3,
      type: "textarea",
      id: "steps",
      label: "What you did",
      description: "",
      placeholder: "1. `run it`\n2. A file attached\n",
      required: true,
    },
    {
      index: 4,
      type: "textarea",
      id: "actual",
      label: "What happened",
      description: "The reply, and any line from the log.",
      render: "text",
      required: false,
    },
    { index: 5, type: "textarea", id: "notes", label: "Notes", description: "", required: false },
    {
      index: 6,
      type: "checkboxes",
      label: "Before you submit",
      description: "",
      options: [{ label: "This issue holds no token, real id or personal path.", required: true }],
      required: false,
    },
  ]);
  assert.equal(feature.title, "Feature: ");
  assert.deepEqual(feature.fields?.[0], {
    index: 0,
    type: "dropdown",
    id: "area",
    label: "Area",
    description: "",
    options: ["Core", "App", "Docs"],
    multiple: false,
    default: 1,
    required: true,
  });
  assert.deepEqual(feature.fields?.[1], {
    index: 1,
    type: "dropdown",
    id: "kinds",
    label: "Kinds",
    description: "",
    options: ["Small", "Large", "Other"],
    multiple: true,
    required: false,
  });
});

test("a Markdown template is its name, its about, its title and its text; the front matter's labels stay in the bot", () => {
  const [question] = offered(
    folder([{ name: "question.md", text: QUESTION_MD }]),
    REPOSITORY,
  ).templates;
  assert.deepEqual(
    { ...question, oid: "-" },
    {
      file: "question.md",
      oid: "-",
      kind: "markdown",
      name: "Question",
      description: "Ask how something works.",
      title: "[Question] ",
      body: "## Your question\n\nSay what you tried.\n",
    },
  );
});

test("the oid is the one GitHub gave for the file", () => {
  const read = readFolder(
    JSON.stringify({
      data: {
        repository: {
          viewerPermission: "READ",
          object: {
            entries: [
              {
                name: "a.yml",
                type: "blob",
                object: {
                  oid: "f".repeat(40),
                  byteSize: 10,
                  isTruncated: false,
                  text: form("A form"),
                },
              },
            ],
          },
        },
      },
    }),
  );
  assert.equal(read && offered(read, null).templates[0]?.oid, "f".repeat(40));
  assert.equal(read && offered(read, null).repository, null);
});

test("GitHub's order: file names alphanumerically, YAML files first, then Markdown; the cut is 20 after it", () => {
  assert.deepEqual(
    names([
      { name: "b.yml", text: form("B form") },
      { name: "a.md", text: QUESTION_MD },
      { name: "a.yaml", text: form("A form") },
      { name: "2.yml", text: form("Two") },
      { name: "10.yml", text: form("Ten") },
      { name: "B.md", text: QUESTION_MD },
    ]),
    ["10.yml", "2.yml", "a.yaml", "b.yml", "B.md", "a.md"],
  );
  const many = Array.from({ length: 25 }, (_, i) => FORM(`t${String(i).padStart(2, "0")}.yml`));
  const listed = names([...many, { name: "aa.md", text: QUESTION_MD }]);
  assert.equal(listed.length, 20);
  assert.deepEqual(listed.slice(0, 2), ["t00.yml", "t01.yml"]);
  assert.equal(listed.at(-1), "t19.yml", "the Markdown file is after the cut");
});

test("the cut at 20 is of the templates that read: a file that cannot be read takes no place", () => {
  const broken = (name: string): TemplateFile => ({ name, text: "name: &anchor Bad\nbody: []\n" });
  const files = [
    broken("a0.yml"),
    broken("a1.yml"),
    broken("a2.yml"),
    { name: "a3.md", text: "no front matter" },
    ...Array.from({ length: 22 }, (_, i) => FORM(`t${String(i).padStart(2, "0")}.yml`)),
    { name: "zz.md", text: QUESTION_MD },
  ];
  const listed = names(files);
  assert.equal(listed.length, 20);
  assert.equal(listed[0], "t00.yml", "the broken files are not in the list");
  assert.equal(listed.at(-1), "t19.yml");
  assert.deepEqual(names([broken("a.yml"), { name: "b.md", text: QUESTION_MD }, FORM("c.yml")]), [
    "c.yml",
    "b.md",
  ]);
});

test("a file name with spaces and a .yaml form are offered; other files, folders and a name past 100 characters are not", () => {
  const read = readFolder(
    JSON.stringify({
      data: {
        repository: {
          viewerPermission: "READ",
          object: {
            entries: [
              ...graphqlOfEntries([
                { name: "issue report.yaml", text: form("Spaced") },
                { name: "notes.txt", text: form("Text") },
                { name: "config.yaml", text: form("Not the config") },
                { name: `${"x".repeat(98)}.yml`, text: form("Long") },
                { name: `${"y".repeat(96)}.yml`, text: form("Edge") },
              ]),
              { name: "sub", type: "tree", object: {} },
              { name: "gone.yml", type: "blob", object: null },
            ],
          },
        },
      },
    }),
  );
  assert.ok(read);
  assert.deepEqual(
    offered(read, null).templates.map((template) => template.file),
    ["config.yaml", "issue report.yaml", `${"y".repeat(96)}.yml`],
    "only config.yml is the config",
  );
});

function graphqlOfEntries(files: TemplateFile[]) {
  const parsed = JSON.parse(graphqlOf(files)) as {
    data: { repository: { object: { entries: unknown[] } } };
  };
  return parsed.data.repository.object.entries;
}

test("a template that cannot be read is not offered, the others are; all failing leaves none", () => {
  assert.deepEqual(
    names([
      { name: "anchors.yml", text: "name: A\ndescription: d\nbody: &b []\n" },
      { name: "multi.yml", text: "name: M\ndescription: d\nbody: []\nnote: one\n  two\n" },
      { name: "nameless.yml", text: "description: d\nbody: []\n" },
      { name: "nobody.yml", text: "name: N\ndescription: d\n" },
      { name: "scalar.yml", text: "just text" },
      { name: "badelement.yml", text: "name: E\ndescription: d\nbody:\n  - 1\n" },
      {
        name: "notype.yml",
        text: "name: E\ndescription: d\nbody:\n  - attributes:\n      label: x\n",
      },
      { name: "plain.md", text: "no front matter" },
      { name: "nameless.md", text: "---\nabout: x\n---\nbody" },
      FORM("good.yml"),
    ]),
    ["good.yml"],
  );
  assert.deepEqual(names([{ name: "a.yml", text: "&" }]), []);
});

test("a field type the window has no control for: left out when optional, the template locked when required", () => {
  const optional = offered(
    folder([
      {
        name: "a.yml",
        text: form(
          "With upload",
          "\n  - type: input\n    attributes:\n      label: One\n  - type: upload\n    attributes:\n      label: Screens\n  - type: input\n    attributes:\n      label: Two",
        ),
      },
    ]),
    REPOSITORY,
  ).templates[0];
  assert.equal(optional?.locked, undefined);
  assert.deepEqual(
    optional?.fields?.map((field) => [field.index, field.label]),
    [
      [0, "One"],
      [2, "Two"],
    ],
    "the upload is left out and the indexes stay those of the body",
  );
  const required = offered(
    folder([
      {
        name: "a.yml",
        text: form(
          "With upload",
          "\n  - type: upload\n    attributes:\n      label: Screens\n    validations:\n      required: true",
        ),
      },
      {
        name: "b.yml",
        text: form(
          "Future",
          "\n  - type: calendar\n    attributes:\n      label: When\n    validations:\n      required: true",
        ),
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.equal(required[0]?.locked, "upload");
  assert.equal(required[0]?.fields, undefined);
  assert.equal(required[1]?.locked, "calendar");
  assert.equal(required[0]?.name, "With upload");
});

test("the window is told the optional fields it cannot draw, each label on one line, and nothing when there is none", () => {
  const [mixed, plain, locked] = offered(
    folder([
      {
        name: "a.yml",
        text: form(
          "Mixed",
          '\n  - type: upload\n    attributes:\n      label: "Screens\\rand logs"\n  - type: input\n    attributes:\n      label: One\n  - type: calendar\n    attributes:\n      description: no label',
        ),
      },
      {
        name: "b.yml",
        text: form("Plain", "\n  - type: input\n    attributes:\n      label: One"),
      },
      {
        name: "c.yml",
        text: form(
          "Locked",
          "\n  - type: upload\n    attributes:\n      label: A\n  - type: upload\n    attributes:\n      label: B\n    validations:\n      required: true",
        ),
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.deepEqual(mixed?.unfilled, [
    { index: 0, label: "Screens and logs" },
    { index: 2, label: "" },
  ]);
  assert.deepEqual(
    mixed?.fields?.map((field) => field.index),
    [1],
  );
  assert.ok(plain && !("unfilled" in plain));
  assert.ok(locked && !("unfilled" in locked));
});

test("a template over 64 KiB is left out, or locked when it is a form; a form of over 50 elements is locked", () => {
  const big = `${form("Big")}# ${"x".repeat(64 * 1024)}\n`;
  const read = offered(
    folder([
      { name: "big.yml", text: big },
      { name: "big.md", text: QUESTION_MD, byteSize: 64 * 1024 + 1 },
      { name: "cut.yml", text: form("Cut"), isTruncated: true },
      { name: "edge.md", text: QUESTION_MD, byteSize: 64 * 1024 },
      {
        name: "many.yml",
        text: form(
          "Many",
          `\n${Array.from({ length: 51 }, (_, i) => `  - type: input\n    attributes:\n      label: L${i}`).join("\n")}`,
        ),
      },
      {
        name: "fifty.yml",
        text: form(
          "Fifty",
          `\n${Array.from({ length: 50 }, (_, i) => `  - type: input\n    attributes:\n      label: L${i}`).join("\n")}`,
        ),
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.deepEqual(
    read.map((template) => [template.file, template.locked ?? null, template.name]),
    [
      ["big.yml", "size", "big"],
      ["cut.yml", "size", "cut"],
      ["fifty.yml", null, "Fifty"],
      ["many.yml", "size", "Many"],
      ["edge.md", null, "Question"],
    ],
  );
  assert.equal(read[0]?.fields, undefined);
});

test("blank issues: allowed by default; with blank_issues_enabled false only for Write, Maintain and Admin, marked maintainers only", () => {
  const disabled = [{ name: "config.yml", text: "blank_issues_enabled: false\n" }];
  const blank = (files: TemplateFile[] | null, permission: string | null) =>
    offered(folder(files, permission), REPOSITORY).blank;
  assert.deepEqual(blank([FORM("a.yml")], "READ"), { allowed: true, maintainersOnly: false });
  assert.deepEqual(blank([{ name: "config.yml", text: "blank_issues_enabled: true\n" }], "READ"), {
    allowed: true,
    maintainersOnly: false,
  });
  assert.deepEqual(blank(null, null), { allowed: true, maintainersOnly: false }, "no folder");
  for (const permission of ["WRITE", "MAINTAIN", "ADMIN"]) {
    assert.deepEqual(
      blank(disabled, permission),
      { allowed: true, maintainersOnly: true },
      permission,
    );
  }
  for (const permission of ["TRIAGE", "READ", null]) {
    assert.deepEqual(
      blank(disabled, permission),
      { allowed: false, maintainersOnly: false },
      String(permission),
    );
  }
  assert.deepEqual(
    blank([{ name: "config.yml", text: 'blank_issues_enabled: "false"\n' }], "READ"),
    { allowed: true, maintainersOnly: false },
    "only the boolean false turns it off",
  );
});

test("a malformed config.yml reads as a missing one; contact links need a name and an https address", () => {
  const broken = offered(
    folder([{ name: "config.yml", text: "blank_issues_enabled: false\nx: &a 1\n" }]),
    REPOSITORY,
  );
  assert.deepEqual(broken.blank, { allowed: true, maintainersOnly: false });
  assert.deepEqual(broken.contacts, []);
  const huge = offered(
    folder([{ name: "config.yml", text: CONFIG, byteSize: 64 * 1024 + 1 }]),
    REPOSITORY,
  );
  assert.deepEqual(huge.contacts, [], "over the cap is as malformed");
  const links = offered(
    folder([
      {
        name: "config.yml",
        text: [
          "contact_links:",
          "  - name: Secure",
          "    url: https://example.com/a",
          "  - name: Plain http",
          "    url: http://example.com/b",
          "  - name: A script",
          "    url: javascript:alert(1)",
          "  - name: No address",
          "  - url: https://example.com/c",
          "  - name: Not a url",
          "    url: example.com/d",
          "    about: x",
          "  - name: Spoken",
          "    url: https://example.com/e",
          "    about: Chat with us",
          "",
        ].join("\n"),
      },
    ]),
    REPOSITORY,
  ).contacts;
  assert.deepEqual(links, [
    { name: "Secure", url: "https://example.com/a", about: "" },
    { name: "Spoken", url: "https://example.com/e", about: "Chat with us" },
  ]);
});

test("labels and assignees are read as an array or as a comma-delimited string, trimmed, with empty pieces dropped; none for ''", () => {
  const lists = (front: string) => {
    const read = folder([{ name: "a.md", text: `---\nname: A template\n${front}---\nbody` }]);
    const [template] = read.templates;
    assert.ok(template);
    return [template.labels, template.assignees];
  };
  assert.deepEqual(lists("labels: bug, help wanted ,, \nassignees: alice,bob\n"), [
    ["bug", "help wanted"],
    ["alice", "bob"],
  ]);
  assert.deepEqual(lists('labels: ["bug", " feature "]\nassignees:\n  - carol\n'), [
    ["bug", "feature"],
    ["carol"],
  ]);
  assert.deepEqual(lists("labels: ''\nassignees: ' , '\n"), [[], []]);
  assert.deepEqual(lists("labels:\nassignees: ~\n"), [[], []]);
  assert.deepEqual(lists("title: T\n"), [[], []]);
  assert.deepEqual(lists("labels: [bug, 7]\n"), [["bug", "7"], []]);
  assert.deepEqual(
    lists('labels: ["a,b", ok]\n'),
    [["ok"], []],
    "a name with a comma cannot be passed to gh",
  );
  const [form1] = folder([{ name: "f.yml", text: FEATURE_FORM }]).templates;
  assert.deepEqual(
    [form1?.labels, form1?.assignees],
    [
      ["enhancement", "Help Wanted"],
      ["alice", "bob"],
    ],
  );
});

test("the text of a number is its source text; an empty value or placeholder is absent", () => {
  const [template] = offered(
    folder([
      {
        name: "a.yml",
        text: [
          "name: Typed",
          "description: 7",
          "body:",
          "  - type: textarea",
          "    attributes:",
          "      label: 12",
          "      value: 1.50",
          "      placeholder:",
          "      render: 3",
          "  - type: input",
          "    attributes:",
          "      label: Plain",
          "      value: ''",
          "  - type: dropdown",
          "    attributes:",
          "      label: Pick",
          "      options:",
          "        - 1",
          "        - 12.10",
          "        - 0x1f",
          "        - '12.20'",
          "        - two",
          "      default: 7",
          "  - type: checkboxes",
          "    attributes:",
          "      label: Tick",
          "      options:",
          "        - label: a",
          "        - label: b",
          "          required: false",
          "        - label: c",
          "          required: true",
          "",
        ].join("\n"),
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.equal(template?.description, "7");
  const [area, plain, pick, tick] = template?.fields ?? [];
  assert.deepEqual(area, {
    index: 0,
    type: "textarea",
    label: "12",
    description: "",
    value: "1.50",
    render: "3",
    required: false,
  });
  assert.deepEqual(plain, {
    index: 1,
    type: "input",
    label: "Plain",
    description: "",
    required: false,
  });
  assert.deepEqual(pick?.options, ["1", "12.10", "0x1f", "12.20", "two"]);
  assert.equal(pick?.default, undefined, "a default past the options is none");
  assert.deepEqual(tick?.options, [
    { label: "a", required: false },
    { label: "b", required: false },
    { label: "c", required: true },
  ]);
});

const FORM_WITH = (element: string, top = "") =>
  `name: Typed\n${top}body:\n  - type: dropdown\n    attributes:\n      label: Pick\n${element}`;
const MD_WITH = (front: string) => `---\nname: Typed\n${front}---\nbody`;

// GitHub's "Common validation errors when creating issue forms" (read 2026-12-05): a Boolean where a
// string is required ("key must be a string", "label must be a string", "options must not include
// booleans") makes GitHub refuse the template, so the window does not offer it.
const BOOLEAN_WHERE_A_STRING: [string, TemplateFile][] = [
  [
    "a dropdown option Yes",
    { name: "t.yml", text: FORM_WITH("      options:\n        - Yes\n        - Maybe\n") },
  ],
  [
    "a dropdown option No",
    { name: "t.yml", text: FORM_WITH("      options:\n        - a\n        - No\n") },
  ],
  ["a dropdown option on", { name: "t.yml", text: FORM_WITH("      options:\n        - on\n") }],
  [
    "a dropdown option true in a flow list",
    { name: "t.yml", text: FORM_WITH("      options: [a, true]\n") },
  ],
  [
    "a label true",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: input\n    attributes:\n      label: true\n",
    },
  ],
  [
    "a description true",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: input\n    attributes:\n      label: L\n      description: true\n",
    },
  ],
  [
    "a placeholder yes",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: input\n    attributes:\n      label: L\n      placeholder: yes\n",
    },
  ],
  [
    "a value off",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: textarea\n    attributes:\n      label: L\n      value: off\n",
    },
  ],
  [
    "a render false",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: textarea\n    attributes:\n      label: L\n      render: false\n",
    },
  ],
  [
    "a markdown value true",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: markdown\n    attributes:\n      value: true\n  - type: input\n    attributes:\n      label: L\n",
    },
  ],
  [
    "a checkbox label yes",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: checkboxes\n    attributes:\n      label: L\n      options:\n        - label: yes\n",
    },
  ],
  [
    "an id true",
    {
      name: "t.yml",
      text: "name: T\nbody:\n  - type: input\n    id: true\n    attributes:\n      label: L\n",
    },
  ],
  [
    "a name yes",
    { name: "t.yml", text: "name: yes\nbody:\n  - type: input\n    attributes:\n      label: L\n" },
  ],
  [
    "a description true at the top",
    {
      name: "t.yml",
      text: "name: T\ndescription: true\nbody:\n  - type: input\n    attributes:\n      label: L\n",
    },
  ],
  [
    "a title on",
    {
      name: "t.yml",
      text: "name: T\ntitle: on\nbody:\n  - type: input\n    attributes:\n      label: L\n",
    },
  ],
  [
    "a label name no",
    {
      name: "t.yml",
      text: "name: T\nlabels: [bug, no]\nbody:\n  - type: input\n    attributes:\n      label: L\n",
    },
  ],
  [
    "an assignee true",
    {
      name: "t.yml",
      text: "name: T\nassignees: true\nbody:\n  - type: input\n    attributes:\n      label: L\n",
    },
  ],
  [
    "a Markdown name true",
    { name: "t.md", text: MD_WITH("").replace("name: Typed", "name: true") },
  ],
  ["a Markdown about yes", { name: "t.md", text: MD_WITH("about: yes\n") }],
  ["a Markdown title off", { name: "t.md", text: MD_WITH("title: off\n") }],
  ["a Markdown label false", { name: "t.md", text: MD_WITH("labels: [bug, false]\n") }],
];
for (const [name, file] of BOOLEAN_WHERE_A_STRING) {
  test(`a template with ${name} is not offered, the others are`, () => {
    assert.deepEqual(names([file, FORM("other.yml")]), ["other.yml"]);
  });
}

test("a quoted Boolean word is text, and a Boolean in a key that wants one is a Boolean", () => {
  const [template] = offered(
    folder([
      {
        name: "a.yml",
        text: [
          "name: 'yes'",
          "labels: ['on', \"no\"]",
          "body:",
          "  - type: dropdown",
          "    id: pick",
          "    attributes:",
          "      label: Pick",
          "      multiple: yes",
          "      options:",
          "        - 'Yes'",
          '        - "No"',
          "        - Maybe",
          "    validations:",
          "      required: on",
          "  - type: checkboxes",
          "    attributes:",
          "      label: Tick",
          "      options:",
          "        - label: a",
          "          required: Yes",
          "        - label: b",
          "          required: off",
          "",
        ].join("\n"),
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.equal(template?.name, "yes");
  const [pick, tick] = template?.fields ?? [];
  assert.deepEqual(pick?.options, ["Yes", "No", "Maybe"]);
  assert.equal(pick?.multiple, true, "multiple: yes is YAML 1.1's Boolean");
  assert.equal(pick?.required, true, "required: on is YAML 1.1's Boolean");
  assert.deepEqual(tick?.options, [
    { label: "a", required: true },
    { label: "b", required: false },
  ]);
  const kept = folder([{ name: "a.yml", text: "name: A\nlabels: ['on', 'no']\nbody: []\n" }]);
  assert.deepEqual(kept.templates[0]?.labels, ["on", "no"]);
});

test("a number where a map is read is no map: its own fields are not keys", () => {
  const [template] = offered(
    folder([
      {
        name: "a.yml",
        text: "name: A\nbody:\n  - type: markdown\n    attributes: 12\n  - type: input\n    attributes: 5\n    validations: 7\n",
      },
    ]),
    REPOSITORY,
  ).templates;
  assert.deepEqual(template?.fields, [
    { index: 0, type: "markdown", label: "", description: "", required: false },
    { index: 1, type: "input", label: "", description: "", required: false },
  ]);
});

test("a Boolean in config.yml drops that text, not the file", () => {
  const read = folder([
    {
      name: "config.yml",
      text: [
        "blank_issues_enabled: no",
        "contact_links:",
        "  - name: yes",
        "    url: https://example.com/a",
        "    about: A",
        "  - name: B",
        "    url: https://example.com/b",
        "    about: true",
        "",
      ].join("\n"),
    },
  ]);
  assert.equal(read.blankDisabled, true, "no is a Boolean false");
  assert.deepEqual(read.contacts, [{ name: "B", url: "https://example.com/b", about: "" }]);
});

test("a number where a default index is due: an integer in range, in any YAML notation", () => {
  const pick = (text: string) =>
    offered(
      folder([
        { name: "a.yml", text: FORM_WITH(`      options: [a, b, c]\n      default: ${text}\n`) },
      ]),
      REPOSITORY,
    ).templates[0]?.fields?.[0]?.default;
  assert.equal(pick("2"), 2);
  assert.equal(pick("0x1"), 1);
  assert.equal(pick("3"), undefined);
  assert.equal(pick("-1"), undefined);
  assert.equal(pick("1.5"), undefined);
  assert.equal(pick("'1'"), undefined);
});

test("no folder is no templates, and an answer that is no repository is unreadable", () => {
  const none = offered(folder(null), REPOSITORY);
  assert.deepEqual(none, {
    blank: { allowed: true, maintainersOnly: false },
    contacts: [],
    templates: [],
    repository: REPOSITORY,
  });
  assert.equal(readFolder("not json"), undefined);
  assert.equal(readFolder("[]"), undefined);
  assert.equal(readFolder(JSON.stringify({ data: { repository: null } })), undefined);
  assert.equal(readFolder(JSON.stringify({ errors: [{ message: "x" }] })), undefined);
  assert.equal(
    readFolder(JSON.stringify({ data: { repository: { object: { entries: "x" } } } })),
    undefined,
  );
});
