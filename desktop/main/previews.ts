import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Refusal } from "../../app/main/router.ts";
import { isQuickLookName, viewerName } from "../../app/viewer-name.ts";
import type { System } from "./handlers.ts";
import { createScratch } from "./scratch.ts";

/**
 * The files of Quick Look (P8 design, "Quick Look"): the system's panel reads a file, so the bytes a
 * page shows are written to one of their own, under `root`. A window keeps at most one, which goes
 * with its next preview, its page's close and its end; `sweep` removes them all, at launch and quit.
 */
export interface Previews {
  /** Writes `bytes` under the name `name` and shows them in the panel from the window `id`. */
  show(id: number, name: string, bytes: Uint8Array): Promise<void>;
  /** Removes the file of the window `id` and closes the panel it opened; nothing for a window with none. */
  close(id: number): void;
  sweep(): void;
}

/** A window's preview: its folder, once there is one. */
interface Slot {
  folder?: string;
}

export function createPreviews(
  root: string,
  system: Pick<System, "previewFile" | "closePreview">,
): Previews {
  // A removal that meets a write leaves the folder to the `show` that is writing, which removes it when the write ends.
  const scratch = createScratch(root, "p-");
  const slots = new Map<number, Slot>();
  // The window whose preview the app's one panel was last given.
  let panel: number | undefined;

  const closePanel = () => {
    if (panel !== undefined) system.closePreview(panel);
    panel = undefined;
  };
  const close = (id: number) => {
    const slot = slots.get(id);
    if (slot === undefined) return;
    slots.delete(id);
    if (slot.folder !== undefined) scratch.remove(slot.folder);
    if (panel === id) closePanel();
  };

  return {
    async show(id, given, bytes) {
      const name = viewerName(given);
      if (!isQuickLookName(name)) throw new Refusal("file:preview", "not allowed");
      close(id);
      // The window's slot is taken before the first await: a close or a newer preview that comes during the write takes it away.
      const slot: Slot = {};
      slots.set(id, slot);
      const gone = () => slots.get(id) !== slot;
      let path: string;
      try {
        slot.folder = await scratch.make();
        path = join(slot.folder, name);
        if (!gone()) await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      } catch {
        // A close may have removed the folder under the write: that is no failure of this preview.
        const superseded = gone();
        if (slot.folder !== undefined) scratch.remove(slot.folder);
        if (superseded) return;
        slots.delete(id);
        throw new Refusal("file:preview", "not shown");
      }
      if (gone()) {
        scratch.remove(slot.folder);
        return;
      }
      // Electron 45.6.1 loads no new item into an open panel (no `reloadData`, probe 2026-12-10): it is
      // closed first, by the window that opened it. The display name keeps the path out of its title.
      closePanel();
      system.previewFile(id, path, name);
      panel = id;
    },
    close,
    sweep() {
      slots.clear();
      panel = undefined;
      scratch.sweep();
    },
  };
}
