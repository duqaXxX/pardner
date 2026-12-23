/** What of `window.visualViewport` the screens follow. */
export interface Viewport {
  readonly height: number;
  readonly offsetTop: number;
  addEventListener(type: "resize" | "scroll", listener: () => void): void;
}

/** What of the page's root element carries the viewport's figures to the styles. */
export interface Root {
  style: { setProperty(name: string, value: string): void };
  toggleAttribute(name: string, on: boolean): unknown;
}

/**
 * The on-screen keyboard covers the page's bottom without resizing it: the screens take the height of
 * the visual viewport and stay at its top, and say when the keyboard is there.
 */
export function followKeyboard(view: Viewport, root: Root, pageHeight: () => number): void {
  const fit = () => {
    root.style.setProperty("--phone-height", `${view.height}px`);
    root.style.setProperty("--phone-top", `${view.offsetTop}px`);
    // Taller than any bar the browser may add: the keyboard, which covers the home indicator.
    root.toggleAttribute("data-keyboard", pageHeight() - view.height > 120);
  };
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  fit();
}
