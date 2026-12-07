// An editable field as the design's layer 1 asks for it: it cancels the engine's own paste, which
// would insert pasted HTML as elements, and inserts the text through its own model. The test
// builds the paste event, with HTML on the board's data.
declare global {
  var __result: unknown;
  var __pwn: (id: string) => void;
}

const hits: string[] = [];
globalThis.__pwn = (id) => {
  hits.push(id);
};

const field = document.createElement("div");
field.contentEditable = "plaintext-only";
field.id = "field";
document.getElementById("content")?.append(field);

/** The field's model: the text it holds, which the page draws as a text node. */
let model = "";
field.addEventListener("paste", (event) => {
  event.preventDefault();
  model += event.clipboardData?.getData("text/plain") ?? "";
  field.textContent = model;
});

const html =
  "<img src=x onerror=\"__pwn('paste')\"><b>bold</b> and <script>__pwn('paste-script')</script>";
/** Dispatches a paste of `data` on the field: whether it was cancelled, and what the field shows. */
const pasteOf = (data: Record<string, string>) => {
  const board = new DataTransfer();
  for (const [type, value] of Object.entries(data)) board.setData(type, value);
  const event = new ClipboardEvent("paste", {
    clipboardData: board,
    bubbles: true,
    cancelable: true,
  });
  const cancelled = !field.dispatchEvent(event);
  return { cancelled, text: field.textContent, elements: field.querySelectorAll("*").length };
};

const both = pasteOf({ "text/html": html, "text/plain": "plain <b>text</b>" });
const htmlOnly = pasteOf({ "text/html": html });
await new Promise((resolve) => setTimeout(resolve, 500));
globalThis.__result = { both, htmlOnly, hits };
