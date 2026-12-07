import type { Content } from "../host-interface.ts";

/**
 * What each window was opened with, by the id of its contents, until its page takes it with
 * `window:content`: a reply's output or a table's text must not stay in the main process once
 * the window has it (design 3.1).
 */
export function createContentStore() {
  const held = new Map<number, Content>();
  return {
    keep: (id: number, content: Content): void => void held.set(id, content),
    /** The content, once: the store forgets it as it answers. */
    take(id: number): Content | null {
      const content = held.get(id) ?? null;
      held.delete(id);
      return content;
    },
    /** For a window that ended before its page asked. */
    drop: (id: number): void => void held.delete(id),
  };
}
