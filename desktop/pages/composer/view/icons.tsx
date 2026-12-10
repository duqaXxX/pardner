/** The composer's glyphs, on a 16 point grid in the current colour: `Emoji` is the reference's own outline (`EmojiOutline` of the Swift app). */
import type { ReactNode } from "react";

const Glyph = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const Plus = () => (
  <Glyph>
    <path d="M8 3v10M3 8h10" />
  </Glyph>
);
export const Format = () => <span aria-hidden="true">Aa</span>;
export const Emoji = () => (
  <Glyph>
    <circle cx="8" cy="8" r="6" />
    <path d="M5.5 9.5A3 3 0 0 0 10.5 9.5M6 6.3v.4M10 6.3v.4" />
  </Glyph>
);
export const At = () => (
  <Glyph>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M10.2 8v1.2a1.6 1.6 0 0 0 3.2 0V8a5.4 5.4 0 1 0-2.1 4.3" />
  </Glyph>
);
export const Video = () => (
  <Glyph>
    <rect x="2" y="4.5" width="8" height="7" rx="1.5" />
    <path d="M10 7l4-2v6l-4-2z" />
  </Glyph>
);
export const Mic = () => (
  <Glyph>
    <rect x="6" y="2" width="4" height="7.5" rx="2" />
    <path d="M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14" />
  </Glyph>
);
export const Sparkles = () => (
  <Glyph>
    <path d="M6.5 2.5l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3L2 7l3.3-1.2zM12 9.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" />
  </Glyph>
);
export const Expand = () => (
  <Glyph>
    <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
  </Glyph>
);
export const Pencil = () => (
  <Glyph>
    <path d="M9 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13h7a1.5 1.5 0 0 0 1.5-1.5V7M6.5 9.5l.4-2 5.3-5.3a1.1 1.1 0 0 1 1.6 1.6L8.5 9.1z" />
  </Glyph>
);
export const ArrowUp = () => (
  <Glyph>
    <path d="M8 13V3M3.8 7.2L8 3l4.2 4.2" />
  </Glyph>
);
export const Warning = () => (
  <Glyph>
    <path d="M8 2.2l6.2 11H1.8zM8 6.5v3M8 11.3v.2" />
  </Glyph>
);
export const Close = () => (
  <Glyph>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Glyph>
);

// The formatting row's tools: letters drawn by the row's own classes where the tool is a letter, strokes elsewhere.
export const Bold = () => (
  <span className="pd-glyph-bold" aria-hidden="true">
    B
  </span>
);
export const Italic = () => (
  <span className="pd-glyph-italic" aria-hidden="true">
    I
  </span>
);
export const Strike = () => (
  <span className="pd-glyph-strike" aria-hidden="true">
    S
  </span>
);
export const Paragraph = () => <span aria-hidden="true">¶</span>;
export const LinkGlyph = () => (
  <Glyph>
    <path d="M6.8 9.2a2.5 2.5 0 0 0 3.5 0l2.2-2.2a2.5 2.5 0 0 0-3.5-3.5l-.6.6M9.2 6.8a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5l.6-.6" />
  </Glyph>
);
export const NumberList = () => (
  <Glyph>
    <path d="M7 4h7M7 8h7M7 12h7M2.5 3.2L3.7 2.5v3M2.3 9.5h2.3L2.3 12h2.4" />
  </Glyph>
);
export const BulletList = () => (
  <Glyph>
    <path d="M7 4h7M7 8h7M7 12h7M3 4v.01M3 8v.01M3 12v.01" />
  </Glyph>
);
export const Quote = () => (
  <Glyph>
    <path d="M3 3.5v9M6.5 5h7M6.5 8h7M6.5 11h4" />
  </Glyph>
);
export const Code = () => (
  <Glyph>
    <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />
  </Glyph>
);
export const CodeBlock = () => <span aria-hidden="true">{"{ }"}</span>;
export const PullRequest = () => (
  <Glyph>
    <path d="M4 5.5v5M12 10.5V6a2 2 0 0 0-2-2H8.5m1.5-2L8 4l2 2" />
    <circle cx="4" cy="4" r="1.5" />
    <circle cx="4" cy="12" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
  </Glyph>
);
export const IssueDot = () => (
  <Glyph>
    <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.3" />
    <circle cx="8" cy="8" r="1.6" fill="currentColor" />
  </Glyph>
);
export const CommitDot = () => (
  <Glyph>
    <circle cx="8" cy="8" r="5" />
    <circle cx="8" cy="8" r="2.2" fill="currentColor" />
  </Glyph>
);
export const ChevronDown = () => (
  <Glyph>
    <path d="M3 6l5 5 5-5" />
  </Glyph>
);
export const Doc = () => (
  <Glyph>
    <path d="M4 1.8h5l3 3v9.4H4zM9 1.8v3h3" />
  </Glyph>
);
