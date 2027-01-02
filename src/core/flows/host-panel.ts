/**
 * `ChatInbound.panelGithub`, `panelIssue` and the rest of the channel's repository panel: the lists,
 * an item, the issue templates, a new issue and a commit. The change requests and issues are asked
 * of the code host module that recognises the repository's `origin` (`code-host/seam.ts`) and
 * translated here to the chat seam's types; the commits are git's, and are all there is of a
 * repository no module recognises or with no `origin`. git and the host's program run only in a
 * repository the agent trusts (`strictVerdictBy`): the one holding the channel's folder, with the
 * program in that folder and never above it, or, for a folder in no repository, one in a direct
 * subfolder of it. Nothing of an issue's text is logged.
 */
import { lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Repository } from "../../agent/seam.ts";
import type {
  CreatedIssue,
  GithubCommit,
  GithubCommitDetail,
  GithubItemDetail,
  GithubPanel,
  IssueAnswers,
  IssueTemplates,
  PanelAbout,
} from "../../chat/seam.ts";
import { type Clock, monotonicClock } from "../../clock.ts";
import {
  answered,
  type CodeHost,
  eitherOf,
  type HostOrigin,
  type HostRun,
  hostNames,
  originOn,
  stopsEveryRequest,
  toldWords,
} from "../../code-host/seam.ts";
import type { Logger } from "../../log.ts";
import { unhostedName } from "../../remote-url.ts";
import { strip } from "../../text.ts";
import { checksWords, errorCode, errorName, isPositiveInteger } from "../../values.ts";
import { TIMED_OUT, within } from "../../waiting.ts";
import { GIT_CHAINS, repositoryFolders, usable } from "../files/listing.ts";
import { compareFolders } from "../folders.ts";
import { ABSENT } from "../paths.ts";
import { strictVerdictBy } from "../sessions/directory.ts";
import { Semaphore } from "../sessions/tasks.ts";
import * as texts from "../texts.ts";
import { fill, type Named, named } from "../texts.ts";
import { type GitRead, RUN_SECONDS, readGit, runGit } from "../turn-end.ts";
import { originUrl } from "../work/git.ts";
import { COMMIT_HASH } from "../work/register.ts";
import { commitDetail, HEAD_BYTES, LIST_BYTES, PATCH_BYTES, type Read } from "./commit-detail.ts";
import { placeOf } from "./files-panel.ts";
import { type FlowDeps, logger } from "./talk.ts";

/** The most commits the panel shows. */
const COMMIT_LIMIT = 30;
const LOG_BYTES = 1024 * 1024;
/** How many subfolders that hold a `.git` are candidates for the panel of a folder in no repository, by name. */
const SUBFOLDER_LIMIT = 20;
/** The longest name of the owner that goes into an issue's last line. */
const NAME_LIMIT = 100;
// Fields of the commit's line: sha, author name, author date, subject, apart by the unit separator.
const LOG_FORMAT = "--format=%H%x1f%an%x1f%aI%x1f%s";
const CONTROL = /\p{Cc}/u;

type Refusal = { readonly refusal: string };
/** The commits of the default branch, or the sentence of why they could not be read. */
type Commits = { readonly rows: readonly GithubCommit[] } | { readonly error: string };

/** What is left of one `RUN_SECONDS`, from now, for the steps that share it. */
function allowance(clock: Clock): () => number {
  const started = clock.time();
  return () => RUN_SECONDS - (clock.time() - started);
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
    commits: { error: texts.PANEL_COMMITS_FAILED } as Commits,
  });
  try {
    const left = allowance(clock);
    const branch = await within(clock, left(), (signal) => defaultBranch(repository, signal));
    if (branch === TIMED_OUT) return failed(null);
    if (branch === null) {
      return {
        repository: name,
        branch: null,
        commits: { error: texts.PANEL_NO_BRANCH } as Commits,
      };
    }
    // `ref` begins with `refs/`, so it is never taken for an option; `--` ends the revisions.
    const log = await within(clock, left(), (signal) =>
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
        COMMIT_HASH.test(sha) &&
        subject !== undefined &&
        extra.length === 0
      ) {
        commits.push({ sha, author: author ?? "", date: date ?? "", subject });
      }
    }
    return {
      repository: name,
      branch: branch.name,
      commits: { rows: commits } as Commits,
    };
  } catch (error) {
    logger.warning(`could not read the commits: ${errorName(error)}`);
    return failed(null);
  }
}

