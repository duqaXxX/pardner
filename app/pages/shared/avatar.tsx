/**
 * A sender's mark, a person's a circle and a bot's a rounded square: the picture, else `symbol`, else the name's first
 * character upper-cased. A picture is another device's bytes: it is drawn only when they start as a PNG or a JPEG does (the two the
 * app reads), through a `blob:` of that type, and only once the image has loaded, since a signature is no proof of an image.
 */
import { type CSSProperties, type ReactNode, useLayoutEffect, useState } from "react";
import { avatarType } from "./files/rules.ts";
import { initial } from "./reading/naming.ts";
import "./avatar.css";

/** The initial's size for a mark's side: 10 to 12 in a small mark (18 to 22), 12 to 13 in a large one (28 to 36). */
const initialSize = (side: number): number =>
  side < 24 ? side / 2 + 1 : Math.max(12, side * 0.36);

interface Image {
  url: string;
  bytes: Uint8Array;
  loaded: boolean;
}

/** The mark of `name`, `size` px across. A bot's name is given bare (`botName`): a label's quotes are not its initial. */
export function Avatar({
  name,
  pictures = [],
  bot = false,
  size = 32,
  symbol,
}: {
  name: string;
  /** What the mark may be drawn from, best first (`botPictures`): the first that decodes. */
  pictures?: readonly Uint8Array[] | undefined;
  bot?: boolean;
  size?: number;
  /** Drawn in place of the initial: the mark of a person who has no name yet. */
  symbol?: ReactNode;
}) {
  const [image, setImage] = useState<Image>();
  const [broken, setBroken] = useState<ReadonlySet<Uint8Array>>(new Set());
  // The bytes, not the list, which a holder makes anew at each call: the same picture keeps its `blob:`.
  const picture = pictures.find(
    (bytes) => !broken.has(bytes) && avatarType(bytes, bot) !== undefined,
  );

  useLayoutEffect(() => {
    const type = picture && avatarType(picture, bot);
    if (!picture || !type) return;
    const url = URL.createObjectURL(new Blob([picture.slice()], { type }));
    setImage({ url, bytes: picture, loaded: false });
    return () => {
      URL.revokeObjectURL(url);
      setImage(undefined);
    };
  }, [picture, bot]);

  const shown = image?.loaded === true;
  const classes = ["pd-avatar", bot && "pd-avatar-bot", shown && "pd-avatar-picture"];
  return (
    <span
      className={classes.filter(Boolean).join(" ")}
      aria-hidden="true"
      style={{ "--avatar-size": `${size}px`, fontSize: initialSize(size) } as CSSProperties}
    >
      {!shown && (symbol ?? <bdi>{initial(name)}</bdi>)}
      {image && (
        <img
          key={image.url}
          src={image.url}
          alt=""
          draggable={false}
          hidden={!shown}
          onLoad={() => setImage({ ...image, loaded: true })}
          // The next picture's turn; the effect's cleanup revokes this one's URL.
          onError={() => setBroken((before) => new Set(before).add(image.bytes))}
        />
      )}
    </span>
  );
}
