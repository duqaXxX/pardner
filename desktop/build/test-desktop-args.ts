/** What `npm run test:desktop` hands to `node --test`, kept apart from the script so that a test can read it. */

// Written as comments, not in a block comment: a glob holds `*/`.
// The files the unit tests of test/desktop/ are: every `.test.ts`, which `npm test` runs too.
export const UNIT_FILES = "test/desktop/**/*.test.ts";
// The files that drive a real Electron window: only this run has them.
export const WINDOW_FILES = "test/desktop/**/*.window.ts";

/**
 * The arguments of `node --test` for the script's own arguments: `--windows-only` is taken off (it is not a Node
 * flag) and leaves the unit files out; every other argument goes before the files, where `node --test` reads it.
 */
export function desktopTestArgs(argv: readonly string[]): string[] {
  const windowsOnly = argv.includes("--windows-only");
  const rest = argv.filter((arg) => arg !== "--windows-only");
  return [
    "--test",
    "--test-timeout=900000",
    ...rest,
    ...(windowsOnly ? [] : [UNIT_FILES]),
    WINDOW_FILES,
  ];
}
