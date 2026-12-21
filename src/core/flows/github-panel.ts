/**
 * `ChatInbound.panelGithub` and `panelIssue`: the GitHub panel of a channel's folder and a new issue
 * from it. gh and git run only in a repository the agent trusts (`strictVerdictBy`): the one holding
 * the channel's folder, with gh in that folder and never above it, or, for a folder in no
 * repository, one in a direct subfolder of it. gh always runs for the repository `origin` names.
 * Nothing of an issue's text or of what gh printed is logged.
 */
import { lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Repository } from "../../agent/seam.ts";
import type {
  CreatedIssue,
  GithubCommit,
  GithubCommitDetail,
  GithubIssue,
  GithubItemDetail,
  GithubPanel,
  GithubPull,
  IssueAnswers,
  IssueTemplates,
  PanelAbout,
} from "../../chat/seam.ts";
import { monotonicClock } from "../../clock.ts";
import type { Logger } from "../../log.ts";
import { strip } from "../../text.ts";
import { errorCode, errorName } from "../../values.ts";
import { GIT_CHAINS, repositoryFolders, usable } from "../files/listing.ts";
import { TIMED_OUT, within } from "../files/waiting.ts";
import { compareFolders } from "../folders.ts";
import { GH_MAX_OUTPUT, type GhResult, runGh } from "../github/gh.ts";
import { buildBody } from "../github/issue-body.ts";
import { type Folder, offered, readFolder, TEMPLATE_QUERY } from "../github/issue-templates.ts";
import { ABSENT } from "../paths.ts";
import { strictVerdictBy } from "../sessions/directory.ts";
import { Semaphore } from "../sessions/tasks.ts";
import * as texts from "../texts.ts";
import { fill, type Named, named } from "../texts.ts";
import { type GitRead, readGit, runGit } from "../turn-end.ts";
import { commitDetail, HEAD_BYTES, LIST_BYTES, PATCH_BYTES, type Read } from "./commit-detail.ts";
import { placeOf, remoteOf, repositoryName } from "./files-panel.ts";
import { ITEM_FILTER, itemDetail } from "./github-item.ts";
import { type FlowDeps, logger } from "./talk.ts";

/** The most pull requests and the most closed issues one gh run asks for, and the most commits the panel shows. */
const LIST_LIMIT = 50;
const COMMIT_LIMIT = 30;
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
/** The time each run has, gh's and git's. */
const RUN_SECONDS = 20;
const LOG_BYTES = 1024 * 1024;
/** How many subfolders that hold a `.git` are candidates for the panel of a folder in no repository, by name. */
const SUBFOLDER_LIMIT = 20;
/** What GitHub takes as an issue's title. */
const TITLE_LIMIT = 256;
/** The longest name of the owner that goes into an issue's last line. */
const NAME_LIMIT = 100;
const MIB = 1024 * 1024;
const PULL_FIELDS =
  "number,title,author,updatedAt,isDraft,headRefName,baseRefName,reviewDecision,statusCheckRollup,url";
// Fields of the commit's line: sha, author name, author date, subject, apart by the unit separator.
const LOG_FORMAT = "--format=%H%x1f%an%x1f%aI%x1f%s";
export const FAILED = new Set([
  "FAILURE",
  "ERROR",
  "TIMED_OUT",
  "CANCELLED",
  "STARTUP_FAILURE",
  "ACTION_REQUIRED",
]);
export const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
// The address `gh issue create` prints last: the host, owner, name and the issue's number.
const ISSUE_URL = /^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/issues\/(\d+)$/;
const CONTROL = /\p{Cc}/u;

type Refusal = { readonly refusal: string };
/** One run: its rows, the sentence of its failure (the others still answer), or a refusal of the whole panel. */
type Listed<T> = { readonly rows: readonly T[] } | { readonly error: string } | Refusal;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const exit = (code: number | null): string => (code === null ? "unknown" : String(code));

/**
 * The newest run of each check, as `gh pr checks` keeps them (cli/cli `pkg/cmd/pr/checks/aggregate.go`,
 * `eliminateDuplicates`, trunk 9171e63e, 2026-12-03): a status context by its `context`, a check run
 * by its name and workflow; the latest `startedAt` wins, a run with none is the oldest, and of equal
 * starts the first in the list stays. The rollup carries no event, which gh's key also holds.
 */
