/** The GitHub code host, as the registry holds it: github.com through the `gh` of the bot's machine. */
import type { CodeHost } from "../seam.ts";
import { createIssue, issueTemplates } from "./issues.ts";
import { item } from "./item.ts";
import { lists } from "./lists.ts";
import { recognise } from "./target.ts";
import * as texts from "./texts.ts";

/** The code host that serves a repository of github.com through `gh`. */
export function githubHost(): CodeHost {
  return {
    id: "github",
    words: {
      name: texts.HOST_NAME,
      change: "pull request",
      program: "gh",
      unconfirmed: texts.ISSUE_UNCONFIRMED,
    },
    titleLimit: 256,
    moduleWords: {
      names: [],
      literals: ["gh"],
      patterns: [/\bgh\b/, /\bpull requests?\b/i],
    },
    recognise,
    // What a repository of github.com offers is not asked of it yet: every list is read, and one
    // that is off there says so with its own error.
    capabilities: async () => ({ ok: { issues: true } }),
    lists,
    item,
    issueTemplates,
    createIssue,
  };
}
