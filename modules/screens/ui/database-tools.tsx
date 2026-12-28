"use client";
import type { ToolAction } from "./database-tool-panels";
import { reportDatabaseError } from "@/modules/databases/ui/database-action";
import type { ToolPanel } from "@/modules/screens/ui/tool-panel";
export type { ToolPanel } from "@/modules/screens/ui/tool-panel";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { DotsThree, Lightning, FlowArrow, Copy, Timer, GitBranch, Plus, Palette, CaretRight, Check, LockSimple, EnvelopeSimple, LinkBreak, TrafficSignal, BookBookmark } from "@phosphor-icons/react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { CalendarSyncIcon, CalendarSyncModal, calendarSyncAvailable } from "@/modules/calendar/ui/calendar-sync-dialog";
import { IssueSyncDialog, IssueSyncMenuItem } from "@/modules/issues/ui/issue-sync-database";
import { useT } from "@/modules/i18n/ui/i18n";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { mentionColorCandidates, mentionColorField } from "@/modules/document-model/mention-colors";
import { commentsLockedBy } from "@/modules/databases/comment-lock";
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
  onCheckLinks,
  checkLinksDialog = false,
  panel: shownPanel,
  onPanel,
  exportImport,
}: {
  // The dialog shown, when the view holds it: the toolbar's automations icon
  // and the view settings open the same ones as this menu.
  panel?: ToolPanel | null;
  onPanel?: (panel: ToolPanel | null) => void;
  // "Exportieren" and "Importieren" as submenus (the toolbar keeps only the
  // icons of Notion's bar; modules/import-export/ui/record-export.tsx,
  // modules/databases/ui/database-import-menu.tsx).
  exportImport?: ReactNode;
  // "Links prüfen" (#1176) of a bookmarks database (modules/capture/ui/link-check.tsx)
  // or, with checkLinksDialog, of any with a URL property (modules/databases/ui/link-check.tsx).
  onCheckLinks?: () => void;
  checkLinksDialog?: boolean;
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
  const [ownPanel, setPanelState] = useState<ToolPanel | null>(null);
  const panel = shownPanel === undefined ? ownPanel : shownPanel;
  // Mounted with the first dialog and kept (closing animations, state).
  const [used, setUsed] = useState(false);
  if (panel && !used) setUsed(true);
  const [calendarSync, setCalendarSync] = useState(false);
  // Calendar sync and the time report follow the blocks (#836).
  const hiddenModules = useHiddenModules();
  const moduleShown = (m: "calendar" | "timetracking") => moduleShownIn(hiddenModules, m);
  const setPanel = (next: ToolPanel | null) => {
    if (next) setUsed(true);
    setPanelState(next);
    onPanel?.(next);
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
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // modules/databases/comment-lock.ts): for whoever may change the database's settings.
  const commentsLocked = commentsLockedBy(settings);
  // "Adressen von Anfragenden löschen" (#1093, modules/capture/requester-mail.ts): for
  // databases with an e-mail property, N days after a record is done.
  const retention = settings.requesterRetentionDays;
  const retentionShown = editable && (retention !== undefined || database.fields.some((f) => f.type === "email"));
  const retentionChoices: [number | null, string][] = [
    [null, t("Nie", "Never")],
    [30, t("Nach 30 Tagen", "After 30 days")],
    [90, t("Nach 90 Tagen", "After 90 days")],
    [180, t("Nach 180 Tagen", "After 180 days")],
    [365, t("Nach einem Jahr", "After one year")],
  ];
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
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            {exportImport}
            {exportImport && <Dropdown.Separator className="dropdown-separator" />}
            {onAddProperty && item(<Plus />, t("Eigenschaft hinzufügen …", "Add property …"), onAddProperty)}
            {item(<Copy />, t("Datensatzvorlagen", "Record templates"), onTemplates)}
            {onCheckLinks && item(<LinkBreak />, checkLinksDialog ? t("Links prüfen …", "Check links …") : t("Links prüfen", "Check links"), onCheckLinks)}
            {colorChoices.length > 0 && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                  <Palette />
                  <span>{t("Erwähnungen färben nach …", "Colour mentions by …")}</span>
                  {colorBy && <small className="dropdown-hint">{colorBy.name}</small>}
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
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
                  </MenuSubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            {editable && (
              <Dropdown.CheckboxItem
                className="dropdown-item"
                checked={commentsLocked}
                title={t(
                  "Gilt für Kommentare zu Einträgen. Was gesendet ist, bleibt fest – auch nach dem Ausschalten und wenn der Eintrag die Datenbank verlässt.",
                  "For comments on records. What was sent stays locked, also after switching this off and when the record leaves the database.",
                )}
                onCheckedChange={(on) => act({ action: "database.settings", settings: { lockComments: on === true ? true : null } }).catch(reportDatabaseError)}
              >
                <LockSimple />
                <span>{t("Kommentare nach dem Absenden nicht mehr änderbar", "Comments can't be changed after sending")}</span>
                <Dropdown.ItemIndicator className="dropdown-hint">
                  <Check size={14} aria-hidden />
                </Dropdown.ItemIndicator>
              </Dropdown.CheckboxItem>
            )}
            {retentionShown && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger
                  className="dropdown-item page-menu-sub-trigger"
                  title={t(
                    "Gilt für Einträge, die per E-Mail kamen: so lange nach „Erledigt“ werden die Adresse der anfragenden Person und ihre Antwortadresse gelöscht. Gesendete E-Mails bleiben gesendet.",
                    "For records that came in by e-mail: this long after “done” the requester's address and its reply address are deleted. E-mails already sent stay sent.",
                  )}
                >
                  <EnvelopeSimple />
                  <span>{t("Adressen von Anfragenden löschen", "Delete requester addresses")}</span>
                  {retention && <small className="dropdown-hint">{t(`${retention} Tage`, `${retention} days`)}</small>}
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                    <Dropdown.RadioGroup
                      value={String(retention ?? "")}
                      onValueChange={(value) => act({ action: "database.settings", settings: { requesterRetentionDays: value ? Number(value) : null } }).catch(reportDatabaseError)}
                    >
                      {retentionChoices.map(([days, label]) => (
                        <Dropdown.RadioItem key={label} value={days ? String(days) : ""} className="dropdown-item">
                          <span>{label}</span>
                          <Dropdown.ItemIndicator className="dropdown-hint">
                            <Check size={14} aria-hidden />
                          </Dropdown.ItemIndicator>
                        </Dropdown.RadioItem>
                      ))}
                    </Dropdown.RadioGroup>
                  </MenuSubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            <Dropdown.Separator className="dropdown-separator" />
            {item(<Lightning />, t("Automationen", "Automations"), () => setPanel("automations"), rules ? String(rules) : undefined)}
            {item(<FlowArrow />, t("Statusregeln und Erledigt", "Status rules and done"), () => setPanel("workflow"), settings.workflow ? "✓" : undefined)}
            {/* SLA tracking (#1264): deadlines in working time, a traffic light per record. */}
            {(editable || settings.sla?.enabled) && item(<TrafficSignal />, t("SLA (Fristen)", "SLA (deadlines)"), () => setPanel("sla"), settings.sla?.enabled ? "✓" : undefined)}
            {/* Terms marked in the workspace (#1799, modules/document-model/vocabulary.ts). */}
            {(editable || settings.vocabulary) && item(<BookBookmark />, t("Vokabular", "Vocabulary"), () => setPanel("vocabulary"), settings.vocabulary ? "✓" : undefined)}
            {moduleShown("timetracking") && database.fields.some((f) => f.type === "time") && item(<Timer />, t("Zeiten auswerten", "Time report"), () => setPanel("time"))}
            {editable && item(<GitBranch />, t("Git-Anbindung", "Git connection"), () => setPanel("git"), settings.git ? "✓" : undefined)}
            <IssueSyncMenuItem pageId={page.id} />
            {/* A setup step, rarely opened: here rather than as a button of its own (#605). */}
            {moduleShown("calendar") && calendarSyncAvailable(database.fields, editable) && item(<CalendarSyncIcon />, t("Kalender-Sync", "Calendar sync"), () => setCalendarSync(true))}
          </MenuContent>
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
