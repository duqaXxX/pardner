/**
 * What both apps' builds of the pages set, the desktop's (`desktop/build/vite.config.ts`) and the
 * iPhone app's (`ios/build-resources.ts`), for Vite.
 */
export const PAGE_BUILD = {
  // Each app's scheme serves the files, so every address in a built page is relative.
  base: "./",
  build: {
    // Vite's default inlines an asset under 4 KiB as a `data:` address, which the content policy
    // (`img-src 'self' blob:`, `font-src 'self'`) refuses; the scheme serves it as a file instead.
    assetsInlineLimit: 0,
    // The polyfill is for old browsers and makes requests the policy (`connect-src 'none'`) blocks.
    modulePreload: { polyfill: false },
  },
};
