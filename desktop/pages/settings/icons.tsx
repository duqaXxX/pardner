/** The marks of the list of panes that the sidebar has none of, drawn as its glyphs are. */
import { Glyph } from "../sidebar/icons.tsx";

export const Laptop = () => (
  <Glyph side={16}>
    <path d="M3.5 3.5h9v7h-9zM1.5 13h13" />
  </Glyph>
);

export const Network = () => (
  <Glyph side={16}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M1.8 8h12.4M8 1.8c-4 3.7-4 8.7 0 12.4M8 1.8c4 3.7 4 8.7 0 12.4" />
  </Glyph>
);

export const Bell = () => (
  <Glyph side={16}>
    <path d="M3 11.5c1.2-1.1 1.4-2.6 1.4-4.5a3.6 3.6 0 0 1 7.2 0c0 1.9.2 3.4 1.4 4.5zM6.7 14h2.6" />
  </Glyph>
);

export const Info = () => (
  <Glyph side={16}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 7.2v4M8 4.9v.1" />
  </Glyph>
);
