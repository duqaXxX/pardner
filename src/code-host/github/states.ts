/**
 * `CodeHost.states`, `CodeHost.changesOf` and `CodeHost.commitsHeld`, each one GraphQL query, so that
 * a read of many items is one run of gh (design of 2026-12-24, 5.1 and 5.3), and one more for each
 * further page. The fields are those `gh pr view` and `gh pr list` read (cli/cli at tag v2.107.0,
 * `api/query_builder.go`). Nothing of what gh printed is logged.
 */
import { isRecord } from "../../values.ts";
import { TIMED_OUT } from "../../waiting.ts";
import type {
  BranchChange,
  ChangeCommits,
  Checks,
  CommitsAnswer,
  Failed,
  HostRun,
  ItemRef,
  ItemState,
  Outcome,
  Place,
} from "../seam.ts";
import { stopsEveryRequest } from "../seam.ts";
import { checksWithEnd } from "./checks.ts";
import { list, object, text } from "./read.ts";
import { answerOf, graphqlIn, type Ran, refused } from "./run.ts";
import { isItemNumber, partsOf, repositoryKey } from "./target.ts";
import * as texts from "./texts.ts";

// The most of a list GitHub gives at once ("Rate limits and query limits for the GraphQL API",
// docs.github.com, read 2026-12-27: `first` within 1-100). The pages of a list may end before the
// list does: a pull request's commits end at 250 (nodejs/node#38507, `totalCount` 597 and no next
// page after the 250th, observed 2026-12-27).
const PAGE = 100;
/**
 * The items of one query. GitHub ends a query after 10 seconds with a 502 or a 504 (the same page);
 * about 100 open pull requests took it 6 to 9 seconds, and 200 a 504 (measured 2026-12-27).
 */
export const STATES_AT_ONCE = 50;
/** The change requests of one query of their commits, with up to `PAGE` commits of each. */
const LOOKS_AT_ONCE = 50;
// The requests of one branch, the newest: as gh's own lookup of a branch reads them
// (`pkg/cmd/pr/shared/finder.go`, `findForRefs`). A branch such as `main` also finds the forks'.
const PER_BRANCH = 30;
// An issue's state is of another type than a pull request's, so a field that may be either cannot
// hold both under one name (GraphQL, "Field Selection Merging").
const ISSUE_FIELDS = "fragment i on Issue{number title url issueState:state}";
const PAGE_INFO = "pageInfo{hasNextPage endCursor}";
/** A page of a list: the first one, or the one after the cursor in the variable `after` names. */
const pageOf = (after?: string): string =>
  `first:${PAGE}${after === undefined ? "" : `,after:$${after}`}`;
/** A page of the checks of a change request's head commit. */
const checksField = (after?: string): string =>
  `commits(last:1){nodes{commit{oid statusCheckRollup{contexts(${pageOf(after)}){nodes{__typename ...on StatusContext{context state createdAt} ...on CheckRun{name status conclusion startedAt completedAt checkSuite{workflowRun{event workflow{name}}}}} ${PAGE_INFO}}}}}}`;
const CHANGE_FIELDS = `fragment c on PullRequest{number title url state headRefOid baseRefName reviewDecision latestOpinionatedReviews(${pageOf()}){nodes{state} pageInfo{hasNextPage}} ${checksField()}}`;
const STATE = new Map<string, ItemState["state"]>([
  ["OPEN", "open"],
  ["MERGED", "merged"],
  ["CLOSED", "closed"],
]);

/** An item's name in the query. */
const aliasOf = ({ kind, number }: ItemRef): string => `${kind === "issue" ? "i" : "c"}${number}`;

/** The head commit of a change request's node, and the page of its checks. */
function headOf(node: Record<string, unknown>): { oid: string; contexts: Record<string, unknown> } {
  const commit = object(object(list(object(node.commits).nodes)[0]).commit);
  return { oid: text(commit.oid), contexts: object(object(commit.statusCheckRollup).contexts) };
}

/** Where the page after `page` begins; null when it is the last, "" when GitHub does not say. */
function afterOf(page: Record<string, unknown>): string | null {
  const { hasNextPage, endCursor } = object(page.pageInfo);
  return hasNextPage === true ? text(endCursor) : null;
}

/**
 * A change request's checks, `second` its node with the second page of them; undefined when GitHub
 * has more than the pages it gave, or gave the second one of another commit.
 */
