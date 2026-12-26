/**
 * A repository's issue templates and a new issue made with `gh issue create`, the title one argument
 * and the body on stdin. Nothing of an issue's text or of what gh printed is logged.
 */
import { fill } from "../../text.ts";
import { TIMED_OUT } from "../../waiting.ts";
import {
  answered,
  type CreatedItem,
  type HostRun,
  ISSUE_ANSWERS_MISMATCH,
  type IssueDraft,
  type IssueTemplates,
  type Outcome,
  type Place,
} from "../seam.ts";
import { buildBody } from "./issue-body.ts";
import { type Folder, offered, readFolder, TEMPLATE_QUERY } from "./issue-templates.ts";
import { object, text } from "./read.ts";
import { answerOf, exit, failure, ghIn, listed, refused } from "./run.ts";
import { partsOf, targetOf } from "./target.ts";
import * as texts from "./texts.ts";

// The address `gh issue create` prints last: the host, owner, name and the issue's number.
const ISSUE_URL = /^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/issues\/(\d+)$/;
/** The most labels a repository's list asks gh for (`gh label list --limit`). */
const LABEL_LIMIT = 1000;

/** The templates of the repository, from the default branch, in one gh run. Nothing of the files is logged. */
async function templatesOf(place: Place, run: HostRun): Promise<Outcome<Folder>> {
  // Both were checked by `recognise`; `-f` keeps a raw string.
  const { owner, name } = partsOf(place);
  const answer = answerOf(
    await ghIn(run, [
      "api",
      "graphql",
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${name}`,
      "-f",
      `query=${TEMPLATE_QUERY}`,
    ]),
    run,
  );
  if ("failed" in answer) return answer;
  const folder = readFolder(answer.ok);
  return folder === undefined ? refused(texts.GITHUB_RUN_UNREADABLE) : { ok: folder };
}

/** `CodeHost.issueTemplates`: the templates, the blank issue and the contact links of the repository. */
export async function issueTemplates(place: Place, run: HostRun): Promise<Outcome<IssueTemplates>> {
  const found = await templatesOf(place, run);
  return "failed" in found ? found : { ok: offered(found.ok, place.path) };
}

/** `wanted`, the labels a template names, as the repository spells those it has (GitHub compares them in any case); or a failure when the list cannot be read. */
async function existingLabels(
  place: Place,
  run: HostRun,
  wanted: readonly string[],
): Promise<Outcome<string[]>> {
  if (wanted.length === 0) return { ok: [] };
  const found = await listed(
    run,
    ["label", "list", "--repo", targetOf(place), "--limit", String(LABEL_LIMIT), "--json", "name"],
    (row) => text(object(row).name),
  );
  if ("failed" in found) return refused(texts.ISSUE_LABELS_FAILED);
  const spelled = new Map(found.ok.map((name) => [name.toLowerCase(), name]));
  return { ok: [...new Set(wanted.flatMap((label) => spelled.get(label.toLowerCase()) ?? []))] };
}

/**
 * `CodeHost.createIssue`. From a template (read again, refused when its `oid` is not the one the
 * owner chose) the body of a form is built from the answers, and the template's labels the
 * repository has and its assignees are applied.
 */
export async function createIssue(
  place: Place,
  draft: IssueDraft,
  run: HostRun,
): Promise<Outcome<CreatedItem> | { readonly unconfirmed: true }> {
  const { template } = draft;
  let content = draft.body;
  let labels: string[] = [];
  let assignees: readonly string[] = [];
  if (template !== undefined) {
    const read = await templatesOf(place, run);
    if ("failed" in read) return read;
    const chosen = read.ok.templates.find((candidate) => candidate.wire.file === template.file);
    if (chosen === undefined || chosen.wire.oid !== template.oid) {
      return refused(texts.ISSUE_TEMPLATE_CHANGED);
    }
    if (chosen.wire.locked !== undefined) return refused(texts.ISSUE_TEMPLATE_UNREADABLE);
    if (chosen.wire.kind === "form") {
      const built = buildBody(chosen.elements, draft.answers);
      if ("refusal" in built) {
        return refused(
          built.refusal === "required" ? texts.ISSUE_ANSWER_REQUIRED : ISSUE_ANSWERS_MISMATCH,
        );
      }
      content = built.body;
    } else if (answered(draft.answers)) {
      return refused(ISSUE_ANSWERS_MISMATCH);
    }
    const existing = await existingLabels(place, run, chosen.labels);
    if ("failed" in existing) return existing;
    labels = existing.ok;
    assignees = chosen.assignees;
  }
  const body = content.trimEnd();
  const input = `${body === "" ? "" : `${body}\n\n`}${draft.footer}\n`;
  // `--title` and its value are two arguments: a value that begins with `-` is still the title; so is each label and assignee.
  const result = await ghIn(
    run,
    [
      "issue",
      "create",
      "--repo",
      targetOf(place),
      "--title",
      draft.title,
      ...labels.flatMap((label) => ["--label", label]),
      ...assignees.flatMap((assignee) => ["--assignee", assignee]),
      "--body-file",
      "-",
    ],
    input,
  );
  if (result === TIMED_OUT) return { unconfirmed: true };
  // gh never started: nothing was sent, unlike a timeout, after which the issue may exist.
  if ("failed" in result) return refused(texts.ISSUE_NOT_STARTED);
  if (result.kind === "failed") {
    return refused(fill(texts.ISSUE_FAILED, { code: exit(result.code), line: result.line }));
  }
  if (result.kind !== "ok") {
    const other = failure(result, run);
    return other.failed === "too-large" ? { unconfirmed: true } : other;
  }
  const last = result.stdout.trimEnd().split("\n").at(-1)?.trim() ?? "";
  const number = ISSUE_URL.exec(last)?.[1];
  return number === undefined
    ? { unconfirmed: true }
    : { ok: { place, kind: "issue", number: Number(number), url: last } };
}
