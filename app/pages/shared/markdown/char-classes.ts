/**
 * The two classes of characters that cmark's flanking rules and Foundation's autolinks read, as Foundation draws
 * them: probed over every code point on macOS 27.2.1 (`test/desktop/markdown/fixtures/classes-probe.swift`).
 */

/** `"1-2 5"` as the flat list `[1, 2, 5, 5]` of the bounds of the ranges. */
function ranges(list: string): number[] {
  return list.split(" ").flatMap((range) => {
    const [from = "", to = from] = range.split("-");
    return [Number.parseInt(from, 16), Number.parseInt(to, 16)];
  });
}

// Punctuation as cmark's flanking rules read it, probed over every code point on macOS 27.2.1: a fixed list of ranges,
// with no `~`, and no symbol such as `€` or a fullwidth `+`.
const PUNCTUATION = ranges(
  "21-2f 3a-40 5b-60 7b-7d a1 a7 ab b6-b7 bb bf 37e 387 55a-55f 589-58a 5be 5c0 5c3 5c6 5f3-5f4 609-60a 60c-60d 61b 61e-61f 66a-66d 6d4 700-70d 7f7-7f9 830-83e 85e 964-965 970 af0 df4 e4f e5a-e5b f04-f12 f14 f3a-f3d f85 fd0-fd4 fd9-fda 104a-104f 10fb 1360-1368 1400 166d-166e 169b-169c 16eb-16ed 1735-1736 17d4-17d6 17d8-17da 1800-180a 1944-1945 1a1e-1a1f 1aa0-1aa6 1aa8-1aad 1b5a-1b60 1bfc-1bff 1c3b-1c3f 1c7e-1c7f 1cc0-1cc7 1cd3 2010-2027 2030-2043 2045-2051 2053-205e 207d-207e 208d-208e 2308-230b 2329-232a 2768-2775 27c5-27c6 27e6-27ef 2983-2998 29d8-29db 29fc-29fd 2cf9-2cfc 2cfe-2cff 2d70 2e00-2e2e 2e30-2e42 3001-3003 3008-3011 3014-301f 3030 303d 30a0 30fb a4fe-a4ff a60d-a60f a673 a67e a6f2-a6f7 a874-a877 a8ce-a8cf a8f8-a8fa a92e-a92f a95f a9c1-a9cd a9de-a9df aa5c-aa5f aade-aadf aaf0-aaf1 abeb fd3e-fd3f fe10-fe19 fe30-fe52 fe54-fe61 fe63 fe68 fe6a-fe6b ff01-ff03 ff05-ff0a ff0c-ff0f ff1a-ff1b ff1f-ff20 ff3b-ff3d ff3f ff5b ff5d ff5f-ff65 10100-10102 1039f 103d0 1056f 10857 1091f 1093f 10a50-10a58 10a7f 10af0-10af6 10b39-10b3f 10b99-10b9c 11047-1104d 110bb-110bc 110be-110c1 11140-11143 11174-11175 111c5-111c8 111cd 11238-1123d 114c6 115c1-115c9 11641-11643 12470-12474 16a6e-16a6f 16af5 16b37-16b3b 16b44 1bc9f",
);
// Whitespace likewise: no vertical tab, but the Unicode spaces.
const SPACES = new Set([9, 10, 12, 13, 32, 0xa0, 0x1680, 0x202f, 0x205f, 0x3000]);
/** Whether `cp` is punctuation for cmark's flanking rules, as Foundation reads it (not `~`, not a symbol). */
export function isPunctuation(cp: number): boolean {
  let low = 0;
  let high = PUNCTUATION.length / 2 - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (cp < (PUNCTUATION[2 * mid] ?? 0)) high = mid - 1;
    else if (cp > (PUNCTUATION[2 * mid + 1] ?? 0)) low = mid + 1;
    else return true;
  }
  return false;
}

/** Whether `cp` is whitespace for cmark's flanking rules and Foundation's autolinks (not a vertical tab; the Unicode spaces are). */
export function isSpace(cp: number): boolean {
  return SPACES.has(cp) || (cp >= 0x2000 && cp <= 0x200a);
}
