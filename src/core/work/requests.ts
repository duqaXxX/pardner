/**
 * Which change request each commit of a thread belongs to, and under which branches of `origin` to
 * look for one (code host design of 2026-12-24, 5.1 and 5.2). A request holds the commits its host
 * lists for it. git says which it cannot hold, so that the host is asked of the others alone, and
 * which of several requests is the nearest. A branch's name alone decides nothing: it would match
 * an old request, or a fork's.
 */
import { branchesOf, originBranches, type Run } from "./git.ts";
import { COMMIT_HASH, type RecordedCommit } from "./register.ts";

/** A change request with the head commit the host last gave. */
export interface Request {
  readonly number: number;
  /** Null for one the host has not answered for since the daemon started. */
  readonly head: string | null;
  /** It was closed without a merge. */
  readonly closed: boolean;
  /**
   * Whether it holds each commit that was looked for at that head: null where the host, asked, cannot
   * say, its list being cut; one not there is still to be asked.
   */
  readonly holds: Map<string, boolean | null>;
}

/** The commits the host is to be asked about, of one request. */
export interface Unlisted {
  readonly request: Request;
  readonly commits: readonly string[];
}

/** Of `hashes`, those the repository holds. */
async function present(run: Run, hashes: readonly string[]): Promise<Set<string>> {
  const out = await run(["rev-list", "--no-walk", "--ignore-missing", ...new Set(hashes), "--"]);
  if (out === null) throw new Error("git listed no commit");
  return new Set(out.split("\n").filter((hash) => hash !== ""));
}

/**
 * Of `commits`, all held by the repository, those that are `head` or an ancestor of it: one walk
 * from them down to it lists the others.
 */
async function under(run: Run, head: string, commits: readonly string[]): Promise<Set<string>> {
  if (commits.length === 0) return new Set();
  const out = await run(["rev-list", ...commits, "--not", head, "--"]);
  // A list cut at the cap says nothing of what it left out.
  if (out === null || (out !== "" && !out.endsWith("\n"))) throw new Error("git listed no commit");
  const beyond = new Set(out.split("\n"));
  return new Set(commits.filter((commit) => !beyond.has(commit)));
}

/**
 * Of `commits`, those each of `requests` may hold and that the host is still to be asked about: the
 * ones its head is or comes after. The others are told in `holds` here, for good: what a commit
 * comes after does not change. Of a head the repository lacks git says nothing, and the ones pushed
 * are asked, with those the request had.
 */
export async function unlisted(
  run: Run,
  commits: readonly RecordedCommit[],
  requests: readonly Request[],
): Promise<Unlisted[]> {
  const open = requests.flatMap((request) => {
    // A head is the host's word, and goes to git only as a commit's id.
    if (request.head === null || !COMMIT_HASH.test(request.head)) return [];
    const { head } = request;
    const left = commits.filter(({ hash }) => !request.holds.has(hash));
    return left.length === 0 ? [] : [{ request, head, left }];
  });
  if (open.length === 0) return [];
  const heads = open.map(({ head }) => head);
  const held = await present(run, [...heads, ...commits.map(({ hash }) => hash)]);
  const asked: Unlisted[] = [];
  for (const { request, head, left } of open) {
    let may = left.filter(({ pushed, change }) => pushed || change === request.number);
    if (held.has(head)) {
      const known = left.map(({ hash }) => hash).filter((hash) => held.has(hash));
      const below = await under(run, head, known);
      may = left.filter(({ hash }) => below.has(hash));
      for (const { hash } of left) if (!below.has(hash)) request.holds.set(hash, false);
    }
    if (may.length > 0) asked.push({ request, commits: may.map(({ hash }) => hash) });
  }
  return asked;
}

/** Of `requests`, those whose head the heads of all the others come after, as `after` says; else all. */
const nearestOf = (
  requests: readonly Request[],
  after: ReadonlyMap<Request, ReadonlySet<string>>,
): readonly Request[] => {
  const first = requests.filter(({ head }) =>
    requests.every((other) => other.head === head || after.get(other)?.has(head as string)),
  );
  return first.length > 0 ? first : requests;
};

/**
 * The change request each of `commits` belongs to, undefined for none: the one of `requests` that
 * holds it. Of several, one closed without a merge gives way to the others, and of those the one
 * whose head the others' heads come after has it. Where the host has not said whether its request
 * holds it, a commit keeps it, unless that one is closed and a live one holds it.
 */
export async function linksOf(
  run: Run,
  commits: readonly RecordedCommit[],
  requests: readonly Request[],
): Promise<Map<string, number | undefined>> {
  const links = new Map<string, number | undefined>();
  const several = new Map<string, readonly Request[]>();
  const sorted = requests.toSorted((a, b) => a.number - b.number);
  for (const { hash, change } of commits) {
    const own = sorted.find(({ number }) => number === change);
    const holding = sorted.filter(({ holds }) => holds.get(hash) === true);
    const live = holding.filter(({ closed }) => !closed);
    const told = ({ holds }: Request): boolean => typeof holds.get(hash) === "boolean";
    // A live one that may hold it: no closed one has it before the host has said.
    const unsure = sorted.some((request) => !request.closed && !told(request));
    const kept = change !== undefined && (own === undefined || !told(own));
    if (live.length > 0 ? kept && own?.closed !== true : kept) links.set(hash, change);
    else if (live.length > 1) several.set(hash, live);
    else if (live.length === 1) links.set(hash, live[0]?.number);
    else if (unsure)
      links.set(hash, own !== undefined && holding.includes(own) ? change : undefined);
    else if (holding.length > 1) several.set(hash, holding);
    else links.set(hash, holding[0]?.number);
  }
  if (several.size === 0) return links;
  const among = new Set([...several.values()].flat());
  const known = await present(
    run,
    [...among].map(({ head }) => head as string),
  );
  const after = new Map<Request, ReadonlySet<string>>();
  for (const request of among) {
    const { head } = request;
    if (head !== null && known.has(head)) after.set(request, await under(run, head, [...known]));
  }
  for (const { hash, change } of commits) {
    // Heads that went apart leave no nearest one: the link stays, else the oldest request has it.
    const best = nearestOf(several.get(hash) ?? [], after);
    if (best.length === 0) continue;
    links.set(hash, (best.find(({ number }) => number === change) ?? best[0])?.number);
  }
  return links;
}

/**
 * The branches of `origin` to ask for the change requests of the pushed `commits`, each with the
 * commits it is asked for: a commit's own when it holds it, else the nearest that does.
 */
export async function pushedBranches(
  run: Run,
  commits: readonly RecordedCommit[],
): Promise<Map<string, RecordedCommit[]>> {
  const { own, nearest } = await branchesOf(run, commits, originBranches, originBranches());
  const branches = new Map<string, RecordedCommit[]>();
  for (const commit of commits) {
    const branch = own.get(commit.hash) ?? nearest.get(commit.hash);
    if (branch !== undefined) branches.set(branch, [...(branches.get(branch) ?? []), commit]);
  }
  return branches;
}
