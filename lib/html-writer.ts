// As much of a DOM as DOMSerializer (@tiptap/pm/model) needs to write HTML:
// elements that only collect their attributes and children. A real DOM keeps
// indexes, observers and parents for every node, and a document is written
// with every save (lib/document-server.ts jsonHtml()).
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const TEXT: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\u00a0": "&nbsp;" };
const VALUE: Record<string, string> = { "&": "&amp;", '"': "&quot;" };

type Child = { toString(): string };
class WrittenElement {
  readonly nodeType = 1;
  private readonly attributes = new Map<string, string>();
  private readonly children: Child[] = [];
  constructor(
    private readonly tag: string,
    // Not named "style": DOMSerializer would write into that one.
    private readonly writeStyle: (css: string) => string,
  ) {}
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name.toLowerCase(), name === "style" ? this.writeStyle(String(value)) : String(value));
  }
  appendChild(child: Child) {
    this.children.push(child);
    return child;
  }
  get innerHTML() {
    return this.children.join("");
  }
  toString() {
    let open = `<${this.tag}`;
    for (const [name, value] of this.attributes) open += ` ${name}="${value.replace(/[&"]/g, (c) => VALUE[c])}"`;
    return VOID.has(this.tag) ? `${open}>` : `${open}>${this.innerHTML}</${this.tag}>`;
  }
}

// `writeStyle`: a style attribute's value as the DOM would ("color:red" as
// "color: red;").
export function htmlWriter(writeStyle: (css: string) => string) {
  const document = {
    createElement: (tag: string) => new WrittenElement(tag.toLowerCase(), writeStyle),
    createTextNode: (text: string): Child => ({ toString: () => text.replace(/[&<>\u00a0]/g, (c) => TEXT[c]) }),
  };
  return { document: document as unknown as Document, root: document.createElement("div") };
}
