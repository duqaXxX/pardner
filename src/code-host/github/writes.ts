/**
 * `CodeHost.writesIn`: what a shell command wrote on GitHub, from its text and its output (design of
 * 2026-12-24, 5.2): `gh pr` and `gh issue` with a verb that writes, and `gh api` with a writing
 * method on an issue or a pull request. The number is the command's argument, or the one of an
 * address or of a sentence of success gh printed; of a command that failed, or with a write gh
 * refused, only what gh printed of an item counts. Where the two leave open whether a write
 * happened, or on which item, nothing is recorded: an address on a line that other programs share
 * is a command's own only where it can be told whose it is. A thread shows only what it did. The
 * verbs, their flags and what each prints with no terminal are gh 2.107.0's (cli/cli at tag
 * v2.107.0, `pkg/cmd/pr/`, `pkg/cmd/issue/`, `pkg/cmd/api/`). Pure: no process and no network.
 */
import { basename } from "node:path";
import { type ShellCall, type ShellWord, shellCalls, skipFlags } from "../../shell-commands.ts";
import type { Deed, ItemRef, ItemWrite, Place } from "../seam.ts";
import { addressKey, type Printed, printedIn, type Said } from "./printed.ts";
import {
  type Address,
  addressIn,
  GITHUB_HOST,
  isItemNumber,
  placeOf,
  repositoryKey,
  samePlace,
} from "./target.ts";

type Kind = ItemRef["kind"];
/** What an address is of: an item itself, or a comment or a review on it. */
type Form = "item" | "comment";

/** The repository a command is of: `named` when the command says it, `place` null when not known. */
interface Repository {
  readonly place: Place | null;
  readonly named: boolean;
}

/** An item a command names by its number. */
interface Target {
  readonly number: number;
  readonly kind: Kind;
  readonly repository: Repository;
}

/** What one gh command does, before its output is read. */
interface Aim {
  /** The command as gh's sentences are told apart by (`Said.verb`). */
  readonly verb: string;
  /** Empty for a command that only reads: the numbers it names are still its own. */
  readonly did: readonly Deed[];
  readonly targets: readonly Target[];
  /** The command names an item by no number that can be read, or makes one: the address says which. */
  readonly unnamed?: Target["kind"];
  /** What names no number may be several items, so it may print an address for each. */
  readonly several?: boolean;
  readonly repository: Repository;
  /** The kind of a printed address may differ: an issues' command also takes a pull request's number. */
  readonly either: boolean;
  /**
   * The addresses of the items it names that it may print: of a write the one it does print, of a
   * read any its output can hold.
   */
  readonly prints: readonly Form[];
  /** It makes an item: a number it names is not the one of the address it prints. */
  readonly creates?: boolean;
  /** The address is also read from the JSON `gh api` prints. */
  readonly json?: boolean;
  /** A read that may print the address of an item it does not name. */
  readonly reads?: boolean;
  /** Of a `view`: `bare` with no `--json`, which prints the item as text. */
  readonly view?: { readonly bare: boolean };
  /**
   * A request's command, `create` apart, that names no number: gh looks the branch's request up,
   * and says of a branch with none the same words whichever command asked.
   */
  readonly ofBranch?: boolean;
  /** A bare `view` with a command that makes an item right of its `||`. */
  readonly replaced?: boolean;
  /** No program that prints errors runs before it: one that stands before what it says is its own. */
  readonly leads?: boolean;
  /** A loop runs it, so it may say a sentence for each time round. */
  readonly looped?: boolean;
  /** A program that may print an address stands before it on the line. */
  readonly follows?: boolean;
  /** What it prints goes to a file or a variable, and no program after it can show it. */
  readonly hidden?: boolean;
}

interface Verb {
  readonly did: Deed;
  /** The flags that take a value, `name` or `name=x` with `x` its letter, beside `repo=R`. */
  readonly values?: string;
  readonly prints?: Form;
  readonly creates?: boolean;
}

const BODY = "body=b body-file=F";
const COMMENT: Verb = { did: "commented", values: `${BODY} attach`, prints: "comment" };
const CLOSE: Verb = { did: "closed", values: "comment=c" };
const REOPEN: Verb = { did: "reopened", values: "comment=c" };
const LOCK: Verb = { did: "edited", values: "reason=r" };
const UNLOCK: Verb = { did: "edited" };
const EDIT: Verb = {
  did: "edited",
  values: `title=t ${BODY} base=B milestone=m type parent attach add-reviewer remove-reviewer add-assignee remove-assignee add-label remove-label add-project remove-project add-sub-issue remove-sub-issue add-blocked-by remove-blocked-by add-blocking remove-blocking`,
  prints: "item",
};
const CREATE: Verb = {
  did: "opened",
  values: `title=t ${BODY} base=B head=H reviewer=r assignee=a label=l project=p milestone=m template=T recover type parent blocked-by blocking attach`,
  prints: "item",
  creates: true,
};

const PR_VERBS = new Map<string, Verb>([
  ["create", CREATE],
  ["new", CREATE],
  ["edit", EDIT],
  ["comment", COMMENT],
  ["review", { did: "reviewed", values: `${BODY} attach` }],
  ["ready", { did: "made ready" }],
  ["close", CLOSE],
  ["reopen", REOPEN],
  ["merge", { did: "merged", values: `${BODY} subject=t author-email=A match-head-commit` }],
  ["revert", { did: "opened", values: `title=t ${BODY}`, prints: "item", creates: true }],
  ["update-branch", { did: "edited" }],
  ["lock", LOCK],
  ["unlock", UNLOCK],
]);

