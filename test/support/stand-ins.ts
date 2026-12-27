/** Stand-in commands for a script under test, which puts their folder first on the PATH. */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirSync } from "./temp.ts";

/** Writes the program `name` in the folder `bin`, which runs `body` in `sh`; returns its path. */
export function standIn(bin: string, name: string, body: string): string {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A folder of stand-in commands: each one appends its name and arguments to `calls` and runs `body`. */
export function standIns(commands: Record<string, string>): {
  bin: string;
  calls: () => string[];
} {
  const dir = tempDirSync("pardner-test-stand-ins-");
  const log = join(dir, "calls");
  writeFileSync(log, "");
  for (const [name, body] of Object.entries(commands)) {
    standIn(dir, name, `echo "${name} $*" >> "${log}"\n${body}`);
  }
  return { bin: dir, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}
