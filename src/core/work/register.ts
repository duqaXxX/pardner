/**
 * The register of a thread (code host design of 2026-12-24, 5): what its sessions did on git and on
 * a code host, kept in the thread's entry of `state.json`. References alone (hashes, branches,
 * times, the folder and the place of a repository, the numbers of its items and what was done to
 * each): never a commit's subject, a title, an address, or a command's text or output.
 */
import { type Deed, type ItemRef, type Place, placeText } from "../../code-host/seam.ts";
import { isPositiveInteger, isRecord } from "../../values.ts";

/** The most commits a thread keeps, over all its repositories. */
export const COMMITS_KEPT = 100;

/** The most change requests and issues a thread keeps, over all its repositories. */
export const ITEMS_KEPT = 50;

/** A commit's id, as git writes it: nothing else is ever handed back to git as one. */
export const COMMIT_HASH = /^[0-9a-f]{40,64}$/;

export interface RecordedCommit {
  readonly hash: string;
  /** The branch it is shown under: null for one no branch has held. */
  readonly branch: string | null;
  /** The time of its entry in git's log, in seconds since the epoch. */
  readonly time: number;
  readonly pushed: boolean;
  /** Whether a branch held it at the last reading: one none holds is not shown. */
  readonly held: boolean;
  /** The number of its change request, in its repository's place. */
  readonly change?: number;
}

/** A change request or an issue a thread did something to, or found by a branch it pushed. */
export interface RecordedItem {
  readonly kind: ItemRef["kind"];
  readonly number: number;
  /** What the thread's commands did to it, each once, in the order first done. */
  readonly did: readonly Deed[];
  /** As the host last said; one it has not answered for is open unless deleted. */
  readonly open: boolean;
  /** A merged change request: its commits are shown whatever the branches hold. */
  readonly merged?: true;
  /** Of `did`, what a command said and the host has not been asked about since. */
  readonly unchecked?: readonly Deed[];
  /** When the thread last did something to it or pushed to it, in seconds since the epoch. */
  readonly touched: number;
  /** When it was last pushed to, opened, reopened or made ready: its checks then start over. */
  readonly eventAt?: number;
}

export interface RepositoryWork {
  /**
   * The repository's main checkout on the bot's machine, where it is read again; null for one known
   * only by the items a command named from elsewhere, which then has no commit.
   */
  readonly folder: string | null;
  /** The host and path its `origin` names; null with no `origin`, or one that names no host. */
  readonly place: Place | null;
  /** In the order they were recorded. */
  readonly commits: readonly RecordedCommit[];
  /** In the order they were recorded; only where `place` is not null. */
  readonly items: readonly RecordedItem[];
  /**
   * Present while the host refuses the reads of the items: the time of the last read that gave
   * them, null when the daemon has none.
   */
  readonly stale?: number | null;
}

export interface Register {
  readonly repositories: readonly RepositoryWork[];
  /** How many commits were recorded, those the limit dropped included. */
  readonly total: number;
  /** How many items were recorded, those the limit dropped included. */
  readonly itemsTotal: number;
  /** How many of the items the limit dropped were issues: present when some were. */
  readonly issuesDropped?: number;
}

export const EMPTY_REGISTER: Register = { repositories: [], total: 0, itemsTotal: 0 };

/** A pushed commit with no change request: one is still to be looked for, or asked about. */
export const unplaced = ({ pushed, change }: RecordedCommit): boolean =>
  pushed && change === undefined;

const commitsOf = (register: Pick<Register, "repositories">): RecordedCommit[] =>
  register.repositories.flatMap(({ commits }) => commits);

const itemsOf = (register: Pick<Register, "repositories">): RecordedItem[] =>
  register.repositories.flatMap(({ items }) => items);

/** Of `all`, the first `limit` as `rank` orders them, in that order. */
export function newest<T>(all: readonly T[], rank: (a: T, b: T) => number, limit: number): Set<T> {
  // Reversed, so that of two of one rank the one recorded later comes first.
  return new Set(all.toReversed().toSorted(rank).slice(0, limit));
}

/** What names the item `number` of the repository that `repository` names. */
export const itemKey = (repository: string, number: number | undefined): string =>
  `${repository}#${number}`;

/**
 * The commits of `repositories` that are shown: those a branch holds, and those of a merged change
 * request whatever the branches hold. The request may be in another entry of the commit's repository.
 */
export function shownCommits(
  repositories: readonly RepositoryWork[],
  keyOf: (place: Place) => string = placeText,
): Set<RecordedCommit> {
  const requests = new Set(
    repositories.flatMap(({ place, items }) =>
      place === null
        ? []
        : items.filter((item) => item.merged).map(({ number }) => itemKey(keyOf(place), number)),
    ),
  );
  return new Set(
    repositories.flatMap(({ place, commits }) =>
      commits.filter(
        ({ held, change }) =>
          held || (place !== null && requests.has(itemKey(keyOf(place), change))),
      ),
    ),
  );
}

/**
 * `register` within `COMMITS_KEPT` and `ITEMS_KEPT`: the newest commits, those no branch holds
 * dropped first, the items last touched, and no repository left with neither. `keyOf` names a
 * repository, one string for every spelling its host takes as one.
 */