const ISSUE_VERBS = new Map<string, Verb>([
  ["create", CREATE],
  ["new", CREATE],
  ["edit", EDIT],
  ["comment", COMMENT],
  ["close", { ...CLOSE, values: "comment=c reason=r duplicate-of" }],
  ["reopen", REOPEN],
  ["delete", { did: "deleted" }],
  ["transfer", { did: "transferred", prints: "item", creates: true }],
  ["lock", LOCK],
  ["unlock", UNLOCK],
  ["pin", { did: "edited" }],
  ["unpin", { did: "edited" }],
  ["develop", { did: "edited", values: "base=b name=n branch-repo worktree issue-repo=i" }],
]);

// `gh api`'s flags that take a value.
const API_VALUES =
  "method=X field=F raw-field=f header=H preview=p template=t jq=q hostname input cache";
const WRITING = new Set(["POST", "PATCH", "PUT", "DELETE"]);

// The flags before gh's command that take a value.
const REPO_FLAG = new Set(["-R", "--repo"]);
// The reads whose argument is an item, and the flags of a read that take a value.
const SELECTING = new Set(["view", "checks", "diff", "checkout"]);
const READ_VALUES = "json jq=q template=t";
// The fields of a read's `--json` that can hold the address of another item, `url` apart.
const HOLDING = new Set(
  "body comments reviews latestReviews parent subIssues blockedBy blocking closingIssuesReferences closedByPullRequestsReferences".split(
    " ",
  ),
);
// Those that can hold the address of a comment on the item.
const COMMENTS = ["comments", "reviews", "latestReviews"];
const NUMBER = /^#?([1-9]\d{0,9})$/;

interface Arguments {
  /** Every flag given, by its long name, or its letter when it takes no value; "true" for one with none. */
  readonly flags: readonly (readonly [name: string, value: ShellWord])[];
  readonly positionals: readonly ShellWord[];
}

const given: ShellWord = { value: "true", literal: true };

/** `words` as gh's flag parser (spf13/pflag) reads them, `values` naming the flags that take one. */
function argumentsOf(words: readonly ShellWord[], values: string): Arguments {
  const long = new Set<string>();
  const short = new Map<string, string>();
  for (const entry of values.split(" ")) {
    const [name = "", letter] = entry.split("=");
    long.add(name);
    if (letter !== undefined) short.set(letter, name);
  }
  const flags: [string, ShellWord][] = [];
  const positionals: ShellWord[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] as ShellWord;
    const { value, literal } = word;
    if (value === "--") {
      positionals.push(...words.slice(at + 1));
      break;
    }
    if (value.startsWith("--")) {
      const split = value.indexOf("=");
      const name = value.slice(2, split < 0 ? undefined : split);
      if (split >= 0) flags.push([name, { value: value.slice(split + 1), literal }]);
      else if (long.has(name)) flags.push([name, words[++at] ?? given]);
      else flags.push([name, given]);
    } else if (value.startsWith("-") && value.length > 1) {
      for (let letter = 1; letter < value.length; letter += 1) {
        const name = short.get(value[letter] as string);
        if (name === undefined) {
          flags.push([value[letter] as string, given]);
          continue;
        }
        const rest = value.slice(letter + 1).replace(/^=/, "");
        flags.push([name, rest === "" ? (words[++at] ?? given) : { value: rest, literal }]);
        break;
      }
    } else positionals.push(word);
  }
  return { flags, positionals };
}

const textsOf = (words: readonly ShellWord[]): string[] => words.map(({ value }) => value);

const last = (flags: Arguments["flags"], name: string): ShellWord | undefined =>
  flags.findLast(([flag]) => flag === name)?.[1];
const on = (flags: Arguments["flags"], ...names: string[]): boolean =>
  names.some((name) => ![undefined, "false"].includes(last(flags, name)?.value));

/**
 * The repository of a command, from `--repo`, else `GH_REPO`, else the one it ran in; null when it
 * is of another host than github.com.
 */
function repositoryOf(
  flag: ShellWord | undefined,
  env: ShellCall["env"],
  ran: Place | null,
): Repository | null {
  const host = env.get("GH_HOST")?.value ?? GITHUB_HOST;
  const stated = flag ?? env.get("GH_REPO");
  if (stated === undefined || stated.value === "") {
    return host === GITHUB_HOST ? { place: ran, named: false } : null;
  }
  // A variable: only an address gh prints can say which repository it was.
  if (!stated.literal) return { place: null, named: false };
  const { value } = stated;
  const parts = value.split("/").length;
  const url = value.includes(":") ? value : `https://${parts === 2 ? `${host}/` : ""}${value}`;
  const place = placeOf(url, ran);
  return place === null ? null : { place, named: true };
}

const numberOf = (text: string): number | null => {
  const number = Number(NUMBER.exec(text)?.[1] ?? 0);
  return isItemNumber(number) ? number : null;
};

