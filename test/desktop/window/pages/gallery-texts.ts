// The untrusted texts the gallery draws as labels of every component: the design's hostile suite, short
// enough for a label. The entry gives them to the gallery and the test reads them back, so both hold one list.
import { EVIL_FIELD, hostileTexts } from "./hostile-texts.ts";

export const GALLERY_HOSTILE: readonly string[] = [
  ...hostileTexts("http://127.0.0.1:9"),
  EVIL_FIELD,
].filter((text) => text.length < 300);
