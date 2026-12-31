// As much of a DOM as DOMSerializer (@tiptap/pm/model) needs to write HTML:
// elements that only collect their attributes and children. A real DOM keeps
// indexes, observers and parents for every node, and a document is written
// with every save (lib/document-server.ts jsonHtml()).
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const TEXT: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\u00a0": "&nbsp;" };
const VALUE: Record<string, string> = { "&": "&amp;", '"': "&quot;" };

type Child = WrittenElement | { text: string };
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
  private get startTag() {
    let tag = `<${this.tag}`;
    for (const [name, value] of this.attributes) tag += ` ${name}="${value.replace(/[&"]/g, (c) => VALUE[c])}"`;
    return `${tag}>`;
  }
  // What is still to be written waits in a list: a call per level would run
  // out of stack in a document nested thousands of levels deep.
  get innerHTML() {
    let html = "";
    const waiting: (Child | string)[] = [];
    const add = (children: Child[]) => {
      for (let i = children.length - 1; i >= 0; i--) waiting.push(children[i]);
    };
    add(this.children);
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      if (typeof next === "string") html += next;
      else if (next instanceof WrittenElement) {
        html += next.startTag;
        if (VOID.has(next.tag)) continue;
        waiting.push(`</${next.tag}>`);
        add(next.children);
      } else html += next.text.replace(/[&<>\u00a0]/g, (c) => TEXT[c]);
    }
    return html;
  }
}

// `writeStyle`: a style attribute's value as the DOM would ("color:red" as
// "color: red;").
export function htmlWriter(writeStyle: (css: string) => string) {
  const document = {
    createElement: (tag: string) => new WrittenElement(tag.toLowerCase(), writeStyle),
    createTextNode: (text: string): Child => ({ text }),
  };
  return { document: document as unknown as Document, root: document.createElement("div") };
}
