import { dirname, join } from "node:path";

/**
 * Where `swift` builds: the run's shared folder, whose lock is in the run's `TMPDIR`, or the test's own.
 *
 * SwiftPM takes its lock as a file in `TMPDIR` named after the scratch path, not inside the scratch
 * path. The shared build is serialised only between commands that have both the same scratch path
 * and the same `TMPDIR`, so a test starts `swift` with its own environment (`...process.env`) and
 * never gives it another `TMPDIR`: two commands with different ones would work on one folder at
 * once, with no lock between them. The condition keeps a variable that reached a process with
 * another `TMPDIR` from being used.
 */
export function appScratch(folder: string): string {
  const shared = process.env.PARDNER_APP_BUILD;
  return shared && dirname(shared) === process.env.TMPDIR ? shared : join(folder, "build");
}