/** A refusal as the sentences hold it: a text that names the agent or a host is filled by `said`. */
type Reason = { readonly refusal: string | Named };
/** A trusted repository and what its `origin` is: with no host, git alone is read. */
type Origin = { repository: Repository } & HostOrigin;
/** One a code host serves. */
type Hosted = Extract<Origin, { host: CodeHost }>;
/** What a request takes of a folder's origin: any repository, or one a code host serves. */
type Take<T extends Origin> = (origin: Origin | Reason) => T | Reason;
const anyRepository: Take<Origin> = (origin) => origin;
const onHost: Take<Hosted> = (origin) =>
  "refusal" in origin || origin.host !== null ? origin : { refusal: texts.PANEL_NO_REMOTE };

/** What a sentence of the panel that is of no one host takes of them all. */
const hostWords = (hosts: readonly CodeHost[]) => ({
  host: hostNames(hosts),
  program: eitherOf(hosts.map(({ words }) => words.program)),
  change: eitherOf(hosts.map(({ words }) => words.change)),
});

/**
 * The trusted repository that holds `folder` and what its `origin` names, or why none is read. A
 * repository the agent has not trusted is never run in
 * (design 4, Trust); the host's program is told the repository of `origin`, the one the header and
 * the commits name, never one it would pick by itself (a fork's `upstream`). The panel and the
 * channel's state (`repositoryKinds`) both read it here, so that the view shows exactly when the
 * panel would list. No host is asked over the network. `left` is the repository's time, which the
 * root check of a subfolder shares.
 */
async function originOf(
  deps: Pick<FlowDeps, "agent" | "clock" | "hosts">,
  folder: string,
  log: Logger,
  left: () => number = allowance(deps.clock ?? monotonicClock),
): Promise<Origin | Reason> {
  if (!deps.agent.capabilities.folderTrust || deps.agent.trustedRepository === undefined) {
    return { refusal: texts.PANEL_NO_TRUST_RECORD };
  }
  const clock = deps.clock ?? monotonicClock;
  let verdict: Awaited<ReturnType<ReturnType<typeof strictVerdictBy>>> | typeof TIMED_OUT;
  try {
    // A lookup cannot be cut short: one that never ends is left behind, with its refusal given.
    verdict = await within(clock, left(), () => strictVerdictBy(deps.agent)(folder));
  } catch (error) {
    log.warning(`could not tell whether the folder is trusted: ${errorName(error)}`);
    return { refusal: texts.PANEL_TRUST_UNREAD };
  }
  if (verdict === TIMED_OUT) {
    log.warning("could not tell whether the folder is trusted: timed out");
    return { refusal: texts.PANEL_TRUST_UNREAD };
  }
  if (verdict !== null && "untrusted" in verdict) {
    return { refusal: texts.PANEL_UNTRUSTED };
  }
  const repository = verdict === null ? null : usable(verdict.trusted);
  if (repository === null) return { refusal: texts.PANEL_NOT_A_REPOSITORY };
  let url: string | null | typeof TIMED_OUT;
  try {
    url = await within(clock, left(), (signal) =>
      originUrl((args) => runGit(repository, args, signal)),
    );
  } catch (error) {
    log.warning(`could not read the origin: ${errorName(error)}`);
    return { refusal: texts.PANEL_ORIGIN_UNREAD };
  }
  if (url === TIMED_OUT) {
    log.warning("could not read the origin: timed out");
    return { refusal: texts.PANEL_ORIGIN_UNREAD };
  }
  return { repository, ...originOn(deps.hosts, url) };
}

