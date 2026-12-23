/**
 * What the view of an agent is given of its run (#617): the bot, the thread the agent ran in and what the step's line says of it. The
 * view reads no history of the thread.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { isClosed, type LineFields, type LineStatus } from "../../shared/reading/message.ts";
import type { WorkLine } from "../../shared/reading/thread.ts";
import { isStop } from "../../shared/rows/line.ts";

export interface AgentContent {
  /** The bot that wrote the line, which is asked. */
  readonly bot: Hex;
  readonly about: { readonly channel: Hex; readonly thread: string };
  /** Absent for a run the line does not name: the view then draws what the line says. */
  readonly run?: string;
  readonly task: string;
  readonly agentType?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly threadTitle?: string;
  readonly status?: LineStatus;
  /** The step's line ended by a stop, the owner's or a restart's. */
  readonly stopped?: boolean;
  readonly calls?: number;
}

/**
 * What the view of the agent whose line holds `fields` is opened with. A thread's line closes when its agent ends; the line of a
 * background launch in a subagent's record (`inRecord`) is complete at the launch, so it says nothing of the end.
 */
export function agentViewOf(
  fields: LineFields,
  from: Pick<AgentContent, "bot" | "about" | "threadTitle">,
  inRecord = false,
): AgentContent {
  const { bot, about, threadTitle } = from;
  const { run, agentType, model, effort, calls, status, output } = fields;
  return {
    bot,
    about,
    ...(run !== undefined && { run }),
    task: fields.agent ?? fields.title,
    ...(agentType !== undefined && { agentType }),
    ...(model !== undefined && { model }),
    ...(effort !== undefined && { effort }),
    ...(threadTitle && { threadTitle }),
    ...(!(inRecord && fields.background && status === "complete") && { status }),
    ...(status !== undefined && isClosed(status) && isStop(output) && { stopped: true }),
    ...(calls > 0 && { calls }),
  };
}

/** Shows the agent of `line`, a step of a thread or of another agent, where the click on it was. */
export type OpenAgent = (line: WorkLine) => void;
