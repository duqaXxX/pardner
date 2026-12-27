/**
 * Every icon of the pages, on a 16 point grid unless one says otherwise, in the colour of the text around it. A drawing
 * owns its paths, its caps and whether it is filled; the place owns its size, stroke and class. The paint is written as
 * attributes, which any CSS rule beats, so a place may paint it itself. The drawings of the composer, the sidebar and the
 * settings have a size and a stroke of their own when a place passes none.
 */
import type { ReactNode } from "react";

export interface IconProps {
  /** Width and height; absent, the place's CSS sizes it. */
  size?: number;
  /** Absent, the place's CSS sets it. */
  stroke?: number;
  className?: string;
  /** `role="img"` with this name; absent, hidden from a screen reader. */
  label?: string;
  [data: `data-${string}`]: string | number | boolean | undefined;
}

interface Look {
  /** `none`: the drawing paints each of its shapes itself. */
  paint?: "lines" | "filled" | "none";
  cap?: "round";
  join?: "round";
  /** The side of the drawing's grid. */
  grid?: number;
}

const PAINT = {
  lines: { fill: "none", stroke: "currentColor" },
  filled: { fill: "currentColor" },
  none: {},
} as const;

function Drawing({
  paint = "lines",
  cap,
  join,
  grid = 16,
  size,
  stroke,
  label,
  children,
  ...rest
}: IconProps & Look & { children: ReactNode }) {
  return (
    <svg
      viewBox={`0 0 ${grid} ${grid}`}
      width={size}
      height={size}
      {...PAINT[paint]}
      strokeWidth={stroke}
      strokeLinecap={cap}
      strokeLinejoin={join}
      aria-hidden={label === undefined ? true : undefined}
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      {...rest}
    >
      {children}
    </svg>
  );
}

/** A drawing of one fixed shape; `look` also holds the size and stroke it has when its place passes none. */
const drawing = (look: Look & { size?: number; stroke?: number }, shapes: ReactNode) =>
  // biome-ignore lint/correctness/noComponentHookFactories: called at the module's level alone, never while a page renders
  function Icon(props: IconProps) {
    return (
      <Drawing {...look} {...props}>
        {shapes}
      </Drawing>
    );
  };

const BUTT = {} as const;
const CAPPED = { cap: "round" } as const;
const ROUND = { cap: "round", join: "round" } as const;
const COMPOSER = { ...ROUND, size: 16, stroke: 1.3 } as const;
const SIDEBAR = { ...ROUND, size: 16, stroke: 1.6 } as const;

const path = (d: string) => <path d={d} />;

// The chevron most places draw, each with its own caps.
const LEFT = "M10 3 5 8l5 5";
const RIGHT = "m6 3 5 5-5 5";
const DOWN = "m3 6 5 5 5-5";

// Closing: each place's own cross.
export const Cross = drawing(BUTT, path("M3 3l10 10M13 3 3 13"));
export const Close = drawing(COMPOSER, path("M4 4l8 8M12 4l-8 8"));
export const CloseWide = drawing(CAPPED, path("M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"));
export const CloseSmall = drawing({ ...CAPPED, grid: 10 }, path("M2 2 8 8M8 2 2 8"));

export const Search = drawing(
  CAPPED,
  path("M2.3 7a4.7 4.7 0 1 0 9.4 0 4.7 4.7 0 1 0-9.4 0M10.4 10.4 14 14"),
);
export const SearchFiles = drawing(
  BUTT,
  path("M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3"),
);
export const Refresh = drawing(BUTT, path("M13 8a5 5 0 1 1-1.8-3.8M11.5 1.5v3h-3"));
export const RefreshSmall = drawing(
  { ...ROUND, grid: 12 },
  path("M10 6a4 4 0 1 1-1.2-2.85M10 1.25v2.3H7.7"),
);

export const Back = drawing(ROUND, path(LEFT));
export const ArrowLeft = drawing(BUTT, path(LEFT));
export const ArrowRight = drawing(BUTT, path(RIGHT));