/**
 * Whether `folder` or a folder above it holds a `.git` entry: it is then in a repository, trusted or
 * not, and none of its subfolders is read. A lookup that fails for another reason than "not there"
 * says it is, so that nothing below a folder that could not be read is offered, and tells `failed`.
 */
async function inRepository(folder: string, failed?: () => void): Promise<boolean> {
  try {
    for (let at = await realpath(folder); ; at = dirname(at)) {
      try {
        await lstat(join(at, ".git"));
        return true;
      } catch (error) {
        if (!ABSENT.has(errorCode(error) ?? "")) {
          failed?.();
          return true;
        }
      }
      if (dirname(at) === at) return false;
    }
  } catch (error) {
    if (!ABSENT.has(errorCode(error) ?? "")) failed?.();
    return true;
  }
}

/** The names of the direct subfolders of `folder` that may be repositories of the panel; none when `folder` is in a repository. */
async function candidates(folder: string, failed?: () => void): Promise<string[]> {
  if (await inRepository(folder, failed)) return [];
  return (await repositoryFolders(folder, 1, failed))
    .map((path) => basename(path))
    .toSorted(compareFolders)
    .slice(0, SUBFOLDER_LIMIT);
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
  deps: Pick<FlowDeps, "agent" | "clock" | "hosts">,
  folder: string,
  name: string,
  log: Logger,
): Promise<Origin | Reason> {
  const path = join(folder, name);
  const clock = deps.clock ?? monotonicClock;
  const left = allowance(clock);
  const origin = await originOf(deps, path, log, left);
  if ("refusal" in origin) return origin;
  const root = await within(clock, left(), () => isRoot(path, origin.repository.root));
  if (root === TIMED_OUT) {
    log.warning("could not check a subfolder's repository: timed out");
    return { refusal: texts.PANEL_ROOT_UNREAD };
  }
  return root ? origin : { refusal: texts.PANEL_REPOSITORY_GONE };
}

/** Whether the refusal is of a read that failed, which says nothing of the repository. */
const unreadBy = ({ refusal }: Reason): boolean =>
  refusal === texts.PANEL_TRUST_UNREAD ||
  refusal === texts.PANEL_ORIGIN_UNREAD ||
  refusal === texts.PANEL_ROOT_UNREAD;

type Subfolder<T extends Origin> = { readonly subfolder: string; readonly origin: T };

/**
 * The repositories of the panel among `names`, the candidates of `folder`: those that are a
 * trusted repository `take` takes, in `names`' order, `GIT_CHAINS` asked at once. When none is, why
 * not: the refusal of the first that says more than "no remote" or "no repository", else "no remote"
 * where one has none. `enough` is told of each one as it is
 * found, and once it answers true so does the walk. A name still waiting for its turn by then, or
 * when `signal` is aborted, is not asked. `failed` is told of each name that could not be read.
 */
async function subfolderRepositories<T extends Origin>(
  deps: Pick<FlowDeps, "agent" | "clock" | "hosts">,
  folder: string,
  names: readonly string[],
  log: Logger,
  take: Take<T>,
  {
    enough = () => false,
    signal,
    failed,
  }: { enough?: (found: T) => boolean; signal?: AbortSignal; failed?: () => void } = {},
): Promise<readonly [Subfolder<T>, ...Subfolder<T>[]] | Reason> {
  const gate = new Semaphore(GIT_CHAINS);
  const origins: (T | Reason)[] = [];
  let done = false;
  await new Promise<void>((resolve, reject) => {
    const asked = names.map((name, at) =>
      gate.run(async () => {
        if (done || signal?.aborted) return;
        const origin = take(await subfolderOrigin(deps, folder, name, log));
        origins[at] = origin;
        if ("refusal" in origin) {
          if (unreadBy(origin)) failed?.();
        } else if (enough(origin)) {
          done = true;
          resolve();
        }
      }),
    );
    Promise.all(asked).then(() => resolve(), reject);
  });
  const found: Subfolder<T>[] = [];
  const reasons: Reason[] = [];
  names.forEach((subfolder, at) => {
    const origin = origins[at];
    if (origin === undefined) return;
    if ("refusal" in origin) reasons.push(origin);
    else found.push({ subfolder, origin });
  });
  const [head, ...rest] = found;
  if (head !== undefined) return [head, ...rest];
  const says = (text: string | Named) => reasons.find(({ refusal }) => refusal === text);
  return (
    reasons.find(
      ({ refusal }) =>
        refusal !== texts.PANEL_NO_REMOTE && refusal !== texts.PANEL_NOT_A_REPOSITORY,
    ) ??
    says(texts.PANEL_NO_REMOTE) ?? { refusal: texts.PANEL_NOT_A_REPOSITORY }
  );
}

