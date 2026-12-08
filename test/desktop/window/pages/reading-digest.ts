// The answer name in a real page of the app (plan 2.2): `crypto.subtle` is there on the `app:` scheme, which is registered secure.
// The test calls `answer` with a prompt's reference and reads the name back.
import { answerName } from "../../../../desktop/pages/shared/reading/answer-name.ts";
import type { Ref } from "../../../../desktop/pages/shared/reading/ids.ts";

declare global {
  var answer: (prompt: Ref) => Promise<string>;
  var secure: boolean;
}

globalThis.answer = answerName;
globalThis.secure = globalThis.isSecureContext;
document.documentElement.dataset.ready = "true";
