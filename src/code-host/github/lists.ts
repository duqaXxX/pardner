/**
 * The lists of a repository: its open pull requests (`gh pr list`), its open and closed issues and
 * GitHub's count of the open ones (`gh api`). Nothing of what gh printed is logged.
 */
import {
  type ChangeRow,
  type HostLists,
  type HostRun,
  type IssueRow,
  type OpenIssues,
  type Outcome,
  type Place,
  stopsEveryRequest,
} from "../seam.ts";
import { countChecks } from "./checks.ts";
import { list, object, text } from "./read.ts";
import { answerOf, ghIn, listed } from "./run.ts";
import { partsOf, targetOf } from "./target.ts";

/** The most pull requests and the most closed issues one gh run asks for. */
const LIST_LIMIT = 50;
/** The open issues the panel lists: REST pages of `PAGE_SIZE`, `PAGES` of them at once, the newest `OPEN_LIMIT` of what they hold. */
const PAGE_SIZE = 100;
const PAGES = 3;
const OPEN_LIMIT = 250;
/** The most code points of an issue's body a row of the lists holds: the card draws it until the item's own read. */
const ROW_BODY = 16_000;
/**
 * What `issueOf` reads of one entry, as the jq filter gh applies before it prints: a list then fits
 * `GH_MAX_OUTPUT` whatever the bodies hold. A pull request is its mark alone. `status` is in public
 * preview, so any shape but an object is none, as `issueOf` takes it.
 */
const ISSUE_ROW = `if has("pull_request") then {pull_request: true} else {number, title, state, labels: [.labels[]? | if type == "object" then {name, color} else . end], user: {login: .user.login}, comments, created_at, updated_at, closed_at, body: ((.body // "") | .[0:${ROW_BODY}]), body_cut: ((.body // "" | length) > ${ROW_BODY}), html_url, status: (.status | if type == "object" then {name} else null end)} end`;
const OPEN_COUNT_QUERY =
  "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issues(states:OPEN){totalCount}}}";
const PULL_FIELDS =
  "number,title,author,updatedAt,isDraft,headRefName,baseRefName,reviewDecision,statusCheckRollup,url";

const pullOf = (entry: unknown): ChangeRow => {
  const pull = object(entry);
  return {
    number: Number(pull.number) || 0,
    title: text(pull.title),
    author: text(object(pull.author).login),
    updatedAt: text(pull.updatedAt),
    isDraft: pull.isDraft === true,
    headRefName: text(pull.headRefName),
    baseRefName: text(pull.baseRefName),
    reviewDecision: text(pull.reviewDecision),
    checks: countChecks(pull.statusCheckRollup),
    url: text(pull.url),
  };
};

/**
 * An entry of GitHub's REST list of issues ("List repository issues", docs.github.com/en/rest/issues/issues,
 * read 2026-12-05); null for a pull request, which the list holds too (it carries a `pull_request`
 * key), and for an entry with no number.
 */
const issueOf = (entry: unknown): IssueRow | null => {
  const issue = object(entry);
  const number = Number(issue.number) || 0;
  if (number <= 0 || "pull_request" in issue) return null;
  const labels = list(issue.labels);
  // Planning status is in public preview: any shape but a named object is no status.
  const status = text(object(issue.status).name);
  return {
    number,
    title: text(issue.title),
    state: text(issue.state).toUpperCase(),
    labels: labels.map((label) =>
      typeof label === "string"
        ? { name: label, color: "" }
        : { name: text(object(label).name), color: text(object(label).color) },
    ),
    author: text(object(issue.user).login),
    comments: Number.isSafeInteger(issue.comments) ? Number(issue.comments) : 0,
    createdAt: text(issue.created_at),
    updatedAt: text(issue.updated_at),
    closedAt: text(issue.closed_at),
    body: text(issue.body),
    ...(issue.body_cut === true ? { bodyCut: true } : {}),
    url: text(issue.html_url),
    ...(status === "" ? {} : { status }),
  };
};

