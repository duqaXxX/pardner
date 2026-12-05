/**
 * Issue templates of the shape GitHub documents (the form schema and the Markdown front matter,
 * read 2026-12-04), with synthetic content, and the GraphQL answer the bot's one `gh api graphql`
 * run gets for them (`repository.object.entries`, measured read-only on 2026-12-04).
 */
import { createHash } from "node:crypto";

export const BUG_FORM = `name: Bug report
description: Something differs from what the docs say.
labels: ["bug"]
body:
  - type: markdown
    attributes:
      value: |
        This repository is public. Leave out tokens and real ids,
        paths from your machine: replace them with placeholders.
  - type: input
    id: version
    attributes:
      label: Version or commit
      description: The output of \`tool --version\`, or the commit you installed from.
      placeholder: 1.2.3, or 79fc27b
    validations:
      required: true
  - type: input
    id: platform
    attributes:
      label: Platform
      value: macOS
  - type: textarea
    id: steps
    attributes:
      label: What you did
      placeholder: |
        1. \`run it\`
        2. A file attached
    validations:
      required: true
  - type: textarea
    id: actual
    attributes:
      label: What happened
      description: The reply, and any line from the log.
      render: text
  - type: textarea
    id: notes
    attributes:
      label: Notes
  - type: checkboxes
    attributes:
      label: Before you submit
      options:
        - label: This issue holds no token, real id or personal path.
          required: true
`;

export const FEATURE_FORM = `name: Feature request
description: Suggest something new.
title: "Feature: "
labels:
- enhancement
- Help Wanted
assignees: alice, bob
body:
  - type: dropdown
    id: area
    attributes:
      label: Area
      options:
        - Core
        - App
        - Docs
      default: 1
    validations:
      required: true
  - type: dropdown
    id: kinds
    attributes:
      label: Kinds
      multiple: true
      options:
        - Small
        - Large
        - Other
  - type: textarea
    id: why
    attributes:
      label: Why
      value: Because
`;

export const CONFIG = `blank_issues_enabled: false
contact_links:
  - name: Report a security vulnerability
    url: https://example.com/security/advisories/new
    about: Privately, never in a public issue (see SECURITY.md).
`;

export const QUESTION_MD = `---
name: Question
about: Ask how something works.
title: "[Question] "
labels: question, help wanted
assignees:
  - carol
---

## Your question

Say what you tried.
`;

/** The git blob id of \`text\`, as git computes it. */
export function oidOf(text: string): string {
  const bytes = Buffer.from(text);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

export interface TemplateFile {
  readonly name: string;
  readonly text: string;
  /** Overrides the size GitHub reports. */
  readonly byteSize?: number;
  readonly isTruncated?: boolean;
}

/** What `gh api graphql` prints for the folder holding `files` (null: no such folder). */
export function graphqlOf(
  files: readonly TemplateFile[] | null,
  viewerPermission: string | null = "ADMIN",
): string {
  const object =
    files === null
      ? null
      : {
          entries: files.map((file) => ({
            name: file.name,
            type: "blob",
            object: {
              oid: oidOf(file.text),
              byteSize: file.byteSize ?? Buffer.byteLength(file.text),
              isTruncated: file.isTruncated ?? false,
              text: file.text,
            },
          })),
        };
  return JSON.stringify({ data: { repository: { viewerPermission, object } } });
}
