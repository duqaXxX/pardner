/**
 * What changes the change requests and issues of a register (code host design of 2026-12-24, 5.2
 * and 5.3): a command's writes, a request found by a branch, a push, and the host's answers. No
 * git and no request: the register in, the register out.
 */
import type { CodeHost, Deed, ItemRef, ItemState, ItemWrite, Place } from "../../code-host/seam.ts";
import type { RecordedCommit, RecordedItem, Register, RepositoryWork } from "./register.ts";

/** What makes a change request's checks start over. */
const RENEWING: ReadonlySet<Deed> = new Set(["opened", "reopened", "made ready"]);

/** Whether the host's state says a command's word for `deed` was not so. */
const CONTRADICTED: Partial<Record<Deed, (state: ItemState["state"]) => boolean>> = {
  merged: (state) => state !== "merged",
  closed: (state) => state === "open",
  reopened: (state) => state === "closed",
};

/** A claim replaces the one it takes back, which the host then no longer shows. */
const TAKES_BACK: Partial<Record<Deed, Deed>> = { closed: "reopened", reopened: "closed" };

/** Where a command ran: the key folder of its repository, and the place its `origin` names on the host. */
export interface RanIn {
  readonly folder: string | null;
  readonly place: Place | null;
}

/** Whether the host is still to be asked about `item`: an open one, or one with a claim to check. */
export const askable = (item: RecordedItem): boolean =>
  (item.open || item.unchecked !== undefined) && !item.did.includes("deleted");

/** Whether `repository` is the one at `place`, as `host` compares names. */
export const isAt = (host: CodeHost, repository: RepositoryWork, place: Place): boolean =>
  repository.place !== null && host.samePlace(repository.place, place);

/**
 * Whether an item is the thread's own change request (code host design 6.1): one it opened, or that
 * holds one of `commits`, those of the item's repository that the caller counts.
 */
export function ownChange(commits: readonly RecordedCommit[]): (item: RecordedItem) => boolean {
  const holding = new Set(commits.map(({ change }) => change));
  return ({ kind, number, did }) =>
    kind === "change" && (did.includes("opened") || holding.has(number));
}

/**
 * `register` with `change` made to the item `ref` names, made anew when it is nowhere: then in the
 * entry of the folder the command ran in, when that is its repository, else in another entry of it.
 */
function withItem(
  register: Register,
  host: CodeHost,
  ref: ItemRef,
  ran: RanIn,
  change: (item: RecordedItem) => RecordedItem,
): Register {
  const { repositories } = register;
  const is = (item: RecordedItem): boolean =>
    item.number === ref.number && (host.sharedNumbers || item.kind === ref.kind);
  const entries = repositories.filter((repository) => isAt(host, repository, ref.place));
  const holder = entries.find(({ items }) => items.some(is));
  const entry =
    holder ??
    entries.find(({ folder }) => folder !== null && folder === ran.folder) ??
    entries.find(({ folder }) => folder !== null) ??
    entries[0];
  const known = holder?.items.find(is);
  const item = change(
    known ?? { kind: ref.kind, number: ref.number, did: [], open: true, touched: 0 },
  );
  const itemsTotal = register.itemsTotal + (known === undefined ? 1 : 0);
  if (entry === undefined) {
    const here = ran.place !== null && host.samePlace(ran.place, ref.place);
    const taken = repositories.some(({ folder }) => folder === ran.folder);
    const folder = here && !taken ? ran.folder : null;
    const made = { folder, place: ref.place, commits: [], items: [item] };
    return { ...register, itemsTotal, repositories: [...repositories, made] };
  }
  const items =
    known === undefined
      ? [...entry.items, item]
      : entry.items.map((each) => (each === known ? item : each));
  return {
    ...register,
    itemsTotal,
    repositories: repositories.map((each) => (each === entry ? { ...entry, items } : each)),
  };
}

/** `item` after a command did `did` to it, `at` (seconds). */
function done(item: RecordedItem, did: Deed, at: number): RecordedItem {
  const first = !item.did.includes(did);
  const claims = (item.unchecked ?? []).filter((claim) => claim !== TAKES_BACK[did]);
  if (first && CONTRADICTED[did] !== undefined) claims.push(did);
  const { unchecked: _, ...rest } = item;
  const open = did === "opened" || did === "reopened" || (did !== "deleted" && item.open);
  return {
    ...rest,
    did: first ? [...item.did, did] : item.did,
    open,
    ...(claims.length > 0 && { unchecked: claims }),
    touched: at,
    ...(RENEWING.has(did) && { eventAt: at }),
  };
}

