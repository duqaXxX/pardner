import { spawnSync } from "node:child_process";

/** Whether this system has `jq`, which the scripts that read GitHub's answers run. */
export const HAS_JQ = spawnSync("jq", ["--version"]).status === 0;
