/**
 * The drag in the sidebar (sidebar sections design 7, "The drag"; nested sections design 5), ported from the Swift `SidebarDrag`: the place
 * the pointer stands for in a drop zone, and the act a drop there makes, from the shown order alone. The mark and the drop ask the same.
 */
import type { Hex } from "../../shared/reading/ids.ts";
import { type Act, channelMove } from "./acts.ts";
import { channelOrder, homeOf, subtreeOf, type Tree } from "./tree.ts";

/** What is dragged. */
export type Item = { is: "channel"; channel: Hex } | { is: "section"; section: string };

/** The part of a header the pointer is over, for a dragged section: before the section, inside it or after it. */
export type Band = "before" | "inside" | "after";

/** What is hovered; `below` is the lower half of the row, and `empty` an empty section's `No channels` row. */
export type Place =
  | { is: "header"; section: string; band: Band }
  | { is: "row"; channel: Hex; below: boolean }
  | { is: "channels" }
  | { is: "empty"; section: string };

/** A drop zone. "Channels" is one: its header, its rows and its lines. */
export type Zone =
  | { is: "header"; section: string; folded: boolean }
  | { is: "row"; channel: Hex }
  | { is: "channels" }
  | { is: "empty"; section: string };

/**
 * The place the pointer at `y` in a zone `height` high stands for. A section meets three bands on a folded header and two on an open one,
 * whose rows under it make "after" a drop on what follows; a channel on a header goes inside.
 */
export function placeOf(zone: Zone, item: Item, y: number, height: number): Place {
  switch (zone.is) {
    case "header": {
      const { section, folded } = zone;
      let band: Band = "inside";
      if (item.is === "section") {
        if (y < height / (folded ? 3 : 2)) band = "before";
        else if (folded && y >= (2 * height) / 3) band = "after";
      }
      return { is: "header", section, band };
    }
    case "row":
      return { is: "row", channel: zone.channel, below: y > height / 2 };
    default:
      return zone;
  }
}

/** The edge of the zone the insertion line shows at, none for an outline. */
export function edgeOf(place: Place): "top" | "bottom" | undefined {
  if (place.is === "row") return place.below ? "bottom" : "top";
  if (place.is !== "header" || place.band === "inside") return undefined;
  return place.band === "before" ? "top" : "bottom";
}

const after = <T>(items: readonly T[], item: T): T | undefined => items[items.indexOf(item) + 1];

/** Whether putting `item` directly before `before` (last for none) changes `items`. */
function changes<T>(items: readonly T[], item: T, before: T | undefined): boolean {
  if (before === item) return false;
  const moved = items.filter((other) => other !== item);
  const at = before === undefined ? -1 : moved.indexOf(before);
  moved.splice(at < 0 ? moved.length : at, 0, item);
  return moved.length !== items.length || moved.some((other, i) => other !== items[i]);
}

/** A dropped section: the parent it goes to and the sibling it goes before. */
function sectionAct(id: string, place: Place, tree: Tree): Act | undefined {
  const find = (section: string) => tree.sections.find((group) => group.id === section);
  if (!find(id) || place.is === "row") return undefined;
  const siblings = (parent: string | undefined) =>
    tree.sections.filter((group) => group.parent === parent).map((group) => group.id);
  let parent: string | undefined;
  let before: string | undefined;
  if (place.is !== "channels") {
    const target = find(place.section);
    // Onto itself or a descendant is no drop: the section would sit in itself.
    if (!target || subtreeOf(tree, id).includes(target)) return undefined;
    const band = place.is === "empty" ? "inside" : place.band;
    parent = band === "inside" ? target.id : target.parent;
    if (band === "before") before = target.id;
    if (band === "after") before = after(siblings(parent), target.id);
  }
  if (!changes(siblings(parent), id, before)) return undefined;
  return {
    is: "move",
    section: id,
    ...(parent !== undefined && { parent }),
    ...(before !== undefined && { before }),
  };
}

/** A dropped channel: the section it goes to and the channel it goes before. */
function channelAct(channel: Hex, place: Place, tree: Tree): Act | undefined {
  if (!channelOrder(tree).includes(channel)) return undefined;
  // "Channels" has no order of its own: a channel already there stays.
  if (place.is === "channels")
    return tree.rest.includes(channel) ? undefined : channelMove(channel);
  const target =
    place.is === "row"
      ? homeOf(tree, place.channel)
      : tree.sections.find((group) => group.id === place.section);
  if (!target) return undefined;
  let before: Hex | undefined;
  if (place.is === "row")
    before = place.below ? after(target.channels, place.channel) : place.channel;
  return changes(target.channels, channel, before)
    ? channelMove(channel, target.id, before)
    : undefined;
}

/** The act a drop makes, none for a refusal or a drop where the item already is: nothing is then sent and nothing is marked. */
export function dropAct(item: Item, place: Place, tree: Tree, current: boolean): Act | undefined {
  if (!current) return undefined;
  return item.is === "section"
    ? sectionAct(item.section, place, tree)
    : channelAct(item.channel, place, tree);
}
