import { type DatabaseProposal } from "@/modules/ai/ui/ai-database";
import { useState } from "react";
import type { OfficeKind, OfficeStart } from "@/modules/files/office-edit";
import type { PageKind } from "@/modules/shared/types";
import { type DatabaseChoice } from "@/modules/databases/ui/database-kind-picker";
import type { WorkspaceAppProps } from "../workspace-app-props";
export function useNewPageDraft({ props }: { props: WorkspaceAppProps }) {
  "use no memo";
  const { initial } = props;
  const [create, setCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<PageKind>("document");
  // "New notebook from PDF": the file the new notebook imports.
  const [notebookPdf, setNotebookPdf] = useState<File | null>(null);
  // "Office" in "Neue Seite": a file instead of a page.
  const [newOffice, setNewOffice] = useState<OfficeKind | null>(null);
  const [newOfficeStart, setNewOfficeStart] = useState<OfficeStart | null>(null);
  const [databaseChoice, setDatabaseChoice] = useState<DatabaseChoice>("tasks");
  // "Mit KI erstellen": the reviewed proposal (null: not yet proposed).
  const [aiCreate, setAiCreate] = useState(false);
  const [aiProposal, setAiProposal] = useState<DatabaseProposal | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [parentRow, setParentRow] = useState<string | null>(null);
  const [spaceId, setSpaceId] = useState(initial.spaces[0]?.id || "");
  const [templates, setTemplates] = useState(false);
  // Opened from the "New page" dialog (#112): where the page goes, and
  // back to the dialog when the gallery is closed.
  const [templatesFor, setTemplatesFor] = useState<{ spaceId: string; parent: string | null } | null>(null);
  return { create, setCreate, newTitle, setNewTitle, newKind, setNewKind, notebookPdf, setNotebookPdf, newOffice, setNewOffice, newOfficeStart, setNewOfficeStart, databaseChoice, setDatabaseChoice, aiCreate, setAiCreate, aiProposal, setAiProposal, parent, setParent, parentRow, setParentRow, spaceId, setSpaceId, templates, setTemplates, templatesFor, setTemplatesFor };
}
export type NewPageDraft = ReturnType<typeof useNewPageDraft>;