function checksOf(
  node: Record<string, unknown>,
  second: Record<string, unknown> | undefined,
): Checks | undefined {
  const pages = [headOf(node), ...(second === undefined ? [] : [headOf(second)])];
  const [first, last] = [pages[0], pages.at(-1)];
  if (afterOf(object(last?.contexts)) !== null || first?.oid !== last?.oid) return undefined;
  // The names `checksWithEnd` reads are those of `gh --json statusCheckRollup` (`api/export_pr.go`),
  // and `event`, which that JSON leaves out.
  const rollup = pages
    .flatMap(({ contexts }) => list(contexts.nodes))
    .map((entry) => {
      const check = object(entry);
      const { event, workflow } = object(object(check.checkSuite).workflowRun);
      return {
        ...check,
        startedAt: check.startedAt ?? check.createdAt,
        completedAt: check.completedAt ?? check.createdAt,
        workflowName: object(workflow).name,
        event,
      };
    });
  return checksWithEnd(rollup);
}

/** How many of the reviews approve; undefined when GitHub gave none of them, or a part alone. */
function approvalsOf(node: Record<string, unknown>): number | undefined {
  const reviews = object(node.latestOpinionatedReviews);
  const { nodes } = reviews;
  if (!Array.isArray(nodes) || afterOf(reviews) !== null) return undefined;
  return nodes.filter((review) => object(review).state === "APPROVED").length;
}

/**
 * The state of `ref` from its node, in the kind the node is of; null when it is not there or says
 * no state. `withheld` holds the fields of it GitHub answered with an error: what stands there is
 * no answer, so nothing is counted from it. `second` is the node with the second page of its checks.
 */
function stateOf(
  ref: ItemRef,
  node: Record<string, unknown>,
  withheld: ReadonlySet<unknown>,
  second: Record<string, unknown> | undefined,
): ItemState | null {
  const state = STATE.get(text(node.issueState ?? node.state));
  if (state === undefined) return null;
  const type = text(node.__typename);
  const kind = type === "" ? ref.kind : type === "Issue" ? "issue" : "change";
  const { place, number } = ref;
  const item = { place, kind, number, title: text(node.title), url: text(node.url), state };
  if (kind === "issue") return item;
  const head = text(node.headRefOid);
  const base = text(node.baseRefName);
  const checks = withheld.has("commits") ? undefined : checksOf(node, second);
  const decision = text(node.reviewDecision);
  const approvals = withheld.has("latestOpinionatedReviews") ? undefined : approvalsOf(node);
  return {
    ...item,
    ...(head === "" ? {} : { head }),
    ...(base === "" ? {} : { base }),
    ...(checks === undefined ? {} : { checks }),
    ...(decision === "" ? {} : { reviewDecision: decision }),
    ...(approvals === undefined ? {} : { approvals }),
  };
}

/** What a query answered: its `data` and `errors`. */
interface Reply {
  readonly data: Record<string, unknown>;
  readonly errors: readonly Record<string, unknown>[];
}

/** The `data` and `errors` of a run that answered a query, a part of it or all; null for any other. */
function replyOf(result: Ran): Reply | null {
  if (result === TIMED_OUT || "failed" in result) return null;
  if (result.kind !== "ok" && result.kind !== "failed") return null;
  try {
    const body = object(JSON.parse(result.stdout));
    return isRecord(body.data) ? { data: body.data, errors: list(body.errors).map(object) } : null;
  } catch {
    return null;
  }
}

/** The items of one repository in a query, each a field under its alias. */
interface Fields {
  readonly place: Place;
  readonly items: ReadonlyMap<string, string>;
}

/**
 * One query of the items of several repositories, each under `r` and its place in the list, with the
 * cursors its fields name as `$a0`, `$a1` and so on.
 */
function itemsIn(
  run: HostRun,
  repositories: readonly Fields[],
  { cursors = [], fragments = [] }: { cursors?: readonly string[]; fragments?: readonly string[] },
): Promise<Ran> {
  const variables: Record<string, string> = {};
  const fields = repositories.map(({ place, items }, at) => {
    const { owner, name } = partsOf(place);
    variables[`o${at}`] = owner;
    variables[`n${at}`] = name;
    return `r${at}:repository(owner:$o${at},name:$n${at}){${[...items.values()].join(" ")}}`;
  });
  for (const [at, cursor] of cursors.entries()) variables[`a${at}`] = cursor;
  const declared = Object.keys(variables).map((variable) => `$${variable}:String!`);
  const query = [`query(${declared.join(",")}){${fields.join(" ")}}`, ...fragments].join(" ");
  return graphqlIn(run, repositories[0]?.place.host ?? "", variables, query);
}

/**
 * The paths of the errors of `reply` about the field `alias` of the repository `at`, or about that
 * whole repository.
 */
function errorPaths(reply: Reply, at: string, alias: string): unknown[][] {
  return reply.errors
    .map((error) => list(error.path))
    .filter(([repository, item]) => repository === at && (item === undefined || item === alias));
}

