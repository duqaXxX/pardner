/** A scenario that fails once the app is up, for the evidence of one (`evidence.window.ts`). */
export default function () {
  throw new Error("the throwing scenario's own error");
}