/**
 * The newest open issues, `OPEN_LIMIT` at most: three REST pages at once, each under its own time
 * limit, joined in order, an issue once (one opened or closed between two reads can shift a page's
 * boundary: an issue that crosses it between two reads is missed, a case the design accepts). Open
 * pull requests share GitHub's pages, so fewer than `OPEN_LIMIT` come back while more issues are
 * open. `--hostname` is the target's own: `gh api` otherwise follows `GH_HOST`, which `runGh`
 * leaves alone. A page that failed leaves the issues of the others, beside the first one's sentence.
 */
async function openIssues(run: HostRun, place: Place): Promise<Outcome<OpenIssues>> {
  const { host, owner, name } = partsOf(place);
  const pages = await Promise.all(
    Array.from({ length: PAGES }, (_, at) =>
      listed(
        run,
        [
          "api",
          `repos/${owner}/${name}/issues?state=open&per_page=${PAGE_SIZE}&page=${at + 1}`,
          "--hostname",
          host,
          "--jq",
          `map(${ISSUE_ROW})`,
        ],
        issueOf,
      ),
    ),
  );
  let failed: string | undefined;
  const rows = new Map<number, IssueRow>();
  for (const page of pages) {
    if ("failed" in page) {
      if (stopsEveryRequest(page.failed)) return page;
      failed ??= page.sentence;
      continue;
    }
    for (const row of page.ok) {
      if (row !== null && !rows.has(row.number)) rows.set(row.number, row);
    }
  }
  return {
    ok: {
      rows: [...rows.values()].slice(0, OPEN_LIMIT),
      ...(failed === undefined ? {} : { failed }),
    },
  };
}

/**
 * The closed issues, `LIST_LIMIT` at most, the last closed first. A search, for `is:issue`: the REST
 * list of closed issues holds the closed pull requests too, which would take half of a page. The
 * search has no order by closing, so it gives the ones updated last, which are then sorted here.
 */
async function closedIssues(run: HostRun, place: Place): Promise<Outcome<readonly IssueRow[]>> {
  const { host, owner, name } = partsOf(place);
  const query = `q=repo:${owner}/${name}+is:issue+is:closed&sort=updated&order=desc&per_page=${LIST_LIMIT}`;
  const found = await listed(
    run,
    ["api", `search/issues?${query}`, "--hostname", host, "--jq", `.items | map(${ISSUE_ROW})`],
    issueOf,
  );
  if ("failed" in found) return found;
  const rows = found.ok.filter((row) => row !== null);
  return {
    ok: rows.sort((a, b) => (Date.parse(b.closedAt) || 0) - (Date.parse(a.closedAt) || 0)),
  };
}

/** How many issues are open, from GitHub's own count; null when the run or its answer fails (the list still shows). */
async function openCount(run: HostRun, place: Place): Promise<number | null> {
  const { host, owner, name } = partsOf(place);
  // `-f` keeps each value a raw string: `-F` would turn a name such as `2048` into a number.
  const result = await ghIn(run, [
    "api",
    "graphql",
    "--hostname",
    host,
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    "-f",
    `query=${OPEN_COUNT_QUERY}`,
  ]);
  const answer = answerOf(result, run);
  if ("failed" in answer) return null;
  try {
    const total = object(
      object(object(object(JSON.parse(answer.ok)).data).repository).issues,
    ).totalCount;
    return typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? total : null;
  } catch {
    return null;
  }
}

/** `CodeHost.lists`: every gh run at once. */
export async function lists(place: Place, run: HostRun): Promise<HostLists> {
  const [changes, open, closed, total] = await Promise.all([
    listed(
      run,
      [
        "pr",
        "list",
        "--repo",
        targetOf(place),
        "--state",
        "open",
        "--limit",
        String(LIST_LIMIT),
        "--json",
        PULL_FIELDS,
      ],
      pullOf,
    ),
    openIssues(run, place),
    closedIssues(run, place),
    openCount(run, place),
  ]);
  const issues = "failed" in open || total === null ? open : { ok: { ...open.ok, total } };
  return { changes, issues, closed };
}
