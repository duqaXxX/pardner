/**
 * The colour a window has until its page paints: `--color-bg` of each theme in `app/pages/shared/tokens.json`,
 * which `test/desktop/window-ground.test.ts` keeps equal. The main process cannot read the stylesheet;
 * without this the window shows Electron's white for the moment before the page's first paint.
 */
export const GROUND = { light: "#D8DCE3", dark: "#1B1B1B" } as const;