/** A repository the panel of a folder serves; `subfolder` names one that is not the folder's own. */
export type PanelRepository = Origin & { readonly subfolder?: string };

/** What `panelRepositories` found; `unread` when a read failed or took too long, so that one may be missing. */
export interface PanelFound {
  readonly repositories: readonly PanelRepository[];
  readonly unread: boolean;
}

/**
 * The repositories the panel serves in `folder`: the one the agent trusts that holds it, else, for
 * a folder in no repository, those of its direct subfolders, `enough` ending the walk as
 * `subfolderRepositories` says. None for any refusal, for subfolders not all read in `RUN_SECONDS`
 * and for an error, which it logs by its class alone, through the caller's `log`. It never runs a
 * host's program, and it never throws.
 */
export async function panelRepositories(
  deps: Pick<FlowDeps, "agent" | "clock" | "hosts">,
  folder: string,
  log: Logger,
  enough: (found: Origin) => boolean = () => false,
): Promise<PanelFound> {
  let unread = false;
  const failed = () => {
    unread = true;
  };
  try {
    const own = await originOf(deps, folder, log);
    if (!("refusal" in own)) {
      enough(own);
      return { repositories: [own], unread };
    }
    if (unreadBy(own)) failed();
    // One limit for the walk and every subfolder: the channel's state waits for this answer.
    const found = await within(deps.clock ?? monotonicClock, RUN_SECONDS, async (signal) => {
      const names = await candidates(folder, failed);
      if (names.length === 0) return [];
      const options = { enough, signal, failed };
      const below = await subfolderRepositories(deps, folder, names, log, anyRepository, options);
      return "refusal" in below
        ? []
        : below.map(({ subfolder, origin }) => ({ ...origin, subfolder }));
    });
    if (found !== TIMED_OUT) return { repositories: found, unread };
    log.warning("could not tell which repositories the folder has: timed out");
  } catch (error) {
    log.warning(`could not tell which repositories the folder has: ${errorName(error)}`);
  }
  return { repositories: [], unread: true };
}

/**
 * What the channel's state says of the repositories the panel serves in `folder` (code host design
 * 4.4): whether a code host serves one (`hosted`), and whether one has none (`unhosted`). The walk
 * of the subfolders ends once both are found; what it had found stands when it takes too long.
 */
export async function repositoryKinds(
  deps: Pick<FlowDeps, "agent" | "clock" | "hosts">,
  folder: string,
  log: Logger,
): Promise<{ readonly hosted: boolean; readonly unhosted: boolean }> {
  const kinds = { hosted: false, unhosted: false };
  await panelRepositories(deps, folder, log, ({ host }) => {
    kinds[host === null ? "unhosted" : "hosted"] = true;
    return kinds.hosted && kinds.unhosted;
  });
  return { ...kinds };
}

/** The folder the host's program runs in and the repository a request is about, or the sentence that says why not. */
type Located<T extends Origin> = ({ folder: string } & T) | Refusal;

const said = (deps: FlowDeps, { refusal }: Reason): Refusal => ({
  refusal: fill(
    typeof refusal === "string" ? refusal : named(refusal, deps.names),
    hostWords(deps.hosts),
  ),
});

