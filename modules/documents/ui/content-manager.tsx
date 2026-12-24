"use client";
// The content manager (#806, GET /api/content, modules/documents/content-manager.ts):
// the pages of a space – or, for workspace owners, of the whole workspace –
// that need upkeep: not edited for months, without an owner (or one who
// left), with an overdue review, archived. Many at once: archive, restore,
// set the owner, set the review date (pages.bulk; pages the person may not
// change are skipped and counted). Opened from a space's "…" menu
// ("Inhaltspflege …", "Archiv"), the space settings and Settings →
// Arbeitsbereich. Loaded only when opened (modules/app-shell/ui/workspace-app.tsx).
import { z } from "zod";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import { DatePart } from "@/modules/ui/ui/date-part";
import { useCallback, useRef, useState, useMemo } from "react";
import { Archive, ArrowCounterClockwise, CalendarCheck, CalendarX, ClockCounterClockwise, SealCheck, UserCircle } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { SettingsDialog, SettingsGroup, SettingsRow, SettingsSection, type SettingsSectionItem } from "@/modules/settings-kit/ui/settings-dialog";
import { localeTag } from "@/modules/i18n/i18n";
import { dayLabel } from "@/modules/documents/page-verification";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";

type Filter = "stale" | "unowned" | "overdue" | "archived";
type Item = {
  id: string;
  title: string;
  icon: string;
  kind: string;
  spaceId: string;
  path: string[];
  updatedAt: string;
  ownerId: string | null;
  ownerName: string | null;
  ownerGone: boolean;
  reviewAt: string | null;
  reviewEveryDays: number | null;
  verifiedAt: string | null;
  archivedAt: string | null;
  archivedBy: string | null;
  subPages: number;
  editable: boolean;
};
type Answer = { items: Item[]; total: number; next: number | null; capped?: boolean };
type Member = { id: string; name: string; guest?: number; disabled?: number };
type Act = (b: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;

export default function ContentManager({
  workspaceId,
  spaceId,
  filter: initialFilter,
  archiveOnly = false,
  spaces,
  members,
  act,
  onOpen,
  onClose,
}: {
  workspaceId: string;
  spaceId?: string;
  filter?: Filter;
  // The space's "Archiv": only the archived pages (every member).
  archiveOnly?: boolean;
  spaces: { id: string; name: string }[];
  members: Member[];
  userId?: string;
  act: Act;
  onOpen: (pageId: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const tag = localeTag(useLocale());
  const [filter, setFilter] = useState<Filter>(archiveOnly ? "archived" : initialFilter || "stale");
  const [months, setMonths] = useState(6);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [ownerId, setOwnerId] = useState("");
  const [reviewAt, setReviewAt] = useState("");
  const space = spaces.find((s) => s.id === spaceId);
  const spaceName = useMemo(() => new Map(spaces.map((s) => [s.id, s.name])), [spaces]);
  const candidates = members.filter((m) => !m.guest && !m.disabled);

  const scope = useDocumentScope(JSON.stringify([workspaceId, spaceId, filter, months]));
  const request = useRef(0);
  const load = useCallback(async (offset: number) => {
      const mine = ++request.current;
      setLoading(true);
      setError("");
      const work = async () => {
        try {
          const params = new URLSearchParams({ workspace: workspaceId, filter, months: String(months), offset: String(offset) });
          if (spaceId) params.set("space", spaceId);
          const answer = await api<Answer>(`/api/content?${params}`);
          if (mine !== request.current) return;
          setItems((list) => (offset ? [...list, ...answer.items] : answer.items));
          setTotal(answer.total);
          setNext(answer.next);
        } catch (e) {
          if (mine === request.current) setError(documentError(e));
        }
      };
      await work().finally(() => {
        if (mine === request.current) setLoading(false);
      });
    }, [workspaceId, spaceId, filter, months]);
  const loadFirst = useCallback(() => load(0), [load]);
  useAbortableTask(loadFirst, {
    onStart: () => {
      setSelected(new Set());
      setItems([]);
      setTotal(0);
      setNext(null);
      setStatus("");
      setBusy(false);
    },
    onError: documentFailed,
  });

  const editable = items.filter((i) => i.editable);
  const allChosen = editable.length > 0 && editable.every((i) => selected.has(i.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const copy = new Set(s);
      if (copy.has(id)) copy.delete(id);
      else copy.add(id);
      return copy;
    });
  const pagesLabel = (n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
  const bulk = async (operation: "archive" | "unarchive" | "owner" | "review", extra: Record<string, JsonValue | undefined> = {}, ids?: string[]) => {
    const target = ids || [...selected];
    if (!target.length) return;
    setBusy(true);
    setStatus("");
    const work = async () => {
      try {
        const result = z.object({ count: z.number().optional(), skipped: z.number().optional() }).safeParse(await act({ action: "pages.bulk", workspaceId, operation, pageIds: target, ...extra })).data;
        if (!scope() || !result) return;
        const count = result.count ?? 0,
          skipped = result.skipped ?? 0;
        const done =
          operation === "archive"
            ? t(`${pagesLabel(count)} archiviert.`, `${pagesLabel(count)} archived.`)
            : operation === "unarchive"
              ? t(`${pagesLabel(count)} wiederhergestellt.`, `${pagesLabel(count)} restored.`)
              : operation === "owner"
                ? t(`Besitzer für ${pagesLabel(count)} festgelegt.`, `Owner set for ${pagesLabel(count)}.`)
                : t(`Prüfdatum für ${pagesLabel(count)} festgelegt.`, `Review date set for ${pagesLabel(count)}.`);
        setStatus(skipped ? `${done} ${t(`${pagesLabel(skipped)} ohne Bearbeitungsrechte übersprungen.`, `${pagesLabel(skipped)} without edit rights skipped.`)}` : done);
        setSelected(new Set());
        await load(0);
      } catch (error) {
        if (scope()) setError(documentError(error));
      }
    };
    await work().finally(() => {
      if (scope()) setBusy(false);
    });
  };

  const filters: (SettingsSectionItem<Filter> & { hint: string })[] = [
    { id: "stale", label: t("Nicht bearbeitet", "Not edited"), icon: ClockCounterClockwise, hint: t("Seiten, die lange niemand bearbeitet hat.", "Pages nobody has edited for a long time.") },
    {
      id: "unowned",
      label: t("Ohne Besitzer", "No owner"),
      icon: UserCircle,
      hint: t("Seiten ohne Besitzer oder mit einem, der nicht mehr dabei ist.", "Pages without an owner, or whose owner has left."),
    },
    { id: "overdue", label: t("Prüfung überfällig", "Review overdue"), icon: CalendarX, hint: t("Seiten, deren Prüfdatum vorbei ist.", "Pages whose review date has passed.") },
    {
      id: "archived",
      label: t("Archiviert", "Archived"),
      icon: Archive,
      hint: t(
        "Aus Seitenleiste und Suche genommen, aber lesbar. Wiederhergestellt kommen sie an ihren alten Platz.",
        "Left out of the sidebar and the search, but readable. Restored, they go back to where they were.",
      ),
    },
  ];
  const title = archiveOnly ? t("Archiv", "Archive||pages") : t("Inhaltspflege", "Content upkeep");
  const subtitle = space ? space.name : t("Alle Bereiche", "All spaces");
  const empty =
    filter === "archived"
      ? t("Keine archivierten Seiten.", "No archived pages.")
      : filter === "stale"
        ? t("Keine Seiten, die so lange niemand bearbeitet hat.", "No pages nobody edited for that long.")
        : filter === "unowned"
          ? t("Jede Seite hat einen Besitzer.", "Every page has an owner.")
          : t("Keine überfälligen Prüfungen.", "No overdue reviews.");

  // One line per page: the space and the path, then what the filter is about.
  const meta = (item: Item) => (
    <>
      {[!spaceId ? spaceName.get(item.spaceId) : null, ...item.path].filter(Boolean).join(" › ")}
      {(!spaceId || item.path.length > 0) && " · "}
      {filter === "archived"
        ? [
            item.archivedBy
              ? t(`Archiviert am ${dayLabel(item.archivedAt || "", tag)} von ${item.archivedBy}`, `Archived on ${dayLabel(item.archivedAt || "", tag)} by ${item.archivedBy}`)
              : t(`Archiviert am ${dayLabel(item.archivedAt || "", tag)}`, `Archived on ${dayLabel(item.archivedAt || "", tag)}`),
            item.subPages ? (item.subPages === 1 ? t("mit 1 Unterseite", "with 1 sub-page") : t(`mit ${item.subPages} Unterseiten`, `with ${item.subPages} sub-pages`)) : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : filter === "overdue"
          ? [
              t(`Prüfung fällig seit ${dayLabel(item.reviewAt || "", tag)}`, `Review due since ${dayLabel(item.reviewAt || "", tag)}`),
              item.ownerName ? t(`Besitzer: ${item.ownerName}`, `Owner: ${item.ownerName}`) : t("ohne Besitzer", "no owner"),
            ].join(" · ")
          : filter === "unowned"
            ? item.ownerId
              ? item.ownerName
                ? t(`${item.ownerName} ist nicht mehr im Arbeitsbereich`, `${item.ownerName} is no longer in the workspace`)
                : t("Der Besitzer ist nicht mehr im Arbeitsbereich", "The owner is no longer in the workspace")
              : t(`Ohne Besitzer · bearbeitet am ${dayLabel(item.updatedAt, tag)}`, `No owner · edited on ${dayLabel(item.updatedAt, tag)}`)
            : t(`Zuletzt bearbeitet am ${dayLabel(item.updatedAt, tag)}`, `Last edited on ${dayLabel(item.updatedAt, tag)}`)}
    </>
  );
  const current = filters.find((f) => f.id === filter)!;
  // The actions for the chosen pages: a bar at the dialog's foot while
  // something is chosen.
  const actions = selected.size > 0 && (
    <div className="content-manager-bulk display-grid grid-cols-[minmax(0,_1fr)_auto] items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] pt-fixed-12 [font-size:var(--text-md)]" role="toolbar" aria-label={t("Aktionen für die Auswahl", "Actions for the selection")}>
      <span className="content-manager-chosen [font-weight:600]">{t(`${selected.size} ausgewählt`, `${selected.size} selected`)}</span>
      {filter === "archived" ? (
        <button type="button" className="button compact" disabled={!selected.size || busy} onClick={() => bulk("unarchive")}>
          <ArrowCounterClockwise size={14} aria-hidden /> {t("Wiederherstellen", "Restore")}
        </button>
      ) : (
        <>
          <button type="button" className="button compact" disabled={!selected.size || busy} onClick={() => bulk("archive")}>
            <Archive size={14} aria-hidden /> {t("Archivieren", "Archive")}
          </button>
          <div className="content-manager-sets flex flex-wrap col-span-full gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-16)]">
            <span className="content-manager-set inline-flex items-center gap-fixed-6 min-w-[0]">
              <Select aria-label={t("Besitzer", "Owner")} value={ownerId} disabled={busy} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">{t("Besitzer wählen …", "Choose owner …")}</option>
                {candidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
              <button type="button" className="button compact" disabled={!selected.size || !ownerId || busy} onClick={() => bulk("owner", { ownerId })}>
                <UserCircle size={14} aria-hidden /> {t("Besitzer festlegen", "Set owner")}
              </button>
            </span>
            <span className="content-manager-set inline-flex items-center gap-fixed-6 min-w-[0]">
              <DatePart type="date" aria-label={t("Prüfdatum", "Review date")} value={reviewAt} disabled={busy} onChange={(e) => setReviewAt(e.target.value)} />
              <button type="button" className="button compact" disabled={!selected.size || !reviewAt || busy} onClick={() => bulk("review", { reviewAt })}>
                <CalendarCheck size={14} aria-hidden /> {t("Prüfdatum festlegen", "Set review date")}
              </button>
            </span>
          </div>
        </>
      )}
    </div>
  );

  const list = (
    <>
      {filter === "stale" && !archiveOnly && (
        <SettingsGroup>
          <SettingsRow label={t("Nicht bearbeitet seit", "Not edited for")} inline>
            <Select aria-label={t("Nicht bearbeitet seit", "Not edited for")} value={String(months)} onChange={(e) => setMonths(Number(e.target.value))}>
              {[3, 6, 12, 24].map((m) => (
                <option key={m} value={m}>
                  {t(`${m} Monaten`, `${m} months`)}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
      )}
      {status && (
        <p className="content-manager-status m-[0] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] rounded-control [background:var(--hover)] [font-size:var(--text-sm-plus)]" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="lifecycle-error text-danger wrap-anywhere" role="alert">
          {error}
        </p>
      )}
      <SettingsGroup title={items.length > 0 ? pagesLabel(total) : undefined} className="content-manager-group">
        {editable.length > 0 && (
          <label className="checkbox-label content-manager-all">
            <input type="checkbox" checked={allChosen} onChange={() => setSelected(allChosen ? new Set() : new Set(editable.map((i) => i.id)))} />
            <span>{selected.size ? t(`${selected.size} ausgewählt`, `${selected.size} selected`) : t("Alle auswählen", "Select all")}</span>
          </label>
        )}
        {!error && !loading && !items.length && <p className="muted content-manager-empty">{empty}</p>}
        {loading && !items.length && <p className="muted content-manager-empty">{t("Wird geladen …", "Loading …")}</p>}
        {items.length > 0 && (
          <ul className="content-manager-list display-grid m-[0] p-[0] [list-style:none]">
            {items.map((item) => (
              <li key={item.id} className="content-manager-item flex items-center gap-fixed-12 min-w-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-16)]">
                {editable.length > 0 && (
                  <input
                    type="checkbox"
                    aria-label={t(`„${item.title || "Ohne Titel"}“ auswählen`, `Select “${item.title || "Untitled"}”`)}
                    checked={selected.has(item.id)}
                    disabled={!item.editable}
                    onChange={() => toggle(item.id)}
                  />
                )}
                <div className="content-manager-main display-grid flex-[1_1_auto] justify-items-start gap-fixed-2 min-w-[0]">
                  <button type="button" className="content-manager-title inline-flex items-center justify-start [justify-self:start] gap-fixed-8 min-w-[0] max-w-full p-[0] text-left" onClick={() => onOpen(item.id)}>
                    <PageIcon name={shownPageIcon(item.icon, item.kind)} size={16} />
                    <span>{item.title || t("Ohne Titel", "Untitled")}</span>
                  </button>
                  <span className="content-manager-meta wrap-anywhere text-left muted">{meta(item)}</span>
                </div>
                {item.verifiedAt && item.reviewAt && filter !== "overdue" && (
                  <span className="content-manager-verified flex-none text-ok" title={t("Vom Besitzer geprüft", "Verified by the owner")}>
                    <SealCheck size={14} weight="fill" aria-hidden />
                    <span className="sr-only">{t("Geprüft", "Verified")}</span>
                  </span>
                )}
                {filter === "archived" && item.editable && (
                  <button type="button" className="button compact" disabled={busy} onClick={() => bulk("unarchive", {}, [item.id])}>
                    {t("Wiederherstellen", "Restore")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
      {next !== null && items.length > 0 && (
        <button type="button" className="button content-manager-more" disabled={loading} onClick={() => load(next)}>
          {t("Mehr laden", "Load more")}
        </button>
      )}
    </>
  );

  return (
    <SettingsDialog
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      className="content-manager"
      sections={archiveOnly ? undefined : filters}
      section={filter}
      onSection={setFilter}
      navLabel={t("Filter", "Filter||noun")}
      footer={actions || undefined}
    >
      {archiveOnly ? (
        <div className="sd-section content-manager-archive">
          <p className="muted content-manager-intro">
            {t(
              "Archivierte Seiten fehlen in der Seitenleiste und in der Suche, bleiben aber lesbar; Links führen weiter zu ihnen. Wiederhergestellt kommen sie an ihren alten Platz zurück.",
              "Archived pages are left out of the sidebar and the search but stay readable; links still lead to them. Restored, they go back to where they were.",
            )}
          </p>
          {list}
        </div>
      ) : (
        <SettingsSection title={current.label} hint={current.hint}>
          {list}
        </SettingsSection>
      )}
    </SettingsDialog>
  );
}
