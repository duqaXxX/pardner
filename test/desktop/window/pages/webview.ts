// A page that adds a `<webview>`, in a window whose preferences allow the tag.
declare global {
  var __result: unknown;
}

const view = document.createElement("webview");
view.setAttribute("src", "/index.html");
document.body.append(view);
await new Promise((resolve) => setTimeout(resolve, 1000));
globalThis.__result = "added";
