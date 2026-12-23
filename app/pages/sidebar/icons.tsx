/** The sidebar's glyphs, some shared with other bars, drawn for the page in the colour of the text around them. */

export const Glyph = ({ side, children }: { side: number; children: React.ReactNode }) => (
  <svg
    width={side}
    height={side}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

/** A header's chevron: right when folded, down when open. */
export const Chevron = ({ folded }: { folded: boolean }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" data-folded={folded}>
    <path
      d={folded ? "M3.5 1.5L7 5L3.5 8.5" : "M1.5 3.5L5 7L8.5 3.5"}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** The `+` beside "Channels". */
export const Plus = () => (
  <Glyph side={12}>
    <path d="M8 2v12M2 8h12" strokeWidth="2.2" />
  </Glyph>
);

/** The `…` of a row's or a header's menu. */
export const Ellipsis = ({ side = 14 }: { side?: number }) => (
  <svg width={side} height={side} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="3" cy="8" r="1.5" />
    <circle cx="8" cy="8" r="1.5" />
    <circle cx="13" cy="8" r="1.5" />
  </svg>
);

/** The `ⓘ`: a thread's note, a phone's session data and the settings' About. The circle says `none` itself: a holder may fill its `svg`. */
export const Info = ({ side = 16 }: { side?: number }) => (
  <svg width={side} height={side} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="8" cy="4.9" r="1" />
    <path d="M8 7.3v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** The foot's `Settings…`. */
export const Gear = () => (
  <Glyph side={16}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" />
    <circle cx="8" cy="8" r="4.6" />
  </Glyph>
);

/** The mark of a person who has no name yet. */
export const Person = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="8" cy="5" r="3.2" />
    <path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z" />
  </svg>
);
