/**
 * `/bind`, typed or picked from the list of folders: which folder a channel's next thread
 * starts in. The core decides which folders the list holds and what the answer says; the chat
 * draws the list.
 */
import type { ChannelBind, ListPick, MessageId } from "../../chat/seam.ts";
import { compareCodePoints } from "../../text.ts";
import { errorName } from "../../values.ts";
import { type Refusal, resolveDirectory, untrustedNotice } from "../sessions/directory.ts";
import {
  DirectoryMissing,
  type DirectoryUnavailable,
  DirectoryUnreadable,
  DirectoryUntrusted,
} from "../sessions/errors.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import type { BindFlow, Tell } from "./contract.ts";
import { type FlowDeps, isCancelled, logger, type Talk } from "./talk.ts";

/**
 * The answer to a bind: what keeps a session from starting in the folder, if anything
 * (`BIND_UNAVAILABLE` keeps priority: what would stop every session there matters more than
 * where an existing thread's session lives), else the old folders existing threads keep working
 * in, if any. `code` is the chat's, for a folder shown as typed (`ChatProvider.code`).
 */
export function boundText(
  directory: string,
  unavailable: DirectoryUnavailable | null,
  oldFolders: readonly string[],
  code: (text: string) => string,
): string {
  if (unavailable !== null) {
    return fill(texts.BIND_UNAVAILABLE, {
      directory: code(directory),
      reason: unavailable.message,
    });
  }
  if (oldFolders.length === 0) {
    return fill(texts.BIND_OK, { directory: code(directory) });
  }
  const old = oldFolders.map(code).join(", ");
  return fill(texts.BIND_OK_ELSEWHERE, { directory: code(directory), old });
}

/** A folder picked from the list, and what follows `/bind <folder>`. */
export interface Binding extends BindFlow {
  /** The pick of a folder from a list `list()` posted. */
  picked(pick: Extract<ListPick, { type: "folder" }>): Promise<void>;
}

// What the owner is told for each reason a typed path binds nothing.
const REFUSALS: Readonly<Record<Refusal, string>> = {
  missing: texts.BIND_MISSING,
  file: texts.BIND_FILE,
  outside: texts.BIND_OUTSIDE,
};

/** The state a folder check names; null for an unavailability this reply has no word for. */
export function stateOf(unavailable: DirectoryUnavailable | null): ChannelBind["state"] | null {
  if (unavailable === null) return "usable";
  if (unavailable instanceof DirectoryUntrusted) return "untrusted";
  if (unavailable instanceof DirectoryMissing) return "missing";
  if (unavailable instanceof DirectoryUnreadable) return "unreadable";
  return null;
}

