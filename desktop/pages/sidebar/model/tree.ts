/**
 * What the sidebar draws (sidebar sections design 7, nested sections design 5):
 * the tree of sections over the held channels, the open sections, the rows' names and counts, and the lines.
 */
import type { ChannelsState } from "../../../host-interface.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { bareChannelName } from "../../shared/reading/naming.ts";
import type { Arrangement, Section, SidebarChannel } from "../../shared/reading/sidebar-types.ts";

/** A section as the sidebar draws it: only the held channels, in the content's order. `depth` is how many sections lie above it. */
export interface Group {
  readonly id: string;
  readonly name: string;
  readonly channels: readonly Hex[];
  readonly parent?: string;
  readonly depth: number;
}

/** The sections in the order they are drawn (each one, then its subsections), then the "Channels" group: the held channels no section lists, by id. */
export interface Tree {
  readonly sections: readonly Group[];
  readonly rest: readonly Hex[];
}

/** The tree over `held` (by id, the Panels channel left out, as the source gives them); with no arrangement every channel is under "Channels". */
export function treeOf(held: readonly SidebarChannel[], shown: readonly Section[] = []): Tree {
  const ids = new Set(held.map((channel) => channel.id));
  const sections: Group[] = [];
  // The protocol has read the ids and parents into a tree, so a walk from the top level reaches every section once.
  const walk = (parent: string | undefined, depth: number) => {
    for (const section of shown) {
      if (section.parent !== parent) continue;
      sections.push({
        id: section.id,
        name: section.name,
        channels: section.channels.filter((id) => ids.has(id)),
        ...(parent !== undefined && { parent }),
        depth,
      });
      walk(section.id, depth + 1);
    }
  };
  walk(undefined, 0);
  const listed = new Set(sections.flatMap((group) => group.channels));
  return { sections, rest: held.flatMap(({ id }) => (listed.has(id) ? [] : [id])) };
}

/** The section `id` and every section under it: they follow it in the drawn order, one level deeper or more. */
export function subtreeOf(tree: Tree, id: string): readonly Group[] {
  const start = tree.sections.findIndex((group) => group.id === id);
  const top = tree.sections[start];
  if (top === undefined) return [];
  let end = start + 1;
  while ((tree.sections[end]?.depth ?? 0) > top.depth) end++;
  return tree.sections.slice(start, end);
}

/** The sections the sidebar draws: those with every section above them open. A section not in `open` is closed, also one that has just arrived. */
export function visibleSections(tree: Tree, open: readonly string[]): readonly Group[] {
  let hiddenBelow: number | undefined;
  return tree.sections.filter((group) => {
    if (hiddenBelow !== undefined && group.depth > hiddenBelow) return false;
    hiddenBelow = open.includes(group.id) ? undefined : group.depth;
    return true;
  });
}

/** The section `id` and every section above it: those that are open for a row in it to be drawn. */
export function withAbove(tree: Tree, id: string): string[] {
  const ids: string[] = [];
  let group = tree.sections.find((one) => one.id === id);
  while (group) {
    ids.push(group.id);
    const { parent } = group;
    group = tree.sections.find((above) => above.id === parent);
  }
  return ids;
}

/** The open sections after `section` is opened or closed. */
export function toggleOpen(open: readonly string[], section: string): string[] {
  return open.includes(section) ? open.filter((id) => id !== section) : [...open, section];
}

/** The channels in the order the sidebar draws them, those of folded sections included. */
export const channelOrder = (tree: Tree): Hex[] => [
  ...tree.sections.flatMap((group) => group.channels),
  ...tree.rest,
];

/** The section that lists `channel`, none for one under "Channels". */
export const homeOf = (tree: Tree, channel: Hex): Group | undefined =>
  tree.sections.find((group) => group.channels.includes(channel));

