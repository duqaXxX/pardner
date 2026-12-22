/** The page's frame for `ComposersDeps.frame`: one run at the next paint, and the way to take it back (kept out of the registry, which Node's tests load). */
export const inFrame = (run: () => void): (() => void) => {
  const id = requestAnimationFrame(run);
  return () => cancelAnimationFrame(id);
};
