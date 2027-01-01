"use client";
// The dialogs of a database's "…" menu (components/database-tools.tsx):
// automations, status rules, the time report and the Git connection. They
// load with the first one opened, not with every database.
import { useState } from "react";
import { TimeReport } from "./time-report";
import { GitSettings } from "./git-settings";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { DatabaseAutomations } from "./database-automations";
import { DatabaseWorkflow } from "./database-workflow";
import { DatabaseSla } from "./database-sla";
import { DatabaseVocabulary } from "./database-vocabulary";
import type { Database, Page, User } from "@/lib/types";
import type { ToolPanel } from "./database-tools";

export default function DatabaseToolPanels({
  panel,
  setPanel,
  page,
  database,
  members,
  editable,
  act,
  templates,
  databases,
  startButton,
}: {
  panel: ToolPanel | null;
  setPanel: (panel: ToolPanel | null) => void;
  page: Page;
  database: Database;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
  templates?: { id: string; name: string; is_default?: number }[];
  databases?: { id: string; title: string }[];
  // Automations open with a new rule for this button (#2087).
  startButton?: string;
}) {
  const t = useT();
  const settings = database.settings || {};
  // What the open one says about unsaved changes.
  const [dirty, setDirty] = useState(false);
  const save = async (patch: Record<string, unknown>) => !!(await act({ action: "database.settings", settings: patch }));
  return (
    <>
      <Modal open={panel === "automations"} onClose={() => setPanel(null)} title={t(`Automationen · ${page.title}`, `Automations · ${page.title}`)} wide sheet dirty={dirty}>
        <DatabaseAutomations onDirty={setDirty} fields={database.fields} settings={settings} members={members} editable={editable} save={save} templates={templates} pageId={page.id} databases={databases} startButton={startButton} />
      </Modal>
      <Modal open={panel === "git"} onClose={() => setPanel(null)} title={t("Git-Anbindung", "Git connection")} wide sheet>
        {panel === "git" && <GitSettings pageId={page.id} hasIds={database.fields.some((f) => f.type === "id" && !!f.prefix)} editable={editable} act={act} />}
      </Modal>
      <Modal open={panel === "time"} onClose={() => setPanel(null)} title={t(`Zeiten · ${page.title}`, `Time · ${page.title}`)} wide sheet>
        {panel === "time" && <TimeReport pageId={page.id} workspaceId={page.workspace_id} title={page.title} />}
      </Modal>
      <Modal open={panel === "workflow"} onClose={() => setPanel(null)} title={t("Statusregeln und Erledigt", "Status rules and done")} wide sheet dirty={dirty}>
        <DatabaseWorkflow
          onDirty={setDirty}
          fields={database.fields}
          views={database.views}
          settings={settings}
          editable={editable}
          save={async (patch) => {
            const ok = await save(patch);
            if (ok) setPanel(null);
            return ok;
          }}
        />
      </Modal>
      <Modal open={panel === "sla"} onClose={() => setPanel(null)} title={t(`SLA · ${page.title}`, `SLA · ${page.title}`)} wide sheet dirty={dirty}>
        {panel === "sla" && (
          <DatabaseSla
            onDirty={setDirty}
            fields={database.fields}
            settings={settings}
            editable={editable}
            save={async (patch) => {
              const ok = await save(patch);
              if (ok) setPanel(null);
              return ok;
            }}
          />
        )}
      </Modal>
      <Modal open={panel === "vocabulary"} onClose={() => setPanel(null)} title={t(`Vokabular · ${page.title}`, `Vocabulary · ${page.title}`)} sheet>
        {panel === "vocabulary" && <DatabaseVocabulary spaceId={page.space_id} fields={database.fields} vocabulary={settings.vocabulary} editable={editable} save={save} />}
      </Modal>
    </>
  );
}
