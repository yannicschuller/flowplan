"use client";
// The content manager (#806, GET /api/content, lib/content-manager.ts):
// the pages of a space – or, for workspace owners, of the whole workspace –
// that need upkeep: not edited for months, without an owner (or one who
// left), with an overdue review, archived. Many at once: archive, restore,
// set the owner, set the review date (pages.bulk; pages the person may not
// change are skipped and counted). Opened from a space's "…" menu
// ("Inhaltspflege …", "Archiv"), the space settings and Settings →
// Arbeitsbereich. Loaded only when opened (components/workspace-app.tsx).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, ArrowCounterClockwise, CalendarCheck, CalendarX, ClockCounterClockwise, SealCheck, UserCircle } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { Select } from "./select";
import { LoadFailed } from "./load-state";
import { useToolbarKeys } from "./toolbar-keys";
import { api, PageIcon } from "./ui";
import { SettingsDialog, SettingsGroup, SettingsRow, SettingsSection, type SettingsSectionItem } from "./settings-dialog";
import { localeTag } from "@/lib/i18n";
import { dayLabel } from "@/lib/page-verification";
import { shownPageIcon } from "@/lib/page-link-icons";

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
type Act = (b: Record<string, unknown>) => Promise<unknown>;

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
  // Why the pages did not come (components/load-state.tsx).
  const [failed, setFailed] = useState<unknown>(null);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const actionKeys = useToolbarKeys<HTMLDivElement>();
  const [ownerId, setOwnerId] = useState("");
  const [reviewAt, setReviewAt] = useState("");
  const space = spaces.find((s) => s.id === spaceId);
  const spaceName = useMemo(() => new Map(spaces.map((s) => [s.id, s.name])), [spaces]);
  const candidates = members.filter((m) => !m.guest && !m.disabled);

  const load = useCallback(
    async (offset: number) => {
      setLoading(true);
      setError("");
      setFailed(null);
      try {
        const params = new URLSearchParams({ workspace: workspaceId, filter, months: String(months), offset: String(offset) });
        if (spaceId) params.set("space", spaceId);
        const answer = await api<Answer>(`/api/content?${params}`);
        setItems((list) => (offset ? [...list, ...answer.items] : answer.items));
        setTotal(answer.total);
        setNext(answer.next);
      } catch (e) {
        setFailed(e);
      } finally {
        setLoading(false);
      }
    },
    [workspaceId, spaceId, filter, months],
  );
  useEffect(() => {
    setSelected(new Set());
    void load(0);
  }, [load]);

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
  const bulk = async (operation: "archive" | "unarchive" | "owner" | "review", extra: Record<string, unknown> = {}, ids = [...selected]) => {
    if (!ids.length) return;
    setBusy(true);
    setStatus("");
    try {
      const result = (await act({ action: "pages.bulk", workspaceId, operation, pageIds: ids, ...extra })) as { count?: number; skipped?: number } | null;
      if (!result) return;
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
      const left =
        operation === "archive"
          ? t(`${pagesLabel(skipped)} übersprungen (schreibgeschützt oder ohne Bearbeitungsrechte).`, `${pagesLabel(skipped)} skipped (read-only or without edit rights).`)
          : t(`${pagesLabel(skipped)} ohne Bearbeitungsrechte übersprungen.`, `${pagesLabel(skipped)} without edit rights skipped.`);
      setStatus(skipped ? `${done} ${left}` : done);
      setSelected(new Set());
      await load(0);
    } finally {
      setBusy(false);
    }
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
    <div ref={actionKeys} className="content-manager-bulk" role="toolbar" aria-label={t("Aktionen für die Auswahl", "Actions for the selection")}>
      <span className="content-manager-chosen">{t(`${selected.size} ausgewählt`, `${selected.size} selected`)}</span>
      {filter === "archived" ? (
        <button type="button" className="button compact" disabled={!selected.size || busy} onClick={() => void bulk("unarchive")}>
          <ArrowCounterClockwise size={14} aria-hidden /> {t("Wiederherstellen", "Restore")}
        </button>
      ) : (
        <>
          <button type="button" className="button compact" disabled={!selected.size || busy} onClick={() => void bulk("archive")}>
            <Archive size={14} aria-hidden /> {t("Archivieren", "Archive")}
          </button>
          <div className="content-manager-sets">
            <span className="content-manager-set">
              <Select aria-label={t("Besitzer", "Owner")} value={ownerId} disabled={busy} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">{t("Besitzer wählen …", "Choose owner …")}</option>
                {candidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
              <button type="button" className="button compact" disabled={!selected.size || !ownerId || busy} onClick={() => void bulk("owner", { ownerId })}>
                <UserCircle size={14} aria-hidden /> {t("Besitzer festlegen", "Set owner")}
              </button>
            </span>
            <span className="content-manager-set">
              <input type="date" aria-label={t("Prüfdatum", "Review date")} value={reviewAt} disabled={busy} onChange={(e) => setReviewAt(e.target.value)} />
              <button type="button" className="button compact" disabled={!selected.size || !reviewAt || busy} onClick={() => void bulk("review", { reviewAt })}>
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
        <p className="content-manager-status" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="lifecycle-error" role="alert">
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
        {failed !== null && <LoadFailed size="sm" error={failed} onRetry={() => void load(0)} />}
        {!error && failed === null && !loading && !items.length && <p className="muted content-manager-empty">{empty}</p>}
        {loading && !items.length && <p className="muted content-manager-empty">{t("Wird geladen …", "Loading …")}</p>}
        {items.length > 0 && (
          <ul className="content-manager-list">
            {items.map((item) => (
              <li key={item.id} className="content-manager-item">
                {editable.length > 0 && (
                  <label className="hit-check">
                    <input
                      type="checkbox"
                      aria-label={t(`„${item.title || "Ohne Titel"}“ auswählen`, `Select “${item.title || "Untitled"}”`)}
                      checked={selected.has(item.id)}
                      disabled={!item.editable}
                      onChange={() => toggle(item.id)}
                    />
                  </label>
                )}
                <div className="content-manager-main">
                  <button type="button" className="content-manager-title" onClick={() => onOpen(item.id)}>
                    <PageIcon name={shownPageIcon(item.icon, item.kind)} size={16} />
                    <span>{item.title || t("Ohne Titel", "Untitled")}</span>
                  </button>
                  <span className="content-manager-meta muted">{meta(item)}</span>
                </div>
                {item.verifiedAt && item.reviewAt && filter !== "overdue" && (
                  <span className="content-manager-verified" title={t("Vom Besitzer geprüft", "Verified by the owner")}>
                    <SealCheck size={14} weight="fill" aria-hidden />
                    <span className="sr-only">{t("Geprüft", "Verified")}</span>
                  </span>
                )}
                {filter === "archived" && item.editable && (
                  <button type="button" className="button compact" disabled={busy} onClick={() => void bulk("unarchive", {}, [item.id])}>
                    {t("Wiederherstellen", "Restore")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
      {next !== null && items.length > 0 && (
        <button type="button" className="button content-manager-more" disabled={loading} onClick={() => void load(next)}>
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
