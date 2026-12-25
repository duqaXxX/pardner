/** A long text in a box it scrolls in, laid out a piece at a time: the viewer's file and a GitHub card's body. */
import { useMemo } from "react";
import { textChunks } from "./content.ts";
import "./viewer.css";

/** `text`, already marked for its hidden code points, in its pieces. */
export function TextPieces({ text }: { text: string }) {
  const chunks = useMemo(() => textChunks(text), [text]);
  return (
    <div className="pd-viewer-text scroll">
      {chunks.map((chunk, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a text's pieces keep their places
        <div key={at} className="pd-viewer-piece">
          {chunk}
        </div>
      ))}
    </div>
  );
}
