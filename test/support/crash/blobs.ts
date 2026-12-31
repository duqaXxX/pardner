/** The check of design 5.3 that needs more than the sequence: the blobs its messages name (never allowed 13, RD 3.6). */
import { toHex } from "../../../src/protocol/bytes.ts";
import { decodeMessage } from "../../../src/protocol/messages.ts";
import type { Platform } from "../../../src/protocol/platform.ts";
import type { Link, Pass } from "../scripted-device/link.ts";

/** What a device served `got` must find: each blob a message names is held, with bytes that hash to its id. */
export async function blobs(
  link: Link,
  got: Pass,
  platform: Platform,
): Promise<string | undefined> {
  for (const item of got.items.filter((i) => i.kind === 4)) {
    const m = decodeMessage(item.signed);
    for (const blob of m.ok ? m.value.header.blobs : []) {
      const bytes = await link.getBlob(blob);
      if (!("bytes" in bytes) || toHex(platform.sha256(bytes.bytes)) !== toHex(blob))
        return "a message of the sequence names a blob the relay does not hold (never allowed 13, RD 3.6)";
    }
  }
}
