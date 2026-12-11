/**
 * `npm run menu-bar:images`: draws the menu bar item's images (P10 design 4.7) from the shapes of
 * the Swift app's `MenuBarMascot` (`app/Sources/Screens/MenuBarIcon.swift`) on a canvas of
 * Electron's (`menu-bar-draw.js`, which runs in a page), and writes them in `menu-bar/`, 1x and
 * 2x. They are committed: run it when the drawing changes, and look at what it wrote.
 *
 * A face with no dot is a template image (its name ends in `Template`), which macOS draws in the
 * menu bar's own colour. A dot keeps its own colour only in an image that is no template, so a face
 * with a dot has a black mascot for a light bar and a white one for a dark bar (design D6).
 *
 * A failure, and a run with no end within `LIMIT_MS`, ends the process with a line and code 1.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { BAND, BUBBLE, HAT } from "../pages/shared/logo-paths.ts";

const OUT = join(import.meta.dirname, "menu-bar");
const LIMIT_MS = 60_000;

interface Drawing {
  name: string;
  face: "closed" | "dots" | "open";
  ink: string;
  dot?: string;
  /** Not connected is the idle face at 0.4. */
  dimmed?: boolean;
}

const DRAWINGS: Drawing[] = [
  { name: "offlineTemplate", face: "closed", ink: "#000000", dimmed: true },
  { name: "idleTemplate", face: "closed", ink: "#000000" },
  { name: "running-light", face: "dots", ink: "#000000", dot: "#2A56A6" },
  { name: "running-dark", face: "dots", ink: "#FFFFFF", dot: "#7FA9F0" },
  { name: "waiting-light", face: "open", ink: "#000000", dot: "#A9321F" },
  { name: "waiting-dark", face: "open", ink: "#FFFFFF", dot: "#EE8B7A" },
];

// The engine's profile goes to a folder of this run's own, never the one of an installed Electron.
const profile = mkdtempSync(join(tmpdir(), "pardner-menu-bar-"));
app.setPath("userData", profile);

const end = (code: number) => {
  // The engine's helpers may still be writing in the profile (`ENOTEMPTY`): the removal is tried again, and one that still
  // fails leaves the folder behind, never the process, which a throw here would keep from `app.exit`. The delay is a whole
  // second because `rmSync` waits nothing between retries for a shorter one (measured on Electron 45.6.1).
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2, retryDelay: 1000 });
  } catch (error) {
    console.error(`pardner: the temporary profile was not removed: ${(error as Error).message}`);
  }
  app.exit(code);
};
const fail = (why: string) => {
  console.error(`pardner: the menu bar images were not drawn: ${why}`);
  end(1);
};
// Also for a `ready` that never comes and a page that never answers.
setTimeout(() => fail(`no end in ${LIMIT_MS / 1000} s`), LIMIT_MS);

const writeImages = async () => {
  app.dock?.hide();
  const window = new BrowserWindow({ show: false });
  await window.loadURL("about:blank");
  await window.webContents.executeJavaScript(
    `${readFileSync(join(import.meta.dirname, "menu-bar-draw.js"), "utf8")};0`,
  );
  mkdirSync(OUT, { recursive: true });
  const paths = { bubble: BUBBLE, hat: HAT, band: BAND };
  for (const drawing of DRAWINGS) {
    for (const [suffix, scale] of [
      ["", 1],
      ["@2x", 2],
    ] as const) {
      const png: string = await window.webContents.executeJavaScript(
        `draw(${JSON.stringify(drawing)}, ${JSON.stringify(paths)}, ${scale})`,
      );
      writeFileSync(join(OUT, `${drawing.name}${suffix}.png`), Buffer.from(png, "base64"));
    }
  }
  console.log(`wrote ${DRAWINGS.length * 2} images in ${OUT}`);
  end(0);
};

// No top-level `await`: Electron emits `ready` only once the entry module has been evaluated.
app
  .whenReady()
  .then(writeImages)
  .catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
