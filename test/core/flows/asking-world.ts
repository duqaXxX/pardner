/**
 * What the tests of the asking flows share: `asking()` over the memory chat and a real
 * `SessionManager` driving a scripted agent, in a folder of its own. The owner and somebody else
 * act through the memory chat, which checks who acted before anything reaches the core; the
 * inbound the chat is started with records every answer that reached it.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { AgentBackend } from "../../../src/agent/seam.ts";
import type {
  ChatInbound,
  ChatProvider,
  MessageId,
  OwnerAnswer,
  ThreadRef,
} from "../../../src/chat/seam.ts";
import { type Asking, asking } from "../../../src/core/flows/asking.ts";
import { Inbound } from "../../../src/core/flows/inbound.ts";
import { type FlowDeps, Talk } from "../../../src/core/flows/talk.ts";
import { Holds } from "../../../src/core/hold.ts";
import { LoginState } from "../../../src/core/login-state.ts";
import { Approvals } from "../../../src/core/requests.ts";
import { SessionManager } from "../../../src/core/sessions/manager.ts";
import type { ThreadSession } from "../../../src/core/sessions/session.ts";
import { StateStore } from "../../../src/core/state.ts";
import { namesOf } from "../../../src/core/texts.ts";
import type { UsageCache } from "../../../src/core/turn-end.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import {
  type MemoryChat,
  memoryChat,
  OWNER,
  type ShownMessage,
} from "../../support/memory-chat.ts";
import { NO_SYNC } from "../../support/no-sync.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { STATE_MODULES } from "../../support/state-modules.ts";

/** One answer that reached the core. */
export interface Reached {
  readonly ref: ThreadRef;
  readonly requestId: string;
  readonly answer: OwnerAnswer;
  readonly message: MessageId | null;
}

export interface WorldOptions {
  /** The agent: the plain one by default. */
  readonly agent?: AgentBackend;
  /**
   * An earlier world, to play a restart of the daemon: its folder, chat and channel stay, and
   * `state.json` is read again from the disk. The folder is then the earlier world's to remove.
   */
  readonly restartOf?: AskingWorld;
  /** The chat takes the bot's state: the calls of its sink are in `chat.botStates`. */
  readonly botState?: boolean;
  /** The chat names a thread's origins and takes cut work up again. */
  readonly resumes?: boolean;
  /** The chat's replies take the daemon's steps (`ReplySink.step`). */
  readonly steps?: boolean;
  /** The chat draws the activity line: `showActivity` is recorded. */
  readonly activityLine?: boolean;
  /** The thread chat has no `showRunning`: it draws no list of what still runs. */
  readonly noRunningList?: boolean;
  /** The usage cache the sessions share; none by default. */
  readonly usage?: UsageCache;
  /** Whether another process is updating pardner (`SessionDeps.updating`); no by default. */
  readonly updating?: () => Promise<boolean>;
  /** The sessions' time, in milliseconds since the epoch (`SessionDeps.now`); the machine's when absent. */
  readonly now?: () => number;
}

export class AskingWorld {
  readonly folder: string;
  readonly chat: MemoryChat;
  readonly agent: AgentBackend;
  readonly state: StateStore;
  readonly approvals: Approvals;
  readonly holds = new Holds();
  readonly sessions: SessionManager;
  readonly flows: Asking;
  readonly channel: string;
  /** What `inbound.answer` was called with, in order. */
  readonly reached: Reached[] = [];
  /** The core's side of the chat's inbound half, as the provider calls it. */
  readonly inbound: ChatInbound;
  /** The stop of the daemon. */
  readonly stopping = new AbortController();
  readonly clock = new FakeClock();
  readonly provider: ChatProvider;

