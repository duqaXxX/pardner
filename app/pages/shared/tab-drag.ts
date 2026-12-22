/**
 * What a dragged thread tab carries (#571, point 6), read by the strip and by a thread's head, which both take its drop: the type the
 * tab's `dragstart` sets, with the id of its view as the text. The id is a page's claim: the main process checks it (`tab-groups.ts`).
 */

/** What a drop's `DataTransfer` gives of a drag: the types it carries, and the text of one. */
export interface Dragged {
  readonly types: readonly string[];
  getData(type: string): string;
}

/** The type of the payload of a dragged tab; no other drag is taken. */
export const TAB_TYPE = "application/x-pardner-tab";

/**
 * The type that names the page a tab is dragged from, which only a thread page's grip sets (a strip's tab does not): `<id>` is that page's
 * view id. A drag's types are readable all along, so the window dragged from sees its own drag at `dragover` and is no target for it,
 * with no state kept: a `dragend` that never reaches a page that went away leaves nothing behind.
 */
export const fromType = (id: number): string => `application/x-pardner-from-${id}`;

/** Whether the drag was started by the page of view `id`. */
export const startedBy = (data: Dragged | null, id: number | undefined): boolean =>
  id !== undefined && data?.types.includes(fromType(id)) === true;

/** Whether the drag carries a tab. A drag's data is readable at its drop only, but its types are known all along. */
export const carriesTab = (data: Dragged | null): boolean =>
  data?.types.includes(TAB_TYPE) === true;

/** The id of the tab a drop carries, or undefined for a payload that is no whole positive number. */
export function tabIdOf(data: Dragged | null): number | undefined {
  const text = data?.getData(TAB_TYPE) ?? "";
  return /^[1-9]\d{0,9}$/.test(text) ? Number(text) : undefined;
}