/** The repository holding the channel's own folder `folder`, with the program run in that folder. */
async function ownRepository<T extends Origin>(
  deps: FlowDeps,
  folder: string,
  take: Take<T>,
): Promise<Located<T>> {
  const origin = take(await originOf(deps, folder, logger));
  return "refusal" in origin ? said(deps, origin) : { folder, ...origin };
}

/**
 * The channel's own folder and its `candidates`, in one `RUN_SECONDS`: the folder, or a child of
 * it, can block its read for ever.
 */
async function channelFolder(
  deps: FlowDeps,
  about: PanelAbout,
): Promise<{ folder: string; names: readonly string[] } | Refusal> {
  // Which of the two reads the limit cut: the sentence names what did not answer.
  let walking = false;
  const read = await within(deps.clock ?? monotonicClock, RUN_SECONDS, async () => {
    // The channel alone: a thread's own folder is no part of the panel.
    const place = await placeOf(deps, { channel: about.channel }, false);
    if ("refusal" in place) return place;
    walking = true;
    return { folder: place.folder, names: await candidates(place.folder) };
  });
  if (read !== TIMED_OUT) return read;
  logger.warning("could not read the channel's folder and its subfolders: timed out");
  return said(deps, { refusal: walking ? texts.PANEL_FOLDER_UNREAD : texts.PANEL_ROOT_UNREAD });
}

/**
 * What a request for one commit, item or issue is about. In a folder whose repositories are in its
 * subfolders, `about.repository` names one of the walk's candidates and that one alone is looked at;
 * anywhere else it names nothing and is refused. No path is built from the request's string.
 */
async function located<T extends Origin>(
  deps: FlowDeps,
  about: PanelAbout,
  take: Take<T>,
): Promise<Located<T>> {
  const place = await channelFolder(deps, about);
  if ("refusal" in place) return place;
  const { names } = place;
  if (about.repository === undefined) {
    if (names.length === 0) return ownRepository(deps, place.folder, take);
    // Naming one would help only where one counts; otherwise the answer is why none does.
    const found = await subfolderRepositories(deps, place.folder, names, logger, take, {
      enough: () => true,
    });
    return said(deps, "refusal" in found ? found : { refusal: texts.PANEL_NO_REPOSITORY_NAMED });
  }
  const name = names.find((candidate) => candidate === about.repository);
  if (name === undefined) return said(deps, { refusal: texts.PANEL_REPOSITORY_GONE });
  const origin = take(await subfolderOrigin(deps, place.folder, name, logger));
  // The program runs in the root that was checked against the entry, whatever the entry is by now.
  return "refusal" in origin ? said(deps, origin) : { folder: origin.repository.root, ...origin };
}

/**
 * What the lists are of: `located` for the channel's own repository, whatever `about.repository`
 * says (a pick kept from before a rebind), and in a folder whose repositories are in its subfolders
 * the one named, or when none of them has that name the first a code host serves, else the first.
 * `subfolders` is what the answer says of the latter.
 */
async function locatedLists(
  deps: FlowDeps,
  about: PanelAbout,
): Promise<
  ({ folder: string; subfolders?: { selected: string; repositories: string[] } } & Origin) | Refusal
> {
  const place = await channelFolder(deps, about);
  if ("refusal" in place) return place;
  const { names } = place;
  if (names.length === 0) return ownRepository(deps, place.folder, anyRepository);
  const found = await subfolderRepositories(deps, place.folder, names, logger, anyRepository);
  if ("refusal" in found) return said(deps, found);
  const chosen =
    found.find(({ subfolder }) => subfolder === about.repository) ??
    found.find(({ origin }) => origin.host !== null) ??
    found[0];
  return {
    folder: chosen.origin.repository.root,
    ...chosen.origin,
    subfolders: {
      selected: chosen.subfolder,
      repositories: found.map(({ subfolder }) => subfolder),
    },
  };
}

/** A run of the host's program in `folder`, with the time each has. */
const runIn = (deps: FlowDeps, folder: string): HostRun => ({
  folder,
  seconds: RUN_SECONDS,
  clock: deps.clock ?? monotonicClock,
});

