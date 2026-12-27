/**
 * A repository whose configuration names programs. A shell command of the agent can write a
 * repository's configuration, or report a repository of its own making to the thread's socket, and
 * the daemon's git runs there, outside any sandbox of the agent's: it must run none of them.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { git, gitEnv, shimGit } from "../../support/git-layouts.ts";
import { A, head, World } from "./world.ts";

const LIMIT = { timeout: 60_000 };

/** A program that leaves `name` in the file `ran` when something runs it. */
function marker(folder: string, ran: string, name: string): string {
  const path = join(folder, name);
  writeFileSync(path, `#!/bin/sh\necho ${name} >> '${ran}'\nexit 1\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A world whose thread has made a signed commit that waits to be read. */
async function waiting(t: TestContext) {
  const world = new World("files");
  const repo = world.repo("app");
  world.open(repo);
  const programs = join(world.root, "programs");
  mkdirSync(programs);
  const ran = join(world.root, "ran");
  const signer = join(programs, "signer");
  writeFileSync(
    signer,
    "#!/bin/sh\ncat >/dev/null\necho '[GNUPG:] SIG_CREATED ' >&2\nprintf -- '-----BEGIN PGP SIGNATURE-----\\n\\nx\\n-----END PGP SIGNATURE-----\\n'\n",
  );
  chmodSync(signer, 0o755);
  let open = () => {};
  world.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  t.after(() => open());
  const running = await world.start(
    A,
    `echo a > a; git add a; git -c gpg.program='${signer}' commit -S -qm a`,
    repo,
  );
  assert.equal((await running.done).code, 0);
  const hooks = join(programs, "hooks");
  mkdirSync(hooks);
  for (const hook of ["post-index-change", "reference-transaction", "pre-auto-gc"]) {
    marker(hooks, ran, hook);
  }
  const program = (name: string) => marker(programs, ran, name);
  const configure = (text: string) => appendFileSync(join(repo, ".git/config"), text);
  return {
    world,
    repo,
    ran,
    hooks,
    program,
    configure,
    /** Reads what waits, and says which programs ran. */
    async read(): Promise<string> {
      open();
      await world.recorder.settled();
      return existsSync(ran) ? readFileSync(ran, "utf8") : "";
    },
  };
}

test(
  "no program the repository's configuration names is run while it is read",
  LIMIT,
  async (t) => {
    const made = await waiting(t);
    const { program } = made;
    const hash = head(made.repo);
    made.configure(`
[core]
	fsmonitor = ${program("fsmonitor")}
	hooksPath = ${made.hooks}
	pager = ${program("pager")}
	sshCommand = ${program("ssh")}
	alternateRefsCommand = ${program("alternate-refs")}
	askPass = ${program("askpass")}
	editor = ${program("editor")}
[log]
	showSignature = true
[gpg]
	program = ${program("gpg")}
[pager]
	reflog = ${program("pager-reflog")}
	name-rev = ${program("pager-name-rev")}
	for-each-ref = ${program("pager-for-each-ref")}
[diff]
	external = ${program("diff")}
[credential]
	helper = !${program("credential")}
`);
    // The signature is there to be verified: a log asked plainly runs the program.
    execFileSync("git", ["log", "-1"], {
      cwd: made.repo,
      env: gitEnv(),
      stdio: "ignore",
    });
    assert.ok(existsSync(made.ran), "the configuration names programs git runs");
    rmSync(made.ran);
    assert.equal(await made.read(), "");
    assert.equal(made.world.recorded(hash)?.held, true);
  },
);

/** A partial clone that lacks an object, its remotes naming programs; reads it and says which ran. */
async function fetching(t: TestContext, { beforeRead = () => {} } = {}): Promise<string> {
  const made = await waiting(t);
  const { program, repo } = made;
  const lacking = head(repo, "HEAD~1");
  const bare = git(repo, "remote", "get-url", "origin");
  // A partial clone by its configuration, with each way a remote has of naming a program.
  git(repo, "config", "remote.origin.url", "ssh://example.invalid/app.git");
  made.configure(`
[core]
	sshCommand = ${program("ssh")}
[protocol "ext"]
	allow = always
[remote "origin"]
	promisor = true
[remote "helper"]
	url = ext::${program("ext")}
	promisor = true
[remote "local"]
	url = ${bare}
	uploadpack = ${program("uploadpack")}
	promisor = true
`);
  rmSync(join(repo, ".git/objects", lacking.slice(0, 2), lacking.slice(2)));
  // The log of `HEAD` asked plainly fetches what it lacks, and runs what the remotes name.
  execFileSync("git", ["reflog", "show", "HEAD"], { cwd: repo, env: gitEnv(), stdio: "ignore" });
  assert.ok(existsSync(made.ran), "the configuration names programs a fetch runs");
  rmSync(made.ran);
  beforeRead();
  return made.read();
}

test("an object the repository lacks is fetched from no remote", LIMIT, async (t) => {
  assert.equal(await fetching(t), "");
});

// `GIT_NO_LAZY_FETCH` came with git 2.45: an older git is kept from a transport by the other
// variable of `NO_FETCH` alone.
test(
  "a git that does not know GIT_NO_LAZY_FETCH runs no program a remote names either",
  LIMIT,
  async (t) => {
    const older = () => shimGit(t, "unset GIT_NO_LAZY_FETCH");
    assert.equal(await fetching(t, { beforeRead: older }), "");
  },
);
