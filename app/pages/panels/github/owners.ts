/**
 * The threads that worked on what the repository view lists (code host design 6.2): read from the `done` of the threads this window
 * holds, by repository, kind and number, a commit by its hash. Nothing is asked of a bot.
 */
import type { DoneRepository } from "../../../../src/protocol/work-done.ts";
import { unhostedName } from "../../../../src/remote-url.ts";
import type { TickedItem } from "../../../host-interface.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { byLastReply, sessions } from "../../shared/reading/derived.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { sessionName } from "../../shared/reading/naming.ts";
import {
  cardKey,
  doneRepository,
  type GithubItem,
  hostOf,
  type ListHost,
  type ListRepository,
  panelItem,
  sameRepository,
} from "./list.ts";

export interface Owner {
  readonly channel: Hex;
  /** The thread's key. */
  readonly thread: string;
  readonly title: string;
}

/** The threads of each item by its `ownerKey`, the thread with the newest reply first; an item of none has no entry. */
export type Owners = Readonly<Record<string, readonly Owner[]>>;

/** What names a listed item among the threads' work: `pull/18`, `issue/7`, `commit/<hash>`. */
export const ownerKey = (
  item: Exclude<TickedItem, { is: "path" }> | GithubItem | { is: "commit"; sha: string },
): string => (item.is === "commit" ? `commit/${item.sha}` : cardKey(item));

/**
 * Whether a thread's `done` repository is the listed one: its name in any case, as GitHub reads it, under the host a card of it takes
 * (`doneRepository`). A list of no host names its repository with the host of its `origin`, which `done` says apart. Its subfolder is
 * each bot's own and says nothing of it.
 */
function isOfList(done: DoneRepository, name: string, host: ListHost | null): boolean {
  if (host === null)
    return done.domain !== undefined && sameRepository(unhostedName(done.domain, done.name), name);
  return sameRepository(done.name, name) && hostOf(doneRepository(done))?.name === host.name;
}

/** The threads of `channels`, of every bot of them, that worked on the items of the repository `list` is of. */
export function threadOwners(
  channels: readonly (Channel | undefined)[],
  list: ListRepository,
): Owners {
  const owners: Record<string, Owner[]> = {};
  const { repository } = list;
  if (repository === undefined) return owners;
  const host = hostOf(list);
  const threads = channels
    .flatMap((channel) =>
      channel ? sessions(channel).map((thread) => ({ channel: channel.id, thread })) : [],
    )
    .sort((one, other) => byLastReply(one.thread, other.thread));
  for (const { channel, thread } of threads) {
    const mine = thread.done?.repositories.filter((done) => isOfList(done, repository, host));
    if (!mine?.length) continue;
    const owner = { channel, thread: thread.key, title: sessionName(thread) };
    const keys = mine.flatMap(({ items, commits }) => [
      ...items.map((item) => ownerKey(panelItem(item))),
      ...commits.map(({ sha }) => ownerKey({ is: "commit", sha })),
    ]);
    // Two clones of one repository may both hold an item.
    for (const key of new Set(keys)) {
      owners[key] ??= [];
      owners[key].push(owner);
    }
  }
  return owners;
}