export function binding(deps: FlowDeps, talk: Talk): Binding {
  const { agent, chat, sessions, state, names, allowedRoot } = deps;
  const code = (text: string): string => chat.code(text, "notice");
  /** A typed word's answer: a notice of the channel, drawn under the prompt it answers. */
  const inChannel =
    (channel: string, answers?: MessageId): Tell =>
    (text, bind) =>
      talk.inChannel(channel, text, answers, bind);

  /**
   * An answer to a bind, with the channel's folder as stored and its state, when it has one. The
   * stored folder is read last and `tell` follows with no await between (a notice takes its
   * place among the channel's lines at the call, `ChannelChat.notice`), so of two binds in flight
   * the last reply names the folder the store ends with. A check awaits, so a folder changed
   * meanwhile is read again. A refusal always reaches the owner: a check that fails sends the text alone.
   * `appliedOn` is the folder a bind took effect on, which the answer says applied only while the
   * store still holds it: a bind another one replaced meanwhile answers with the other's folder.
   */
  const reply = async (
    channel: string,
    text: string,
    tell: Tell,
    known?: { directory: string; unavailable: DirectoryUnavailable | null },
    appliedOn: string | null = null,
  ): Promise<void> => {
    let checked = known;
    for (;;) {
      const folder = state.channel(channel)?.directory ?? null;
      if (folder === null) return tell(text);
      if (checked?.directory === folder) {
        const bindState = stateOf(checked.unavailable);
        return tell(
          text,
          bindState === null
            ? undefined
            : { folder, state: bindState, applied: folder === appliedOn },
        );
      }
      try {
        checked = { directory: folder, unavailable: await sessions.unavailable(folder) };
      } catch (error) {
        if (isCancelled(error)) throw error;
        logger.warning(`could not check the bound folder for a bind reply: ${errorName(error)}`);
        return tell(text);
      }
    }
  };

  /** The folder a typed path or a pick names, inside the allowed root; null, told, otherwise. */
  const folderNamed = async (channel: string, path: string, tell: Tell): Promise<string | null> => {
    const resolved = resolveDirectory(path, allowedRoot);
    if ("directory" in resolved) return resolved.directory;
    const refusal = REFUSALS[resolved.refused];
    await reply(channel, fill(refusal, { path: code(path), root: allowedRoot }), tell);
    return null;
  };

  /** The repositories below `directory` still to trust; a failed lookup is logged and names none. */
  const untrusted = async (directory: string): Promise<string[]> => {
    try {
      return await untrustedNotice(agent, directory, names, code);
    } catch (error) {
      if (isCancelled(error)) throw error;
      logger.warning(`could not look for repositories to trust: ${errorName(error)}`);
      return [];
    }
  };

  // Thread entries keep their own folder either side of the bind (`StateStore.bind`), so the
  // old folders can be read now: those of the channel's threads that differ from the new one.
  const announce = async (channel: string, directory: string, tell: Tell): Promise<void> => {
    const unavailable = await sessions.unavailable(directory);
    const record = state.channel(channel);
    const threads = record === null ? [] : [...record.threads.values()];
    const oldFolders = [
      ...new Set(threads.map((thread) => thread.directory).filter((old) => old !== directory)),
    ].sort(compareCodePoints);
    // A folder no session can start in names no repository below it: that comes first.
    const below = unavailable === null ? await untrusted(directory) : [];
    await reply(
      channel,
      [boundText(directory, unavailable, oldFolders, code), ...below].join("\n"),
      tell,
      { directory, unavailable },
      directory,
    );
  };

  const take = async (
    channel: string,
    directory: string,
    tell: Tell,
    bound?: () => void,
  ): Promise<boolean> => {
    if (!(await sessions.bind(channel, directory))) {
      await reply(channel, texts.BIND_BUSY, tell);
      return false;
    }
    bound?.();
    await announce(channel, directory, tell);
    return true;
  };

  const remove = async (channel: string, tell: Tell): Promise<void> => {
    const removed = sessions.unbind(channel);
    await tell(removed ? texts.UNBIND_OK : texts.UNBIND_NONE);
  };

  return {
    resolve: folderNamed,
    take,
    remove,

    async to(channel, path, answers) {
      const tell = inChannel(channel, answers);
      const directory = await folderNamed(channel, path, tell);
      if (directory !== null) await take(channel, directory, tell);
    },

    async list(channel, answers) {
      const picker = chat.channel(channel);
      if (!chat.capabilities.channelLists || picker.offer === undefined) {
        const line = fill(texts.BIND_NO_LIST, { root: allowedRoot });
        const trust = agent.capabilities.folderTrust ? named(texts.BIND_NO_LIST_TRUST, names) : "";
        await talk.inChannel(channel, [line, trust].filter(Boolean).join(" "), answers);
        return;
      }
      const record = state.channel(channel);
      const folders = await sessions.foldersIn(allowedRoot);
      // An agent with no record of trust is offered every folder: no title names its trust.
      const trusted =
        folders.length > 0 ? named(texts.BIND_LIST, names) : named(texts.BIND_EMPTY, names);
      const title = fill(agent.capabilities.folderTrust ? trusted : texts.BIND_LIST_ANY, {
        root: allowedRoot,
      });
      await picker.offer(
        {
          type: "folders",
          root: allowedRoot,
          folders,
          bound: record?.directory ?? null,
        },
        title,
      );
    },

    unbind: (channel, answers) => remove(channel, inChannel(channel, answers)),

    async picked(pick) {
      const { channel } = pick;
      // The pick is not trusted: its folder goes through the same check as a typed `/bind`.
      const tell = inChannel(channel);
      const directory = await folderNamed(channel, pick.path, tell);
      if (directory === null) return;
      const record = state.channel(channel);
      if (record !== null && record.directory === directory) {
        await reply(
          channel,
          fill(texts.BIND_ALREADY, { directory: code(directory) }),
          tell,
          undefined,
          directory,
        );
        return;
      }
      // A list can be old: unlike a typed `/bind`, a pick never ends work in flight either.
      if (!(await take(channel, directory, tell))) return;
      // The list is a message of the channel, not a thread's request: withdrawn through the
      // channel, as `/resume` does.
      if (!talk.stopped) await chat.channel(channel).withdraw(pick.list);
    },
  };
}
