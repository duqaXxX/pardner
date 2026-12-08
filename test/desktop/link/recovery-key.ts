/** A recovery key as a person holds it: the text typed back, and its public keys and id. */
import assert from "node:assert/strict";
import { formatRecoveryKey } from "../../../desktop/recovery-text.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { createRecoveryKey, showRecoveryKey } from "../../../src/protocol/index.ts";

export function recoveryKey() {
  let secret = new Uint8Array(0);
  const platform = createNodePlatform({
    show: (shown) => {
      secret = new Uint8Array(shown);
      return true;
    },
    enter: () => new Uint8Array(0),
  });
  const made = createRecoveryKey(platform, "k");
  assert.ok(made.ok);
  assert.ok(showRecoveryKey(platform, "k", "context").ok);
  return { ...made.value, text: formatRecoveryKey(secret) };
}
