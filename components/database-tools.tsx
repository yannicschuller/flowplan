"use client";
import { safeCollisionPadding } from "./safe-area";
import { useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuSubContent } from "./menu-sheet";
import * as Menu from "./page-menu";
import { DotsThree, Lightning, FlowArrow, Copy, Timer, GitBranch, Plus, Palette, CaretRight, Check, LockSimple, EnvelopeSimple, TrafficSignal, LinkBreak, BookBookmark, PlugsConnected, Scales } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { CalendarSyncIcon, CalendarSyncModal, calendarSyncAvailable } from "./calendar-sync-dialog";
import { IssueSyncDialog, IssueSyncMenuItem } from "./issue-sync-database";
import { useT } from "./i18n";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { loadView } from "./load-view";
import { mentionColorCandidates, mentionColorField } from "@/lib/mention-colors";
import { commentsLockedBy } from "@/lib/comment-lock";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import type { Database, Page, User } from "@/lib/types";

export type ToolPanel = "automations" | "workflow" | "sla" | "time" | "git" | "vocabulary";

// The dialogs load with the first one opened (components/database-tool-panels.tsx);
// a dialog opens once its code is there, so its focus lands as before.
const DatabaseToolPanels = dynamic(() => loadView(() => import("./database-tool-panels")), { ssr: false });

// The "…" menu of a database: record templates and the optional tools.
// Nothing here changes how a database works until it is set up. The first
// level holds what one does with the database; its rules and what connects
// it to other places are levels of their own (#2032).
export function DatabaseTools({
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
  extra,
}: {
  // Phones: what the toolbar of a database inside a page keeps in this menu
  // (import, export …, components/database-phone-embed.tsx).
  extra?: ReactNode;
  // "Links prüfen …" (#1176): a database with a URL property.
  onCheckLinks?: () => void;
  // "Eigenschaft hinzufügen …" (#853): every view, not only a table's
  // column headers – a list, board or gallery has none.
  onAddProperty?: () => void;
  page: Page;
  database: Database;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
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
  const sheet = useMedia(SHEET_MEDIA);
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
  // "Erwähnungen färben nach …" (#1066, lib/mention-colors.ts): mentions of
  // this database's records take the colour of one select property.
  const colorBy = mentionColorField(database.fields, settings);
  const colorChoices = editable ? mentionColorCandidates(database.fields) : [];
  const colorMentions = (field: string | null) => void act({ action: "database.settings", settings: { mentionColor: field } });
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // lib/comment-lock.ts): for whoever may change the database's settings.
  const commentsLocked = commentsLockedBy(settings);
  // "Adressen von Anfragenden löschen" (#1093, lib/requester-mail.ts): for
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
      <Dropdown.Root onOpenChange={(open) => open && void import("./database-tool-panels").catch(() => {})}>
        <Dropdown.Trigger asChild>
          <button title={t("Weitere Werkzeuge", "More tools")} aria-label={t("Weitere Werkzeuge", "More tools")}>
            <DotsThree size={20} />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <Menu.Content sheet={sheet} collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            <Menu.First>
              {onAddProperty && item(<Plus />, t("Eigenschaft hinzufügen …", "Add property …"), onAddProperty)}
              {item(<Copy />, t("Datensatzvorlagen", "Record templates"), onTemplates)}
            </Menu.First>
            <Menu.Sub label={t("Regeln", "Rules")} icon={<Scales />}>
              {item(<Lightning />, t("Automationen", "Automations"), () => setPanel("automations"), rules ? String(rules) : undefined)}
              {item(<FlowArrow />, t("Statusregeln und Erledigt", "Status rules and done"), () => setPanel("workflow"), settings.workflow ? "✓" : undefined)}
              {/* SLA tracking (#1264): deadlines in working time, a traffic light per record. */}
              {(editable || settings.sla?.enabled) && item(<TrafficSignal />, t("SLA (Fristen)", "SLA (deadlines)"), () => setPanel("sla"), settings.sla?.enabled ? "✓" : undefined)}
              {editable && (
                <Dropdown.CheckboxItem
                  className="dropdown-item"
                  checked={commentsLocked}
                  title={t(
                    "Gilt für Kommentare zu Einträgen. Was gesendet ist, bleibt fest – auch nach dem Ausschalten und wenn der Eintrag die Datenbank verlässt.",
                    "For comments on records. What was sent stays locked, also after switching this off and when the record leaves the database.",
                  )}
                  onCheckedChange={(on) => void act({ action: "database.settings", settings: { lockComments: on === true ? true : null } })}
                >
                  <LockSimple />
                  <span>{t("Kommentare nach dem Absenden nicht mehr änderbar", "Comments can't be changed after sending")}</span>
                  <Dropdown.ItemIndicator className="dropdown-hint">
                    <Check size={14} aria-hidden />
                  </Dropdown.ItemIndicator>
                </Dropdown.CheckboxItem>
              )}
            </Menu.Sub>
            <Menu.Sub label={t("Verbindungen", "Connections")} icon={<PlugsConnected />}>
              {editable && item(<GitBranch />, t("Git-Anbindung", "Git connection"), () => setPanel("git"), settings.git ? "✓" : undefined)}
              <IssueSyncMenuItem pageId={page.id} />
              {/* A setup step, rarely opened: here rather than as a button of its own (#605). */}
              {moduleShown("calendar") && calendarSyncAvailable(database.fields, editable) && item(<CalendarSyncIcon />, t("Kalender-Sync", "Calendar sync"), () => setCalendarSync(true))}
            </Menu.Sub>
            {extra && (
              <>
                <Menu.First>
                  <Dropdown.Separator className="dropdown-separator" />
                </Menu.First>
                {extra}
              </>
            )}
            <Menu.First>
              <Dropdown.Separator className="dropdown-separator" />
              {onCheckLinks && item(<LinkBreak />, t("Links prüfen …", "Check links …"), onCheckLinks)}
              {moduleShown("timetracking") && database.fields.some((f) => f.type === "time") && item(<Timer />, t("Zeiten auswerten", "Time report"), () => setPanel("time"))}
              {/* Terms marked in the workspace (#1799, lib/vocabulary.ts). */}
              {(editable || settings.vocabulary) && item(<BookBookmark />, t("Vokabular", "Vocabulary"), () => setPanel("vocabulary"), settings.vocabulary ? "✓" : undefined)}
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
                        onValueChange={(value) => void act({ action: "database.settings", settings: { requesterRetentionDays: value ? Number(value) : null } })}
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
            </Menu.First>
          </Menu.Content>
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