/** Why a request about issues cannot be served by this repository; null when it has them. */
async function withoutIssues({ host, place }: Hosted, run: HostRun): Promise<Refusal | null> {
  const offers = await host.capabilities(place, run);
  if ("failed" in offers) return { refusal: offers.sentence };
  return offers.ok.issues ? null : { refusal: texts.PANEL_NO_ISSUES };
}

/** The error of the commits that could not be read; none when they were. */
const commitErrors = ({ commits }: Awaited<ReturnType<typeof readLocal>>) =>
  "error" in commits ? [{ source: "commits" as const, message: commits.error }] : [];

/** What the answer holds of git, for any repository: the name, the default branch, when it was read and the commits. */
function ofGit(deps: FlowDeps, local: Awaited<ReturnType<typeof readLocal>>) {
  return {
    repository: local.repository,
    defaultBranch: local.branch,
    readAt: Math.floor(deps.now() * 1000),
    commits: "rows" in local.commits ? local.commits.rows : [],
  };
}

/** `ChatInbound.panelGithub`: the open pull requests, the open and the closed issues and the latest commits of the channel's repository, or of one in a subfolder of its folder. */
export function panelGithub(deps: FlowDeps) {
  return async (about: PanelAbout): Promise<GithubPanel | Refusal> => {
    const found = await locatedLists(deps, about);
    if ("refusal" in found) return found;
    if (found.host === null) {
      const { place } = found;
      const name = place === null ? null : unhostedName(place.host, place.path);
      const local = await readLocal(deps, found.repository, name);
      return {
        ...ofGit(deps, local),
        prs: [],
        issues: [],
        errors: commitErrors(local),
        host: null,
        ...found.subfolders,
      };
    }
    const { folder, repository, host, place } = found;
    const run = runIn(deps, folder);
    const [offers, { changes, issues, closed }, local] = await Promise.all([
      host.capabilities(place, run),
      host.lists(place, run),
      readLocal(deps, repository, place.path),
    ]);
    // A repository whose offer could not be read shows no issues and says why.
    const hasIssues = "ok" in offers && offers.ok.issues;
    // The same cause stops the program's runs: its refusal is the panel's. The count and the search
    // are no part of it: the count only leaves its number out, and the search's refusal is its list's error.
    for (const result of hasIssues ? [offers, changes, issues] : [offers, changes]) {
      if ("failed" in result && stopsEveryRequest(result.failed)) {
        return { refusal: result.sentence };
      }
    }
    const errors: { source: "prs" | "issues" | "closed" | "commits"; message: string }[] = [];
    const failed = (source: (typeof errors)[number]["source"], message: string | undefined) => {
      if (message !== undefined) errors.push({ source, message });
    };
    const open = hasIssues && "ok" in issues ? issues.ok : undefined;
    const done = hasIssues && "ok" in closed ? closed.ok : undefined;
    // The items of the threads that these lists do not hold are read by themselves.
    deps.sessions.recorder.listed(place, {
      changes: "ok" in changes ? changes.ok.map(({ number }) => number) : null,
      issues: open === undefined ? null : open.rows.map(({ number }) => number),
    });
    failed("prs", "failed" in changes ? changes.sentence : undefined);
    if ("failed" in offers) {
      failed("issues", offers.sentence);
      // The Closed list says why it is empty too.
      failed("closed", offers.sentence);
    }
    if (hasIssues) {
      failed("issues", "failed" in issues ? issues.sentence : issues.ok.failed);
      failed("closed", "failed" in closed ? closed.sentence : undefined);
    }
    errors.push(...commitErrors(local));
    return {
      ...ofGit(deps, local),
      prs:
        "ok" in changes
          ? changes.ok.map((row) => ({
              ...row,
              reviewDecision: row.reviewDecision ?? "",
              checks: checksWords(row.checks),
            }))
          : [],
      issues: open?.rows ?? [],
      // A count beside a list that failed, or lacks a part, would say how many there are where they are not all shown.
      ...(open?.total !== undefined && open.failed === undefined && { openIssues: open.total }),
      // Present when the search answered, empty or not.
      ...(done !== undefined && { closedIssues: done }),
      errors,
      host: {
        ...toldWords(host.words),
        // What it offers that could not be read may be there: its sentence stands on the Issues tab.
        issues: hasIssues || "failed" in offers,
      },
      ...found.subfolders,
    };
  };
}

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
    const found = await located(deps, about, anyRepository);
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