/** The item a selector names: null for one that names no number, "foreign" for another host's URL. */
function selected(
  { value, literal }: ShellWord,
  kind: Kind,
  repository: Repository,
  ran: Place | null,
): Target | "foreign" | null {
  if (!literal) return null;
  if (/^https?:\/\//i.test(value)) {
    const address = addressIn(value, ran, true);
    if (address === null) return "foreign";
    const { place, number } = address;
    return { number, kind: address.kind, repository: { place, named: true } };
  }
  const number = numberOf(value);
  return number === null ? null : { number, kind, repository };
}

/** What a read may print: `prints` as an `Aim`'s, and `others` the addresses of items it does not name. */
interface Shown {
  readonly prints: readonly Form[];
  readonly others: boolean;
}

/** A command that writes nothing: the numbers it names are its own. */
const readAim = (
  targets: readonly Target[],
  repository: Repository,
  { prints, others }: Shown = { prints: [], others: false },
): Aim => ({ verb: "read", did: [], targets, repository, either: false, prints, reads: others });

/**
 * What the read `name` of `targets` with `flags` may print. It can go through another program
 * (`| jq -r`), so the fields it asks for say it; with none, a `view` prints the item's text as it was
 * written, and every other read no address on a line of its own.
 */
function shownBy(name: string, flags: Arguments["flags"], targets: readonly Target[]): Shown {
  const json = last(flags, "json");
  if (json?.literal === false) return { prints: ["item", "comment"], others: true };
  let fields = json?.value.split(",") ?? [];
  if (json === undefined && name === "view" && !on(flags, "web", "w")) {
    fields = on(flags, "comments", "c") ? ["body", "comments"] : ["body"];
  }
  const holding = fields.some((field) => HOLDING.has(field));
  const item = holding || fields.includes("url");
  return {
    prints: [
      ...(item ? (["item"] as const) : []),
      ...(COMMENTS.some((field) => fields.includes(field)) ? (["comment"] as const) : []),
    ],
    others: holding || (targets.length === 0 && item),
  };
}

/** The items `words` name, each selector read; null when one is of another host. */
function targetsOf(
  words: readonly ShellWord[],
  kind: Kind,
  repository: Repository,
  ran: Place | null,
): Target[] | null {
  const read = words.map((word) => selected(word, kind, repository, ran));
  if (read.includes("foreign")) return null;
  return read.filter((target): target is Target => target !== null && target !== "foreign");
}

/** What `gh pr` or `gh issue` with `words` does; null for none, or for another host's repository. */
function itemAim(
  group: "pr" | "issue",
  words: readonly ShellWord[],
  env: ShellCall["env"],
  ran: Place | null,
): Aim | null {
  const at = skipFlags(textsOf(words), 0, REPO_FLAG);
  const name = words[at]?.value ?? "";
  const verb = (group === "pr" ? PR_VERBS : ISSUE_VERBS).get(name);
  const { flags, positionals } = argumentsOf(
    words.toSpliced(at, 1),
    `repo=R ${verb === undefined ? READ_VALUES : (verb.values ?? "")}`,
  );
  const repository = repositoryOf(last(flags, "repo"), env, ran);
  if (repository === null) return null;
  const kind: Kind = group === "pr" ? "change" : "issue";
  const either = group === "issue";
  // `issue edit` takes several numbers, `transfer` a repository after its own, the others one.
  const selectors = verb === EDIT && group === "issue" ? positionals : positionals.slice(0, 1);
  const selected = verb !== undefined || SELECTING.has(name) ? selectors : [];
  const targets = targetsOf(selected, kind, repository, ran);
  if (targets === null) return null;
  const looksUp = verb === undefined ? SELECTING.has(name) : verb.creates !== true;
  const ofBranch = group === "pr" && targets.length === 0 && looksUp;
  if (verb === undefined) {
    const read = { ...readAim(targets, repository, shownBy(name, flags, targets)), ofBranch };
    if (name !== "view") return read;
    return { ...read, view: { bare: last(flags, "json") === undefined } };
  }
  const writes = !(
    on(flags, "help", "h", "dry-run") ||
    ((verb === CREATE || verb === COMMENT) && on(flags, "web", "w")) ||
    (name === "develop" && on(flags, "list", "l"))
  );
  if (!writes) return { ...readAim(targets, repository), ofBranch };
  const did: Deed[] =
    (verb === COMMENT && on(flags, "delete-last")) ||
    (name === "ready" && on(flags, "undo")) ||
    (name === "merge" && on(flags, "auto", "disable-auto"))
      ? ["edited"]
      : (verb === REOPEN || name === "close") && on(flags, "comment", "c")
        ? ["commented", verb.did]
        : [verb.did];
  const rest = {
    // gh words a draft's conversion apart from the marking ready.
    verb: `${group} ${name === "ready" && on(flags, "undo") ? "draft" : name}`,
    did,
    either,
    prints: verb.prints === undefined ? [] : [verb.prints],
  };
  if (verb.creates === true) {
    // A transfer's item is made in the repository it names, a revert's in the one of the request.
    let made = repository;
    if (name === "transfer") {
      const destination = repositoryOf(positionals[1], new Map(), ran);
      if (destination === null) return null;
      made = destination;
    } else if (name === "revert") made = targets[0]?.repository ?? repository;
    return { ...rest, targets: [], unnamed: kind, repository: made, creates: true, either: false };
  }
  // A selector that is no number (a branch, a variable, none) leaves it to what gh prints. Of an
  // issues' command gh takes a number or an address alone, so anything else written out is an error.
  const expanded = selectors.some((word) => !word.literal);
  const several = verb === EDIT && group === "issue" && expanded;
  const unnamed = targets.length === 0 && (selectors.length === 0 || expanded || group === "pr");
  return {
    ...rest,
    targets,
    repository,
    ofBranch,
    ...(unnamed || several ? { unnamed: kind } : {}),
    ...(several ? { several } : {}),
  };
}

