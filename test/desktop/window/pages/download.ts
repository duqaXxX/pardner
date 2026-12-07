// A page starts three downloads, one of each kind a page can start: a file of the app's scheme, a
// `blob:` address and a `data:` address. The marker is in every body.
declare global {
  var __result: unknown;
}

const click = (href: string, name: string) => {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
};
click("/download.js", "mkmark-scheme.js");
click(URL.createObjectURL(new Blob(["mkmark-blob".repeat(500_000)])), "mkmark-blob.txt");
click("data:text/plain,mkmark-data", "mkmark-data.txt");
globalThis.__result = "started";
