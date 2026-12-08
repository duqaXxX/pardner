/**
 * A person's mark, a circle (the Swift `Avatar`): the picture, else `symbol`, else the name's first character upper-cased. The picture is
 * another device's bytes: it is drawn only when they start as a PNG or a JPEG does (the two the Swift app reads), through a `blob:` of
 * that type, and only once the image has loaded, since a signature is no proof of an image.
 */
import { type CSSProperties, type ReactNode, useLayoutEffect, useState } from "react";
import "./avatar.css";

const MOST_BYTES = 65_536; // a profile's picture (`MAX_ICON`)
const SIGNATURES = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

const pictureType = (bytes: Uint8Array): string | undefined =>
  bytes.length > MOST_BYTES
    ? undefined
    : Object.entries(SIGNATURES).find(([, start]) => start.every((b, i) => bytes[i] === b))?.[0];

/** The first character a person sees of `name`, upper-cased; `?` for none. */
function initialOf(name: string): string {
  const [first] = new Intl.Segmenter().segment(name);
  return first ? first.segment.toUpperCase() : "?";
}

/** The initial's size for a mark's side: 10 to 12 in a small mark (18 to 22), 12 to 13 in a large one (28 to 36). */
const initialSize = (side: number): number =>
  side < 24 ? side / 2 + 1 : Math.max(12, side * 0.36);

/** The mark of `name`, `size` px across. */
export function Avatar({
  name,
  picture,
  size = 32,
  symbol,
}: {
  name: string;
  picture?: Uint8Array | undefined;
  size?: number;
  /** Drawn in place of the initial: the mark of a person who has no name yet. */
  symbol?: ReactNode;
}) {
  const [image, setImage] = useState<{ url: string; loaded: boolean }>();

  useLayoutEffect(() => {
    const type = picture && pictureType(picture);
    if (!picture || !type) return;
    const url = URL.createObjectURL(new Blob([picture.slice()], { type }));
    setImage({ url, loaded: false });
    return () => {
      URL.revokeObjectURL(url);
      setImage(undefined);
    };
  }, [picture]);

  const shown = image?.loaded === true;
  return (
    <span
      className={shown ? "pd-avatar pd-avatar-picture" : "pd-avatar"}
      aria-hidden="true"
      style={{ "--avatar-size": `${size}px`, fontSize: initialSize(size) } as CSSProperties}
    >
      {!shown && (symbol ?? <bdi>{initialOf(name)}</bdi>)}
      {image && (
        <img
          key={image.url}
          src={image.url}
          alt=""
          draggable={false}
          hidden={!shown}
          onLoad={() => setImage({ url: image.url, loaded: true })}
          onError={() => {
            URL.revokeObjectURL(image.url);
            setImage(undefined);
          }}
        />
      )}
    </span>
  );
}
