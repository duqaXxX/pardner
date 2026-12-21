/**
 * What gh printed for one issue or pull request, as the card reads it (design of 2026-12-05,
 * sections 4 and 5): the fields, the references to the other kind of item, and the comments, each
 * body cut at `BODY_BYTES` and all of them at `COMMENTS_BYTES`, the newest kept. The caps count raw
 * UTF-8 bytes. `ITEM_FILTER` has gh leave out before it prints what the card could not hold. The
 * names are gh's `--json` fields (gh 2.92.0) and, for a reference, the node of cli/cli
 * `api/query_builder.go`.
 */
import type {
  GithubCheck,
  GithubComment,
  GithubIssueDetail,
  GithubItemDetail,
  GithubPullDetail,
  GithubReference,
} from "../../chat/seam.ts";
import { FAILED, newestRuns, PASSED, rawState } from "./github-panel.ts";

/** The most bytes of an issue's body and of each comment's, and of all the comments an answer holds. */
export const BODY_BYTES = 64 * 1024;
export const COMMENTS_BYTES = 256 * 1024;
/** The most checks of a pull request's list; the summary counts all. */
const CHECKS_LISTED = 100;

/**
 * The jq filter gh applies to an item's view before it prints it, so that the output fits gh's cap
 * however long the thread is. Each comment's and review's body is cut one code point past
 * `BODY_BYTES`, so that `capped` still says it was cut. Of each of the two lists, newest first, an
 * entry past twice `COMMENTS_BYTES` cannot fit the card: it is marked `left` and keeps of its body
 * only whether it has text, which is what counting it takes.
 */
export const ITEM_FILTER = String.raw`def mark: if test("\\S") then "-" else "" end;
def bounded: map(select(.state != "PENDING")) | sort_by(.createdAt // .submittedAt) | reverse | [foreach .[] as $one (0;
  . + (if $one.isMinimized == true then 0 else [($one.body // "" | .[0:${BODY_BYTES + 1}] | utf8bytelength), ${BODY_BYTES}] | min end);
  if . <= ${2 * COMMENTS_BYTES}
  then $one | {author: {login: .author.login}, createdAt, submittedAt, isMinimized, url, state, body: (.body // "" | if $one.isMinimized == true then mark else .[0:${BODY_BYTES + 1}] end)}
  else $one | {createdAt, submittedAt, state, body: (.body // "" | mark), left: true} end)] | reverse;
.comments |= ((. // []) | bounded) | if has("reviews") then .reviews |= ((. // []) | bounded) else . end`;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
/** A date as ISO text; gh prints the zero time of Go for one that is not set. */
const dateOf = (value: unknown): string => {
  const date = text(value);
  return date.startsWith("0001-01-01") ? "" : date;
};

/** `value` up to `BODY_BYTES` of UTF-8, cut at a character's start. */
function capped(value: string): { text: string; cut: boolean } {
  const bytes = Buffer.from(value);
  if (bytes.length <= BODY_BYTES) return { text: value, cut: false };
  let end = BODY_BYTES;
  // A continuation byte (10xxxxxx) belongs to the character that began before it.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString(), cut: true };
}

/** A comment of the thread; `left` when `ITEM_FILTER` marked it, so that the card's comments are all newer than it. */
type Held = GithubComment & { readonly left?: true };

/** One comment, or a review (its `state` set); a minimized one keeps its author and date and no body. */
function commentOf(entry: unknown, review: boolean): Held {
  const raw = object(entry);
  const minimized = raw.isMinimized === true;
  const body = minimized ? { text: "", cut: false } : capped(text(raw.body));
  return {
    author: text(object(raw.author).login),
    body: body.text,
    createdAt: dateOf(review ? raw.submittedAt : raw.createdAt),
    minimized,
    cut: body.cut,
    url: review ? "" : text(raw.url),
    ...(review ? { state: text(raw.state) } : {}),
    ...(raw.left === true ? { left: true } : {}),
  };
}

/** The newest of `all`, oldest first, whose bodies fit `COMMENTS_BYTES`, and how many older ones were left out. */
function newest(all: readonly Held[]): { comments: GithubComment[]; earlier: number } {
  let used = 0;
  let from = all.length;
  while (from > 0 && all[from - 1]?.left !== true) {
    const next = used + Buffer.byteLength(all[from - 1]?.body ?? "");
    if (next > COMMENTS_BYTES) break;
    used = next;
    from -= 1;
  }
  return { comments: all.slice(from), earlier: from };
}

/** The references of a connection: those with a number, each with the `owner/name` of its repository ("" when gh names none). */
function referencesOf(entries: unknown): GithubReference[] {
  const found: GithubReference[] = [];
  for (const entry of list(entries)) {
    const raw = object(entry);
    const number = count(raw.number);
    if (number === 0) continue;
    const repository = object(raw.repository);
    const owner = text(object(repository.owner).login);
    const name = text(repository.name);
    found.push({
      number,
      repository: owner === "" || name === "" ? "" : `${owner}/${name}`,
      url: text(raw.url),
    });
  }
  return found;
}

