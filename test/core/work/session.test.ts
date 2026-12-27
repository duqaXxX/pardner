/**
 * The register through the sessions: what a session's command, another thread's, the owner's `!`
 * and the owner in his terminal record, with the plain agent, the memory chat and real git in the
 * channel's folder.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { ThreadGit, ThreadRef, ThreadWorkSink } from "../../../src/chat/seam.ts";
import { botStateSource } from "../../../src/core/bot-state.ts";
import { git } from "../../support/git-layouts.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { call, PlainAgent, say } from "../../support/plain-agent.ts";
import { PLAIN_REMOTE, PlainHost } from "../../support/plain-host.ts";
import { shortTempDirSync } from "../../support/temp.ts";
import { MessagesWorld } from "../flows/messages-world.ts";
import { anHourAgo, commit, shell, terminal, until } from "./shell.ts";
import { lookup } from "./world.ts";

const LIMIT = { timeout: 60_000 };
/** A plain agent that trusts every folder: the core reads no repository for one with no record. */
const trusting = (options: ConstructorParameters<typeof PlainAgent>[0] = {}) =>
  new PlainAgent({ ...options, trust: { repository: lookup, trusted: () => true } });

const COMMIT = "git -c user.name=alice -c user.email=alice@example.com commit --allow-empty -qm x";

/** A world whose channel is bound to a repository with one commit and no `origin`. */
async function world(
  t: Parameters<typeof MessagesWorld.make>[0],
  agent: PlainAgent,
  host = new PlainHost(),
) {
  const made = await MessagesWorld.make(t, {
    agent,
    botState: true,
    hosts: [host],
    stateDir: shortTempDirSync("pt-"),
  });
  git(made.folder, "init", "-q", "-b", "main");
  terminal(commit("first"), made.folder, anHourAgo());
  return made;
}

const hashes = (made: MessagesWorld, ref: ThreadRef) =>
  made.state
    .thread(ref.channel, ref.thread)
    ?.register?.repositories.flatMap(({ commits }) => commits.map(({ hash }) => hash)) ?? [];

const head = (made: MessagesWorld) => git(made.folder, "rev-parse", "HEAD");

/** A shell command of a session: `script` in `folder` with the variables the session was given. */
const runs =
  (script: string, folder: string) =>
  async (_signal: AbortSignal, variables: Readonly<Record<string, string>>) => {
    const { code, stderr } = await shell(script, folder, { ...variables }).done;
    assert.equal(code, 0, stderr);
  };

/** Waits for `ready`: what a command did is read after its process ends. */
async function read(made: MessagesWorld, ready: () => boolean, what: string): Promise<void> {
  await made.settle();
  await made.sessions.recorder.settled();
  await until(ready, what);
}

test(
  "a session's command records its commit in its thread, not one made by hand meanwhile",
  LIMIT,
  async (t) => {
    const agent = trusting();
    const made = await world(t, agent);
    let mine = "";
    agent.next(
      call(
        "run",
        { line: "git commit" },
        {
          runs: async (signal, variables) => {
            await runs(commit("a"), made.folder)(signal, variables);
            mine = head(made);
            // While the call still runs.
            terminal(commit("own"), made.folder);
          },
        },
      ),
      say("done"),
    );
    const ref = await made.opened();
    await read(made, () => hashes(made, ref).length > 0, "no commit was recorded");
    assert.deepEqual(hashes(made, ref), [mine]);
    assert.notEqual(head(made), mine);
  },
);

test("two threads of a folder each record their own session's commit", LIMIT, async (t) => {
  const agent = trusting();
  const made = await world(t, agent);
  agent.next(
    call("run", { line: "git commit" }, { runs: runs(commit("a"), made.folder) }),
    say("a"),
  );
  const first = await made.opened();
  await read(made, () => hashes(made, first).length > 0, "no commit of the first");
  const a = head(made);
  agent.next(
    call("run", { line: "git commit" }, { runs: runs(commit("b"), made.folder) }),
    say("b"),
  );
  const second = await made.opened();
  await read(made, () => hashes(made, second).length > 0, "no commit of the second");
  assert.deepEqual(hashes(made, first), [a]);
  assert.deepEqual(hashes(made, second), [head(made)]);
});

