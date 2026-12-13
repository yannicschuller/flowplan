"use client";
import type { ToolAction } from "./database-tool-panels";
import { reportDatabaseError } from "@/modules/databases/ui/database-action";
import type { ToolPanel } from "@/modules/screens/ui/tool-panel";
export type { ToolPanel } from "@/modules/screens/ui/tool-panel";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { DotsThree, Lightning, FlowArrow, Copy, Timer, GitBranch, Plus, Palette, CaretRight, Check } from "@phosphor-icons/react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { CalendarSyncIcon, CalendarSyncModal, calendarSyncAvailable } from "@/modules/calendar/ui/calendar-sync-dialog";
import { IssueSyncDialog, IssueSyncMenuItem } from "@/modules/issues/ui/issue-sync-database";
import { useT } from "@/modules/i18n/ui/i18n";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { mentionColorCandidates, mentionColorField } from "@/modules/document-model/mention-colors";
import type { Database, Page, User } from "@/modules/shared/types";

// The dialogs load with the first one opened (modules/screens/ui/database-tool-panels.tsx);
// a dialog opens once its code is there, so its focus lands as before.
const DatabaseToolPanels = dynamic(() => loadView(() => import("./database-tool-panels")), { ssr: false });

// The "…" menu of a database: record templates and the optional tools.
// Nothing here changes how a database works until it is set up.
export function DatabaseTools<Result>({
  page,
  database,
  members,
  editable,
  act,
  onTemplates,
  templates,
  databases,
  onAddProperty,
}: {
  // "Eigenschaft hinzufügen …" (#853): every view, not only a table's
  // column headers – a list, board or gallery has none.
  onAddProperty?: () => void;
  page: Page;
  database: Database;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  act: (b: ToolAction) => Promise<Result>;
  onTemplates: () => void;
  // Record templates, for scheduled automation rules.
  templates?: { id: string; name: string; is_default?: number }[];
  // The workspace's databases, for rules that create tasks in one (#380).
  databases?: { id: string; title: string }[];
}) {
  const t = useT();
  const [panel, setPanelState] = useState<ToolPanel | null>(null);
  // Mounted with the first dialog and kept (closing animations, state).
  const [used, setUsed] = useState(false);
  const [calendarSync, setCalendarSync] = useState(false);
  // Calendar sync and the time report follow the blocks (#836).
  const hiddenModules = useHiddenModules();
  const moduleShown = (m: "calendar" | "timetracking") => moduleShownIn(hiddenModules, m);
  const setPanel = (next: ToolPanel | null) => {
    if (next) setUsed(true);
    setPanelState(next);
  };
  const settings = database.settings || {};
  const item = (icon: ReactNode, label: string, onSelect: () => void, hint?: string) => (
    <Dropdown.Item className="dropdown-item" onSelect={onSelect}>
      {icon}
      <span>{label}</span>
      {hint && <small className="dropdown-hint">{hint}</small>}
    </Dropdown.Item>
  );
  const rules = (settings.automations || []).filter((a) => a.enabled).length;
  // "Erwähnungen färben nach …" (#1066, modules/document-model/mention-colors.ts): mentions of
  // this database's records take the colour of one select property.
  const colorBy = mentionColorField(database.fields, settings);
  const colorChoices = editable ? mentionColorCandidates(database.fields) : [];
  const colorMentions = (field: string | null) => {
    act({ action: "database.settings", settings: { mentionColor: field } }).catch(reportDatabaseError);
  };
  return (
    <>
      {/* Opening the menu fetches the dialogs, so one chosen opens at once. */}
      <Dropdown.Root onOpenChange={(open) => {
        if (open) import("./database-tool-panels").catch(() => console.warn("Database tool panels could not be preloaded."));
      }}>
        <Dropdown.Trigger asChild>
          <button title={t("Weitere Werkzeuge", "More tools")} aria-label={t("Weitere Werkzeuge", "More tools")}>
            <DotsThree size={20} />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            {onAddProperty && item(<Plus />, t("Eigenschaft hinzufügen …", "Add property …"), onAddProperty)}
            {item(<Copy />, t("Datensatzvorlagen", "Record templates"), onTemplates)}
            {colorChoices.length > 0 && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                  <Palette />
                  <span>{t("Erwähnungen färben nach …", "Colour mentions by …")}</span>
                  {colorBy && <small className="dropdown-hint">{colorBy.name}</small>}
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <Dropdown.SubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                    <Dropdown.RadioGroup value={colorBy?.id ?? ""} onValueChange={(id) => colorMentions(id || null)}>
                      {[{ id: "", name: t("Ohne Farbe", "No colour") }, ...colorChoices].map((f) => (
                        <Dropdown.RadioItem key={f.id} value={f.id} className="dropdown-item">
                          <span>{f.name}</span>
                          <Dropdown.ItemIndicator className="dropdown-hint">
                            <Check size={14} aria-hidden />
                          </Dropdown.ItemIndicator>
                        </Dropdown.RadioItem>
                      ))}
                    </Dropdown.RadioGroup>
                  </Dropdown.SubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            <Dropdown.Separator className="dropdown-separator" />
            {item(<Lightning />, t("Automationen", "Automations"), () => setPanel("automations"), rules ? String(rules) : undefined)}
            {item(<FlowArrow />, t("Statusregeln und Erledigt", "Status rules and done"), () => setPanel("workflow"), settings.workflow ? "✓" : undefined)}
            {moduleShown("timetracking") && database.fields.some((f) => f.type === "time") && item(<Timer />, t("Zeiten auswerten", "Time report"), () => setPanel("time"))}
            {editable && item(<GitBranch />, t("Git-Anbindung", "Git connection"), () => setPanel("git"), settings.git ? "✓" : undefined)}
            <IssueSyncMenuItem pageId={page.id} />
            {/* A setup step, rarely opened: here rather than as a button of its own (#605). */}
            {moduleShown("calendar") && calendarSyncAvailable(database.fields, editable) && item(<CalendarSyncIcon />, t("Kalender-Sync", "Calendar sync"), () => setCalendarSync(true))}
          </Dropdown.Content>
        </Dropdown.Portal>
      </Dropdown.Root>
      <IssueSyncDialog page={page} database={database} editable={editable} />
      <CalendarSyncModal pageId={page.id} fields={database.fields} views={database.views} open={calendarSync} onClose={() => setCalendarSync(false)} />
      {used && (
        <DatabaseToolPanels
          panel={panel}
          setPanel={setPanel}
          page={page}
          database={database}
          members={members}
          editable={editable}
          act={act}
          templates={templates}
          databases={databases}
        />
      )}
    </>
  );
}
