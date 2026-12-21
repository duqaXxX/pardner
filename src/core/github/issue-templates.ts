/**
 * A repository's issue templates (issue templates design 3), from the one `gh api graphql` run that
 * reads `.github/ISSUE_TEMPLATE` on the default branch: the folder's files reduced to what the New
 * issue window draws (`offered`) and to what the bot keeps to make the issue (`Template`: labels,
 * assignees and every element of a form). The text of a template is the repository's own file: it
 * is parsed (`yaml-subset.ts`), never logged and never executed.
 */
import type { IssueTemplate, IssueTemplateField, IssueTemplates } from "../../chat/seam.ts";
import { oneLine } from "./issue-body.ts";
import { readFrontMatter, readYaml, YAML_MAX_BYTES, type Yaml, YamlNumber } from "./yaml-subset.ts";

/** The longest file name taken, the most files offered and the most elements of a form. */
const FILE_NAME_LIMIT = 100;
const TEMPLATE_LIMIT = 20;
const ELEMENT_LIMIT = 50;
/** What `viewerPermission` says of a role that sees "Blank issue" when blank issues are off. */
const MAINTAINERS = new Set(["WRITE", "MAINTAIN", "ADMIN"]);

/**
 * The query, with the repository as variables (never spliced into the text). `HEAD` is the default
 * branch; a repository with no such folder gives `object: null`.
 */
