// The sample diagrams of the whiteboard's import dialog (#774): German for
// the German interface, English for every other language.
import { diagramEntry } from "./whiteboard-diagram-model";
import type { DiagramSource } from "./whiteboard-diagram-import";

// Not { de, en }: the samples are code, not catalogue texts (scripts/i18n.mjs).
type Example = { source: DiagramSource; german: string; english: string };
export const DIAGRAM_EXAMPLES = {
  flowchart: {
    source: "mermaid",
    german: "flowchart TD\n  A([Start]) --> B[Antrag prüfen]\n  B --> C{Vollständig?}\n  C -->|Ja| D[Freigeben]\n  C -->|Nein| E[Nachfragen]\n  E --> B\n  D --> F([Ende])",
    english: "flowchart TD\n  A([Start]) --> B[Review request]\n  B --> C{Complete?}\n  C -->|Yes| D[Approve]\n  C -->|No| E[Ask for details]\n  E --> B\n  D --> F([Finish])",
  },
  sequence: {
    source: "mermaid",
    german: "sequenceDiagram\n  actor K as Kunde\n  participant S as Shop\n  K->>S: Bestellung\n  S-->>K: Bestätigung",
    english: "sequenceDiagram\n  actor C as Customer\n  participant S as Shop\n  C->>S: Order\n  S-->>C: Confirmation",
  },
  class: {
    source: "mermaid",
    german: "classDiagram\n  Tier <|-- Hund\n  Tier : +String name\n  Tier : +fressen()\n  Hund : +bellen()",
    english: "classDiagram\n  Animal <|-- Dog\n  Animal : +String name\n  Animal : +eat()\n  Dog : +bark()",
  },
  er: {
    source: "mermaid",
    german: "erDiagram\n  KUNDE ||--o{ BESTELLUNG : gibt\n  BESTELLUNG ||--|{ POSITION : enthält",
    english: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains",
  },
  activity: {
    source: "plantuml",
    german: "@startuml\nstart\n:Antrag lesen;\nif (vollständig?) then (ja)\n  :freigeben;\nelse (nein)\n  :nachfragen;\nendif\nstop\n@enduml",
    english: "@startuml\nstart\n:Read request;\nif (complete?) then (yes)\n  :approve;\nelse (no)\n  :ask for details;\nendif\nstop\n@enduml",
  },
} satisfies Record<string, Example>;

// The example in the interface language ("de", "en", "fr" …).
export function diagramExample(kind: string, language: string): [DiagramSource, string] | null {
  const example = diagramEntry(DIAGRAM_EXAMPLES, kind);
  return example ? [example.source, language === "de" ? example.german : example.english] : null;
}
