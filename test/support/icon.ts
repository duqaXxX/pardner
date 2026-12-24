import { png } from "./png.ts";

/** A square grey PNG of `side` pixels as a bot's icon, `mark` after its end telling two apart: a profile reads its header alone. */
export const icon = (mark = 0, side = 64): Uint8Array =>
  Uint8Array.from([...png(side, side), mark]);
