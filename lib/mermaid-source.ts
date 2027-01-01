import { tr } from "./locale-tag";

export const MAX_DIAGRAM_LENGTH = 20_000;
export const DEFAULT_DIAGRAM =
  "flowchart LR\n  A[Idee] --> B[Planung]\n  B --> C[Umsetzung]";
// What a new diagram starts with, in the reader's language.
export const exampleDiagram = () =>
  `flowchart LR\n  A[${tr("Idee", "Idea")}] --> B[${tr("Planung", "Planning")}]\n  B --> C[${tr("Umsetzung", "Delivery||phase")}]`;
export function diagramSourceError(source: string): string | null {
  if (!source.trim()) return tr("Bitte Mermaid-Quelltext eingeben.", "Please enter Mermaid source text.");
  if (source.length > MAX_DIAGRAM_LENGTH)
    return tr("Das Diagramm darf höchstens 20.000 Zeichen enthalten.", "The diagram may have at most 20,000 characters.");
  // Configuration is controlled by the application; diagrams cannot enable callbacks,
  // inject CSS or fetch external resources while Mermaid measures their layout.
  if (/%%\s*\{|^\s*---/m.test(source))
    return tr("Konfigurationsdirektiven und YAML-Kopfbereiche werden nicht unterstützt.", "Configuration directives and YAML headers are not supported.");
  // Line breaks in labels (<br>, <br/>) are Mermaid's own syntax; any other
  // tag is not.
  const withoutBreaks = source.replace(/<br\s*\/?>/gi, " ");
  if (/<\s*\/?[a-z!]|\bimg\s*:|\burl\s*\(|@import|@font-face/i.test(withoutBreaks))
    return tr("Bitte Textbeschriftungen ohne HTML, externe Bilder oder CSS-Ressourcen verwenden.", "Please use text labels without HTML, external images or CSS resources.");
  return null;
}