/**
 * `ChatInbound.panelGithubItem`: one issue or pull request of the channel's repository, as its code
 * host reads it.
 */
export function panelGithubItem(deps: FlowDeps) {
  return async (
    about: PanelAbout,
    item: "issue" | "pull",
    number: number,
  ): Promise<GithubItemDetail | Refusal> => {
    if ((item !== "issue" && item !== "pull") || !isPositiveInteger(number)) {
      return said(deps, { refusal: texts.PANEL_ITEM_NOT_AN_ITEM });
    }
    const found = await located(deps, about, onHost);
    if ("refusal" in found) return found;
    const { folder, host, place } = found;
    const run = runIn(deps, folder);
    const none = item === "issue" ? await withoutIssues(found, run) : null;
    if (none !== null) return none;
    const read = await host.item(
      { place, kind: item === "pull" ? "change" : "issue", number },
      run,
    );
    if ("failed" in read) return { refusal: read.sentence };
    const detail = read.ok;
    if (detail.kind === "change") {
      const { kind: _, ...change } = detail;
      return {
        ...change,
        item: "pull",
        reviewDecision: change.reviewDecision ?? "",
        checks: checksWords(change.checks),
      };
    }
    const { kind: _, ...issue } = detail;
    return { ...issue, item: "issue" };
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

/**
 * `ChatInbound.panelIssueTemplates`: the repository's issue templates, its blank issue and its
 * contact links for the New issue window.
 */
export function panelIssueTemplates(deps: FlowDeps) {
  return async (about: PanelAbout): Promise<IssueTemplates | Refusal> => {
    const found = await located(deps, about, onHost);
    if ("refusal" in found) return found;
    const run = runIn(deps, found.folder);
    const none = await withoutIssues(found, run);
    if (none !== null) return none;
    const templates = await found.host.issueTemplates(found.place, run);
    return "failed" in templates ? { refusal: templates.sentence } : templates.ok;
  };
}

/**
 * `ChatInbound.panelIssue`: a new issue of the repository `located` gives, its text ending with the
 * line that names the owner; from a template the host builds it from the answers.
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
    signal?: AbortSignal,
  ): Promise<CreatedIssue | Refusal> => {
    const title = issue.title.trim();
    const length = Array.from(title).length;
    const badTitle = (limit: number) => ({ refusal: fill(texts.ISSUE_BAD_TITLE, { limit }) });
    // What no host takes is refused before any repository is looked at; the repository's own
    // host, known only afterwards, may take less.
    const longest = Math.max(...deps.hosts.map((host) => host.titleLimit));
    if (title === "" || length > longest || CONTROL.test(title)) return badTitle(longest);
    const { template, answers } = issue;
    if (template === undefined && answered(answers)) {
      return { refusal: texts.ISSUE_ANSWERS_MISMATCH };
    }
    const found = await located(deps, about, onHost);
    if ("refusal" in found) return found;
    if (length > found.host.titleLimit) return badTitle(found.host.titleLimit);
    // With the signal, no command of the host runs once the request is dropped.
    const run = { ...runIn(deps, found.folder), ...(signal !== undefined && { signal }) };
    const none = await withoutIssues(found, run);
    if (none !== null) return none;
    const made = await found.host.createIssue(
      found.place,
      {
        title,
        body: issue.body,
        footer: openedBy(issue.by),
        ...(template !== undefined && { template }),
        ...(answers !== undefined && { answers }),
      },
      run,
    );
    if ("unconfirmed" in made) return { refusal: found.host.words.unconfirmed };
    if ("failed" in made) return { refusal: made.sentence };
    return { number: made.ok.number, url: made.ok.url };
  };
}