export function newestRuns(rollup: readonly unknown[]): Record<string, unknown>[] {
  const started = (check: Record<string, unknown>) => Date.parse(text(check.startedAt)) || 0;
  const seen = new Set<string>();
  const kept: Record<string, unknown>[] = [];
  for (const check of rollup.map(object).sort((a, b) => started(b) - started(a))) {
    const context = text(check.context);
    const key =
      context === "" ? `run:${text(check.name)}/${text(check.workflowName)}` : `status:${context}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(check);
  }
  return kept;
}

/** A check's state in GitHub's words: a status context has a `state`; a check run is done when it has a `conclusion`. */
export function rawState(check: Record<string, unknown>): string {
  if (check.__typename === "StatusContext") return text(check.state);
  return text(check.status) === "COMPLETED" ? text(check.conclusion) : "PENDING";
}

/**
 * The state of a pull request's checks as a short state, from gh's `statusCheckRollup`: `none`,
 * `passed`, `failing <n>`, or `pending <done>/<total>` over the newest run of each check (a failure
 * wins over the pending ones, so a pending count has no failed run in it).
 */
export function checksOf(rollup: unknown): string {
  if (!Array.isArray(rollup) || rollup.length === 0) return "none";
  let failing = 0;
  let pending = 0;
  const runs = newestRuns(rollup);
  for (const check of runs) {
    const state = rawState(check);
    if (FAILED.has(state)) failing += 1;
    else if (!PASSED.has(state)) pending += 1;
  }
  if (failing > 0) return `failing ${failing}`;
  return pending > 0 ? `pending ${runs.length - pending}/${runs.length}` : "passed";
}

const pullOf = (entry: unknown): GithubPull => {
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
    checks: checksOf(pull.statusCheckRollup),
    url: text(pull.url),
  };
};

/**
 * An entry of GitHub's REST list of issues ("List repository issues", docs.github.com/en/rest/issues/issues,
 * read 2026-12-05); null for a pull request, which the list holds too (it carries a `pull_request`
 * key), and for an entry with no number.
 */
const issueOf = (entry: unknown): GithubIssue | null => {
  const issue = object(entry);
  const number = Number(issue.number) || 0;
  if (number <= 0 || "pull_request" in issue) return null;
  const labels = Array.isArray(issue.labels) ? issue.labels : [];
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

/** What a gh run that did not answer means: a refusal of the whole panel, or a sentence for one list. */
function failure(result: GhResult | typeof TIMED_OUT): Refusal | { readonly error: string } {
  if (result === TIMED_OUT) {
    return { error: fill(texts.GITHUB_RUN_TIMED_OUT, { seconds: RUN_SECONDS }) };
  }
  switch (result.kind) {
    case "missing":
      return { refusal: texts.GITHUB_NO_GH };
    case "no-remote":
      return { refusal: texts.GITHUB_NO_REMOTE };
    case "signed-out":
      return {
        refusal: fill(texts.GITHUB_SIGNED_OUT, { code: exit(result.code), line: result.line }),
      };
    case "too-large":
      return { error: fill(texts.GITHUB_RUN_TOO_LARGE, { size: GH_MAX_OUTPUT / MIB }) };
    case "failed":
      return {
        error: fill(texts.GITHUB_RUN_FAILED, { code: exit(result.code), line: result.line }),
      };
    case "ok":
      return { error: texts.GITHUB_RUN_UNREADABLE };
  }
}

/** gh in `folder` with the time limit the clock gives; a failure to run it at all is an error line. */
async function ghIn(
  deps: FlowDeps,
  folder: string,
  args: readonly string[],
  input?: string,
): Promise<GhResult | typeof TIMED_OUT | { readonly error: string }> {
  try {
    return await within(deps.clock ?? monotonicClock, RUN_SECONDS, (signal) =>
      runGh(args, { cwd: folder, signal, ...(input === undefined ? {} : { input }) }),
    );
  } catch (error) {
    logger.warning(`gh could not be run: ${errorName(error)}`);
    return { error: fill(texts.GITHUB_RUN_FAILED, { code: "unknown", line: "" }) };
  }
}

async function listed<T>(
  deps: FlowDeps,
  folder: string,
  args: readonly string[],
  read: (entry: unknown) => T,
): Promise<Listed<T>> {
  const result = await ghIn(deps, folder, args);
  if (result === TIMED_OUT) return failure(result);
  if ("error" in result) return result;
  if (result.kind !== "ok") return failure(result);
  try {
    const rows: unknown = JSON.parse(result.stdout);
    if (Array.isArray(rows)) return { rows: rows.map(read) };
  } catch {} // the text of gh's output is never logged: its length and shape are not the point
  return { error: texts.GITHUB_RUN_UNREADABLE };
}

/** The branch the repository publishes, from `origin`'s own HEAD and else a local `main` or `master`. */
async function defaultBranch(
  repository: Repository,
  signal: AbortSignal,
): Promise<{ name: string; ref: string } | null> {
  const head = strip(
    (await runGit(repository, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], signal)) ??
      "",
  );
  const remote = /^refs\/remotes\/origin\/(.+)$/.exec(head);
  if (remote?.[1] !== undefined) return { name: remote[1], ref: head };
  for (const name of ["main", "master"]) {
    const ref = `refs/heads/${name}`;
    if ((await runGit(repository, ["rev-parse", "--verify", "--quiet", ref], signal)) !== null) {
      return { name, ref };
    }
  }
  return null;
}

/**
 * The default branch and its commits, read locally through `runGit` in one `RUN_SECONDS` between
 * them (the log has what the branch read left), so that a log that takes too long leaves the
 * branch and `name`, the repository's, in the answer.
 */
async function readLocal(deps: FlowDeps, repository: Repository, name: string | null) {
  const clock = deps.clock ?? monotonicClock;
  const failed = (branch: string | null) => ({
    repository: name,
    branch,
    commits: { error: texts.GITHUB_COMMITS_FAILED } as Listed<GithubCommit>,
  });
  try {
    const started = clock.time();
    const branch = await within(clock, RUN_SECONDS, (signal) => defaultBranch(repository, signal));
    if (branch === TIMED_OUT) return failed(null);
    if (branch === null) {
      return {
        repository: name,
        branch: null,
        commits: { error: texts.GITHUB_NO_BRANCH } as Listed<GithubCommit>,
      };
    }
    // `ref` begins with `refs/`, so it is never taken for an option; `--` ends the revisions.
    const log = await within(clock, RUN_SECONDS - (clock.time() - started), (signal) =>
      runGit(
        repository,
        ["log", "--no-show-signature", "-n", String(COMMIT_LIMIT), LOG_FORMAT, branch.ref, "--"],
        signal,
        LOG_BYTES,
      ),
    );
    if (log === TIMED_OUT || log === null) return failed(branch.name);
    // A log cut at the cap ends inside a commit's line: that line is dropped, never listed cut. A cut
    // before the first newline leaves no whole line: that is an error, not an empty history.
    const capped = Buffer.byteLength(log) > LOG_BYTES;
    const whole = capped ? log.slice(0, log.lastIndexOf("\n") + 1) : log;
    if (capped && whole === "") return failed(branch.name);
    const commits: GithubCommit[] = [];
    for (const line of whole.split("\n")) {
      const [sha, author, date, subject, ...extra] = line.split("\u001f");
      if (
        sha !== undefined &&
        /^[0-9a-f]{40,64}$/.test(sha) &&
        subject !== undefined &&
        extra.length === 0
      ) {
        commits.push({ sha, author: author ?? "", date: date ?? "", subject });
      }
    }
    return {
      repository: name,
      branch: branch.name,
      commits: { rows: commits } as Listed<GithubCommit>,
    };
  } catch (error) {
    logger.warning(`could not read the commits: ${errorName(error)}`);
    return failed(null);
  }
}

// What gh's `--repo` takes of a name, once the host is github.com: an owner of letters, digits,
// hyphens and underscores (Enterprise Managed Users logins carry one, `mona_octocorp`), a repository
// of those and dots. Neither begins with a hyphen (the owner with a letter or digit) and the
// repository is no dot path, so no part can be read as an option or climb a path.
const GITHUB_HOST = "github.com";
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const NAME = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

/**
 * The `github.com/owner/name` gh is told with `--repo` for `origin`'s URL, or null when the URL
 * names no such repository: a host other than github.com (gh would take it as another host and
 * answer with a GraphQL error; GitHub Enterprise hosts are refused too), a deeper path (another
 * host's groups), a character outside the sets above, or a credential (`repositoryName`'s own check
 * on the parts).
 */
export function targetOf(url: string): string | null {
  const remote = remoteOf(url);
  const name = repositoryName(url);
  if (remote === null || name === null || remote.parts.length !== 2) return null;
  const host = remote.host.toLowerCase();
  const [owner = "", repository = ""] = remote.parts;
  const fine =
    host === GITHUB_HOST && OWNER.test(owner) && NAME.test(repository) && !/^\.+$/.test(repository);
  return fine ? `${host}/${owner}/${repository}` : null;
}

/** A refusal as the sentences hold it: a text that names the agent is still to be filled (`named`). */
type Reason = { readonly refusal: string | Named };
type Origin = { repository: Repository; target: string; name: string | null };

/**
 * The trusted repository that holds `folder` and the GitHub repository its `origin` names, or why
 * not. A repository the agent has not trusted is never run in (design 4, Trust); gh is told the
 * repository of `origin`, the one the header and the commits name, never the one it would pick by
 * itself (a fork's `upstream`). The panel and the channel's state (`hasGithubRemote`) both read it
 * here, so that the tab shows exactly when the panel would list.
 */
async function originOf(
  deps: Pick<FlowDeps, "agent" | "clock">,
  folder: string,
  log: Logger,
): Promise<Origin | Reason> {
  if (!deps.agent.capabilities.folderTrust || deps.agent.trustedRepository === undefined) {
    return { refusal: texts.GITHUB_NO_TRUST_RECORD };
  }
  let verdict: Awaited<ReturnType<ReturnType<typeof strictVerdictBy>>>;
  try {
    verdict = await strictVerdictBy(deps.agent)(folder);
  } catch (error) {
    log.warning(`could not tell whether the folder is trusted: ${errorName(error)}`);
    return { refusal: texts.GITHUB_TRUST_UNREAD };
  }
  if (verdict !== null && "untrusted" in verdict) {
    return { refusal: texts.GITHUB_UNTRUSTED };
  }
  const repository = verdict === null ? null : usable(verdict.trusted);
  if (repository === null) return { refusal: texts.GITHUB_NO_REMOTE };
  let url: string | null | typeof TIMED_OUT;
  try {
    url = await within(deps.clock ?? monotonicClock, RUN_SECONDS, (signal) =>
      // `remote get-url` applies `url.<base>.insteadOf`, as git does when it connects.
      runGit(repository, ["remote", "get-url", "origin"], signal),
    );
  } catch (error) {
    log.warning(`could not read the origin: ${errorName(error)}`);
    return { refusal: texts.GITHUB_ORIGIN_UNREAD };
  }
  if (url === TIMED_OUT) {
    log.warning("could not read the origin: timed out");
    return { refusal: texts.GITHUB_ORIGIN_UNREAD };
  }
  const target = url === null ? null : targetOf(url);
  if (url === null || target === null) return { refusal: texts.GITHUB_NO_REMOTE };
  return { repository, target, name: repositoryName(url) };
}

/**
 * Whether `folder` or a folder above it holds a `.git` entry: it is then in a repository, trusted or
 * not, and none of its subfolders is read. A lookup that fails for another reason than "not there"
 * says it is, so that nothing below a folder that could not be read is offered.
 */
async function inRepository(folder: string): Promise<boolean> {
  try {
    for (let at = await realpath(folder); ; at = dirname(at)) {
      try {
        await lstat(join(at, ".git"));
        return true;
      } catch (error) {
        if (!ABSENT.has(errorCode(error) ?? "")) return true;
      }
      if (dirname(at) === at) return false;
    }
  } catch {
    return true;
  }
}

/** The names of the direct subfolders of `folder` that may be repositories of the panel; none when `folder` is in a repository. */
async function candidates(folder: string): Promise<string[]> {
  if (await inRepository(folder)) return [];
  return (await repositoryFolders(folder, 1))
    .map((path) => basename(path))
    .toSorted(compareFolders)
    .slice(0, SUBFOLDER_LIMIT);
}

/** `candidates` in `RUN_SECONDS`: a child of the folder can block the read of it for ever. */
async function walked(
  deps: Pick<FlowDeps, "clock">,
  folder: string,
  log: Logger,
): Promise<readonly string[] | Reason> {
  const names = await within(deps.clock ?? monotonicClock, RUN_SECONDS, () => candidates(folder));
  if (names !== TIMED_OUT) return names;
  log.warning("could not read the folder's subfolders: timed out");
  return { refusal: texts.GITHUB_FOLDER_UNREAD };
}

/** Whether the entry at `path`, a symlink not followed, is the directory `root` on disk. */
async function isRoot(path: string, root: string): Promise<boolean> {
  try {
    const [entry, found] = await Promise.all([
      lstat(path, { bigint: true }),
      stat(root, { bigint: true }),
    ]);
    return entry.dev === found.dev && entry.ino === found.ino;
  } catch {
    return false;
  }
}

/**
 * `originOf` for the subfolder `name` of `folder`, one of `candidates`, refused too when the
 * repository it found is not that subfolder itself: an entry swapped for a symlink since the walk
 * leads to another trusted repository.
 */
async function subfolderOrigin(
  deps: Pick<FlowDeps, "agent" | "clock">,
  folder: string,
  name: string,
  log: Logger,
): Promise<Origin | Reason> {
  const path = join(folder, name);
  const origin = await originOf(deps, path, log);
  if ("refusal" in origin) return origin;
  return (await isRoot(path, origin.repository.root))
    ? origin
    : { refusal: texts.GITHUB_REPOSITORY_GONE };
}

type Subfolder = { readonly subfolder: string; readonly origin: Origin };

/**
 * The repositories of the GitHub panel among `names`, the candidates of `folder`: those that are a
 * trusted repository whose `origin` names a GitHub repository, in `names`' order, `GIT_CHAINS` asked
 * at once. When none is, why not: the refusal of the first that says more than "no GitHub remote".
 * With `first` it answers as soon as one is found. A name still waiting for its turn by then, or
 * when `signal` is aborted, is not asked.
 */
async function subfolderRepositories(
  deps: Pick<FlowDeps, "agent" | "clock">,
  folder: string,
  names: readonly string[],
  log: Logger,
  { first = false, signal }: { first?: boolean; signal?: AbortSignal } = {},
): Promise<readonly [Subfolder, ...Subfolder[]] | Reason> {
  const gate = new Semaphore(GIT_CHAINS);
  const origins: (Origin | Reason)[] = [];
  let enough = false;
  await new Promise<void>((resolve, reject) => {
    const asked = names.map((name, at) =>
      gate.run(async () => {
        if (enough || signal?.aborted) return;
        const origin = await subfolderOrigin(deps, folder, name, log);
        origins[at] = origin;
        if (first && !("refusal" in origin)) {
          enough = true;
          resolve();
        }
      }),
    );
    Promise.all(asked).then(() => resolve(), reject);
  });
  const found: Subfolder[] = [];
  const reasons: Reason[] = [];
  names.forEach((subfolder, at) => {
    const origin = origins[at];
    if (origin === undefined) return;
    if ("refusal" in origin) reasons.push(origin);
    else found.push({ subfolder, origin });
  });
  const [head, ...rest] = found;
  if (head !== undefined) return [head, ...rest];
  return (
    reasons.find(({ refusal }) => refusal !== texts.GITHUB_NO_REMOTE) ?? {
      refusal: texts.GITHUB_NO_REMOTE,
    }
  );
}

/**
 * Whether `folder` is in a repository the agent trusts whose `origin` names a GitHub repository, or
 * is in no repository and has such a one in a direct subfolder, as the panel asks it, true at the
 * first one found; false for any refusal, for subfolders that gave none in `RUN_SECONDS` and for an
 * error, which it logs by its class alone, through the caller's `log`. It never runs gh, and it
 * never throws.
 */
export async function hasGithubRemote(
  deps: Pick<FlowDeps, "agent" | "clock">,
  folder: string,
  log: Logger,
): Promise<boolean> {
  try {
    if (!("refusal" in (await originOf(deps, folder, log)))) return true;
    // One limit for the walk and every subfolder: the channel's state waits for this answer.
    const found = await within(deps.clock ?? monotonicClock, RUN_SECONDS, async (signal) => {
      const names = await candidates(folder);
      if (names.length === 0) return false;
      const options = { first: true, signal };
      return !("refusal" in (await subfolderRepositories(deps, folder, names, log, options)));
    });
    if (found !== TIMED_OUT) return found;
    log.warning("could not tell whether the folder has a GitHub remote: timed out");
    return false;
  } catch (error) {
    log.warning(`could not tell whether the folder has a GitHub remote: ${errorName(error)}`);
    return false;
  }
}

/** The folder gh runs in and the repository a request is about, or the sentence that says why not. */
type Located = ({ folder: string } & Origin) | Refusal;

const said = (deps: FlowDeps, { refusal }: Reason): Refusal => ({
  refusal: typeof refusal === "string" ? refusal : named(refusal, deps.names),
});

/** The repository holding the channel's own folder `folder`, with gh in that folder. */
async function ownRepository(deps: FlowDeps, folder: string): Promise<Located> {
  const origin = await originOf(deps, folder, logger);
  return "refusal" in origin ? said(deps, origin) : { folder, ...origin };
}

/**
 * What a request for one commit, item or issue is about. In a folder whose repositories are in its
 * subfolders, `about.repository` names one of the walk's candidates and that one alone is looked at;
 * anywhere else it names nothing and is refused. No path is built from the request's string.
 */
async function located(deps: FlowDeps, about: PanelAbout): Promise<Located> {
  // The channel alone: a thread's own folder is no part of the GitHub panel.
  const place = await placeOf(deps, { channel: about.channel }, false);
  if ("refusal" in place) return place;
  const names = await walked(deps, place.folder, logger);
  if ("refusal" in names) return said(deps, names);
  if (about.repository === undefined) {
    if (names.length === 0) return ownRepository(deps, place.folder);
    // Naming one would help only where one counts; otherwise the answer is why none does.
    const found = await subfolderRepositories(deps, place.folder, names, logger, { first: true });
    return "refusal" in found ? said(deps, found) : { refusal: texts.GITHUB_NO_REPOSITORY_NAMED };
  }
  const name = names.find((candidate) => candidate === about.repository);
  if (name === undefined) return { refusal: texts.GITHUB_REPOSITORY_GONE };
  const origin = await subfolderOrigin(deps, place.folder, name, logger);
  // gh runs in the root that was checked against the entry, whatever the entry is by now.
  return "refusal" in origin ? said(deps, origin) : { folder: origin.repository.root, ...origin };
}

/**
 * What the lists are of: `located` for the channel's own repository, whatever `about.repository`
 * says (a pick kept from before a rebind), and in a folder whose repositories are in its subfolders
 * the one named, or the first when none of them has that name. `subfolders` is what the answer says
 * of the latter.
 */
async function locatedLists(
  deps: FlowDeps,
  about: PanelAbout,
): Promise<
  ({ folder: string; subfolders?: { selected: string; repositories: string[] } } & Origin) | Refusal
> {
  const place = await placeOf(deps, { channel: about.channel }, false);
  if ("refusal" in place) return place;
  const names = await walked(deps, place.folder, logger);
  if ("refusal" in names) return said(deps, names);
  if (names.length === 0) return ownRepository(deps, place.folder);
  const found = await subfolderRepositories(deps, place.folder, names, logger);
  if ("refusal" in found) return said(deps, found);
  const chosen = found.find(({ subfolder }) => subfolder === about.repository) ?? found[0];
  return {
    folder: chosen.origin.repository.root,
    ...chosen.origin,
    subfolders: {
      selected: chosen.subfolder,
      repositories: found.map(({ subfolder }) => subfolder),
    },
  };
}

/** The host, owner and name of `target`, which `targetOf` made `github.com/<owner>/<name>`. */
const partsOf = (target: string): { host: string; owner: string; name: string } => {
  const [host = "", owner = "", name = ""] = target.split("/");
  return { host, owner, name };
};

/**
 * The newest open issues, `OPEN_LIMIT` at most: three REST pages at once, each under its own time
 * limit, joined in order, an issue once (one opened or closed between two reads can shift a page's
 * boundary: an issue that crosses it between two reads is missed, a case the design accepts). Open
 * pull requests share GitHub's pages, so fewer than `OPEN_LIMIT` come back while more issues are
 * open. `--hostname` is the target's own: `gh api` otherwise follows `GH_HOST`, which `runGh`
 * leaves alone. A page that failed leaves the issues of the others, beside the first one's sentence.
 */
async function openIssues(
  deps: FlowDeps,
  folder: string,
  target: string,
): Promise<{ readonly rows: readonly GithubIssue[]; readonly error?: string } | Refusal> {
  const { host, owner, name } = partsOf(target);
  const pages = await Promise.all(
    Array.from({ length: PAGES }, (_, at) =>
      listed(
        deps,
        folder,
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
  for (const page of pages) if ("refusal" in page) return page;
  const failed = pages.find((page) => "error" in page);
  const rows = new Map<number, GithubIssue>();
  for (const page of pages) {
    for (const row of "rows" in page ? page.rows : []) {
      if (row !== null && !rows.has(row.number)) rows.set(row.number, row);
    }
  }
  return {
    rows: [...rows.values()].slice(0, OPEN_LIMIT),
    ...(failed && "error" in failed ? { error: failed.error } : {}),
  };
}

/**
 * The closed issues, `LIST_LIMIT` at most, the last closed first. A search, for `is:issue`: the REST
 * list of closed issues holds the closed pull requests too, which would take half of a page. The
 * search has no order by closing, so it gives the ones updated last, which are then sorted here.
 */
async function closedIssues(
  deps: FlowDeps,
  folder: string,
  target: string,
): Promise<Listed<GithubIssue>> {
  const { host, owner, name } = partsOf(target);
  const query = `q=repo:${owner}/${name}+is:issue+is:closed&sort=updated&order=desc&per_page=${LIST_LIMIT}`;
  const run = await listed(
    deps,
    folder,
    ["api", `search/issues?${query}`, "--hostname", host, "--jq", `.items | map(${ISSUE_ROW})`],
    issueOf,
  );
  if (!("rows" in run)) return run;
  const rows = run.rows.filter((row) => row !== null);
  return {
    rows: rows.sort((a, b) => (Date.parse(b.closedAt) || 0) - (Date.parse(a.closedAt) || 0)),
  };
}

/** How many issues are open, from GitHub's own count; null when the run or its answer fails (the list still shows). */
async function openCount(deps: FlowDeps, folder: string, target: string): Promise<number | null> {
  const { host, owner, name } = partsOf(target);
  // `-f` keeps each value a raw string: `-F` would turn a name such as `2048` into a number.
  const result = await ghIn(deps, folder, [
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
  if (result === TIMED_OUT || "error" in result || result.kind !== "ok") return null;
  try {
    const total = object(
      object(object(object(JSON.parse(result.stdout)).data).repository).issues,
    ).totalCount;
    return typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? total : null;
  } catch {
    return null;
  }
}

/** `ChatInbound.panelGithub`: the open pull requests, the open and the closed issues and the latest commits of the channel's repository, or of one in a subfolder of its folder. */
export function panelGithub(deps: FlowDeps) {
  return async (about: PanelAbout): Promise<GithubPanel | Refusal> => {
    const found = await locatedLists(deps, about);
    if ("refusal" in found) return found;
    const { folder, repository, target, name } = found;
    const [prs, issues, closed, count, local] = await Promise.all([
      listed(
        deps,
        folder,
        [
          "pr",
          "list",
          "--repo",
          target,
          "--state",
          "open",
          "--limit",
          String(LIST_LIMIT),
          "--json",
          PULL_FIELDS,
        ],
        pullOf,
      ),
      openIssues(deps, folder, target),
      closedIssues(deps, folder, target),
      openCount(deps, folder, target),
      readLocal(deps, repository, name),
    ]);
    // The same cause stops the gh runs: its refusal is the panel's. The count and the search are no
    // part of it: the count only leaves its number out, and the search's refusal is its list's error.
    for (const run of [prs, issues]) if ("refusal" in run) return run;
    const errors: { source: "prs" | "issues" | "closed" | "commits"; message: string }[] = [];
    for (const [source, run] of [
      ["prs", prs],
      ["issues", issues],
      ["closed", closed],
      ["commits", local.commits],
    ] as const) {
      if ("error" in run && run.error !== undefined) errors.push({ source, message: run.error });
      else if ("refusal" in run) errors.push({ source, message: run.refusal });
    }
    return {
      repository: local.repository,
      defaultBranch: local.branch,
      readAt: Math.floor(deps.now() * 1000),
      prs: "rows" in prs ? prs.rows : [],
      issues: "rows" in issues ? issues.rows : [],
      // A count beside a list that failed, or lacks a page, would say how many there are where they are not all shown.
      ...(count !== null &&
        "rows" in issues &&
        issues.error === undefined && { openIssues: count }),
      // Present when the search answered, empty or not: an app reads its absence with no error as a bot that reads none.
      ...("rows" in closed && { closedIssues: closed.rows }),
      commits: "rows" in local.commits ? local.commits.rows : [],
      errors,
      ...found.subfolders,
    };
  };
}

// A full hash, as `readLocal` accepts one from the log.
const COMMIT_HASH = /^[0-9a-f]{40,64}$/;
// The runs of a commit, as the design of 2026-12-04 gives them (section 3); the revision and `--` follow.
const COMMIT_VERIFY = ["rev-parse", "--verify", "--quiet"];
const COMMIT_HEAD = [
  "show",
  "-s",
  "--no-show-signature",
  "--encoding=UTF-8",
  "--format=%H%x00%P%x00%an%x00%aI%x00%cn%x00%cI%x00%B",
];
const COMMIT_FILES = [
  "-z",
  "--root",
  "-M",
  "--format=",
  "--diff-merges=first-parent",
  "--submodule=short",
  "--no-show-signature",
];
const COMMIT_RAW = ["show", "--raw", ...COMMIT_FILES];
const COMMIT_NUMSTAT = ["show", "--numstat", ...COMMIT_FILES];
const COMMIT_PATCH = [
  "show",
  "--patch",
  "--root",
  "-M",
  "--format=",
  "--diff-merges=first-parent",
  "--submodule=short",
  "--no-color",
  "--no-textconv",
  "--no-ext-diff",
  "--no-show-signature",
  "--unified=3",
];

/** git's exit code for a usage error, such as an option it does not know (an older git refusing `--no-lazy-fetch`). */
const GIT_USAGE_ERROR = 129;

/** A run that finished or was cut at its cap, as `commitDetail` reads it; null for one that failed. */
const finished = (read: GitRead | null): Read | null =>
  read !== null && (read.code === 0 || read.capped) ? read : null;

/**
 * `ChatInbound.panelCommit`: one commit of the channel's repository read with git alone (never a
 * remote: `--no-lazy-fetch` keeps a partial clone from fetching a blob). Five runs at once, in one
 * `RUN_SECONDS`: whether the commit exists, its head, the raw and the numstat file lists (apart, each
 * with its own cap) and the patch. Every revision ends with `--`, so a file of the work tree named
 * like it is never taken for it, and the hash, which cannot begin with `-`, is no option.
 */
export function panelCommit(deps: FlowDeps) {
  return async (about: PanelAbout, sha: string): Promise<GithubCommitDetail | Refusal> => {
    if (!COMMIT_HASH.test(sha)) return { refusal: texts.COMMIT_NOT_A_COMMIT };
    const found = await located(deps, about);
    if ("refusal" in found) return found;
    const { repository } = found;
    const revision = `${sha}^{commit}`;
    const run = (args: readonly string[], signal: AbortSignal, cap?: number) =>
      readGit(repository, ["--no-lazy-fetch", ...args, revision, "--"], signal, cap);
    // The class of what went wrong, never a word of the commit (invariant 3).
    let why: string;
    try {
      const reads = await within(deps.clock ?? monotonicClock, RUN_SECONDS, (signal) =>
        Promise.all([
          run(COMMIT_VERIFY, signal),
          run(COMMIT_HEAD, signal, HEAD_BYTES),
          run(COMMIT_RAW, signal, LIST_BYTES),
          run(COMMIT_NUMSTAT, signal, LIST_BYTES),
          run(COMMIT_PATCH, signal, PATCH_BYTES),
        ]),
      );
      if (reads === TIMED_OUT) {
        why = "timed out";
      } else {
        const [verify, head, raw, numstat, patch] = reads;
        // An absent hash, a blob's, a tag's (verify names the commit it points at) and a git that did
        // not start all end here; a git that refused its arguments (older than 2.45) does not.
        if (verify?.code === GIT_USAGE_ERROR) {
          why = "git refused its arguments";
        } else if (verify === null || verify.code !== 0 || verify.text.trim() !== sha) {
          return { refusal: texts.COMMIT_NOT_FOUND };
        } else {
          const read = {
            head: finished(head),
            raw: finished(raw),
            numstat: finished(numstat),
            patch: finished(patch),
          };
          const detail = commitDetail(sha, read);
          if (detail !== null) return detail;
          const failed = Object.entries(read).find(([, one]) => one === null);
          why = failed === undefined ? "unpairable" : `${failed[0]} failed`;
        }
      }
    } catch (error) {
      why = errorName(error);
    }
    logger.warning(`could not read a commit: ${why}`);
    return { refusal: texts.COMMIT_UNREAD };
  };
}

const ITEM_FIELDS = {
  issue:
    "number,title,state,stateReason,author,assignees,labels,milestone,createdAt,updatedAt,closedAt,closedByPullRequestsReferences,body,comments,url",
  pull: "number,title,state,isDraft,author,assignees,labels,milestone,headRefName,baseRefName,createdAt,updatedAt,mergedAt,closedAt,additions,deletions,changedFiles,reviewDecision,statusCheckRollup,closingIssuesReferences,body,comments,reviews,files,url",
} as const;

/** `ITEM_FIELDS` with no comments and no reviews. */
const bare = (item: "issue" | "pull"): string =>
  ITEM_FIELDS[item]
    .split(",")
    .filter((field) => field !== "comments" && field !== "reviews")
    .join(",");

/** What a gh run that gave no output means, as the sentence the card shows. */
function sentenceOf(
  result: GhResult | typeof TIMED_OUT | { readonly error: string },
): string | null {
  if (result !== TIMED_OUT && !("error" in result) && result.kind === "ok") return null;
  if (result !== TIMED_OUT && "error" in result) return result.error;
  const why = failure(result);
  return "refusal" in why ? why.refusal : why.error;
}

/** The planning status of the issue `owner/name#number`, from a REST GET; "" when it has none or the run fails. */
async function statusOf(deps: FlowDeps, folder: string, target: string, number: number) {
  const { host, owner, name } = partsOf(target);
  const result = await ghIn(deps, folder, [
    "api",
    `repos/${owner}/${name}/issues/${number}`,
    "--hostname",
    host,
  ]);
  if (result === TIMED_OUT || "error" in result || result.kind !== "ok") return "";
  try {
    return text(object(object(JSON.parse(result.stdout)).status).name);
  } catch {
    return "";
  }
}

/**
 * `ChatInbound.panelGithubItem`: one issue or pull request of the channel's repository, `gh issue
 * view` or `gh pr view` for `origin`'s repository, each run under its own `RUN_SECONDS`. An issue's
 * planning status comes from a REST GET beside it (`gh issue view --json` has no such field, gh 2.92.0),
 * whose failure leaves `status` out. An item too large to print even through `ITEM_FILTER` is read
 * again with no comments and reviews, and says so. `gh issue view` answers a pull request's number
 * too: that is refused, the answer's kind being the request's. Nothing of the card's text is logged.
 */
export function panelGithubItem(deps: FlowDeps) {
  return async (
    about: PanelAbout,
    item: "issue" | "pull",
    number: number,
  ): Promise<GithubItemDetail | Refusal> => {
    if ((item !== "issue" && item !== "pull") || !Number.isSafeInteger(number) || number <= 0) {
      return { refusal: texts.GITHUB_ITEM_NOT_AN_ITEM };
    }
    const found = await located(deps, about);
    if ("refusal" in found) return found;
    const { folder, target } = found;
    const read = (...fields: string[]) =>
      ghIn(deps, folder, [
        item === "issue" ? "issue" : "pr",
        "view",
        String(number),
        "--repo",
        target,
        "--json",
        ...fields,
      ]);
    const [whole, status] = await Promise.all([
      read(ITEM_FIELDS[item], "--jq", ITEM_FILTER),
      item === "issue" ? statusOf(deps, folder, target, number) : "",
    ]);
    const tooLarge = whole !== TIMED_OUT && !("error" in whole) && whole.kind === "too-large";
    const view = tooLarge ? await read(bare(item)) : whole;
    const sentence = sentenceOf(view);
    if (sentence !== null) return { refusal: sentence };
    let parsed: unknown;
    try {
      parsed = JSON.parse((view as { stdout: string }).stdout);
    } catch {} // the text of gh's output is never logged
    const detail = itemDetail(
      item,
      number,
      parsed,
      status,
      checksOf(object(parsed).statusCheckRollup),
    );
    if (detail === null) return { refusal: texts.GITHUB_RUN_UNREADABLE };
    // `gh issue view` finds a pull request by its number: the card of the other kind is not this one.
    if (item === "issue" && /\/pull\/\d+$/.test(detail.url)) {
      return { refusal: texts.GITHUB_ITEM_OTHER_KIND };
    }
    return tooLarge ? { ...detail, commentsLeftOut: true } : detail;
  };
}

/** The last line of an issue made from Pardner: the owner's name on one line, or none. */
function openedBy(by: string | undefined): string {
  const name = Array.from((by ?? "").replace(/[\p{Cc}\s]+/gu, " ").trim())
    .slice(0, NAME_LIMIT)
    .join("")
    .trim();
  return name === "" ? "Opened from Pardner" : `Opened from Pardner by ${name}`;
}

/** The most labels a repository's list asks gh for (`gh label list --limit`). */
const LABEL_LIMIT = 1000;

/**
 * The templates of the repository `found` names, from the default branch, in one gh run; or the sentence of
 * why gh did not answer. Nothing of the files is logged.
 */
async function templatesOf(
  deps: FlowDeps,
  found: { readonly folder: string; readonly target: string },
): Promise<Folder | Refusal> {
  // `target` is `github.com/<owner>/<name>`, already checked by `OWNER` and `NAME`; `-f` keeps a raw string.
  const [, owner = "", name = ""] = found.target.split("/");
  const result = await ghIn(deps, found.folder, [
    "api",
    "graphql",
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    "-f",
    `query=${TEMPLATE_QUERY}`,
  ]);
  if (result === TIMED_OUT || (!("error" in result) && result.kind !== "ok")) {
    const why = failure(result);
    return "refusal" in why ? why : { refusal: why.error };
  }
  if ("error" in result) return { refusal: result.error };
  return readFolder(result.stdout) ?? { refusal: texts.GITHUB_RUN_UNREADABLE };
}

/**
 * `ChatInbound.panelIssueTemplates`: the repository's issue templates, its blank issue and its
 * contact links for the New issue window, from one gh run in the folder `located` gives.
 */
export function panelIssueTemplates(deps: FlowDeps) {
  return async (about: PanelAbout): Promise<IssueTemplates | Refusal> => {
    const found = await located(deps, about);
    if ("refusal" in found) return found;
    const folder = await templatesOf(deps, found);
    return "refusal" in folder ? folder : offered(folder, found.name);
  };
}

/** `wanted`, the labels a template names, as the repository spells those it has (GitHub compares them in any case); or a refusal when the list cannot be read. */
async function existingLabels(
  deps: FlowDeps,
  found: { readonly folder: string; readonly target: string },
  wanted: readonly string[],
): Promise<string[] | Refusal> {
  if (wanted.length === 0) return [];
  const listed = await ghIn(deps, found.folder, [
    "label",
    "list",
    "--repo",
    found.target,
    "--limit",
    String(LABEL_LIMIT),
    "--json",
    "name",
  ]);
  const unread = { refusal: texts.ISSUE_LABELS_FAILED };
  if (listed === TIMED_OUT || "error" in listed || listed.kind !== "ok") return unread;
  let rows: unknown;
  try {
    rows = JSON.parse(listed.stdout);
  } catch {} // the text of gh's output is never logged
  if (!Array.isArray(rows)) return unread;
  const spelled = new Map(
    rows.map((row) => text(object(row).name)).map((name) => [name.toLowerCase(), name]),
  );
  return [...new Set(wanted.flatMap((label) => spelled.get(label.toLowerCase()) ?? []))];
}

/** Whether `answers` holds any answer: an app that sends none for a Markdown template may send `{}`. */
const answered = (answers: IssueAnswers | undefined): boolean =>
  answers !== undefined && Object.keys(answers).length > 0;

/**
 * `ChatInbound.panelIssue`: `gh issue create` in the folder `located` gives, for `origin`'s repository; the
 * title one argument, the body on stdin. From a template (read again, refused when its `oid` is not
 * the one the owner chose) the body of a form is built from the answers, and the template's labels
 * the repository has and its assignees are applied.
 */
export function panelIssue(deps: FlowDeps) {
  return async (
    about: PanelAbout,
    issue: {
      readonly title: string;
      readonly body: string;
      readonly by?: string;
      readonly template?: { readonly file: string; readonly oid: string };
      readonly answers?: IssueAnswers;
    },
  ): Promise<CreatedIssue | Refusal> => {
    const title = issue.title.trim();
    if (title === "" || Array.from(title).length > TITLE_LIMIT || CONTROL.test(title)) {
      return { refusal: fill(texts.ISSUE_BAD_TITLE, { limit: TITLE_LIMIT }) };
    }
    const { template } = issue;
    if (template === undefined && answered(issue.answers)) {
      return { refusal: texts.ISSUE_ANSWERS_MISMATCH };
    }
    const found = await located(deps, about);
    if ("refusal" in found) return found;
    let content = issue.body;
    let labels: string[] = [];
    let assignees: readonly string[] = [];
    if (template !== undefined) {
      const read = await templatesOf(deps, found);
      if ("refusal" in read) return read;
      const chosen = read.templates.find((candidate) => candidate.wire.file === template.file);
      if (chosen === undefined || chosen.wire.oid !== template.oid) {
        return { refusal: texts.ISSUE_TEMPLATE_CHANGED };
      }
      if (chosen.wire.locked !== undefined) return { refusal: texts.ISSUE_TEMPLATE_UNREADABLE };
      if (chosen.wire.kind === "form") {
        const built = buildBody(chosen.elements, issue.answers);
        if ("refusal" in built) {
          return {
            refusal:
              built.refusal === "required"
                ? texts.ISSUE_ANSWER_REQUIRED
                : texts.ISSUE_ANSWERS_MISMATCH,
          };
        }
        content = built.body;
      } else if (answered(issue.answers)) {
        return { refusal: texts.ISSUE_ANSWERS_MISMATCH };
      }
      const existing = await existingLabels(deps, found, chosen.labels);
      if ("refusal" in existing) return existing;
      labels = existing;
      assignees = chosen.assignees;
    }
    const body = content.trimEnd();
    const input = `${body === "" ? "" : `${body}\n\n`}${openedBy(issue.by)}\n`;
    // `--title` and its value are two arguments: a value that begins with `-` is still the title; so is each label and assignee.
    const result = await ghIn(
      deps,
      found.folder,
      [
        "issue",
        "create",
        "--repo",
        found.target,
        "--title",
        title,
        ...labels.flatMap((label) => ["--label", label]),
        ...assignees.flatMap((assignee) => ["--assignee", assignee]),
        "--body-file",
        "-",
      ],
      input,
    );
    if (result === TIMED_OUT) return { refusal: texts.ISSUE_UNCONFIRMED };
    // gh never started: nothing was sent, unlike a timeout, after which the issue may exist.
    if ("error" in result) return { refusal: texts.ISSUE_NOT_STARTED };
    if (result.kind === "failed") {
      return { refusal: fill(texts.ISSUE_FAILED, { code: exit(result.code), line: result.line }) };
    }
    if (result.kind !== "ok") {
      const other = failure(result);
      return "refusal" in other ? other : { refusal: texts.ISSUE_UNCONFIRMED };
    }
    const last = result.stdout.trimEnd().split("\n").at(-1)?.trim() ?? "";
    const number = ISSUE_URL.exec(last)?.[1];
    return number === undefined
      ? { refusal: texts.ISSUE_UNCONFIRMED }
      : { number: Number(number), url: last };
  };
}
