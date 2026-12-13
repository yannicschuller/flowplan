// What the ai module asks of the Markdown export: a page or record as Markdown for a prompt
// (`exportMarkdown`, modules/ai/content.ts). `import-export` sits above `ai`, so ai may not
// import it; modules/import-export/markdown-export.ts registers the function when it loads, and
// the wrapper below calls what is registered. The registered type reaches
// `MarkdownExportPort` by declaration merging, as in modules/platform/search-port.ts, so this
// file imports no type from `import-export`.
// Calling it with nothing registered throws, never answers an empty page. On globalThis because
// bundles may hold this module more than once (as in modules/platform/search-port.ts).
export interface MarkdownExportPort {}
type Name = keyof MarkdownExportPort & string;

const OWNERS = {
  exportMarkdown: "@/modules/import-export/markdown-export",
} satisfies { [K in Name]: string };

const holder: typeof globalThis & { flowplanMarkdownExportPort?: Partial<MarkdownExportPort> } = globalThis;

export function registerMarkdownExportPort<K extends Name>(name: K, fn: MarkdownExportPort[K]): void {
  (holder.flowplanMarkdownExportPort ??= {})[name] = fn;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const MARKDOWN_EXPORT_PORT_NOT_REGISTERED = "MARKDOWN_EXPORT_PORT_NOT_REGISTERED";
export class MarkdownExportPortNotRegisteredError extends Error {
  readonly code = MARKDOWN_EXPORT_PORT_NOT_REGISTERED;
  constructor(name: Name) {
    super(`The Markdown export function "${name}" is not registered: import "${OWNERS[name]}" before a prompt needs a page as Markdown (modules/platform/markdown-export-port.ts).`);
    this.name = "MarkdownExportPortNotRegisteredError";
  }
}

function registered<K extends Name>(name: K): MarkdownExportPort[K] {
  const fn = holder.flowplanMarkdownExportPort?.[name];
  if (!fn) throw new MarkdownExportPortNotRegisteredError(name);
  return fn;
}

export const exportMarkdown: MarkdownExportPort["exportMarkdown"] = async (...args) => await registered("exportMarkdown")(...args);
