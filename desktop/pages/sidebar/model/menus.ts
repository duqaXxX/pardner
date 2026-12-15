/**
 * The sidebar's menus as `menu:pop` takes them, and the rules of the name field (sidebar sections design 7).
 *
 * The `id` of a chosen entry is its word (`rename`, `remove`, `settings`, `delete`, `move-up`, `move-down`, `new-channel`,
 * `new-section`, `channels`) or, under Move to Section, the section's own id.
 */
import type { MenuItem } from "../../../host-interface.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { type End, moveStep } from "./acts.ts";
import { type Group, homeOf, type Tree } from "./tree.ts";

type Entry = Extract<MenuItem, { is: "item" | "separator" }>;

const item = (id: string, label: string, enabled?: boolean): Entry => ({
  is: "item",
  id,
  label,
  ...(enabled !== undefined && { enabled }),
});
const SEPARATOR: Entry = { is: "separator" };

/** The words of the entries of a channel's menu that put the channel in another place, beside a section's own id under Move to Section. */
export const MOVE_WORDS = { up: "move-up", down: "move-down", channels: "channels" } as const;

const MOST_LABEL = 80; // code points, as `menu:pop` counts a label

/** A label of at most 80 code points, cut with `…`: the router refuses the whole menu for one longer. */
export function cutLabel(label: string): string {
  const points = [...label];
  return points.length <= MOST_LABEL ? label : `${points.slice(0, MOST_LABEL - 1).join("")}…`;
}

/** A channel's entries: the row's context menu and its `…` button alike. */
export function channelMenu({
  channel,
  tree,
  ready,
  current,
  faulted,
}: {
  channel: Hex;
  tree: Tree;
  /** The device log is read. */
  ready: boolean;
  /** The sections are read. */
  current: boolean;
  faulted: readonly Hex[];
}): MenuItem[] {
  const home = homeOf(tree, channel)?.id;
  const step = (way: "up" | "down", label: string) =>
    moveStep(tree, channel, way) ? [item(MOVE_WORDS[way], label, current)] : [];
  return [
    item("rename", "Rename…", ready && !faulted.includes(channel)),
    item("settings", "Channel Settings…"),
    SEPARATOR,
    item("delete", "Delete Channel…", ready),
    SEPARATOR,
    {
      is: "submenu",
      label: "Move to Section",
      enabled: current,
      items: [
        ...tree.sections.map((group) =>
          // One em space for each level, as the sidebar indents it.
          item(group.id, cutLabel("\u{2003}".repeat(group.depth) + group.name), group.id !== home),
        ),
        item(MOVE_WORDS.channels, "Channels", home !== undefined),
        SEPARATOR,
        item("new-section", "New Section…"),
      ],
    },
    ...step("up", "Move Up"),
    ...step("down", "Move Down"),
  ];
}

/** The entries of the channel header's `…`. */
export const headerMenu = ({
  ready,
  faulted,
}: {
  ready: boolean;
  faulted: boolean;
}): MenuItem[] => [
  item("rename", "Rename…", ready && !faulted),
  item("settings", "Channel Settings…"),
  SEPARATOR,
  item("delete", "Delete Channel…", ready),
];

/** A section header's entries. An act in flight does not turn them off: the next one waits its turn. */
export const sectionMenu = (current: boolean): MenuItem[] => [
  item("rename", "Rename…", current),
  item("remove", "Remove", current),
];

/** The entries of the `+` beside "Channels". */
export const addMenu = ({ ready, current }: { ready: boolean; current: boolean }): MenuItem[] => [
  item("new-channel", "New Channel…", ready),
  item("new-section", "New Section…", current),
];

/**
 * What the name field is open for. `opening` counts the New Section requests, so that each field has an identity of its own: one asked
 * while another is open replaces it, and the act of the first ends without closing the second.
 */
export type SectionEdit =
  | { is: "new"; channel?: Hex; opening: number }
  | { is: "rename"; section: string };

const sameEdit = (a: SectionEdit, b: SectionEdit): boolean =>
  a.is === "new"
    ? b.is === "new" && a.channel === b.channel && a.opening === b.opening
    : b.is === "rename" && a.section === b.section;

/** The edit that stays open: a rename of a section no longer shown (gone, or folded under another) closes. */
export const keptEdit = (
  edit: SectionEdit | undefined,
  visible: readonly Group[],
): SectionEdit | undefined =>
  edit?.is === "rename" && !visible.some((group) => group.id === edit.section) ? undefined : edit;

/** Whether the field opened for `field` is still the sidebar's open edit and still shown. */
export const liveEdit = (
  field: SectionEdit,
  edit: SectionEdit | undefined,
  visible: readonly Group[],
): boolean => edit !== undefined && sameEdit(edit, field) && keptEdit(edit, visible) !== undefined;

/** The open edit once the field of `field` is done: closed, unless another replaced it meanwhile. */
export const afterDone = (
  field: SectionEdit,
  edit: SectionEdit | undefined,
): SectionEdit | undefined => (edit && sameEdit(edit, field) ? undefined : edit);

/**
 * What the field does when it loses the focus or a press lands outside it. A field that is no longer live does nothing, not even close,
 * for closing would shut the edit that replaced it; nothing after Esc or after the name was sent, so that one name is never sent twice;
 * a field nothing was typed in, an empty name or an unchanged one closes with no act (an untouched field shows the name as it is now,
 * never the one it opened with); a name is sent only while the device is current.
 */
export function fieldLoss({
  text,
  start,
  typed,
  sent,
  cancelled,
  current,
  live,
}: {
  text: string;
  /** The name the section has now, empty for a new section. */
  start: string;
  /** The person typed in the field. */
  typed: boolean;
  sent: boolean;
  cancelled: boolean;
  current: boolean;
  live: boolean;
}): "send" | "close" | "none" {
  if (!live || cancelled || sent) return "none";
  const name = text.trim();
  if (!typed || name === "" || name === start.trim()) return "close";
  return current ? "send" : "none";
}

export type Reaction =
  | { is: "close" }
  | { is: "stay"; sentence?: string }
  | { is: "sidebar"; sentence: string }
  | { is: "none" };

/**
 * What the field does at the end of its own act. Made: it closes, unless Esc closed it already. Not made: it stays with the sentence
 * under it; one that was closed, replaced or cancelled has no place for it, so the sentence goes to the sidebar's line.
 */
export function fieldReaction(
  end: End,
  { live, cancelled }: { live: boolean; cancelled: boolean },
): Reaction {
  if (end.is === "made") return { is: cancelled ? "none" : "close" };
  const { sentence } = end;
  if (live && !cancelled) return { is: "stay", ...(sentence !== undefined && { sentence }) };
  return sentence === undefined ? { is: "none" } : { is: "sidebar", sentence };
}
