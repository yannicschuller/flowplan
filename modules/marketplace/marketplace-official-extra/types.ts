// The official templates that exist only in the Flowplan Marketplace
// (modules/marketplace/marketplace-official.ts, scripts/marketplace-official.mjs): plain
// data, one file per kind. Never imported by client code – the built-in
// catalog (modules/templates/template-catalog*.ts) is what the app ships; these would
// only make its bundle bigger (tests/marketplace-official-extra.test.ts).
//
// Texts: German content, title and summary in German and English, a short
// Markdown description in both. `id` is the slug after the kind
// (`<kind>-<id>.flowplan-template`): kebab case, stable – the marketplace
// knows a template by its file name, renaming it makes a new one.
import type { CatalogRow } from "@/modules/templates/template-catalog";
import type { Field, View } from "@/modules/shared/types";
import type { TemplateCategory } from "@/modules/platform/template-categories";
import type { Draft } from "@/modules/whiteboards/whiteboard-template-gallery";
import type { WorkflowEdge, WorkflowNode } from "@/modules/workflows/graph";
import type { GapKind } from "@/modules/workflows/templates";
import type { WorkspaceTheme } from "@/modules/appearance/workspace-theme";
import type { VocabularySettings } from "@/modules/document-model/vocabulary";

export type Text = { de: string; en: string };
export type ExtraBase = {
  id: string;
  title: Text;
  category: Exclude<TemplateCategory, "">;
  tags: string[];
  summary: Text;
  // Markdown: what is inside and how to use it.
  description: Text;
  // "multi": mostly structure (a look, link rules).
  language?: "de" | "multi";
};
export type ExtraDocument = ExtraBase & { kind: "document"; icon: string; html: string };
// Example dates as "@+3" (resolved against OFFICIAL_REFERENCE_DAY), or none.
export type ExtraDatabase = ExtraBase & { kind: "database"; icon: string; fields: Field[]; views: View[]; rows: CatalogRow[]; settings?: { vocabulary?: VocabularySettings } };
export type ExtraWhiteboard = ExtraBase & { kind: "whiteboard"; items: Draft[] };
// A graph with "$ask:<gap>" tokens where the importing person picks a
// database, a property, a page or a person (modules/workflows/templates.ts).
export type ExtraGap = { id: string; kind: Exclude<GapKind, "toggle">; label: Text; optional?: boolean };
// `untrustedTargets`: by design data from outside (a form's e-mail answer)
// chooses a recipient – the workflow setting of modules/workflows/provenance.ts.
export type ExtraWorkflow = ExtraBase & { kind: "workflow"; nodes: WorkflowNode[]; edges: WorkflowEdge[]; gaps: ExtraGap[]; untrustedTargets?: true };
// Bundled typefaces only (modules/appearance/theme-fonts.ts), no uploaded fonts.
export type ExtraAppearance = ExtraBase & { kind: "appearance"; theme: WorkspaceTheme };
export type ExtraLinkRule = { name: string; pattern: string; template: string };
export type ExtraLinkRules = ExtraBase & { kind: "link-rules"; rules: ExtraLinkRule[] };
// The files are in official-flowlets/<id>/ (./flowlets.ts).
export type ExtraFlowlet = ExtraBase & { kind: "flowlet" };
export type ExtraItem = ExtraDocument | ExtraDatabase | ExtraWhiteboard | ExtraWorkflow | ExtraAppearance | ExtraLinkRules | ExtraFlowlet;
