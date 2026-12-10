/**
 * An image in the viewer (`ImageFileView` of the Swift app): centred, fitted to its room and never above its own size, and scrolled once it is
 * larger; a pinch zooms. The engine's `createImageBitmap` is the check of the bytes, as in the thread's file store.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shown } from "../../shared/markdown/marks.ts";

export const clampZoom = (scale: number) => Math.min(8, Math.max(0.1, scale));

export function Picture({
  bytes,
  type,
  name,
  scale,
  onFit,
  onPinch,
  onBroken,
}: {
  bytes: Uint8Array;
  type: string;
  name: string;
  /** The size it is drawn at, over its own. */
  scale: number;
  /** The scale that fits the room, told at each change of the room. */
  onFit(fit: number): void;
  onPinch(factor: number): void;
  onBroken(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [made, setMade] = useState<{ url: string; width: number; height: number }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the image is of its bytes; the caller's functions are new at each render
  useEffect(() => {
    let url: string | undefined;
    let live = true;
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
    createImageBitmap(blob).then(
      (bitmap) => {
        const { width, height } = bitmap;
        bitmap.close();
        if (!live) return;
        url = URL.createObjectURL(blob);
        setMade({ url, width, height });
      },
      () => live && onBroken(),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
      setMade(undefined);
    };
  }, [bytes, type]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: as above
  useLayoutEffect(() => {
    const room = box.current;
    if (!room || !made) return;
    const fit = () => {
      const { clientWidth, clientHeight } = room;
      onFit(clampZoom(Math.min(1, clientWidth / made.width, clientHeight / made.height)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(room);
    return () => observer.disconnect();
  }, [made]);

  // A zoom keeps the middle of the room where it was.
  const drawn = useRef(scale);
  useLayoutEffect(() => {
    const room = box.current;
    const by = scale / drawn.current;
    drawn.current = scale;
    if (!room || by === 1) return;
    room.scrollLeft = (room.scrollLeft + room.clientWidth / 2) * by - room.clientWidth / 2;
    room.scrollTop = (room.scrollTop + room.clientHeight / 2) * by - room.clientHeight / 2;
  }, [scale]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: as above
  useEffect(() => {
    const room = box.current;
    if (!room) return;
    // A trackpad's pinch is a wheel event with Control; the listener is not passive, to keep the page still.
    const pinched = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      onPinch(Math.exp(-event.deltaY / 100));
    };
    room.addEventListener("wheel", pinched, { passive: false });
    return () => room.removeEventListener("wheel", pinched);
  }, []);

  return (
    <div ref={box} className="pd-viewer-picture scroll">
      {made && (
        <img
          src={made.url}
          alt={shown(name)}
          draggable={false}
          style={{ width: made.width * scale, height: made.height * scale }}
        />
      )}
    </div>
  );
}
