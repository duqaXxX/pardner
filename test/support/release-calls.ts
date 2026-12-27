/** What the tests of the release scripts share about the stand-in runner each makes and the calls it records. */

/** The answer of one program: a failed one says so on stderr, whatever `stderr` it was given. */
export const answer = (stdout = "", code = 0, stderr = "") => ({
  code,
  stdout,
  stderr: code === 0 ? stderr : "fake failure",
});

/** Whether a program whose command line starts with `what` was run. */
export const started = (calls: readonly string[], what: string) =>
  calls.some((call) => call.startsWith(what));
