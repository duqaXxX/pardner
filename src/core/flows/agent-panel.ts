/**
 * The transcript of a subagent, for the app's view of it (`ChatInbound.panelAgent`): its record
 * as the agent module reads it, held until it says something the view does not have, the run
 * over or not. An event of the run and a change of the record wake it. No session or turn is
 * reached.
 */
import { createHash } from "node:crypto";
import type { AgentRecord } from "../../agent/seam.ts";
import type { AgentFacts, AgentPanel, AgentPanelEntry, ChatInbound } from "../../chat/seam.ts";
import { cutLines } from "../../text.ts";
import { versionedName } from "../models.ts";
import { recordedLine } from "../reply/call-line.ts";
import { Previews } from "../reply/previews.ts";
import type { AgentRuns, RunEnd } from "../sessions/agent-runs.ts";
import * as texts from "../texts.ts";
import type { FlowDeps } from "./talk.ts";

// The most of a prompt, an instruction, a text or a report an answer holds, in bytes of UTF-8.
const TEXT_BYTES = 64 * 1024;
// The words of an outcome, as the view shows them.
const OUTCOMES = {
  completed: "finished",
  failed: "failed",
  stopped: "stopped",
  killed: "stopped",
} as const;

const cut = (text: string): string =>
  cutLines(text, TEXT_BYTES, { size: (part) => Buffer.byteLength(part) });

/**
 * Whether a text of the record says `report`: also one before an instruction, which a run
 * resumed in a terminal leaves after the end the bot knows.
 */
function says(record: AgentRecord, report: string): boolean {
  return record.entries.some(
    (entry) => entry.type === "text" && entry.text.trim() === report.trim(),
  );
}

/** The answer for `record` as it stands, from the entries `have` says the view holds. */
function answerOf(
  previews: Previews,
  record: AgentRecord,
  at: {
    readonly have: string | null;
    readonly live: boolean;
    readonly end: RunEnd | undefined;
    readonly modelName: (id: string) => string;
  },
): AgentPanel {
  const spoken = record.entries.findLastIndex((entry) => entry.type === "instruction");
  let open: number | undefined;
  let calls = 0;
  const entries: AgentPanelEntry[] = record.entries.map((entry, index) => {
    if (entry.type !== "call") {
      const report = entry.type === "text" && entry.report === true;
      return { is: entry.type, text: cut(entry.text), ...(report && { report: true as const }) };
    }
    calls += 1;
    const over = !at.live || index < spoken;
    // A launch whose agent has no record yet gets its run later.
    if (entry.result === null || entry.agent?.awaited) open ??= index;
    const line = recordedLine(previews, entry, {
      cwd: record.folder,
      over,
      modelName: at.modelName,
    });
    return { is: "call", id: entry.callId, line };
  });
  // The report the run handed back since it was last spoken to, whatever it wrote after it.
  const handed = record.entries.findLastIndex(
    (entry, index) => index > spoken && entry.type === "text" && entry.report === true,
  );
  // The leading entries no later answer changes. A call with no result, a launch waiting for its
  // run and a report handed back, which moves to the end with the run, can each still change: a
  // record is written after its run's end, and a run can start again.
  const from = Math.min(open ?? entries.length, handed >= 0 ? handed : entries.length);
  if (!at.live && handed >= 0) entries.push(...entries.splice(handed, 1));
  // The end can come before the record holds the last words: the report it carried says them.
  const report = at.end?.report ?? null;
  if (report !== null && !says(record, report)) entries.push({ is: "text", text: cut(report) });
  const status = at.live ? "running" : at.end && OUTCOMES[at.end.outcome];
  const facts: AgentFacts = {
    ended: !at.live,
    ...(status !== undefined && { status }),
    calls,
    tokens: record.tokens,
    ...(record.start !== null && { start: record.start }),
    ...(record.end !== null && { end: record.end }),
    ...(record.model !== null && { model: at.modelName(record.model) }),
    ...(record.effort !== null && { effort: record.effort }),
    ...(record.folder !== null && { folder: record.folder }),
  };
  const state = createHash("sha256")
    .update(JSON.stringify([entries, facts]))
    .digest("base64url");
  const have = `${from}.${state}`;
  const base = Math.min(Number(/^(\d{1,9})\./.exec(at.have ?? "")?.[1] ?? 0), from);
  return { base, have, facts, entries: entries.slice(base) };
}

/** `ChatInbound.panelAgent` over the thread's runs and the agent's records. */
export function panelAgent(deps: FlowDeps): NonNullable<ChatInbound["panelAgent"]> {
  const previews = new Previews(deps.agent.tools);
  // By asker and run: what answers the request held there now.
  const holds = new Map<string, () => void>();
  return async (about, request, signal) => {
    const { channel, thread } = about;
    const stored = thread === undefined ? null : deps.state.thread(channel, thread);
    if (thread === undefined || stored === null) return { refusal: texts.PANEL_NO_FOLDER };
    const read = deps.agent.agentRecord?.bind(deps.agent);
    if (read === undefined) return { refusal: texts.AGENT_NO_TRANSCRIPT };
    let forced = false;
    // Ends the wait of the turn under way.
    let wake = () => {};
    const key = `${request.asker} ${request.run}`;
    const answerNow = () => {
      forced = true;
      wake();
    };
    holds.get(key)?.();
    holds.set(key, answerNow);
    const over = AbortSignal.any([signal, deps.stopped]);
    const dropped = () => wake();
    over.addEventListener("abort", dropped, { once: true });
    let unwatchRuns: (() => void) | undefined;
    let unwatchRecord: (() => void) | null | undefined;
    // The runs of the thread's session, and the last end any of them told of this run.
    let runs: AgentRuns | null = null;
    let ended: RunEnd | undefined;
    try {
      for (;;) {
        // Each turn watches before it reads, so that nothing falls between the two.
        const woken = new Promise<void>((resolve) => {
          wake = resolve;
        });
        unwatchRuns?.();
        unwatchRecord?.();
        // Looked up anew: an idle close or a restart of the session makes new ones. A closed
        // session has none and a new one knows nothing of it, so the old ones say how it ended.
        const before = runs?.end(request.run);
        runs = deps.sessions.agentRuns(channel, thread) ?? runs;
        unwatchRuns = runs?.watch(request.run, wake);
        // A new watch each turn replaces one that failed or whose file was renamed.
        unwatchRecord = await deps.agent.watchAgentRecord?.(stored.directory, request.run, wake);
        if (over.aborted) return undefined;
        const record = await read(stored.directory, request.run);
        if (over.aborted) return undefined;
        const live = runs?.isLive(request.run) === true;
        ended = live ? undefined : (runs?.end(request.run) ?? before ?? ended);
        if (record !== null) {
          const answer = answerOf(previews, record, {
            have: request.have,
            live,
            end: ended,
            modelName: (id) => versionedName(deps.sessions.models, id),
          });
          if (forced || answer.have !== request.have) return answer;
        } else if (forced || (!live && request.have === null)) {
          // A forced request is answered whatever there is: the app dropped it already.
          return { refusal: texts.AGENT_NO_TRANSCRIPT };
        }
        await woken;
        if (over.aborted) return undefined;
      }
    } finally {
      unwatchRuns?.();
      unwatchRecord?.();
      over.removeEventListener("abort", dropped);
      if (holds.get(key) === answerNow) holds.delete(key);
    }
  };
}