export function capped(
  { repositories, total, itemsTotal, issuesDropped = 0 }: Register,
  keyOf: (place: Place) => string = placeText,
): Register {
  const commits = commitsOf({ repositories });
  const items = itemsOf({ repositories });
  const visible = shownCommits(repositories, keyOf);
  const shown = (commit: RecordedCommit): number => Number(visible.has(commit));
  const keptCommits = newest(
    commits,
    (a, b) => shown(b) - shown(a) || b.time - a.time,
    COMMITS_KEPT,
  );
  const keptItems = newest(items, (a, b) => b.touched - a.touched, ITEMS_KEPT);
  // What an item was is not known once it is gone, so the issues among the dropped are counted here.
  const issues =
    issuesDropped + items.filter((item) => item.kind === "issue" && !keptItems.has(item)).length;
  return {
    total: Math.max(total, commits.length),
    itemsTotal: Math.max(itemsTotal, items.length),
    ...(issues > 0 && { issuesDropped: issues }),
    repositories: repositories
      .map((repository) => ({
        ...repository,
        commits: repository.commits.filter((commit) => keptCommits.has(commit)),
        items: repository.items.filter((item) => keptItems.has(item)),
      }))
      .filter((repository) => repository.commits.length > 0 || repository.items.length > 0),
  };
}

// Each word of `Deed`, which the type checks.
const DEEDS: Readonly<Record<Deed, true>> = {
  opened: true,
  edited: true,
  commented: true,
  reviewed: true,
  "made ready": true,
  closed: true,
  reopened: true,
  merged: true,
  transferred: true,
  deleted: true,
};

const deedsOf = (value: unknown): Deed[] =>
  Array.isArray(value)
    ? value.filter((each): each is Deed => typeof each === "string" && Object.hasOwn(DEEDS, each))
    : [];

function parseCommit(value: unknown): RecordedCommit | null {
  if (!isRecord(value)) return null;
  const { hash, branch, time, pushed, held, change } = value;
  if (typeof hash !== "string" || !COMMIT_HASH.test(hash)) return null;
  if (branch !== null && typeof branch !== "string") return null;
  if (typeof time !== "number") return null;
  return {
    hash,
    branch,
    time,
    pushed: pushed === true,
    held: held !== false,
    ...(isPositiveInteger(change) && { change }),
  };
}

function parseItem(value: unknown): RecordedItem | null {
  if (!isRecord(value)) return null;
  const { kind, number, did, open, merged, unchecked, touched, event_at: eventAt } = value;
  // An item's number is handed back to the host's program: nothing else is read as one.
  if ((kind !== "change" && kind !== "issue") || !isPositiveInteger(number)) return null;
  if (typeof touched !== "number") return null;
  const claims = deedsOf(unchecked);
  return {
    kind,
    number,
    did: deedsOf(did),
    open: open === true,
    ...(merged === true && { merged: true as const }),
    ...(claims.length > 0 && { unchecked: claims }),
    touched,
    ...(typeof eventAt === "number" && { eventAt }),
  };
}

function parsePlace(value: unknown): Place | null {
  if (!isRecord(value)) return null;
  const { host, path } = value;
  return typeof host === "string" && typeof path === "string" ? { host, path } : null;
}

const list = <T>(value: unknown, parse: (each: unknown) => T | null): T[] =>
  Array.isArray(value) ? value.map(parse).filter((each) => each !== null) : [];

function parseRepository(value: unknown): RepositoryWork | null {
  if (!isRecord(value)) return null;
  const folder = typeof value.folder === "string" ? value.folder : null;
  const place = parsePlace(value.place);
  // A commit is read in its folder, and an item is asked of its place.
  const commits = folder === null ? [] : list(value.commits, parseCommit);
  const items = place === null ? [] : list(value.items, parseItem);
  if (commits.length === 0 && items.length === 0) return null;
  const { stale } = value;
  return {
    folder,
    place,
    commits,
    items,
    ...((stale === null || typeof stale === "number") && { stale }),
  };
}

/** A thread's `register`; what is not whole is left out, and one with nothing reads as none. */
export function parseRegister(value: unknown): Register | null {
  if (!isRecord(value) || !Array.isArray(value.repositories)) return null;
  const repositories = list(value.repositories, parseRepository);
  if (repositories.length === 0) return null;
  const above = (total: unknown, kept: number): number =>
    typeof total === "number" ? Math.max(total, kept) : kept;
  return {
    repositories,
    total: above(value.total, commitsOf({ repositories }).length),
    itemsTotal: above(value.items_total, itemsOf({ repositories }).length),
    ...(isPositiveInteger(value.issues_dropped) && { issuesDropped: value.issues_dropped }),
  };
}

function dumpItem(item: RecordedItem): Record<string, unknown> {
  const { kind, number, did, open, merged, unchecked, touched, eventAt } = item;
  return {
    kind,
    number,
    did,
    open,
    ...(merged && { merged }),
    ...(unchecked !== undefined && { unchecked }),
    touched,
    ...(eventAt !== undefined && { event_at: eventAt }),
  };
}

/**
 * `register` as `parseRegister` reads it: a key only where there is something, `held` only when
 * false, a total only when above the kept.
 */
export function dumpRegister(register: Register): Record<string, unknown> {
  return {
    ...(register.total > commitsOf(register).length && { total: register.total }),
    ...(register.itemsTotal > itemsOf(register).length && { items_total: register.itemsTotal }),
    ...(register.issuesDropped !== undefined && { issues_dropped: register.issuesDropped }),
    repositories: register.repositories.map(({ folder, place, commits, items, stale }) => ({
      ...(folder !== null && { folder }),
      ...(place !== null && { place: { host: place.host, path: place.path } }),
      ...(commits.length > 0 && {
        commits: commits.map(({ hash, branch, time, pushed, held, change }) => ({
          hash,
          branch,
          time,
          pushed,
          ...(!held && { held: false }),
          ...(change !== undefined && { change }),
        })),
      }),
      ...(items.length > 0 && { items: items.map(dumpItem) }),
      ...(stale !== undefined && { stale }),
    })),
  };
}
