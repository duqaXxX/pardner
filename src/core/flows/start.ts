/**
 * A thread's start: its session connected and what it starts with applied before the first
 * prompt. Nothing is asked: each field is the choice kept from the thread's first prompt, else the
 * channel's default, read against the models the agent lists.
 */
import type { ThreadRef } from "../../chat/seam.ts";
import { SessionClosed, SessionGone } from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { choiceOf, DEFAULT, type StartChoice } from "../setup.ts";
import type { FlowDeps } from "./talk.ts";

/**
 * The modes `session` starts with, which need no model list. A mode the agent has no word for
 * reads as `normal`, as plan with bypass after it does for an agent with no plan mode; with no
 * bypass, it is plan alone. Bypass after the plan is kept only with plan, and an off the owner
 * said also with neither.
 */
function startModes(deps: FlowDeps, session: ThreadSession): Pick<StartChoice, "mode" | "bypass"> {
  const wanted = session.wantedStart();
  const { permissionModes } = deps.agent.capabilities;
  const mode =
    wanted.mode !== "normal" && permissionModes[wanted.mode] === null ? "normal" : wanted.mode;
  const kept =
    permissionModes.bypass !== null &&
    mode !== "bypass" &&
    (mode === "plan" || wanted.bypass === false);
  const bypass = kept ? wanted.bypass : undefined;
  return { mode, ...(bypass !== undefined && { bypass }) };
}

/**
 * What `session` starts with, field by field. A value the agent does not list reads as `default`
 * (`choiceOf`); an agent that lists no models takes an effort from its own levels; the modes as
 * `startModes` reads them.
 */
export function startChoice(deps: FlowDeps, session: ThreadSession): StartChoice {
  const wanted = session.wantedStart();
  const { capabilities } = deps.agent;
  const checked = choiceOf(session.models, { ...wanted, bypass: false });
  const effort = capabilities.models
    ? checked.effort
    : capabilities.effortLevels.includes(wanted.effort)
      ? wanted.effort
      : DEFAULT;
  return { model: checked.model, effort, ...startModes(deps, session) };
}

/**
 * Connect the thread's session, then apply its start choice. The session to send the message on,
 * which can be another object than `asked` when that one closed meanwhile. The choice is kept on
 * the session until its first prompt is queued, so a start that is undone (a hold's Cancel, a
 * stop) is applied again by the next message. The whole start holds the session's setup lock, so
 * a `/bypass-permissions` or `/plan` typed while it connects waits for it. A `signal` aborted during the
 * connect (the owner's stop) ends the start before anything is applied.
 */
export async function startSession(
  deps: FlowDeps,
  ref: ThreadRef,
  asked: ThreadSession,
  signal: AbortSignal,
): Promise<ThreadSession> {
  let connected = false;
  const start = (session: ThreadSession) =>
    session.start(
      () => startModes(deps, session),
      async () => {
        await session.ensureConnected();
        connected = true;
        return startChoice(deps, session);
      },
      signal,
    );
  try {
    await start(asked);
    return asked;
  } catch (error) {
    // Only a close before the choice: one during its apply is the start's own failure.
    if (!(error instanceof SessionClosed) || connected) throw error;
  }
  // Closed during the downloads before this: the retry of the submit never sees this step, so
  // the thread's fresh session is looked up here, as it does.
  const fresh = deps.sessions.get(ref.channel, ref.thread);
  if (fresh === null) throw new SessionGone(deps.names);
  await start(fresh);
  return fresh;
}
