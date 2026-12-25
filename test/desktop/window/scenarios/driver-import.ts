const count = () =>
  Object.fromEntries(
    ["uncaughtException", "unhandledRejection", "beforeExit", "exit"].map((name) => [
      name,
      process.listenerCount(name),
    ]),
  );

/** The process's listeners before and after it imports the driver's test side, as a scenario that takes data from a page's module does. */
export default async function () {
  const before = count();
  await import("../page-driver.ts");
  return { before, after: count() };
}
