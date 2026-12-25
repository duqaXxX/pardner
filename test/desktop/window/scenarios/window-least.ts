import type { Running } from "../../../../desktop/main/app.ts";

/** Asks the main window to be much smaller than it can, every way a program can, and reads what it became. */
export default function (running: Running) {
  const { window } = running;
  const size = () => window.getContentSize();
  const [wide = 0, high = 0] = size();
  window.setContentSize(100, 100);
  const byContentSize = size();
  window.setContentSize(wide, high);
  window.setSize(100, 100);
  const bySize = size();
  window.setBounds({ x: 0, y: 0, width: 100, height: 100 });
  const byBounds = size();
  window.setContentSize(wide, high);
  window.setContentSize(100000, 100000);
  const [largeWide = 0] = size();
  // Left so large, an image of the page taken for the evidence would end the graphics process.
  window.setContentSize(wide, high);
  return {
    first: [wide, high],
    byContentSize,
    bySize,
    byBounds,
    // Not a limit: a window may be as large as the screen lets it be.
    stillResizable: largeWide > wide,
    last: size(),
  };
}