/** The names of the sections `channel` sits in, from the top level down, as stored; empty when it sits in none. */
export function sectionPath(tree: Tree, channel: Hex): string[] {
  const names: string[] = [];
  let group = homeOf(tree, channel);
  while (group) {
    names.unshift(group.name);
    const { parent } = group;
    group = tree.sections.find((above) => above.id === parent);
  }
  return names;
}

/** Whether the row `No channels` stands under `group`: it holds no channel and no subsection. */
export const showsEmptyRow = (tree: Tree, group: Group): boolean =>
  group.channels.length === 0 && !tree.sections.some((other) => other.parent === group.id);

/** The count of each held channel, by id. */
export const countsOf = (held: readonly SidebarChannel[]): ReadonlyMap<Hex, number> =>
  new Map(held.map((channel) => [channel.id, channel.waiting]));

/** The channels whose count may lack a thread that is on its way. */
export const comingOf = (held: readonly SidebarChannel[]): ReadonlySet<Hex> =>
  new Set(held.flatMap((channel) => (channel.coming ? [channel.id] : [])));

/** Whether the section or one under it holds such a channel: its folded header says no number. */
export const holdsComing = (tree: Tree, section: string, coming: ReadonlySet<Hex>): boolean =>
  subtreeOf(tree, section).some((group) => group.channels.some((channel) => coming.has(channel)));

/** What a folded section hides: the waiting counts of its channels and its subsections', none while that is zero. */
export function waitingSum(
  tree: Tree,
  section: string,
  counts: ReadonlyMap<Hex, number>,
): number | undefined {
  let sum = 0;
  for (const group of subtreeOf(tree, section))
    for (const channel of group.channels) sum += counts.get(channel) ?? 0;
  return sum > 0 ? sum : undefined;
}

/** Whether the section or one under it holds a channel with a reply not read: what its folded header marks. */
export const holdsUnread = (tree: Tree, section: string, unread: ReadonlySet<Hex>): boolean =>
  subtreeOf(tree, section).some((group) => group.channels.some((channel) => unread.has(channel)));

/** A channel's name on its row, without the `#`. */
export const rowName = (names: ReadonlyMap<Hex, string>, channel: Hex): string =>
  bareChannelName(channel, { names: { channels: names } });

/** The muted line at the top of the sidebar's list: why the section commands are off, or that the device's last change took no part. */
export function sectionsLine({
  current,
  behind,
  notApplied,
}: Pick<Arrangement, "current" | "behind" | "notApplied">): string | undefined {
  if (!current)
    return behind
      ? "Your sections from your other devices are still being read."
      : "Reading your sections…";
  return notApplied
    ? "A change to your sections was not applied: another device changed them first."
    : undefined;
}

/** The row of the channel being created, until the reading holds it. */
export const creatingLine = (
  creating: Hex | undefined,
  held: readonly SidebarChannel[],
): string | undefined =>
  creating === undefined || held.some((channel) => channel.id === creating)
    ? undefined
    : "Creating…";

/** The relay's refusal of the last new channel, until the next creation. */
export const refusalLine = (refusal: ChannelsState["refusal"]): string | undefined =>
  refusal && `The relay refused the new channel (code ${refusal.code}).`;

/** Whether "Channels" takes the extra space above it: a section or the New Section field is drawn there. */
export const channelsSpaced = (tree: Tree, newSectionField: boolean): boolean =>
  tree.sections.length > 0 || newSectionField;

/** What the empty window says to do next: nothing while the device list is not read, when either line could be false, or a channel is being made. */
export function emptyHint({
  devicesRead,
  hasBot,
  creating,
}: {
  devicesRead: boolean;
  hasBot: boolean;
  creating: boolean;
}): string | undefined {
  if (!devicesRead || creating) return undefined;
  return hasBot
    ? "Make one with + beside Channels: it binds a folder on your bot's machine."
    : "Add your bot first: in Bots, Add a bot takes the pairing string pardner setup printed on the bot's machine.";
}