/** The nodes of a reply that GitHub answered whole with no error, by repository and alias. */
function nodesOf(reply: Reply | null): (at: string, alias: string) => Record<string, unknown> {
  return (at, alias) =>
    reply === null || errorPaths(reply, at, alias).length > 0
      ? {}
      : object(object(reply.data[at])[alias]);
}

/** The nodes with the second page of the checks of those of `reply` that have one, by repository and alias. */
async function secondPages(
  run: HostRun,
  reply: Reply,
  repositories: readonly Fields[],
): Promise<Map<string, Record<string, unknown>>> {
  const cursors: string[] = [];
  const more = repositories.map(({ place, items }, at): Fields => {
    const fields = [...items.keys()].flatMap((alias): [string, string][] => {
      const node = object(object(reply.data[`r${at}`])[alias]);
      const after = afterOf(headOf(node).contexts);
      if (!after) return [];
      const field = `pullRequest(number:${alias.slice(1)}){${checksField(`a${cursors.length}`)}}`;
      cursors.push(after);
      return [[alias, `${alias}:${field}`]];
    });
    return { place, items: new Map(fields) };
  });
  const asked = more.filter(({ items }) => items.size > 0);
  if (asked.length === 0) return new Map();
  const node = nodesOf(replyOf(await itemsIn(run, asked, { cursors })));
  return new Map(
    asked.flatMap((fields, at) =>
      [...fields.items.keys()].map((alias): [string, Record<string, unknown>] => [
        `r${more.indexOf(fields)} ${alias}`,
        node(`r${at}`, alias),
      ]),
    ),
  );
}

/** `CodeHost.states`. */
export async function states(
  refs: readonly ItemRef[],
  run: HostRun,
): Promise<Outcome<readonly ItemState[]>> {
  const asked = refs.filter(({ number }) => isItemNumber(number));
  if (asked.length === 0) return { ok: [] };
  // By repository, whatever the case of its name: one alias for each, and in it one for each item.
  const repositories = new Map<string, { place: Place; items: Map<string, string> }>();
  for (const ref of asked) {
    const key = repositoryKey(ref.place);
    const repository = repositories.get(key) ?? { place: ref.place, items: new Map() };
    repositories.set(key, repository);
    const alias = aliasOf(ref);
    // An issue's number may be a pull request's: its conversation is written as an issue's.
    const [field, selection] =
      ref.kind === "issue"
        ? ["issueOrPullRequest", "__typename ...i ...c"]
        : ["pullRequest", "...c"];
    repository.items.set(alias, `${alias}:${field}(number:${ref.number}){${selection}}`);
  }
  // A fragment no field uses fails the query.
  const fragments = [
    ...(asked.some(({ kind }) => kind === "issue") ? [ISSUE_FIELDS] : []),
    CHANGE_FIELDS,
  ];
  const fields = [...repositories.values()];
  const result = await itemsIn(run, fields, { fragments });
  const reply = replyOf(result);
  const second = reply === null ? new Map() : await secondPages(run, reply, fields);
  const aliases = [...repositories.keys()];
  const answered = new Set<string>();
  const found =
    reply === null
      ? []
      : asked.flatMap((ref) => {
          const at = `r${aliases.indexOf(repositoryKey(ref.place))}`;
          const alias = aliasOf(ref);
          // The third step of an error's path is the item's field that GitHub did not give.
          const withheld = new Set(errorPaths(reply, at, alias).map(([, , field]) => field));
          const node = object(object(reply.data[at])[alias]);
          const state = stateOf(ref, node, withheld, second.get(`${at} ${alias}`));
          // An item asked twice, or as an issue and as the pull request it is, is answered once.
          const key = `${at} ${state?.kind} ${ref.number}`;
          if (state === null || answered.has(key)) return [];
          answered.add(key);
          return state;
        });
  // An item GitHub answers with an error is left out, and gh then exits 1. With none at all for
  // another reason than "not found", the read failed: it did not find that there is nothing.
  if (reply !== null && (found.length > 0 || reply.errors.every((e) => e.type === "NOT_FOUND"))) {
    return { ok: found };
  }
  return failedOf(result, run);
}

/** Why a run gave no answer that can be read. */
function failedOf(result: Ran, run: HostRun): Failed {
  const answer = answerOf(result, run);
  return "failed" in answer ? answer : refused(texts.GITHUB_RUN_UNREADABLE);
}

/** The commits of one change request being looked through, page by page. */
interface Look {
  readonly number: number;
  readonly commits: readonly string[];
  readonly found: Set<string>;
  /** How many of its commits the pages gave. */
  listed: number;
  /** Its list ended short of all its commits, with some still to be found. */
  cut: boolean;
  /** Where its next page begins; null for the first. */
  after: string | null;
  /** All of its commits were found, or its list has ended. */
  told: boolean;
}