/** An address only when it is an `https` one with a host, as the app opens it. */
const httpsUrl = (value: unknown): string => {
  const url = URL.canParse(text(value)) ? new URL(text(value)) : null;
  return url !== null && url.protocol === "https:" && url.host !== "" ? text(value) : "";
};

const checkStateOf = (raw: string): GithubCheck["state"] => {
  if (FAILED.has(raw)) return "fail";
  if (!PASSED.has(raw)) return "pending";
  return raw === "SKIPPED" ? "skipped" : raw === "NEUTRAL" ? "neutral" : "pass";
};
const CHECK_ORDER: Record<GithubCheck["state"], number> = {
  fail: 0,
  pending: 1,
  pass: 2,
  skipped: 2,
  neutral: 2,
};

/**
 * A pull request's checks from gh's `statusCheckRollup`: the newest run of each, failing first, then
 * pending, then the rest, each group by name, at most `CHECKS_LISTED`. Absent when there are none.
 */
function checkListOf(rollup: unknown): readonly GithubCheck[] | undefined {
  if (!Array.isArray(rollup)) return undefined;
  const checks = newestRuns(rollup).map((run): GithubCheck => {
    const status = run.__typename === "StatusContext";
    return {
      name: text(status ? run.context : run.name),
      workflow: status ? "" : text(run.workflowName),
      state: checkStateOf(rawState(run)),
      startedAt: dateOf(run.startedAt),
      completedAt: dateOf(run.completedAt),
      url: httpsUrl(status ? run.targetUrl : run.detailsUrl),
    };
  });
  checks.sort(
    (a, b) =>
      CHECK_ORDER[a.state] - CHECK_ORDER[b.state] ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return checks.length === 0 ? undefined : checks.slice(0, CHECKS_LISTED);
}

/**
 * The item `number` of kind `item` from `view`, gh's JSON, or null when it is not that item. A pull
 * request's comments and its submitted reviews are one list by time; a pending review has no
 * `submittedAt` and is a draft no one else sees, and a `COMMENTED` review with no text is dropped. `status` is the issue's planning status ("" for
 * none); `checks` is the pull request's, reduced by the caller; its `checkList` comes from the same
 * `statusCheckRollup` (design of 2026-12-05, section 3).
 */
export function itemDetail(
  item: "issue" | "pull",
  number: number,
  view: unknown,
  status: string,
  checks: string,
): GithubItemDetail | null {
  const raw = object(view);
  if (raw.number !== number) return null;
  const body = capped(text(raw.body));
  const reviews =
    item === "pull"
      ? list(raw.reviews).filter((entry) => {
          const review = object(entry);
          // A `COMMENTED` review with no text is the batch GitHub makes of inline comments (gh gives no line comments).
          const batch = review.state === "COMMENTED" && text(review.body).trim() === "";
          return review.state !== "PENDING" && dateOf(review.submittedAt) !== "" && !batch;
        })
      : [];
  const thread = [
    ...list(raw.comments).map((entry) => commentOf(entry, false)),
    ...reviews.map((entry) => commentOf(entry, true)),
  ].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const base = {
    number,
    title: text(raw.title),
    state: text(raw.state),
    author: text(object(raw.author).login),
    assignees: list(raw.assignees)
      .map((entry) => text(object(entry).login))
      .filter((login) => login !== ""),
    labels: list(raw.labels).map((label) => ({
      name: text(object(label).name),
      color: text(object(label).color),
    })),
    milestone: text(object(raw.milestone).title),
    createdAt: dateOf(raw.createdAt),
    updatedAt: dateOf(raw.updatedAt),
    closedAt: dateOf(raw.closedAt),
    url: text(raw.url),
    body: body.text,
    bodyCut: body.cut,
    ...newest(thread),
  };
  if (item === "issue") {
    const issue: GithubIssueDetail = {
      ...base,
      item,
      stateReason: text(raw.stateReason),
      ...(status === "" ? {} : { status }),
      closedBy: referencesOf(raw.closedByPullRequestsReferences),
    };
    return issue;
  }
  const checkList = checkListOf(raw.statusCheckRollup);
  const pull: GithubPullDetail = {
    ...base,
    item,
    isDraft: raw.isDraft === true,
    headRefName: text(raw.headRefName),
    baseRefName: text(raw.baseRefName),
    mergedAt: dateOf(raw.mergedAt),
    additions: count(raw.additions),
    deletions: count(raw.deletions),
    changedFiles: count(raw.changedFiles),
    reviewDecision: text(raw.reviewDecision),
    checks,
    ...(checkList === undefined ? {} : { checkList }),
    closes: referencesOf(raw.closingIssuesReferences),
    files: list(raw.files).flatMap((entry) => {
      const file = object(entry);
      const path = text(file.path);
      return path === ""
        ? []
        : [{ path, added: count(file.additions), removed: count(file.deletions) }];
    }),
  };
  return pull;
}