/** `register` after a command made `writes` on `host`, in their order. */
export function addWrites(
  register: Register,
  host: CodeHost,
  writes: readonly ItemWrite[],
  ran: RanIn,
  at: number,
): Register {
  return writes.reduce(
    (next, write) =>
      withItem(next, host, write, ran, (item) => ({
        ...done(item, write.did, at),
        // With one series of numbers, an issue's command takes a change request's number too.
        kind: item.kind === "change" || write.kind === "change" ? "change" : "issue",
      })),
    register,
  );
}

/**
 * `register` with the change request `ref`, found `at` (seconds) by a branch the thread pushed.
 * No time it has goes back.
 */
export function addFound(
  register: Register,
  host: CodeHost,
  ref: ItemRef,
  ran: RanIn,
  at: number,
): Register {
  return withItem(register, host, ref, ran, (item) => ({
    ...item,
    kind: "change",
    touched: Math.max(item.touched, at),
    eventAt: Math.max(item.eventAt ?? at, at),
  }));
}

/**
 * `register` after a push to `place`, `at` (seconds): the thread's own open change requests have
 * new checks.
 */
export function renewed(register: Register, host: CodeHost, place: Place, at: number): Register {
  const own = ownChange(
    register.repositories
      .filter((repository) => isAt(host, repository, place))
      .flatMap(({ commits }) => commits),
  );
  return {
    ...register,
    repositories: register.repositories.map((repository) =>
      isAt(host, repository, place)
        ? {
            ...repository,
            items: repository.items.map((item) =>
              item.open && own(item) ? { ...item, touched: at, eventAt: at } : item,
            ),
          }
        : repository,
    ),
  };
}

/** The answer about the item: of its own kind, else, with one series of numbers, the number's. */
function answerOf(
  host: CodeHost,
  answers: readonly ItemState[],
  place: Place,
  item: RecordedItem,
): ItemState | undefined {
  const numbered = answers.filter(
    (answer) => answer.number === item.number && host.samePlace(answer.place, place),
  );
  const own = numbered.find((answer) => answer.kind === item.kind);
  return own ?? (host.sharedNumbers ? numbered[0] : undefined);
}

/**
 * `register` with what `host` answered of the items `asked`: whether each is open, its kind, and
 * without the claims its state contradicts. An item the answer leaves out stays as it is: that
 * does not say it is gone.
 */
export function answered(
  register: Register,
  host: CodeHost,
  answers: readonly ItemState[],
  asked: (place: Place, item: RecordedItem) => boolean,
): Register {
  let dropped = 0;
  const repositories = register.repositories.map((repository) => {
    const { place } = repository;
    if (place === null || !repository.items.some((item) => asked(place, item))) return repository;
    const items = repository.items.flatMap((item) => {
      const answer = asked(place, item) ? answerOf(host, answers, place, item) : undefined;
      if (answer === undefined) return [item];
      const { unchecked = [], merged: _, ...rest } = item;
      const did = item.did.filter(
        (deed) => !(unchecked.includes(deed) && CONTRADICTED[deed]?.(answer.state) === true),
      );
      // An item only a command that did nothing named is none of the thread's.
      const linked =
        answer.kind === "change" &&
        repository.commits.some((commit) => commit.change === item.number);
      if (did.length === 0 && item.did.length > 0 && !linked) {
        dropped += 1;
        return [];
      }
      const next: RecordedItem = {
        ...rest,
        kind: answer.kind,
        did,
        open: answer.state === "open",
        ...(answer.state === "merged" && { merged: true as const }),
      };
      return [next];
    });
    return { ...repository, items };
  });
  return { ...register, itemsTotal: register.itemsTotal - dropped, repositories };
}

/**
 * The repositories of `register` with `folder` naming `place` and holding `commits`. Items stay
 * with the repository they are of: those of a place the folder no longer names are kept with no
 * folder, and those kept so of `place` come to it. `same` says whether two places are one.
 */
export function atFolder(
  repositories: readonly RepositoryWork[],
  folder: string,
  place: Place | null,
  commits: RepositoryWork["commits"],
  same: (one: Place | null, other: Place | null) => boolean,
): RepositoryWork[] {
  const own = repositories.find((repository) => repository.folder === folder);
  const moved = own !== undefined && !same(own.place, place);
  const loose =
    place === null ? [] : repositories.filter((r) => r.folder === null && same(r.place, place));
  const next: RepositoryWork = {
    ...(moved ? undefined : own),
    folder,
    place,
    // A change request's number names one of the place the folder named.
    commits: moved ? commits.map(({ change: _, ...commit }) => commit) : commits,
    items: [...(moved ? [] : (own?.items ?? [])), ...loose.flatMap(({ items }) => items)],
  };
  const left: RepositoryWork[] =
    moved && own.items.length > 0 ? [{ ...own, folder: null, commits: [] }] : [];
  const others = repositories.filter((each) => each !== own && !loose.includes(each));
  const at = own === undefined ? others.length : repositories.indexOf(own);
  return [...others.slice(0, at), next, ...left, ...others.slice(at)];
}
