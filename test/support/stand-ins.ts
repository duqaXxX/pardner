/** Stand-in commands for a script under test, which puts their folder first on the PATH. */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirSync } from "./temp.ts";

/** A folder of stand-in commands: each one appends its name and arguments to `calls` and runs `body`. */
export function standIns(commands: Record<string, string>): {
  bin: string;
  calls: () => string[];
} {
  const dir = tempDirSync("pardner-test-stand-ins-");
  const log = join(dir, "calls");
  writeFileSync(log, "");
  for (const [name, body] of Object.entries(commands)) {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(file, 0o755);
  }
  return { bin: dir, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}