test("the owner's ! command records its commit", LIMIT, async (t) => {
  const agent = trusting({ shell: {} });
  const made = await world(t, agent);
  const ref = await made.opened();
  const sending = made.says(`!${COMMIT}`, ref.thread);
  const asked = await made.asked("shell", ref);
  agent.next(say("noted"));
  await made.chat.as(OWNER).answers(asked.requestId, { type: "shell", run: true });
  await sending;
  await read(made, () => hashes(made, ref).length > 0, "no commit was recorded");
  assert.deepEqual(hashes(made, ref), [head(made)]);
});

test("what the session's and the ! commands wrote on the host is recorded", LIMIT, async (t) => {
  const agent = trusting({ shell: {} });
  const host = new PlainHost();
  host.written = [
    { place: { host: "plain.example", path: "a/b/c" }, kind: "change", number: 5, did: "opened" },
  ];
  const made = await world(t, agent, host);
  agent.next(
    call("run", { line: "plain-cli open" }, { output: "opened 5" }),
    // Its output is the launch's text: the command has not done anything yet.
    call("run", { line: "plain-cli later" }, { output: "running", background: true }),
    say("done"),
  );
  const ref = await made.opened();
  await read(made, () => host.lines.length > 0, "the command was not read");
  assert.deepEqual(
    host.lines.map(({ command, output, failed }) => [command, output, failed]),
    [["plain-cli open", "opened 5", false]],
  );
  const items = () =>
    made.state
      .thread(ref.channel, ref.thread)
      ?.register?.repositories.flatMap((repository) => repository.items) ?? [];
  assert.deepEqual(
    items().map(({ number, did }) => [number, did]),
    [[5, ["opened"]]],
  );
  // The shell finds no such program: what it says is the command's output, and it failed.
  const sending = made.says("!plain-cli close", ref.thread);
  const asked = await made.asked("shell", ref);
  agent.next(say("noted"));
  await made.chat.as(OWNER).answers(asked.requestId, { type: "shell", run: true });
  await sending;
  await read(made, () => host.lines.length > 1, "the ! command was not read");
  assert.equal(host.lines[1]?.command, "plain-cli close");
  assert.equal(host.lines[1]?.failed, true);
  assert.match(host.lines[1]?.output ?? "", /plain-cli/);
});

test("a ! command gives each stream its lines, and a cut output as a failure", LIMIT, async (t) => {
  const host = new PlainHost();
  const agent = trusting({ shell: {} });
  const made = await world(t, agent, host);
  agent.next(say("ready"));
  const ref = await made.opened();
  // `: plain-cli` runs nothing: a line with the host's program in it is what is read.
  const runs_ = async (command: string, count: number) => {
    const sending = made.says(`!${command}`, ref.thread);
    const asked = await made.asked("shell", ref);
    agent.next(say("noted"));
    await made.chat.as(OWNER).answers(asked.requestId, { type: "shell", run: true });
    await sending;
    await read(made, () => host.lines.length === count, "the ! command was not read");
    return host.lines[count - 1];
  };
  const both = await runs_("plain-cli() { printf a; printf b >&2; }; plain-cli", 1);
  assert.deepEqual([both?.output, both?.failed], ["a\nb", false]);
  const long = await runs_("plain-cli() { seq 1 20000; }; plain-cli", 2);
  assert.equal(long?.failed, true);
});

test(
  "git remote add in a session brings the channel's state with the repository",
  LIMIT,
  async (t) => {
    const agent = trusting();
    const made = await world(t, agent);
    const pokes = () => made.chat.botStates.filter((each) => each.of === "channel" && each.check);
    const line = `git remote add origin ${PLAIN_REMOTE}`;
    agent.next(call("run", { line }, { runs: runs(line, made.folder) }), say("done"));
    await made.opened();
    await read(made, () => pokes().length > 0, "no check of the folder was asked for");
    // The check the chat was told to ask for, as it asks: the folder's repository has a host now.
    const source = botStateSource({
      state: made.state,
      sessions: made.sessions,
      agent,
      hosts: [new PlainHost()],
      clock: made.clock,
      usage: () => null,
    });
    const told: unknown[] = [];
    await source.channel(made.channel, true, (channel) => told.push(channel));
    assert.partialDeepStrictEqual(told, [{ github: true }]);
  },
);

