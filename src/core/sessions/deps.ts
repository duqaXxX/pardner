/** What every session of the process shares. */
import type { AgentBackend } from "../../agent/seam.ts";
import type { ChatProvider } from "../../chat/seam.ts";
import type { Clock } from "../../clock.ts";
import type { CodeHost } from "../../code-host/seam.ts";
import type { Holds } from "../hold.ts";
import type { LoginState } from "../login-state.ts";
import type { Approvals } from "../requests.ts";
import type { StateStore } from "../state.ts";
import type { UsageCache } from "../turn-end.ts";

export interface SessionDeps {
  /** The chat each session writes its thread through. */
  readonly chat: ChatProvider;
  /** The agent each session starts: its sessions, its listing, its record of trust. */
  readonly agent: AgentBackend;
  /** The code host modules: the place a repository's `origin` names, for a thread's register. */
  readonly hosts: readonly CodeHost[];
  readonly state: StateStore;
  /**
   * The instance's state directory, for the sockets and scripts of the threads' marks; with none,
   * no thread is marked and nothing is recorded.
   */
  readonly stateDir?: string;
  readonly approvals: Approvals;
  /** The account's usage limits; null for an agent that has none (`usageLimits`). */
  readonly usage: UsageCache | null;
  /** Whether the agent holds a valid login, shared by every session and the model watch. */
  readonly login: LoginState;
  /** Kept in memory only, shared with the handlers of the hold's buttons. */
  readonly holds: Holds;
  /**
   * The time every wait of a session goes by (`INJECTED_TURN_WAIT`, `STOP_TAIL_WAIT`,
   * `IDLE_CLOSE_SECONDS`, `DRAIN_POLL_SECONDS`): a test crosses them without waiting.
   */
  readonly clock: Clock;
  /**
   * Whether another process of this machine is updating pardner now (the machine's update lock
   * is held): no agent process starts then, since the copy it would start from is
   * being replaced. Never rejects. Absent: none is.
   */
  readonly updating?: () => Promise<boolean>;
  /** Milliseconds since the epoch, for the time left to a limit's reset; `Date.now` when absent. */
  readonly now?: () => number;
  /** `GIT_TIMEOUT` (milliseconds) of the turn-end message's git, unless a test raises it. */
  readonly gitTimeout?: number;
  /** `TASKS_KEPT`, unless a test lowers it. */
  readonly tasksKept?: number;
  /** `TASK_REPLIES_KEPT`, unless a test lowers it. */
  readonly taskRepliesKept?: number;
}