export const TEMPLATE_QUERY = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){ viewerPermission
  object(expression:"HEAD:.github/ISSUE_TEMPLATE"){ ... on Tree { entries { name type
    object { ... on Blob { oid byteSize isTruncated text } } } } } } }`;

/** An element of a form, with the text the bot builds the body from; `supported` is false when the window has no control for its type. */
export interface Element extends Omit<IssueTemplateField, "options"> {
  /** The values of a dropdown, or the options of checkboxes. */
  readonly options?: readonly (string | { readonly label: string; readonly required: boolean })[];
  readonly supported: boolean;
}

/** A template as the bot keeps it: what the window is told, and what stays here. */
export interface Template {
  readonly wire: IssueTemplate;
  readonly labels: readonly string[];
  readonly assignees: readonly string[];
  /** Every element of a form's `body`, in order, the unsupported ones too. */
  readonly elements: readonly Element[];
}

export interface Folder {
  /** The role of the bot's GitHub user in the repository; null when GitHub gave none. */
  readonly permission: string | null;
  readonly templates: readonly Template[];
  readonly blankDisabled: boolean;
  readonly contacts: IssueTemplates["contacts"];
}

type Fields = { [key: string]: Yaml };
const isMap = (value: unknown): value is Fields =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof YamlNumber);
const asMap = (value: unknown): Fields => (isMap(value) ? value : {});

/** A text GitHub refuses: the template that holds it is not offered. */
class Refused extends Error {}

/** The text of a number or a string; a Boolean, a map, a list and null have none. */
const scalarText = (value: unknown): string =>
  typeof value === "string" ? value : value instanceof YamlNumber ? value.text : "";
/**
 * The text of a scalar a template key holds, where GitHub requires a string: a number is its source
 * text (`12.10` stays so), a map, a list and null have none, and a Boolean (`Yes`, `true`, `on`:
 * YAML 1.1 reads them so, and GitHub says "must be a string" or "options must not include
 * booleans", page "Common validation errors when creating issue forms", read 2026-12-05) is a
 * template GitHub refuses.
 */
const textOf = (value: unknown): string => {
  if (typeof value === "boolean") throw new Refused();
  return scalarText(value);
};
/** `labels` and `assignees`: an array or a comma-delimited string; trimmed, no empty piece, no name gh would split. */
const namesOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value.map(textOf) : textOf(value).split(","))
    .map((name) => name.trim())
    .filter((name) => name !== "" && !name.includes(","));

const SUPPORTED = new Set(["markdown", "input", "textarea", "dropdown", "checkboxes"]);

/** The element at `index` of a form's `body`; undefined when it is no map with a `type`. */
function elementOf(raw: unknown, index: number): Element | undefined {
  if (!isMap(raw) || typeof raw.type !== "string") return undefined;
  const type = raw.type;
  const attributes = asMap(raw.attributes);
  if (typeof raw.id === "boolean") throw new Refused(); // GitHub: an id holds numbers, letters, - and _
  const present = (value: unknown) => (textOf(value) === "" ? {} : { text: textOf(value) });
  const optional = (key: "placeholder" | "value" | "render") => {
    const { text } = present(attributes[key]) as { text?: string };
    return text === undefined ? {} : { [key]: text };
  };
  const base = {
    index,
    type,
    ...(typeof raw.id === "string" && type !== "markdown" ? { id: raw.id } : {}),
    label: textOf(attributes.label),
    description: textOf(attributes.description),
    required: asMap(raw.validations).required === true,
    supported: SUPPORTED.has(type),
  };
  const options = Array.isArray(attributes.options) ? attributes.options : [];
  switch (type) {
    case "markdown":
      return { ...base, required: false, ...optional("value") };
    case "input":
      return { ...base, ...optional("placeholder"), ...optional("value") };
    case "textarea":
      return { ...base, ...optional("placeholder"), ...optional("value"), ...optional("render") };
    case "dropdown": {
      const choices = options.map(textOf);
      const start = attributes.default;
      return {
        ...base,
        options: choices,
        multiple: attributes.multiple === true,
        ...(start instanceof YamlNumber &&
        Number.isInteger(start.value) &&
        start.value >= 0 &&
        start.value < choices.length
          ? { default: start.value }
          : {}),
      };
    }
    case "checkboxes":
      return {
        ...base,
        options: options.map((option) => {
          const item = isMap(option) ? option : { label: option };
          return { label: textOf(item.label), required: item.required === true };
        }),
      };
    default:
      return base;
  }
}

const field = ({ supported: _supported, ...rest }: Element): IssueTemplateField =>
  rest as IssueTemplateField; // a dropdown's options are all strings, checkboxes' all labelled

/** A form that is a row the window cannot fill: its file's name stands for its name. */
const lockedForm = (
  file: string,
  oid: string,
  locked: string,
  name = file.replace(/\.[^.]+$/, ""),
): Template => ({
  wire: { file, oid, kind: "form", name, description: "", locked },
  labels: [],
  assignees: [],
  elements: [],
});

function formOf(file: string, oid: string, text: string): Template | undefined {
  const data = readYaml(text);
  if (!isMap(data) || textOf(data.name) === "" || !Array.isArray(data.body)) return undefined;
  const name = textOf(data.name);
  if (data.body.length > ELEMENT_LIMIT) return lockedForm(file, oid, "size", name);
  const elements: Element[] = [];
  for (const [index, raw] of data.body.entries()) {
    const element = elementOf(raw, index);
    if (element === undefined) return undefined;
    elements.push(element);
  }
  const unfillable = elements.find((element) => !element.supported && element.required);
  // Published as left empty under their labels, so the window shows them as the body will hold them.
  const unfilled = elements
    .filter((element) => !element.supported)
    .map(({ index, label }) => ({ index, label: oneLine(label) }));
  const title = textOf(data.title);
  return {
    wire: {
      file,
      oid,
      kind: "form",
      name,
      description: textOf(data.description),
      ...(title === "" ? {} : { title }),
      ...(unfillable === undefined
        ? {
            fields: elements.filter((element) => element.supported).map(field),
            ...(unfilled.length === 0 ? {} : { unfilled }),
          }
        : { locked: unfillable.type }),
    },
    labels: namesOf(data.labels),
    assignees: namesOf(data.assignees),
    elements,
  };
}

function markdownOf(file: string, oid: string, text: string): Template | undefined {
  const matter = readFrontMatter(text);
  const data = matter?.data;
  if (matter === undefined || !isMap(data) || textOf(data.name) === "") return undefined;
  const title = textOf(data.title);
  return {
    wire: {
      file,
      oid,
      kind: "markdown",
      name: textOf(data.name),
      description: textOf(data.about),
      ...(title === "" ? {} : { title }),
      body: matter.body,
    },
    labels: namesOf(data.labels),
    assignees: namesOf(data.assignees),
    elements: [],
  };
}

interface Blob {
  readonly name: string;
  readonly oid: string;
  readonly text: string;
  readonly big: boolean;
}

/** The files of the folder that are blobs with their text, as the answer holds them. */
function blobsOf(entries: unknown[]): Blob[] {
  const blobs: Blob[] = [];
  for (const entry of entries) {
    const item = asMap(entry as Yaml);
    const blob = asMap(item.object);
    if (item.type !== "blob" || typeof item.name !== "string" || typeof blob.oid !== "string")
      continue;
    const text = typeof blob.text === "string" ? blob.text : "";
    const big =
      blob.isTruncated === true ||
      typeof blob.byteSize !== "number" ||
      blob.byteSize > YAML_MAX_BYTES;
    blobs.push({ name: item.name, oid: blob.oid, text, big });
  }
  return blobs;
}

/** `contact_links` of `config.yml`: a name and an `https` address each. */
function contactsOf(config: Fields): IssueTemplates["contacts"] {
  const links = Array.isArray(config.contact_links) ? config.contact_links : [];
  return links.flatMap((link) => {
    const { name, url, about } = asMap(link);
    let address: URL;
    try {
      address = new URL(scalarText(url));
    } catch {
      return [];
    }
    return scalarText(name) === "" || address.protocol !== "https:"
      ? []
      : [{ name: scalarText(name), url: address.href, about: scalarText(about) }];
  });
}

/**
 * The folder as `gh api graphql` printed it (`TEMPLATE_QUERY`); undefined when the answer is no
 * repository's. Templates that cannot be read are left out (a Markdown file with no front matter, a
 * form with syntax `readYaml` refuses, a text GitHub refuses: a Boolean where it needs a string); a
 * malformed `config.yml` is a missing one.
 */
export function readFolder(stdout: string): Folder | undefined {
  let repository: Fields;
  try {
    const answer: unknown = JSON.parse(stdout);
    repository = asMap(asMap(asMap(answer as Yaml).data).repository);
  } catch {
    return undefined;
  }
  if (!("viewerPermission" in repository)) return undefined;
  const tree = repository.object;
  const entries = isMap(tree) ? tree.entries : [];
  if (!Array.isArray(entries)) return undefined;
  const blobs = blobsOf(entries).filter((blob) => blob.name.length <= FILE_NAME_LIMIT);
  const config = blobs.find((blob) => blob.name === "config.yml");
  const settings = config === undefined || config.big ? undefined : readYaml(config.text);
  const files = blobs
    .filter((blob) => /\.(?:ya?ml|md)$/.test(blob.name) && blob !== config)
    .sort(
      (a, b) =>
        Number(a.name.endsWith(".md")) - Number(b.name.endsWith(".md")) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
  const templates: Template[] = [];
  // The cut is of the templates that read, so a file that cannot be read takes no place in the 20.
  for (const { name, oid, text, big } of files) {
    if (templates.length === TEMPLATE_LIMIT) break;
    const form = !name.endsWith(".md");
    try {
      const template = big
        ? form
          ? lockedForm(name, oid, "size")
          : undefined
        : (form ? formOf : markdownOf)(name, oid, text);
      if (template !== undefined) templates.push(template);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }
  return {
    permission:
      typeof repository.viewerPermission === "string" ? repository.viewerPermission : null,
    templates,
    blankDisabled: isMap(settings) && settings.blank_issues_enabled === false,
    contacts: isMap(settings) ? contactsOf(settings) : [],
  };
}

/** What the New issue window is told for `folder` in the repository `repository` (`owner/name`). */
export function offered(folder: Folder, repository: string | null): IssueTemplates {
  const maintainer = MAINTAINERS.has(folder.permission ?? "");
  return {
    blank: {
      allowed: !folder.blankDisabled || maintainer,
      maintainersOnly: folder.blankDisabled && maintainer,
    },
    contacts: folder.contacts,
    templates: folder.templates.map((template) => template.wire),
    repository,
  };
}