test("the bot's stop reads what has ended, and its sockets go with it", LIMIT, async (t) => {
  const agent = trusting();
  const made = await world(t, agent);
  let socket = "";
  agent.next(
    call(
      "run",
      { line: "git commit" },
      {
        runs: async (signal, variables) => {
          socket = (variables.GIT_TRACE2_EVENT ?? "").replace(/^af_unix:stream:/, "");
          await runs(commit("a"), made.folder)(signal, variables);
        },
      },
    ),
    say("done"),
  );
  const ref = await made.opened();
  await made.settle();
  await made.sessions.closeAll();
  assert.deepEqual(hashes(made, ref), [head(made)]);
  assert.ok(socket !== "" && !existsSync(socket), socket);
});

// The daemon ends a stop that reports no progress for `SHUTDOWN_LIMIT_SECONDS`, and the wait for
// the readings is most of that.
test("the stop reports progress before it waits for the readings", LIMIT, async (t) => {
  const made = await world(t, trusting());
  const order: string[] = [];
  made.sessions.recorder.stop = async () => {
    order.push("wait");
  };
  await made.sessions.closeAll(() => order.push("progress"));
  assert.deepEqual(order, ["progress", "wait"]);
});

/**
 * A channel bound to a repository of the plain host, with one thread that committed in it, and a chat
 * that keeps what each thread did.
 */
async function hosted(t: Parameters<typeof MessagesWorld.make>[0]) {
  const agent = trusting();
  const made = await world(t, agent);
  git(made.folder, "remote", "add", "origin", PLAIN_REMOTE);
  const told = new Map<string, ThreadGit>();
  (made.provider as { threadWork?: ThreadWorkSink }).threadWork = {
    told: (ref) => told.get(ref.thread),
    tell: async (ref, threadGit) => {
      told.set(ref.thread, threadGit);
    },
  };
  agent.next(
    call("run", { line: "git commit" }, { runs: runs(commit("a"), made.folder) }),
    say("a"),
  );
  const ref = await made.opened();
  const panel = () => told.get(ref.thread)?.repositories[0]?.panel;
  await read(made, () => panel() === true, "the repository was not told as served");
  const settled = async () => {
    await made.settle();
    await made.sessions.recorder.settled();
  };
  return { agent, made, panel, settled };
}

/** A repository with one commit whose `origin` is another project of the plain host. */
function another(): string {
  const folder = shortTempDirSync("pt-");
  git(folder, "init", "-q", "-b", "main");
  terminal(commit("first"), folder, anHourAgo());
  git(folder, "remote", "add", "origin", "https://plain.example/another/group/project.git");
  return folder;
}

test(
  "binding the channel to another repository tells its threads the panel no longer serves the old one",
  LIMIT,
  async (t) => {
    const { made, panel, settled } = await hosted(t);
    assert.equal(await made.sessions.bind(made.channel, another()), true);
    await settled();
    assert.equal(panel(), undefined);
    assert.equal(await made.sessions.bind(made.channel, made.folder), true);
    await settled();
    assert.equal(panel(), true);
  },
);

test("removing the channel's folder tells its threads the panel serves none", LIMIT, async (t) => {
  const { made, panel, settled } = await hosted(t);
  assert.equal(made.sessions.unbind(made.channel), true);
  await settled();
  assert.equal(panel(), undefined);
});

test(
  "a session's start tells the channel's other threads what the panel serves",
  LIMIT,
  async (t) => {
    const { agent, made, panel, settled } = await hosted(t);
    // By hand, so no command of a thread is seen.
    git(made.folder, "remote", "set-url", "origin", "https://elsewhere.example/x/y.git");
    agent.next(say("b"));
    await made.opened("second");
    await settled();
    assert.equal(panel(), undefined);
  },
);
