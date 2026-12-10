/**
 * The picture of a profile or a bot (`ProfilePane.picture`, `BotEditSheet.picture`): the mark is the button
 * that opens the file panel, an image dropped on its row is taken as the panel's file is, and the line under
 * says what a picture is, or why the last file was not one.
 */
import type { ReactNode } from "react";
import type { HostApi } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import type { PictureSource } from "./picture.ts";
import "./picture-row.css";

const sourceOf = (file: File): PictureSource => ({
  size: file.size,
  read: async () => new Uint8Array(await file.arrayBuffer()),
});

/** The file the system's panel gave, or nothing when it was cancelled. */
async function chosen(host: Pick<HostApi, "openPanel">): Promise<PictureSource | undefined> {
  try {
    // The other answer is a composer's pick.
    const files = await host.openPanel({ purpose: "picture" });
    const file = Array.isArray(files) ? files[0] : undefined;
    return file && { size: file.bytes.length, read: async () => file.bytes };
  } catch (error) {
    // The main process reads the file for the page, and says which of the two it could not do.
    const size = String(error).includes("file too large") ? Number.POSITIVE_INFINITY : 0;
    return { size, read: () => Promise.reject(error) };
  }
}

export function PictureRow(props: {
  hint: string;
  problem?: string | undefined;
  disabled?: boolean;
  mark: ReactNode;
  /** The spoken name of `Remove picture`, while there is one to remove. */
  remove?: string | undefined;
  onRemove(): void;
  host: Pick<HostApi, "openPanel">;
  onChoose(source: PictureSource): void;
}) {
  const { hint, problem, disabled = false, mark, remove, onRemove, host, onChoose } = props;
  return (
    <div className="pd-picture">
      <span className="pd-picture-title">Picture</span>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop has no control of its own; the button beside it opens the panel */}
      <div
        className="pd-picture-line"
        onDragOver={(event) => {
          if (!disabled && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          const [file] = event.dataTransfer.files;
          if (file && !disabled) onChoose(sourceOf(file));
        }}
      >
        <button
          type="button"
          className="pd-picture-mark"
          aria-label="Choose a picture"
          disabled={disabled}
          onClick={() => void chosen(host).then((source) => source && onChoose(source))}
        >
          {mark}
        </button>
        {remove !== undefined && (
          <Button aria-label={remove} disabled={disabled} onClick={onRemove}>
            Remove picture
          </Button>
        )}
      </div>
      <p className={problem === undefined ? "pd-picture-hint" : "pd-picture-problem"}>
        {problem ?? hint}
      </p>
    </div>
  );
}