// The chevrons of what folds: down when open, toward the text's end when folded.
export const Fold = ({ open, ...props }: IconProps & { open: boolean }) => (
  <Drawing {...props}>{path(open ? DOWN : RIGHT)}</Drawing>
);
export const TreeFold = ({ open, ...props }: IconProps & { open: boolean }) => (
  <Drawing {...props}>{path(open ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4")}</Drawing>
);
export const PhoneFold = ({ open, ...props }: IconProps & { open: boolean }) => (
  <Drawing {...ROUND} {...props}>
    {path(open ? DOWN : RIGHT)}
  </Drawing>
);
export const SmallFold = ({ open, ...props }: IconProps & { open: boolean }) => (
  <Drawing {...ROUND} grid={10} {...props}>
    {path(open ? "M1.5 3.5L5 7L8.5 3.5" : "M3.5 1.5L7 5L3.5 8.5")}
  </Drawing>
);
export const ImageFold = ({ open, ...props }: IconProps & { open: boolean }) => (
  <Drawing grid={10} {...props}>
    {path(open ? "M2 3.5l3 3 3-3" : "M3.5 2l3 3-3 3")}
  </Drawing>
);
/** A header's chevron. Its paint is on the path, and `data-folded` says how it stands. */
export const SideChevron = ({ folded, ...props }: IconProps & { folded: boolean }) => (
  <Drawing paint="none" grid={10} size={10} {...props} data-folded={folded}>
    <path
      d={folded ? "M3.5 1.5L7 5L3.5 8.5" : "M1.5 3.5L5 7L8.5 3.5"}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Drawing>
);
/** The mark of what a click opens: its place turns it. */
export const RowChevron = drawing(BUTT, path("m6 3.5 4.5 4.5L6 12.5"));
export const ChevronDown = drawing(COMPOSER, path(DOWN));

// Files, and the panes beside them.
export const Doc = drawing(COMPOSER, path("M4 1.8h5l3 3v9.4H4zM9 1.8v3h3"));
export const File = drawing(BUTT, path("M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3"));
export const Folder = drawing(BUTT, path("M1.5 4.5v8h13v-7H8L6.5 3.5h-5z"));
export const Sidebar = drawing(BUTT, path("M1.5 2.5h13v11h-13z M10 2.5v11"));
export const OpenOut = drawing(
  ROUND,
  path(
    "M9.5 2.5h4v4M13.5 2.5 7.75 8.25M12 9.75v2.75a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.75",
  ),
);
export const Settings = drawing(ROUND, path("M2 5h6M12 5h2M2 11h2M8 11h6M10 3v4M6 9v4"));
export const FilesPanel = drawing(ROUND, path("M1.8 12.6V3.8h4.4l1.5 1.7h6.5v7.1Z"));
export const GithubPanel = drawing(
  ROUND,
  path(
    "M4 5.4v5.2M12 10.6V6a2 2 0 0 0-2-2H8.6M10 2 8 4l2 2M2.5 3.9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M2.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  ),
);
export const GitPanel = drawing(
  ROUND,
  <>
    <circle cx="4.5" cy="3.6" r="1.7" />
    <circle cx="4.5" cy="12.4" r="1.7" />
    <circle cx="11.5" cy="5.2" r="1.7" />
    <path d="M4.5 5.3v5.4M11.5 6.9c0 2.6-7 1.6-7 3.8" />
  </>,
);

// States: of a line, a request or a notice.
export const Warning = drawing(COMPOSER, path("M8 2.2l6.2 11H1.8zM8 6.5v3M8 11.3v.2"));
export const Alert = drawing(ROUND, path("M8 2 1.5 13.5h13ZM8 6.5v3.2M8 11.6v.2"));
export const Failed = drawing(ROUND, path("M8 2.5 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1"));
/** A square: a stopped call's and a stopped notice's. */
export const Stopped = drawing(CAPPED, <rect x="4" y="4" width="8" height="8" rx="1" />);
export const Note = drawing(
  CAPPED,
  path("M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5M8 7.25v4M8 4.75v.1"),
);
export const Eye = drawing(
  ROUND,
  <>
    <path d="M1.4 8S3.8 3.6 8 3.6 14.6 8 14.6 8 12.2 12.4 8 12.4 1.4 8 1.4 8Z" />
    <circle cx="8" cy="8" r="1.6" />
  </>,
);
export const TickCard = drawing(ROUND, path("m3 8.5 3.2 3.2L13 5"));
export const TickPhone = drawing(ROUND, path("M3 8.5 6.5 12 13 4.5"));
export const Dash = drawing(ROUND, path("M4 8h8"));
export const Clock = drawing(
  ROUND,
  <>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.8V8l2 1.5" />
  </>,
);
export const Checkbox = ({ on, ...props }: IconProps & { on: boolean }) => (
  <Drawing {...ROUND} {...props}>
    <rect x="2" y="2" width="12" height="12" rx="2.5" />
    {on && <path d="m4.8 8.3 2.2 2.2 4.2-4.6" />}
  </Drawing>
);
export const Radio = ({ on, ...props }: IconProps & { on: boolean }) => (
  <Drawing {...ROUND} {...props}>
    <circle cx="8" cy="8" r="6.2" />
    {on && <circle cx="8" cy="8" r="3" fill="currentColor" stroke="none" />}
  </Drawing>
);

// Lists.
export const Sessions = drawing(
  CAPPED,
  path("M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1"),
);
export const Filter = drawing(CAPPED, path("M2 4h12M4.5 8h7M6.5 12h3"));
export const Lines = drawing(CAPPED, path("M2.5 4h11M2.5 8h11M2.5 12h7"));
export const Menu = drawing(CAPPED, path("M2 4h12M2 8h12M2 12h12"));

// A message's and a call's own.
export const Copy = drawing(
  BUTT,
  <>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <rect x="2.5" y="2.5" width="8" height="8" rx="1.5" />
  </>,
);
export const Lock = drawing(
  BUTT,
  <>
    <rect x="3" y="7" width="10" height="7" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </>,
);
export const Background = drawing(ROUND, path("M8 2 14.5 5.5 8 9 1.5 5.5zM1.5 9 8 12.5 14.5 9"));
export const Grip = drawing(
  { paint: "filled", grid: 14 },
  <>
    <circle cx="4.5" cy="3" r="1.2" />
    <circle cx="9.5" cy="3" r="1.2" />
    <circle cx="4.5" cy="7" r="1.2" />
    <circle cx="9.5" cy="7" r="1.2" />
    <circle cx="4.5" cy="11" r="1.2" />
    <circle cx="9.5" cy="11" r="1.2" />
  </>,
);

/** The drawings of the kinds of a step (#608); which kind takes which is `rows/kind-icon.tsx`'s. */
const KINDS = {
  wrench:
    "M10 2.5a3.5 3.5 0 0 0-3.2 4.9L2.5 11.7a1.3 1.3 0 0 0 1.8 1.8l4.3-4.3A3.5 3.5 0 0 0 13.4 5l-2 2-2.4-.4L8.6 4.2l2-1.6z",
  // A terminal window and its prompt.
  terminal: "M2.5 3h11v10h-11zM5 6l2 2-2 2M8.5 10.5H11",
  // A page of lines.
  page: "M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8.5h4M6 11h4",
  pencil: "M11 2.5 13.5 5 6 12.5l-3.2.7.7-3.2zM9.5 4 12 6.5",
  // An open book.
  book: "M8 4.5C6.5 3 4.5 3 2.5 3.5v9c2-.5 4-.5 5.5 1 1.5-1.5 3.5-1.5 5.5-1v-9C11.5 3 9.5 3 8 4.5v9",
  // A robot's head.
  robot: "M3 6h10v7.5H3zM8 6V3.5M6.5 3h3M6 9v1.5M10 9v1.5",
  // A speech bubble.
  bubble: "M2.5 3h11v8H8l-3.5 2.5V11h-2z",
} as const;

export const KindMark = ({ shape, ...props }: IconProps & { shape: keyof typeof KINDS }) => (
  <Drawing {...ROUND} {...props}>
    {path(KINDS[shape])}
  </Drawing>
);

// The composer's glyphs and those of the bars: `Emoji` is the reference's own outline.
export const Plus = drawing(COMPOSER, path("M8 3v10M3 8h10"));
/** The `+` beside "Channels". */
export const PlusBold = drawing({ ...SIDEBAR, size: 12, stroke: 2.2 }, path("M8 2v12M2 8h12"));
export const Emoji = drawing(
  COMPOSER,
  <>
    <circle cx="8" cy="8" r="6" />
    <path d="M5.5 9.5A3 3 0 0 0 10.5 9.5M6 6.3v.4M10 6.3v.4" />
  </>,
);
export const At = drawing(
  COMPOSER,
  <>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M10.2 8v1.2a1.6 1.6 0 0 0 3.2 0V8a5.4 5.4 0 1 0-2.1 4.3" />
  </>,
);
export const Video = drawing(
  COMPOSER,
  <>
    <rect x="2" y="4.5" width="8" height="7" rx="1.5" />
    <path d="M10 7l4-2v6l-4-2z" />
  </>,
);
export const Mic = drawing(
  COMPOSER,
  <>
    <rect x="6" y="2" width="4" height="7.5" rx="2" />
    <path d="M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14" />
  </>,
);
export const Sparkles = drawing(
  COMPOSER,
  path(
    "M6.5 2.5l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3L2 7l3.3-1.2zM12 9.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z",
  ),
);
export const Expand = drawing(
  COMPOSER,
  path("M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"),
);
export const Pencil = drawing(
  COMPOSER,
  path(
    "M9 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13h7a1.5 1.5 0 0 0 1.5-1.5V7M6.5 9.5l.4-2 5.3-5.3a1.1 1.1 0 0 1 1.6 1.6L8.5 9.1z",
  ),
);
export const ArrowUp = drawing(COMPOSER, path("M8 13V3M3.8 7.2L8 3l4.2 4.2"));
export const LinkGlyph = drawing(
  COMPOSER,
  path(
    "M6.8 9.2a2.5 2.5 0 0 0 3.5 0l2.2-2.2a2.5 2.5 0 0 0-3.5-3.5l-.6.6M9.2 6.8a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5l.6-.6",
  ),
);
export const NumberList = drawing(
  COMPOSER,
  path("M7 4h7M7 8h7M7 12h7M2.5 3.2L3.7 2.5v3M2.3 9.5h2.3L2.3 12h2.4"),
);
export const BulletList = drawing(COMPOSER, path("M7 4h7M7 8h7M7 12h7M3 4v.01M3 8v.01M3 12v.01"));
export const Quote = drawing(COMPOSER, path("M3 3.5v9M6.5 5h7M6.5 8h7M6.5 11h4"));
export const Code = drawing(COMPOSER, path("M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"));
export const PullRequest = drawing(
  COMPOSER,
  <>
    <path d="M4 5.5v5M12 10.5V6a2 2 0 0 0-2-2H8.5m1.5-2L8 4l2 2" />
    <circle cx="4" cy="4" r="1.5" />
    <circle cx="4" cy="12" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
  </>,
);
export const IssueDot = drawing(
  COMPOSER,
  <>
    <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.3" />
    <circle cx="8" cy="8" r="1.6" fill="currentColor" />
  </>,
);
export const CommitDot = drawing(
  COMPOSER,
  <>
    <circle cx="8" cy="8" r="5" />
    <circle cx="8" cy="8" r="2.2" fill="currentColor" />
  </>,
);

// The formatting row's tools that are letters, drawn by the row's own classes.
export const Format = () => <span aria-hidden="true">Aa</span>;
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
export const CodeBlock = () => <span aria-hidden="true">{"{ }"}</span>;

// The sidebar's foot and rows, and the list of panes of the settings.
export const Gear = drawing(
  SIDEBAR,
  <>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" />
    <circle cx="8" cy="8" r="4.6" />
  </>,
);
export const Laptop = drawing(SIDEBAR, path("M3.5 3.5h9v7h-9zM1.5 13h13"));
export const Network = drawing(
  SIDEBAR,
  <>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M1.8 8h12.4M8 1.8c-4 3.7-4 8.7 0 12.4M8 1.8c4 3.7 4 8.7 0 12.4" />
  </>,
);
export const Bell = drawing(
  SIDEBAR,
  path("M3 11.5c1.2-1.1 1.4-2.6 1.4-4.5a3.6 3.6 0 0 1 7.2 0c0 1.9.2 3.4 1.4 4.5zM6.7 14h2.6"),
);
/** The `…` of a row's or a header's menu. */
export const Ellipsis = drawing(
  { paint: "filled", size: 14 },
  <>
    <circle cx="3" cy="8" r="1.5" />
    <circle cx="8" cy="8" r="1.5" />
    <circle cx="13" cy="8" r="1.5" />
  </>,
);
/** The `ⓘ`: a thread's session details, a phone's session data and the settings' About. The circle says `none` itself. */
export const Info = drawing(
  { paint: "filled", size: 16 },
  <>
    <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="8" cy="4.9" r="1" />
    <path d="M8 7.3v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </>,
);
/** The mark of a person who has no name yet. */
export const Person = drawing(
  { paint: "filled", size: 14 },
  <>
    <circle cx="8" cy="5" r="3.2" />
    <path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z" />
  </>,
);
