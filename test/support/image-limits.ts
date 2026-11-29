/**
 * The image limits the relay chat's tests apply when they say nothing of the agent: the figures of the
 * attachment rules (attachments design 3.4), which the Claude module declares too (`capabilities.test.ts` pins
 * them there). A chat test never imports an agent module (`vocabulary.test.ts`), so the figures are held here.
 */
import type { ImageLimits } from "../../src/agent/seam.ts";

export const IMAGE_LIMITS: ImageLimits = Object.freeze({
  types: Object.freeze(["image/jpeg", "image/png", "image/gif", "image/webp"]),
  bytes: 7_500_000,
  side: 8000,
  count: 10,
  total: 15 * 1024 * 1024,
});
