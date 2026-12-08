/**
 * The Pardner mark, ported from the Swift `Logo` (the logo board's 64 by 64 units): a speech bubble with two eyes and a smile cut in the
 * colour of the ground it sits on, and a hat in `agent` tilted on its corner, with its band. The band has no token: it is `agent` and its
 * ink in equal parts, next to the board's own brown.
 */

const BUBBLE =
  "M21.5 29H42.5A9 9 0 0 1 51.5 38V44A9 9 0 0 1 42.5 53H29L20.8 59.5V52.7L20.78 52.97A9 9 0 0 1 12.5 44V38A9 9 0 0 1 21.5 29Z";
const HAT =
  "M4 40C10 46 22 49 32 49C42 49 54 46 60 40C56 42 50 43 46 42.5L44 26C43.5 21 40 18.5 36.5 20L32 22L27.5 20C24 18.5 20.5 21 20 26L18 42.5C14 43 8 42 4 40Z";
const BAND = "M18.8 36.5C27 39 37 39 45.2 36.5";

/** The mark `size` px square: `bubble` and `cut` are CSS colours, a token's `var()`. */
export function Logo({
  size = 28,
  bubble = "var(--color-brand)",
  cut = "var(--color-bg)",
}: {
  size?: number;
  bubble?: string;
  cut?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Pardner">
      <path d={BUBBLE} style={{ fill: bubble }} />
      <circle cx="26" cy="39.5" r="2.2" style={{ fill: cut }} />
      <circle cx="38" cy="39.5" r="2.2" style={{ fill: cut }} />
      <path
        d="M27 44.5Q32 48.7 37 44.5"
        fill="none"
        strokeWidth="2.4"
        strokeLinecap="round"
        style={{ stroke: cut }}
      />
      <g transform="rotate(-14 27 29) translate(4.6 -3.3) scale(0.7)">
        <path d={HAT} style={{ fill: "var(--color-agent)" }} />
        <path
          d={BAND}
          fill="none"
          strokeWidth="4"
          style={{ stroke: "color-mix(in srgb, var(--color-agent), var(--color-agent-ink))" }}
        />
      </g>
    </svg>
  );
}