/** A part of an API's path that gh cannot be read to get: a variable or a substitution. */
const EXPANDED = /[$`]/;
const SERIES = new Map<string, Kind>([
  ["issues", "issue"],
  ["pulls", "change"],
]);

/** What a writing request on `rest`, the path after the repository, does; null for one on no item. */
function requestDeed(
  method: string,
  rest: readonly string[],
  state: string | undefined,
): { readonly did: Deed; readonly prints?: Form } | null {
  const [series = "", number, sub] = rest;
  if (number === undefined) {
    return method === "POST" ? { did: "opened", prints: "item" } : null;
  }
  // A comment's own path names no item: what gh prints of an edited one does.
  if (number === "comments") {
    return rest.length === 3 && method === "PATCH" ? { did: "commented", prints: "comment" } : null;
  }
  if (sub === undefined) {
    if (method !== "PATCH" && method !== "POST") return null;
    const did = state === "closed" ? "closed" : state === "open" ? "reopened" : "edited";
    return { did, prints: "item" };
  }
  if (sub === "comments") return { did: "commented", prints: "comment" };
  if (series === "pulls") {
    if (sub === "merge") return method === "PUT" ? { did: "merged" } : null;
    if (sub === "reviews") return { did: "reviewed", prints: "comment" };
    return sub === "requested_reviewers" || sub === "update-branch" ? { did: "edited" } : null;
  }
  const edits = [
    "labels",
    "assignees",
    "lock",
    "reactions",
    "sub_issues",
    "sub_issue",
    "dependencies",
  ];
  return edits.includes(sub) ? { did: "edited" } : null;
}

/**
 * The repository of an API's path and what follows it; null for a path of none, or of another
 * host's. `{owner}` and `:owner` are gh's placeholders for the one it runs in, or `GH_REPO`'s.
 */
function pathOf(
  path: string,
  env: ShellCall["env"],
  ran: Place | null,
): { repository: Repository; rest: string[] } | null {
  const [root, ...parts] = path.split("/");
  if (root !== "repos") return null;
  const [owner = "", name = ""] = parts;
  // One variable may hold both the owner and the name, as `repos/$REPO/issues` does.
  const joined = EXPANDED.test(owner) && SERIES.has(name);
  const rest = parts.slice(joined ? 1 : 2);
  let repository: Repository | null;
  if (/^(\{owner\}|:owner)$/.test(owner)) repository = repositoryOf(undefined, env, ran);
  else if (joined || EXPANDED.test(owner + name)) repository = { place: null, named: false };
  else repository = repositoryOf({ value: `${owner}/${name}`, literal: true }, new Map(), ran);
  return repository === null ? null : { repository, rest };
}

/** What `gh api` with `words` does; null for another host's, or a write on no item. */
function apiAim(words: readonly ShellWord[], env: ShellCall["env"], ran: Place | null): Aim | null {
  const { flags, positionals } = argumentsOf(words, API_VALUES);
  if (on(flags, "help", "h")) return null;
  const host = last(flags, "hostname")?.value ?? env.get("GH_HOST")?.value ?? GITHUB_HOST;
  if (host !== GITHUB_HOST) return null;
  const endpoint = (positionals[0]?.value ?? "")
    .replace(/^https:\/\/api\.github\.com\//, "")
    .replace(/^\//, "")
    .replace(/\?.*$/s, "");
  const path = pathOf(endpoint, env, ran);
  const repository = path?.repository ?? { place: null, named: false };
  const rest = path?.rest ?? [];
  const [series = "", segment] = rest;
  const kind = SERIES.get(series);
  const number = numberOf(segment ?? "");
  const targets = kind === undefined || number === null ? [] : [{ number, kind, repository }];
  const fields = flags.filter(([flag]) => ["field", "raw-field"].includes(flag));
  const method =
    last(flags, "method")?.value.toUpperCase() ??
    (fields.length > 0 || last(flags, "input") !== undefined ? "POST" : "GET");
  // A GraphQL request is posted, and may print the address of any item it asks for.
  if (!WRITING.has(method) || endpoint === "graphql") {
    // The path of one item answers with that item's address; any other may answer with any.
    const own = targets.length > 0 && rest.length === 2;
    return readAim(targets, repository, {
      prints: own ? ["item"] : ["item", "comment"],
      others: !own,
    });
  }
  if (kind === undefined) return null;
  const either = kind === "issue";
  const state = fields.findLast(([, value]) => value.value.startsWith("state="))?.[1].value;
  const found = requestDeed(method, rest, state?.slice("state=".length));
  if (found === null) return null;
  const creates = segment === undefined;
  const commentPath = segment === "comments";
  const unnamed = creates || commentPath || EXPANDED.test(segment ?? "");
  return {
    verb: "api",
    did: [found.did],
    targets,
    ...(unnamed ? { unnamed: kind } : {}),
    repository,
    either: !creates && (either || commentPath),
    prints: found.prints === undefined ? [] : [found.prints],
    ...(creates ? { creates: true } : {}),
    json: true,
  };
}

function aimOf(call: ShellCall, ran: Place | null): Aim | null {
  const at = skipFlags(textsOf(call.args), 0, REPO_FLAG);
  const group = call.args[at]?.value;
  const words = call.args.toSpliced(at, 1);
  if (group === "api") return apiAim(words, call.env, ran);
  if (group === "search") {
    const { flags } = argumentsOf(words, READ_VALUES);
    return readAim([], { place: null, named: false }, shownBy(group, flags, []));
  }
  return group === "pr" || group === "issue" ? itemAim(group, words, call.env, ran) : null;
}

/** A read whose output holds no address of an item. */
const UNPRINTED = { prints: [], reads: false } as const;

/** What a line's gh commands aim at. */
interface Line {
  readonly aims: readonly Aim[];
  /** The line changes folder: a command that names no repository may be of another than the caller's. */
  readonly moved: boolean;
  /** A program other than gh may print an address of an item where the line's output shows it. */
  readonly shared: boolean;
}

const MOVING = new Set(["cd", "pushd", "popd"]);
// What often stands before a gh command and prints no error that could be taken for gh's.
const QUIET = new Set([...MOVING, "export", "set", "unset", "echo", "printf"]);

// The shell's own words and what else prints no line that is an address, whatever it is given.
const SILENT = new Set([
  ...MOVING,
  ..."export set unset local declare typeset for select case esac done fi read shift return exit".split(
    " ",
  ),
  ..."break continue wait trap true false : test [ [[ sleep mkdir rm cp mv touch chmod ln ls pwd date seq".split(
    " ",
  ),
]);
// git's commands that print no text of a commit or of a file on a line of its own. What a hook of
// theirs prints is not looked at.
const SILENT_GIT = new Set(
  "add am branch checkout cherry-pick clean clone commit fetch init merge mv pull push rebase reset restore revert rm stash status switch worktree rev-parse".split(
    " ",
  ),
);
const GIT_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
// Those that print what a pipeline gives them.
const FILTERS = new Set("awk cat cut grep head jq rg sed sort tail tee tr uniq wc".split(" "));
// A text a line of which may be an address once the shell has expanded it.
const ADDRESSED = /(?:^|\n|\\n)(?:https:|[`%]|\$(?![?#!$]))/;

/** Whether a program other than gh, given its own arguments alone, may print an address of an item. */
function mayPrint({ program, args }: ShellCall): boolean {
  if (!program.literal) return true;
  const name = basename(program.value);
  const words = textsOf(args);
  if (name === "echo" || name === "printf") {
    return ADDRESSED.test(words.filter((word) => !word.startsWith("-")).join(" "));
  }
  if (name === "git") return !SILENT_GIT.has(words[skipFlags(words, 0, GIT_VALUES)] ?? "");
  return name !== "gh" && !SILENT.has(name);
}

/** Those of `calls`, gh's apart, whose output is shown and may be an address of an item. */
function showing(calls: readonly ShellCall[]): Set<ShellCall> {
  const found = new Set<ShellCall>();
  // Whether what the pipeline being read carries may be one.
  let carried = false;
  for (const call of calls) {
    if (call.output === "kept") continue;
    const filter = call.fed && call.program.literal && FILTERS.has(basename(call.program.value));
    const may: boolean = filter ? carried : mayPrint(call);
    if (call.output === "shown" && may) found.add(call);
    carried = call.output === "piped" && (carried || may);
  }
  return found;
}

function lineOf(line: string, ran: Place | null): Line {
  const all = shellCalls(line, ["GH_HOST", "GH_REPO"]);
  const others = showing(all);
  const calls = all.filter(({ program }) => program.literal);
  const leading = calls.find(({ program }) => !QUIET.has(program.value));
  const aims: Aim[] = [];
  // Where in `aims` each gh call's aim is.
  const aimed = new Map<ShellCall, number>();
  let before = 0;
  for (const call of all) {
    if (others.has(call)) before += 1;
    if (!call.program.literal || basename(call.program.value) !== "gh") continue;
    const aim = aimOf(call, ran);
    if (aim === null) continue;
    // A command that makes an item right of a view's `||` ran where the view failed, unless the
    // output shows a view. A view that says which fields it prints keeps them: its address is the
    // one of an item that is there. A piped view's output may have lost the line that shows it.
    const view =
      call.insteadOf && call.insteadOf.output !== "piped" && aim.creates
        ? aimed.get(call.insteadOf)
        : undefined;
    if (view !== undefined && aims[view]?.view?.bare) {
      aims[view] = { ...(aims[view] as Aim), replaced: true };
    }
    aimed.set(call, aims.length);
    const hidden = call.output === "kept" && before === others.size;
    aims.push({
      ...aim,
      // A read nothing shows has printed no address that stands in the output.
      ...(hidden && aim.did.length === 0 && UNPRINTED),
      leads: call === leading,
      looped: call.looped,
      follows: before > 0,
      hidden,
    });
  }
  return {
    aims,
    moved: calls.some(({ program }) => MOVING.has(program.value)),
    shared: others.size > 0,
  };
}

/** Whether `place` is the repository of a command, named or not. */
const isOf = (repository: Repository, place: Place | null): boolean =>
  repository.place !== null && place !== null && samePlace(repository.place, place);

/** The repository a command names; empty for one of whichever it runs in, or of one not known. */
const namedKey = ({ place, named }: Repository): string =>
  named && place !== null ? repositoryKey(place) : "";

/** What a command does and where: two of one key read the same lines the same way. */
const aimKey = (aim: Aim): string =>
  [
    aim.verb,
    aim.did,
    aim.either,
    aim.prints,
    aim.json,
    aim.creates,
    aim.repository.named,
    aim.repository.place?.path,
    aim.unnamed,
    aim.several,
    aim.leads,
    aim.looped,
  ].join();

/** Whether an address can be of an item of `kind` in `repository`, as `aim` names it. */
const fits = (address: Address, aim: Aim, repository: Repository, kind: Kind): boolean =>
  (aim.either || address.kind === kind) && (!repository.named || isOf(repository, address.place));

/** Adds `value` to the list of `key`. */
function add<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [value]);
  else list.push(value);
}