/** The next page of each of `looks`; the ones that go on, or why the run failed. */
async function lookOn(
  place: Place,
  looks: readonly Look[],
  run: HostRun,
): Promise<readonly Look[] | Failed> {
  const cursors: string[] = [];
  const items = new Map(
    looks.map(({ number, after }): [string, string] => {
      const page = pageOf(after === null ? undefined : `a${cursors.length}`);
      if (after !== null) cursors.push(after);
      const field = `commits(${page}){totalCount nodes{commit{oid}} ${PAGE_INFO}}`;
      return [`c${number}`, `c${number}:pullRequest(number:${number}){${field}}`];
    }),
  );
  const result = await itemsIn(run, [{ place, items }], { cursors });
  const reply = replyOf(result);
  if (reply === null) return failedOf(result, run);
  const node = nodesOf(reply);
  return looks.filter((look) => {
    const page = object(node("r0", `c${look.number}`).commits);
    const nodes = list(page.nodes);
    const listed = new Set(nodes.map((each) => text(object(object(each).commit).oid)));
    // A request holds a commit at least: with none listed, GitHub did not say which.
    if (listed.size === 0) return false;
    look.listed += nodes.length;
    for (const commit of look.commits) if (listed.has(commit)) look.found.add(commit);
    const after = afterOf(page);
    const all = look.found.size === look.commits.length;
    look.told = after === null || all;
    look.cut = !all && after === null && Number(page.totalCount) > look.listed;
    if (look.told) return false;
    // With no new cursor the rest of the list cannot be read.
    const goesOn = after !== "" && after !== look.after;
    look.after = after;
    return goesOn;
  });
}

/** `CodeHost.commitsHeld`, over `PullRequest.commits`. */
export async function commitsHeld(
  place: Place,
  sought: readonly ChangeCommits[],
  run: HostRun,
): Promise<CommitsAnswer> {
  const asked = sought.filter(({ number, commits }) => isItemNumber(number) && commits.length > 0);
  const looks = asked.map(
    ({ number, commits }): Look => ({
      number,
      commits: [...new Set(commits)],
      found: new Set(),
      listed: 0,
      cut: false,
      after: null,
      told: false,
    }),
  );
  let failure: Failed | null = null;
  for (let at = 0; at < looks.length; at += LOOKS_AT_ONCE) {
    let left: readonly Look[] = looks.slice(at, at + LOOKS_AT_ONCE);
    while (left.length > 0) {
      const next = await lookOn(place, left, run);
      if ("failed" in next) {
        failure = next;
        break;
      }
      left = next;
    }
    if (failure !== null && stopsEveryRequest(failure.failed)) break;
  }
  const told = looks.filter((look) => look.told);
  if (told.length === 0 && failure !== null) return failure;
  return {
    ok: told.map(({ number, found, cut }) => ({
      number,
      commits: [...found],
      ...(cut && { cut }),
    })),
    ...(failure !== null && { unread: failure.failed }),
  };
}

function changeOf(entry: unknown): BranchChange[] {
  const node = object(entry);
  const number = Number(node.number) || 0;
  if (number <= 0) return [];
  // Anything but a plain "no" is taken as a fork's, which is never counted as a thread's own.
  const fork = node.isCrossRepository !== false;
  return [{ number, branch: text(node.headRefName), head: text(node.headRefOid), fork }];
}

/** `CodeHost.changesOf`: the requests of every state, the newest first for each branch. */
export async function changesOf(
  place: Place,
  branches: readonly string[],
  run: HostRun,
): Promise<Outcome<readonly BranchChange[]>> {
  const asked = [...new Set(branches)].filter((branch) => branch !== "");
  if (asked.length === 0) return { ok: [] };
  const { host, owner, name } = partsOf(place);
  const variables: Record<string, string> = { owner, name };
  const fields = asked.map((branch, at) => {
    variables[`b${at}`] = branch;
    return `b${at}:pullRequests(headRefName:$b${at},first:${PER_BRANCH},orderBy:{field:CREATED_AT,direction:DESC}){nodes{number headRefName headRefOid isCrossRepository}}`;
  });
  const declared = Object.keys(variables).map((variable) => `$${variable}:String!`);
  const query = `query(${declared.join(",")}){repository(owner:$owner,name:$name){${fields.join(" ")}}}`;
  const answer = answerOf(await graphqlIn(run, host, variables, query), run);
  if ("failed" in answer) return answer;
  try {
    const { repository } = object(object(JSON.parse(answer.ok)).data);
    if (isRecord(repository)) {
      return {
        ok: asked.flatMap((_, at) => list(object(repository[`b${at}`]).nodes).flatMap(changeOf)),
      };
    }
  } catch {} // the text of gh's output is never logged
  return refused(texts.GITHUB_RUN_UNREADABLE);
}
