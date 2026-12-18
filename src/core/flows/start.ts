/**
 * A thread's start: its session connected and what it starts with applied before the first
 * prompt. Nothing is asked: each field is the choice kept from the thread's first prompt, else the
 * channel's default, read against the models the agent lists.
 */
import type { ThreadRef } from "../../chat/seam.ts";
import { SessionClosed, SessionGone } from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import { type Choice, choiceOf, DEFAULT, DEFAULT_CHOICE } from "../setup.ts";
import type { FlowDeps } from "./talk.ts";

/**
 * What `session` starts with, field by field. A value the agent does not list reads as `default`
 * (`choiceOf`); an agent that lists no models takes an effort from its own levels, and a mode it
 * has no word for reads as `normal`, as plan with bypass after it does for an agent with no plan
 * mode; with no bypass, it is plan alone. The advisor is kept as stored, by an agent that has one: a
 * list that later lacks it is the agent's to ignore.
 */
export function startChoice(deps: FlowDeps, session: ThreadSession): Choice {
  const wanted =
    session.startChoice ?? deps.state.channel(session.channelId)?.defaults ?? DEFAULT_CHOICE;
  const { capabilities } = deps.agent;
  const checked = choiceOf(session.models, { ...wanted, bypass: false });
  const effort = capabilities.models
    ? checked.effort
    : capabilities.effortLevels.includes(wanted.effort)
      ? wanted.effort
      : DEFAULT;
  const mode =
    wanted.mode !== "normal" && capabilities.permissionModes[wanted.mode] === null
      ? "normal"
      : wanted.mode;
  // Bypass after the plan only where plan is set and the agent has a bypass: never bypass alone.
  const bypass =
    mode === "plan" && wanted.bypass === true && capabilities.permissionModes.bypass !== null;
  const advisor = capabilities.advisor ? wanted.advisor : undefined;
  return {
    model: checked.model,
    effort,
    mode,
    ...(bypass && { bypass: true as const }),
    ...(advisor !== undefined && { advisor }),
  };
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
    session.start(async () => {
      // First what an earlier, unsent start left: the session it changed is dropped, so the
      // connect below reads the folder's own mode again.
      await session.forgetSetup();
      await session.ensureConnected();
      connected = true;
      return startChoice(deps, session);
    }, signal);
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
