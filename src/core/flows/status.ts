/**
 * `/status` typed in the channel: its folder, then one line per thread of the channel that holds
 * a session, live or not, and what a stop waits for when one is under way. The answer is a
 * notice, small like the rest of the daemon's own lines (the owner, 2026-10-19: the marks read
 * too large at full size).
 */
import type { ListedSession } from "../../agent/seam.ts";
import type { SessionStatus } from "../../chat/seam.ts";
import { oneLine, TITLE_LIMIT } from "../reply/words.ts";
import type { ThreadSession } from "../sessions/session.ts";
import type { ThreadState } from "../state.ts";
import * as texts from "../texts.ts";
import { fill } from "../texts.ts";
import type { FlowDeps, Talk } from "./talk.ts";

/**
 * The rows one answer shows, newest first; the older ones are counted. A notice is one line of
 * small text with a limit, and each row carries a link.
 */
export const STATUS_ROWS = 10;

/** How long ago, in one unit, as a channel's `/status` says it of a session at rest. */
export function ago(seconds: number): string {
  const whole = Math.trunc(seconds);
  if (whole < 60) return "just now";
  if (whole < 3600) return `${Math.floor(whole / 60)}m ago`;
  if (whole < 86400) return `${Math.floor(whole / 3600)}h ago`;
  return `${Math.floor(whole / 86400)}d ago`;
}

/** A status that says how a turn ended, or null for any other. */
function outcome(status: SessionStatus | null | undefined): SessionStatus | null {
  return status === "done" || status === "error" ? status : null;
}

/** The answer to `/status` typed in `channel`; null when the channel is bound to nothing. */
export type ChannelStatus = (channel: string) => Promise<string | null>;

/** The second part of that answer while a stop waits for work: what it waits for; null otherwise. */
export function channelWaits(talk: Talk): ChannelStatus {
  return async (channel) => {
    const waits = await talk.restartWaits(channel);
    return waits ? [texts.RESTART_WAITS_HEADER, waits].join("\n") : null;
  };
}

/** One thread the answer may show: what is kept of it, and its session when that is live. */
interface Shown {
  readonly thread: string;
  readonly stored: ThreadState;
  readonly live: ThreadSession | null;
  readonly info: ListedSession | undefined;
  /** Seconds since the epoch: the session's last message, else when the thread was opened. */
  readonly when: number;
}

export function channelStatus(deps: FlowDeps, talk: Talk): ChannelStatus {
  const { chat, state, sessions } = deps;

  async function row(
    channel: string,
    channelDirectory: string | null,
    shown: Shown,
  ): Promise<string> {
    const { thread, stored, live, info } = shown;
    const title = info === undefined ? "" : oneLine(info.title, TITLE_LIMIT);
    const label = chat.escape(title, "notice") || texts.STATUS_CHANNEL_SESSION;
    const linked = await talk.noticeLink({ channel, thread }, label);
    let status: SessionStatus;
    let activity: string;
    // How long the session has rested: said of one at rest alone.
    let since = "";
    if (live?.doing === "waiting") {
      status = "waiting";
      activity = texts.DOING_WAITING;
    } else if (live?.doing === "working") {
      status = "working";
      activity = texts.DOING_WORKING;
    } else {
      // At rest, live or closed, the row says how its last turn ended, as the root's mark does.
      status = outcome(stored.status) ?? outcome(stored.ended) ?? "done";
      if (info?.lastModified) {
        // In milliseconds, and by now the time of the session's last message (dated below).
        since = fill(texts.STATUS_CHANNEL_SINCE, {
          ago: ago(deps.now() - info.lastModified / 1000),
        });
      }
      activity = texts.DOING_IDLE + since;
    }
    const mark = chat.capabilities.rootStatus ? chat.statusMark?.(status) : undefined;
    let line =
      mark === undefined
        ? fill(texts.STATUS_CHANNEL_ROW, { link: linked, activity })
        : fill(texts.STATUS_CHANNEL_MARKED_ROW, { mark, link: linked, since });
    if (live?.runningKinds) {
      line += ` · ${fill(texts.RUNNING, { counts: live.runningKinds })}`;
    }
    // The mode in force: plan replaces bypass while it lasts, and only a live session has it.
    if (live?.planning) line += texts.STATUS_CHANNEL_PLAN;
    else if (live === null ? stored.bypass === true : live.bypassInForce) {
      line += texts.STATUS_CHANNEL_BYPASS;
    }
    const directory = live?.directory ?? stored.directory;
    if (directory !== channelDirectory) {
      line += fill(texts.STATUS_CHANNEL_FOLDER, { directory: chat.code(directory, "notice") });
    }
    return line;
  }

  return async (channel) => {
    const record = state.channel(channel);
    if (record === null) return null;
    const lines = [
      record.directory === null
        ? texts.STATUS_CHANNEL_NO_FOLDER
        : fill(texts.STATUS_CHANNEL_HEADER, { directory: chat.code(record.directory, "notice") }),
    ];
    const live = new Map(
      sessions.sessionsOf(channel).map((session) => [session.threadId, session]),
    );
    // Every thread that holds a session, and a live one whose
    // session has no id yet (its start is still under way): a restart closes every session, and an
    // answer of live ones alone was empty right after one (the owner, 2026-10-19).
    const threads = state
      .threads()
      .filter(
        ([id, thread, stored]) => id === channel && (stored.sessionId !== null || live.has(thread)),
      )
      .map(([, thread, stored]) => [thread, stored] as const);
    if (threads.length === 0) {
      lines.push(texts.STATUS_CHANNEL_EMPTY);
    } else {
      // Dated by the session's last message, not by its file: Claude Code writes entries with no
      // timestamp to a transcript when it connects the session again, so a session idle for 16
      // minutes read `just now` (seen 2026-10-07). One that cannot be listed is shown untitled.
      const known = await sessions.listed(
        threads.map(([, stored]) => stored),
        { dated: true },
      );
      const all: Shown[] = threads.map(([thread, stored]) => {
        const info = stored.sessionId === null ? undefined : known.get(stored.sessionId);
        const opened = chat.openedAt({ channel, thread }) ?? 0;
        return {
          thread,
          stored,
          live: live.get(thread) ?? null,
          info,
          when: info?.lastModified ? info.lastModified / 1000 : opened,
        };
      });
      all.sort((a, b) => b.when - a.when);
      const shown = all.slice(0, STATUS_ROWS);
      lines.push(...(await Promise.all(shown.map((s) => row(channel, record.directory, s)))));
      if (all.length > shown.length) {
        lines.push(fill(texts.STATUS_CHANNEL_MORE, { count: all.length - shown.length }));
      }
    }
    return lines.join("\n");
  };
}