  private constructor(
    folder: string,
    chat: MemoryChat,
    provider: ChatProvider,
    agent: AgentBackend,
    earlier: AskingWorld | undefined,
    usage: UsageCache | null,
    updating: (() => Promise<boolean>) | undefined,
    now: (() => number) | undefined,
  ) {
    this.folder = folder;
    this.chat = chat;
    this.agent = agent;
    this.state = new StateStore(join(folder, "state.json"), {
      modules: STATE_MODULES,
      sync: NO_SYNC,
    });
    if (earlier === undefined) {
      this.channel = chat.openChannel("work");
      this.state.bind(this.channel, folder);
    } else this.channel = earlier.channel;
    const names = namesOf(agent, provider);
    this.approvals = new Approvals();
    this.provider = provider;
    this.sessions = new SessionManager({
      chat: this.provider,
      agent,
      hosts: [],
      state: this.state,
      approvals: this.approvals,
      holds: this.holds,
      login: new LoginState(this.provider, () => usage),
      usage,
      clock: this.clock,
      ...(updating !== undefined && { updating }),
      ...(now !== undefined && { now }),
    });
    const deps: FlowDeps = {
      chat: this.provider,
      agent,
      hosts: [],
      sessions: this.sessions,
      state: this.state,
      approvals: this.approvals,
      holds: this.holds,
      names,
      allowedRoot: folder,
      shellCommands: true,
      stopped: this.stopping.signal,
      now: () => this.clock.time(),
      clock: this.clock,
    };
    this.flows = asking(deps, new Talk(deps));
    const answers = this.flows.answers;
    const flows = new Inbound({
      answer: async (ref, requestId, answer, message) => {
        this.reached.push({ ref, requestId, answer, message });
        return answers.answer(ref, requestId, answer, message);
      },
    });
    this.inbound = flows;
  }

  /** A world over the memory chat, with the plain agent unless `options.agent` names another. */
  static async make(t: TestContext, options: WorldOptions = {}): Promise<AskingWorld> {
    const earlier = options.restartOf;
    const folder =
      earlier?.folder ?? realpathSync(mkdtempSync(join(tmpdir(), "pardner-test-asking-")));
    const chat =
      earlier?.chat ??
      memoryChat({
        botState: options.botState === true,
        steps: options.steps === true,
        resumes: options.resumes === true,
        activityLine: options.activityLine === true,
        running: options.noRunningList !== true,
      });
    const provider = await chat.build({
      variables: {},
      allowedRoot: folder,
      hosts: "GitHub",
      scratchDir: join(folder, "scratch"),
      clock: { sleep: async () => {}, time: () => 1_780_000_000 },
      steady: { sleep: async () => {}, time: () => 1_780_000_000 },
      images: undefined,
    });
    const world = new AskingWorld(
      folder,
      chat,
      provider,
      options.agent ?? new PlainAgent(),
      earlier,
      options.usage ?? null,
      options.updating,
      options.now,
    );
    await provider.start(world.inbound);
    t.after(async () => {
      await world.sessions.closeAll();
      await provider.stop();
      // A restart shares the folder with the world it replays: that one removes it.
      if (earlier === undefined) rmSync(folder, { recursive: true, force: true });
    });
    return world;
  }

  /** A new thread of the channel, with its live session as a top-level message would open it. */
  thread(): { readonly ref: ThreadRef; readonly session: ThreadSession } {
    const ref = this.chat.openThread(this.channel);
    const session = this.sessions.open(ref.channel, ref.thread);
    if (session === null) throw new Error("the channel is not bound");
    return { ref, session };
  }

  /** The live session of an existing thread, as its next message would open it. */
  session(ref: ThreadRef): ThreadSession {
    const session = this.sessions.open(ref.channel, ref.thread);
    if (session === null) throw new Error("the channel is not bound");
    return session;
  }

  /** The requests the owner can still answer, in the thread. */
  open(ref: ThreadRef) {
    return this.chat.requests().filter((r) => r.ref.thread === ref.thread);
  }

  /** What the thread shows, as text. */
  shown(ref: ThreadRef): readonly string[] {
    return this.chat.texts(ref.channel, ref.thread);
  }

  messages(ref: ThreadRef): readonly ShownMessage[] {
    return this.chat.messages(ref.channel, ref.thread);
  }

  /** Waits until `ref` has an open request of `type` and returns it. */
  async asked(ref: ThreadRef, type: string) {
    for (let round = 0; round < 200; round += 1) {
      const found = this.open(ref).find((r) => r.request.type === type);
      if (found !== undefined) return found;
      await settledTurn();
    }
    throw new Error(`no ${type} request was asked in ${ref.thread}`);
  }

  /** The owner answers the open request, through the memory chat. */
  answers(requestId: string, answer: OwnerAnswer): Promise<boolean | null> {
    return this.chat.as(OWNER).answers(requestId, answer);
  }
}
