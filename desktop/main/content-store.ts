import type { Content } from "../../app/host-interface.ts";

/**
 * What each window was opened with, by the id of its contents, until its page takes it: its content
 * (`window:content`), or a file window's bytes (`window:held`). A reply's output, a table's text or
 * a file's bytes must not stay in the main process once the window has them (design 3.1).
 */
export function createContentStore<T = Content>() {
  const held = new Map<number, T>();
  return {
    keep: (id: number, content: T): void => void held.set(id, content),
    /** The content, once: the store forgets it as it answers. */
    take(id: number): T | null {
      const content = held.get(id) ?? null;
      held.delete(id);
      return content;
    },
    /** For a window that ended before its page asked. */
    drop: (id: number): void => void held.delete(id),
  };
}