/** gh's sentences, each told to the commands it can be of. */
class Sentences {
  readonly #moved: boolean;
  /** How many commands of a verb name an item, by verb, number and `namedKey`. */
  readonly #named = new Map<string, number>();
  /** The sentences of a verb: all, those of one number, of one repository, and of both. */
  readonly #of = new Map<string, Said[]>();
  /** Those that say of an item, by its number, that something was not done, whichever verb it was. */
  readonly #refusals = new Map<number, Said[]>();

  constructor({ aims, moved }: Line, said: readonly Said[]) {
    this.#moved = moved;
    for (const { verb, targets } of aims) {
      for (const { number, repository } of targets) {
        const key = `${verb} ${number} ${namedKey(repository)}`;
        this.#named.set(key, (this.#named.get(key) ?? 0) + 1);
      }
    }
    for (const one of said) {
      const { verb, number, place } = one;
      if (verb === null || place === null) {
        add(this.#refusals, number, one);
        continue;
      }
      const repository = repositoryKey(place);
      add(this.#of, verb, one);
      add(this.#of, `${verb} ${number}`, one);
      add(this.#of, `${verb} ${repository}`, one);
      add(this.#of, `${verb} ${number} ${repository}`, one);
    }
  }

  /**
   * Whether a command of `repository` may have written in another one: it does not say which, and
   * the line changes folder or names it by a variable, or the caller knows none.
   */
  #roams(repository: Repository): boolean {
    return !repository.named && (this.#moved || repository.place === null);
  }

  /** The repositories a command wrote `target` in; null when no sentence is of it. */
  of(aim: Aim, { number, repository }: Target): Place[] | null {
    const subject = `${aim.verb} ${number}`;
    const commands = this.#named.get(`${subject} ${namedKey(repository)}`) ?? 1;
    let own: readonly Said[];
    if (repository.named) own = this.#of.get(`${subject} ${namedKey(repository)}`) ?? [];
    else {
      // One of a repository another command of its verb names is that command's.
      const open = (this.#of.get(subject) ?? []).filter(
        ({ place }) => !this.#named.has(`${subject} ${place === null ? "" : repositoryKey(place)}`),
      );
      const here = open.filter(({ place }) => isOf(repository, place));
      const roams = this.#roams(repository) && (here.length === 0 || commands > 1);
      own = roams ? open : here;
      // In a fork's clone gh works on the parent, whatever its name. A sentence of it, or a
      // refusal, may be the command's or another program's: neither place is sure.
      if (own.length === 0 && open.length > 0) return [];
    }
    const refused = (this.#refusals.get(number) ?? []).some(
      ({ place }) => place === null || isOf(repository, place) || this.#roams(repository),
    );
    if (own.length === 0 && !refused) return null;
    // Each command says one thing of its item, so what follows is another program's: a log's.
    return own
      .slice(0, commands)
      .flatMap(({ wrote, place, late }) =>
        wrote && place !== null && !(late && aim.leads === true) ? [place] : [],
      );
  }

  /** The items a command that names no number wrote: none that another one names. */
  open({ verb, repository, leads }: Aim): readonly Said[] {
    const key = repository.named ? `${verb} ${namedKey(repository)}` : verb;
    const open = (this.#of.get(key) ?? []).filter(
      ({ wrote, number, place, late }) =>
        wrote &&
        place !== null &&
        !(late && leads === true) &&
        !this.#named.has(`${verb} ${number} `) &&
        !this.#named.has(`${verb} ${number} ${repositoryKey(place)}`),
    );
    if (repository.named) return open;
    const here = open.filter(({ place }) => isOf(repository, place));
    return here.length === 0 && this.#roams(repository) ? open : here;
  }
}

/** The addresses gh printed, each told to the commands it can be of. */
class Addresses {
  /** By form and number, the `namedKey` of each command that may have printed such an address. */
  readonly #printers = new Map<string, Set<string>>();
  /** The numbers of the items whose address a read may have printed. */
  readonly #read = new Set<number>();
  /**
   * By where they are read (`json` for `gh api`) and form, in the order they were printed: all, and
   * those of one repository.
   */
  readonly #listed = new Map<string, Address[]>();
  /** The same of one number, each address once. */
  readonly #numbered = new Map<string, Map<string, Address>>();

  constructor(aims: readonly Aim[], printed: Printed) {
    for (const { did, prints, targets } of aims) {
      for (const form of prints) {
        for (const { number, repository } of targets) {
          const key = `${form} ${number}`;
          const printers = this.#printers.get(key) ?? new Set();
          this.#printers.set(key, printers.add(namedKey(repository)));
          if (did.length === 0 && form === "item") this.#read.add(number);
        }
      }
    }
    for (const [from, addresses] of [
      ["lines", printed.lines],
      ["json", printed.json],
    ] as const) {
      for (const address of addresses) {
        const key = `${from} ${address.comment ? "comment" : "item"}`;
        add(this.#listed, key, address);
        add(this.#listed, `${key} ${repositoryKey(address.place)}`, address);
        const same = this.#numbered.get(`${key} ${address.number}`) ?? new Map();
        this.#numbered.set(`${key} ${address.number}`, same.set(addressKey(address), address));
      }
    }
  }

  /** Where `aim`'s address is read: undefined when it prints none. */
  #key({ json, prints: [form] }: Aim): string | undefined {
    return form === undefined ? undefined : `${json === true ? "json" : "lines"} ${form}`;
  }

  /** Whether a read may have printed the address of the item `number`. */
  read(number: number): boolean {
    return this.#read.has(number);
  }

  /**
   * The address `aim` printed for `target`; null for none, "unsure" when there is one that the
   * command which names its repository may have printed.
   */
  of(aim: Aim, { number, kind, repository }: Target): Address | "unsure" | null {
    const found = [...(this.#numbered.get(`${this.#key(aim)} ${number}`)?.values() ?? [])].filter(
      (one) => fits(one, aim, repository, kind),
    );
    // gh chooses the repository itself when the command names none: a fork's parent.
    const printers = this.#printers.get(`${aim.prints[0]} ${number}`);
    const own =
      found.find(({ place }) => isOf(repository, place)) ??
      found.find(({ place }) => repository.named || !printers?.has(repositoryKey(place)));
    return own ?? (found.length > 0 ? "unsure" : null);
  }

  /** Those a command of `aim`'s form may have printed, in their order. */
  listed(aim: Aim): readonly Address[] {
    const named = namedKey(aim.repository);
    return this.#listed.get(`${this.#key(aim)}${named === "" ? "" : ` ${named}`}`) ?? [];
  }

  /** Whether a command that names the item of `address` may have printed it. */
  claimed({ comment, number, place }: Address): boolean {
    const printers = this.#printers.get(`${comment ? "comment" : "item"} ${number}`);
    return printers !== undefined && (printers.has("") || printers.has(repositoryKey(place)));
  }
}

/** The commands of a line that name no number and what stands there for them, over one form of address. */
interface Rivals {
  commands: number;
  /** How many of them may have printed several addresses. */
  many: number;
  /** One of them makes an item. */
  creates: boolean;
  readonly effects: Set<string>;
  readonly addresses: Set<Address>;
  /** The `addressKey` of each. */
  readonly items: Set<string>;
}

/** Where the giving out of the addresses of `Rivals` stands. */
interface Turn {
  /** Nothing says which command has which. */
  readonly unclear: boolean;
  /** The commands that have not had theirs yet, and the addresses that are left. */
  waiting: number;
  left: number;
}

/**
 * Whether it is open which of `rivals` printed which address. Commands of one effect say the same
 * of an item whichever printed it, unless gh refused one and another program printed what is there.
 * A request that is there already is such a refusal, of a command that makes one.
 */
function contested(
  { commands, many, creates, effects, addresses, items }: Rivals,
  { refused, existing }: Printed,
  shared: boolean,
  reads: boolean,
): boolean {
  if (shared && (refused || (creates && existing.size > 0))) return true;
  if (effects.size < 2) return false;
  return (
    // One of them printed nothing. An address may be the read's that follows them.
    addresses.size < commands + (reads ? 1 : 0) ||
    (shared && items.size > 1) ||
    (many > 0 && refused) ||
    (many > 1 && addresses.size > commands)
  );
}

/**
 * The addresses of each command that names no number: those left when every command has taken its
 * own in the order they ran, one each, or all that a loop or several items made. Where a program
 * other than gh may have printed them, only a command before it is sure of its own, which is then
 * the first; one after it takes an address when there are no more than the commands can have made.
 */
function ownAddresses(
  { aims, shared }: Line,
  printed: Printed,
  addresses: Addresses,
  unsure: boolean,
): Map<Aim, readonly Address[]> {
  const own = new Map<Aim, readonly Address[]>();
  // The first command after which an address may be a read's: the ones before it have the first.
  const reading = aims.findIndex(({ reads }) => reads === true);
  const reads = reading >= 0;
  if (reads && unsure) return own;
  const pools = new Map<string, readonly Address[]>();
  const rivals = new Map<Form, Rivals>();
  const asking: { aim: Aim; key: string; pool: readonly Address[]; of: Rivals; many: boolean }[] =
    [];
  for (const aim of reads ? aims.slice(0, reading) : aims) {
    const { did, unnamed, creates, hidden } = aim;
    const [form] = aim.prints;
    if (did.length === 0 || unnamed === undefined || form === undefined || hidden) continue;
    const of = rivals.get(form) ?? {
      commands: 0,
      many: 0,
      creates: false,
      effects: new Set(),
      addresses: new Set(),
      items: new Set(),
    };
    const key = aimKey(aim);
    let pool = pools.get(key);
    if (pool === undefined) {
      pool = addresses
        .listed(aim)
        .filter(
          (address) =>
            !addresses.claimed(address) &&
            !(creates === true && printed.existing.has(addressKey(address))) &&
            fits(address, aim, aim.repository, unnamed),
        );
      pools.set(key, pool);
      for (const address of pool) {
        of.addresses.add(address);
        of.items.add(addressKey(address));
      }
    }
    if (pool.length === 0) continue;
    const many = (aim.looped === true || aim.several === true) && !shared && !reads;
    of.commands += 1;
    of.many += Number(many);
    of.creates ||= creates === true;
    of.effects.add(did.join());
    rivals.set(form, of);
    asking.push({ aim, key, pool, of, many });
  }
  const turns = new Map<Rivals, Turn>(
    [...rivals.values()].map((of) => [
      of,
      {
        unclear: contested(of, printed, shared, reads),
        waiting: of.commands,
        left: of.addresses.size,
      },
    ]),
  );
  const taken = new Set<Address>();
  const next = new Map<string, number>();
  for (const { aim, key, pool, of, many } of asking) {
    const turn = turns.get(of) as Turn;
    turn.waiting -= 1;
    if (turn.unclear) continue;
    const { commands, addresses: all, items } = of;
    if (aim.follows === true && (items.size > commands || all.size < commands)) continue;
    const mine: Address[] = [];
    let index = next.get(key) ?? 0;
    // A loop leaves one to each command after it.
    while (index < pool.length && (many ? turn.left > turn.waiting : mine.length === 0)) {
      const address = pool[index++] as Address;
      if (taken.has(address)) continue;
      taken.add(address);
      turn.left -= 1;
      mine.push(address);
    }
    next.set(key, index);
    own.set(aim, mine);
  }
  return own;
}

/** The writes of a line, read with what gh printed; `failed` when the command did. */
function writesOf(line: Line, printed: Printed, failed: boolean): ItemWrite[] {
  const { aims } = line;
  // A write gh refused hides which of the others were made, as a failed command does.
  const unsure = failed || printed.refused;
  const sentences = new Sentences(line, printed.said);
  const addresses = new Addresses(aims, printed);
  const reads = aims.some((aim) => aim.reads === true);
  const own = ownAddresses(line, printed, addresses, unsure);
  const writes = new Map<string, ItemWrite>();
  const record = (place: Place, kind: Kind, number: number, did: readonly Deed[]): void => {
    for (const one of did) {
      const key = `${repositoryKey(place)} ${kind} ${number} ${one}`;
      writes.set(key, { place, kind, number, did: one });
    }
  };
  // A command repeated writes nothing new, and reading it once keeps the cost linear.
  const seen = new Set<string>();
  const first = (key: string): boolean => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  // The sentences of the commands that name no number: each is one command's.
  const opened = new Map<string, readonly Said[]>();
  const heard = new Set<Said>();
  const hearing = new Map<string, number>();
  for (const aim of aims) {
    const { did, targets, unnamed } = aim;
    if (did.length === 0) continue;
    // Which of several branches was up to date is not said.
    if (aim.verb === "pr update-branch" && printed.upToDate) continue;
    const key = aimKey(aim);
    for (const target of targets) {
      const { number, kind, repository } = target;
      if (!first(`${key} ${kind} ${number} ${namedKey(repository)}`)) continue;
      const spoken = sentences.of(aim, target);
      if (spoken !== null) {
        for (const place of spoken) record(place, kind, number, did);
        continue;
      }
      // Where a write was refused, an item's address may be the one a read of it printed.
      const borrowed = unsure && aim.prints[0] === "item" && (reads || addresses.read(number));
      const address = borrowed ? "unsure" : addresses.of(aim, target);
      if (address === "unsure") continue;
      if (address !== null) record(address.place, address.kind, number, did);
      else if (!unsure && repository.place !== null) record(repository.place, kind, number, did);
    }
    if (unnamed === undefined) continue;
    // Outside a loop a command says one sentence: what else stands there is another program's.
    const { named, place } = aim.repository;
    const where = place === null ? "" : repositoryKey(place);
    const asked = `${aim.verb} ${named} ${where} ${aim.leads}`;
    const list = opened.get(asked) ?? sentences.open(aim);
    opened.set(asked, list);
    let from = hearing.get(asked) ?? 0;
    while (from < list.length) {
      const one = list[from++] as Said;
      if (heard.has(one) || one.place === null) continue;
      heard.add(one);
      record(one.place, unnamed, one.number, did);
      if (aim.looped !== true) break;
    }
    hearing.set(asked, from);
    for (const { place: at, kind, number } of own.get(aim) ?? []) record(at, kind, number, did);
  }
  return [...writes.values()];
}

/** `CodeHost.writesIn`. */
export function writesIn(
  command: string,
  output: string,
  failed: boolean,
  place: Place | null,
): readonly ItemWrite[] {
  const line = lineOf(command, place);
  if (!line.aims.some(({ did }) => did.length > 0)) return [];
  const printed = printedIn(output, place);
  // Which command was refused a branch's request is not said, so it is known only of the line's
  // one such command, run once.
  const [sole, ...rest] = line.aims.filter((aim) => aim.ofBranch);
  const refused = printed.noRequest && rest.length === 0 && sole?.looped !== true ? sole : null;
  const aims = line.aims.map((aim) =>
    (aim.view && aim === refused) || (aim.replaced && !printed.viewed)
      ? { ...aim, ...UNPRINTED }
      : aim,
  );
  return writesOf({ ...line, aims }, printed, failed);
}
