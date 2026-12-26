/** One turn of the event loop: what was queued before it has run. */
export const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
