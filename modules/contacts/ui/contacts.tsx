"use client";
// Contacts databases in the browser (issue #64): the profile card on a
// contact's page, the "Kontakte" menu of the database toolbar (LDAP import
// and sync, vCard import and export, duplicates, CardDAV address book) and
// the import dialog with the directory's organizational units.
import { displayDate } from "@/modules/shared/display-date";
import { formatDateTime } from "@/modules/ui/clock";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import dynamic from "@/modules/ui/ui/lazy-view";
import {
  AddressBook,
  ArrowsClockwise,
  ArrowsMerge,
  Cake,
  CaretDown,
  CaretRight,
  Copy,
  DeviceMobile,
  DownloadSimple,
  Envelope,
  FolderSimple,
  MagnifyingGlass,
  MapPin,
  Phone,
  TreeStructure,
  UploadSimple,
} from "@phosphor-icons/react";
import { useContext, useId, useRef, useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePanelKey, usePanelQuery, useQuerySession, waitForInput, WorkspaceQueryScope } from "@/modules/ui/ui/query-boundary";
import { serverMessage } from "@/modules/i18n/server-message";
import { exportName } from "@/modules/shared/export-name";
import { LOCALE_TAG, tr } from "@/modules/i18n/locale-tag";
import { qrModules, qrPath } from "@/modules/shared/qr";
import { nativeApp } from "@/modules/ui/native-app";
import type { Field, Row } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, downloadBlob, friendlyError, Modal } from "@/modules/ui/ui/ui";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { showToast } from "@/modules/ui/ui/toast";
import { canInstallProfile } from "@/modules/calendar/ui/caldav-profile-install";
import type { ContactsData } from "@/modules/database-model/database-data";
import { CONTACT_FIELDS as F } from "@/modules/database-model/database-setup";
import type { ContactsSourceStatus } from "@/modules/contacts/contacts-ldap";
import type { ContactKey } from "@/modules/database-model/database-setup";
import type { SyncResult } from "@/modules/contacts/contacts-ldap-settings";
import { MAX_VCARD_BYTES } from "@/modules/contacts/vcard";
import { ContactAvatar } from "@/modules/ui/ui/contact-avatar";
import { cn } from "@/modules/ui/cn";

// Only loaded when opened (#1444).
const ContactDuplicatesDialog = dynamic(() => import("./contact-duplicates"), { ssr: false });

// GET /api/contacts?view=status (app/api/contacts/handler.ts).
// carddavProperties: what the address book carries (#1444, modules/contacts/carddav.ts CARD_PROPERTIES).
type Status = ContactsSourceStatus & { carddav: boolean; carddavProperties?: CardProperty[] };

// Whether the directory keeps this property of this record (read-only here).
export function contactLocked(contacts: ContactsData | undefined, rowId: string, fieldId: string) {
  return !!contacts?.synced[rowId] && contacts.ldapFields.includes(fieldId);
}

// Styles (Tailwind, unit U4+). The card stacks at 600px and below (at-sheet:);
// there a 56px avatar (over the inline size of ContactAvatar, so important).
// The import dialog stacks its panes at 700px and below (ldap-narrow:).
const CARD =
  "relative display-grid grid-cols-[auto_minmax(0,1fr)_auto] [align-items:start] gap-4 mx-0 mt-1 mb-4.5 px-4.5 py-4 border border-border rounded-[calc(var(--radius)+0.125rem)] bg-surface at-sheet:grid-cols-[auto_minmax(0,1fr)] at-sheet:gap-3 at-sheet:p-3.5 at-sheet:[&>.contact-avatar]:size-14!";
// An e-mail address or phone number: a pill, filled under the pointer (also after a tap) and with the focus.
const ACTION =
  "inline-flex items-center gap-1.5 max-w-full min-h-8 px-2.75 py-1 border border-border rounded-control bg-background text-foreground text-md no-underline hover:border-primary hover:bg-blue-light touch-hover:border-primary touch-hover:bg-blue-light focus-visible:border-primary focus-visible:bg-blue-light";
// The address (a link to the map, its lines underlined under the pointer, also after a tap) and the birthday.
const DETAIL = "flex items-start gap-1.5 m-0 text-inherit no-underline";
const ADDRESS = "[&>span]:display-grid [&:hover_span]:text-primary [&:hover_span]:underline";
const DETAIL_ICON = "flex-none mt-px";
// "LDAP" beside a property, a unit and a person (on the shared .ldap-marker):
// a fixed 10px on every screen, as the shared marker's fixed 11px.
const SMALL_MARKER = "ml-1.5 px-1.25 py-0 text-[0.625rem] align-[0.0625rem]";
// The unit tree and the people of the import dialog.
const PANE = "min-w-0 max-h-[min(52vh,28.75rem)] overflow-auto p-2 border border-border rounded-md bg-surface";
// A line under a menu item (the directory's rule, the last sync).
const HINT = "dropdown-hint block max-w-65 text-xs text-muted-foreground whitespace-normal";

const text = (value: Row["cells"][string]) => (value === null || value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value)).trim();
const telHref = (value: string) => `tel:${value.replace(/[^\d+]/g, "")}`;

async function downloadVCards(pageId: string, title: string, rowIds?: string[]) {
  const response = await fetch("/api/contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "vcard.export", pageId, ...(!!rowIds && { rowIds }) }),
  });
  if (!response.ok) {
    const fallback = tr("Export fehlgeschlagen.", "Export failed.");
    const data = await response.json().catch(() => ({ error: fallback }));
    throw new ApiError(serverMessage(data?.error) || fallback, response.status);
  }
  downloadBlob(`${exportName(title)}.vcf`, await response.blob());
}

// The card at the top of a contact's page.
export function ContactCard({
  row,
  fields,
  pageId,
  contacts,
  onError,
}: {
  row: Row;
  fields: Field[];
  pageId: string;
  contacts?: ContactsData;
  onError: (message: string) => void;
}) {
  const t = useT();
  const has = (id: string) => fields.some((f) => f.id === id);
  const get = (id: string) => (has(id) ? text(row.cells[id]) : "");
  const name = text(row.cells[fields[0]?.id || F.title]) || [get(F.firstName), get(F.lastName)].filter(Boolean).join(" ");
  const role = [get(F.position), get(F.company)].filter(Boolean).join(" · ");
  const street = get(F.street),
    place = [get(F.postalCode), get(F.city)].filter(Boolean).join(" "),
    country = get(F.country);
  const address = [street, place, country].filter(Boolean);
  const birthday = get(F.birthday).slice(0, 10);
  const linked = contacts?.synced[row.id];
  let birthdayLabel = "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
    const date = new Date(`${birthday}T00:00:00`);
    const now = new Date();
    let age = now.getFullYear() - date.getFullYear();
    if (now.getMonth() < date.getMonth() || (now.getMonth() === date.getMonth() && now.getDate() < date.getDate())) age--;
    birthdayLabel = `${displayDate(date)}${age >= 0 && age < 130 ? t(` (${age} Jahre)`, ` (${age} years)`) : ""}`;
  }
  return (
    <section className={CARD} aria-label={t("Kontaktkarte", "Contact card")}>
      <ContactAvatar name={name} photo={row.icon} size={72} />
      <div className="display-grid min-w-0 gap-2.5 at-sheet:col-span-full">
        {role && <p className="m-0 text-lg font-medium text-secondary-text at-sheet:pr-9">{role}</p>}
        {(linked || false) && (
          <p className="no-select m-0 flex flex-wrap gap-1.5">
            <span className="ldap-marker" title={t("Name, Firma, Adresse und Telefon kommen aus dem LDAP-Verzeichnis und werden dort gepflegt.", "Name, company, address and phone come from the LDAP directory and are kept there.")}>
              {t("aus LDAP", "from LDAP")}
            </span>
            {linked?.missing && <span className="ldap-marker missing">{t("Nicht mehr im Verzeichnis", "No longer in directory")}</span>}
          </p>
        )}
        <div className="no-select flex flex-wrap gap-2 at-sheet:display-grid">
          {get(F.email) && (
            <a className={ACTION} href={`mailto:${get(F.email)}`}>
              <Envelope className="flex-none text-primary" size={16} aria-hidden />
              <span className="truncate">{get(F.email)}</span>
            </a>
          )}
          {get(F.phone) && (
            <a className={ACTION} href={telHref(get(F.phone))}>
              <Phone className="flex-none text-primary" size={16} aria-hidden />
              <span className="truncate">{get(F.phone)}</span>
            </a>
          )}
          {get(F.mobile) && (
            <a className={ACTION} href={telHref(get(F.mobile))}>
              <DeviceMobile className="flex-none text-primary" size={16} aria-hidden />
              <span className="truncate">{get(F.mobile)}</span>
            </a>
          )}
        </div>
        {(address.length > 0 || birthdayLabel) && (
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-md text-secondary-text">
            {address.length > 0 && (
              <a className={cn(DETAIL, ADDRESS)} href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(address.join(", "))}`} target="_blank" rel="noopener noreferrer" title={t("Auf der Karte zeigen", "Show on the map")}>
                <MapPin className={DETAIL_ICON} size={16} aria-hidden />
                <span>
                  {address.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </span>
              </a>
            )}
            {birthdayLabel && (
              <p className={DETAIL}>
                <Cake className={DETAIL_ICON} size={16} aria-hidden />
                <span>{birthdayLabel}</span>
              </p>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        className="icon-button -mt-1.5 -mr-2 mb-0 ml-0 at-sheet:absolute at-sheet:top-2.5 at-sheet:right-2.5 at-sheet:m-0"
        title={t("Als vCard herunterladen", "Download as vCard")}
        aria-label={t("Als vCard herunterladen", "Download as vCard")}
        onClick={() => {
          downloadVCards(pageId, name || "Kontakt", [row.id]).catch((e) => onError(friendlyError(e instanceof Error ? e : undefined)));
        }}
      >
        <DownloadSimple size={17} />
      </button>
    </section>
  );
}

// "aus LDAP" next to a property the directory keeps.
export function LdapMarker() {
  const t = useT();
  return (
    <span className={cn("ldap-marker", SMALL_MARKER)} title={t("Kommt aus dem LDAP-Verzeichnis und wird dort gepflegt.", "Comes from the LDAP directory and is kept there.")}>
      LDAP
    </span>
  );
}

const syncSummary = (r: SyncResult, t: Awaited<ReturnType<typeof useT>>) =>
  r.ok
    ? t(
        `${formatDateTime(new Date(r.at), LOCALE_TAG)} · ${r.created} neu, ${r.updated} geändert, ${r.missing} nicht mehr im Verzeichnis`,
        `${formatDateTime(new Date(r.at), LOCALE_TAG)} · ${r.created} new, ${r.updated} changed, ${r.missing} no longer in directory`,
      )
    : t(`${formatDateTime(new Date(r.at), LOCALE_TAG)} · Fehler: ${r.error || ""}`, `${formatDateTime(new Date(r.at), LOCALE_TAG)} · Error: ${r.error || ""}`);

// The "Kontakte" menu of the database toolbar.
type ContactsMenuProps = {
  pageId: string;
  title: string;
  editable: boolean;
  selected: string[];
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
};

export function ContactsMenu(props: ContactsMenuProps) {
  const account = useQuerySession()?.accountId;
  const workspace = useContext(WorkspaceQueryScope);
  return <PageContactsMenu key={JSON.stringify([account, workspace, props.pageId])} {...props} />;
}

function PageContactsMenu({ pageId, title, editable, selected, onChanged, onError }: ContactsMenuProps) {
  const t = useT();
  const client = useQueryClient();
  const session = useQuerySession();
  const key = ["contacts.status", pageId, useId()];
  const queryKey = usePanelKey(key);
  const { data: status } = usePanelQuery(key, async (signal) => {
    try {
      return await api<Status>(`/api/contacts?view=status&page=${pageId}`, undefined, {}, signal);
    } catch (e) {
      if (!signal.aborted) console.error("Contacts status", e instanceof ApiError ? e.status : "unavailable");
      return null;
    }
  });
  const refreshStatus = async (next?: Partial<Status>) => {
    if (!session || session.signal.aborted) return;
    await client.cancelQueries({ queryKey, exact: true });
    if (session.signal.aborted) return;
    const previous = client.getQueryData<Status | null>(queryKey);
    if (next && previous) client.setQueryData(queryKey, { ...previous, ...next });
    else await client.refetchQueries({ queryKey, exact: true, type: "active" });
  };
  const [dialog, setDialog] = useState<"ldap" | "carddav" | "duplicates" | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const sync = async () => {
    setBusy(true);
    const work = async () => {
      const r = await api<{ result: SyncResult; status: Status }>("/api/contacts", { action: "ldap.sync", pageId });
      await refreshStatus(r.status);
      if (r.result.ok) showToast({ text: t("Abgleich fertig", "Sync finished"), detail: syncSummary(r.result, t), tone: "info" });
      else onError(syncSummary(r.result, t));
      await onChanged();
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const importFile = async (chosen: File) => {
    setBusy(true);
    const work = async () => {
      if (chosen.size > MAX_VCARD_BYTES) throw new Error(t("Die Datei ist zu groß (höchstens 5 MB).", "The file is too large (at most 5 MB)."));
      const r = await api<{ created: number; updated: number; skipped: number; companiesCreated?: number; companiesMissing?: number }>("/api/contacts", {
        action: "vcard.import",
        pageId,
        text: await chosen.text(),
      });
      const details = [
        r.updated || r.skipped ? t(`${r.updated} aktualisiert, ${r.skipped} übersprungen (aus LDAP)`, `${r.updated} updated, ${r.skipped} skipped (from LDAP)`) : "",
        // The company as a link (#1444): new company records, or names left unlinked.
        r.companiesCreated ? t(`${r.companiesCreated} Firmen neu angelegt`, `${r.companiesCreated} companies added`) : "",
        r.companiesMissing ? t(`${r.companiesMissing} Firmen nicht verknüpft`, `${r.companiesMissing} companies not linked`) : "",
      ].filter(Boolean);
      showToast({
        text: r.created === 1 ? t("1 Kontakt importiert", "1 contact imported") : t(`${r.created} Kontakte importiert`, `${r.created} contacts imported`),
        detail: details.length ? details.join(" · ") : undefined,
        tone: "info",
      });
      await onChanged();
    };
    await work().finally(() => {
      setBusy(false);
      if (file.current) file.current.value = "";
    });
  };
  // Only people of the organisation reach the directory: the menu says why
  // the import is not offered to everybody else.
  const directory = status?.allowed !== false;
  const directoryHint = t(
    "Nur für Administratoren, Konten mit LDAP-Anmeldung und Mitglieder, die in einen Arbeitsbereich eingeladen wurden – nicht für Gäste.",
    "Only for administrators, accounts that sign in with LDAP and members invited to a workspace – not for guests.",
  );
  const exportAll = (rowIds?: string[]) => {
    downloadVCards(pageId, title || "Kontakte", rowIds).catch((e) => onError(friendlyError(e instanceof Error ? e : undefined)));
  };
  return (
    <>
      <Dropdown.Root onOpenChange={(open) => {
        if (open) return refreshStatus();
      }}>
        <Dropdown.Trigger asChild>
          <button title={t("Kontakte: Import, Export, Abgleich", "Contacts: import, export, sync")} aria-label={t("Kontakte", "Contacts")} aria-busy={busy || undefined}>
            <AddressBook size={17} />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            {editable && status?.available && (
              <Dropdown.Item className="dropdown-item" disabled={!directory} onSelect={() => setDialog("ldap")}>
                <TreeStructure />
                <span>
                  {t("Aus LDAP importieren …", "Import from LDAP …")}
                  {!directory && <small className={HINT}>{directoryHint}</small>}
                </span>
              </Dropdown.Item>
            )}
            {editable && status?.connected && (
              <Dropdown.Item className="dropdown-item" disabled={busy || !status.available || !directory} onSelect={() => {
                sync().catch((e) => onError(friendlyError(e instanceof Error ? e : undefined)));
              }}>
                <ArrowsClockwise />
                <span>
                  {t("Jetzt abgleichen", "Sync now")}
                  {status.lastSync && <small className={HINT}>{syncSummary(status.lastSync, t)}</small>}
                </span>
              </Dropdown.Item>
            )}
            {editable && (status?.available || status?.connected) && <Dropdown.Separator className="dropdown-separator" />}
            {editable && (
              <Dropdown.Item className="dropdown-item" disabled={busy} onSelect={() => file.current?.click()}>
                <UploadSimple />
                {t("vCard importieren (.vcf) …", "Import vCard (.vcf) …")}
              </Dropdown.Item>
            )}
            <Dropdown.Item className="dropdown-item" onSelect={() => exportAll()}>
              <DownloadSimple />
              {t("Alle als vCard exportieren", "Export all as vCard")}
            </Dropdown.Item>
            {selected.length > 0 && (
              <Dropdown.Item className="dropdown-item" onSelect={() => exportAll(selected)}>
                <DownloadSimple />
                {t(`Auswahl als vCard exportieren (${selected.length})`, `Export selection as vCard (${selected.length})`)}
              </Dropdown.Item>
            )}
            <Dropdown.Item className="dropdown-item" onSelect={() => setDialog("duplicates")}>
              <ArrowsMerge />
              {t("Dubletten finden …", "Find duplicates …")}
            </Dropdown.Item>
            <Dropdown.Separator className="dropdown-separator" />
            <Dropdown.Item className="dropdown-item" onSelect={() => setDialog("carddav")}>
              <AddressBook />
              {t("Als Adressbuch abonnieren (CardDAV) …", "Subscribe as address book (CardDAV) …")}
            </Dropdown.Item>
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
      <input
        ref={file}
        type="file"
        accept=".vcf,.vcard,text/vcard,text/x-vcard"
        hidden
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) importFile(chosen).catch((e) => onError(friendlyError(e instanceof Error ? e : undefined)));
        }}
      />
      {dialog === "ldap" && status && directory && (
        <LdapImportDialog
          pageId={pageId}
          status={status}
          onClose={() => setDialog(null)}
          onImported={async (next) => {
            await refreshStatus(next);
            await onChanged();
          }}
          onError={onError}
        />
      )}
      {dialog === "duplicates" && <ContactDuplicatesDialog pageId={pageId} editable={editable} onClose={() => setDialog(null)} onChanged={onChanged} />}
      {dialog === "carddav" && (
        <CardDavDialog
          pageId={pageId}
          active={!!status?.carddav}
          properties={status?.carddavProperties}
          onClose={() => setDialog(null)}
          onChange={(on, properties) => refreshStatus({ carddav: on, ...(!!properties && { carddavProperties: properties }) })}
        />
      )}
    </>
  );
}

type Unit = { dn: string; name: string; description: string };
type Person = { dn: string; name: string; email: string; position: string; company: string; imported: boolean };

// One unit of the tree: its children load when it opens.
function UnitNode({
  unit,
  pageId,
  depth,
  chosen,
  subscribed,
  onChoose,
  initial = null,
}: {
  unit: Unit;
  pageId: string;
  depth: number;
  chosen: string;
  subscribed: string[];
  onChoose: (unit: Unit) => void;
  initial?: Unit[] | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(depth === 0);
  const listing = usePanelQuery(["contacts.children", pageId, useId(), unit.dn], (signal) =>
    api<{ units: Unit[] }>(`/api/contacts?view=units&page=${pageId}&parent=${encodeURIComponent(unit.dn)}`, undefined, {}, signal),
    open && !initial,
  );
  const children = initial ?? (listing.isError ? undefined : listing.data?.units);
  const error = listing.isError && friendlyError(listing.error);
  const following = subscribed.some((s) => s.toLowerCase() === unit.dn.toLowerCase());
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={chosen === unit.dn}>
      <div className="group flex items-center gap-0.5 rounded-[0.375rem] data-active:bg-blue-light" data-active={chosen === unit.dn || undefined}>
        <button type="button" className="icon-button size-6 min-w-6" aria-label={open ? t("Zuklappen", "Collapse") : t("Aufklappen", "Expand")} onClick={() => setOpen((v) => !v)}>
          {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
        </button>
        <button type="button" className="flex min-w-0 flex-1 items-center justify-start gap-1.5 px-1.5 py-1.25 text-left text-md text-foreground cursor-pointer group-data-active:font-semibold group-data-active:text-accent-strong" onClick={() => onChoose(unit)} title={unit.dn}>
          <FolderSimple size={16} aria-hidden />
          <span className="truncate">{unit.name}</span>
          {following && <span className={cn("ldap-marker", SMALL_MARKER)}>{t("folgt", "following")}</span>}
        </button>
      </div>
      {open && (
        <ul role="group" className="m-0 list-none py-0 pr-0 pl-4">
          {error && <li className="error small">{error}</li>}
          {!children && !error && <li className="muted small">{t("Lädt …", "Loading …")}</li>}
          {children?.map((child) => (
            <UnitNode key={child.dn} unit={child} pageId={pageId} depth={depth + 1} chosen={chosen} subscribed={subscribed} onChoose={onChoose} />
          ))}
        </ul>
      )}
    </li>
  );
}

const MAPPING_KEYS = [
  ["title", "Name", "Name"],
  ["firstName", "Vorname", "First name"],
  ["lastName", "Nachname", "Last name"],
  ["company", "Firma", "Company"],
  ["position", "Position", "Position"],
  ["email", "E-Mail", "E-mail"],
  ["phone", "Telefon", "Phone"],
  ["mobile", "Mobil", "Mobile"],
  ["street", "Straße", "Street"],
  ["postalCode", "PLZ", "Postal code"],
  ["city", "Ort", "City"],
  ["country", "Land", "Country"],
  ["birthday", "Geburtstag", "Birthday"],
] satisfies [ContactKey, string, string][];

function LdapImportDialog({
  pageId,
  status,
  onClose,
  onImported,
  onError,
}: {
  pageId: string;
  status: Status;
  onClose: () => void;
  onImported: (status: Partial<Status>) => Promise<void>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const instance = useId();
  const [chosen, setChosen] = useState<Unit | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [units, setUnits] = useState(status.units);
  const [mapping, setMapping] = useState<Partial<Record<ContactKey, string>>>(() =>
    Object.fromEntries(MAPPING_KEYS.map(([key]) => [key, (status.mapping[key] || status.defaultMapping[key] || []).join(", ")])),
  );
  const directory = usePanelQuery(["contacts.units", pageId, instance], async (signal) => {
    const { base, units } = await api<{ base: string; units: Unit[] }>(`/api/contacts?view=units&page=${pageId}`, undefined, {}, signal);
    const root = { dn: base, name: base.split(",")[0].replace(/^[^=]+=/, "") || base, description: "" };
    return { root, units };
  });
  const root = directory.data?.root;
  const unit = chosen ?? root;
  const choose = (next: Unit) => {
    if (next.dn !== unit?.dn) setWhole(false);
    setChosen(next);
  };
  const dn = unit?.dn ?? "";
  const listing = usePanelQuery(["contacts.people", pageId, instance, dn, query], async (signal) => {
    if (query) await waitForInput(signal, 300);
    return api<{ people: Person[]; truncated: boolean }>(
      `/api/contacts?view=people&page=${pageId}&unit=${encodeURIComponent(dn)}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}`,
      undefined, {}, signal,
    );
  }, !!unit);
  const { people, truncated } = listing.isSuccess && !listing.isFetching ? listing.data : {};
  const error = submitError || (directory.isError && friendlyError(directory.error)) || (listing.isError && friendlyError(listing.error));
  const selectable = useMemo(() => (people || []).filter((p) => !p.imported), [people]);
  const allPicked = selectable.length > 0 && selectable.every((p) => picked.has(p.dn));
  const count = picked.size;
  const submit = async () => {
    setBusy(true);
    setSubmitError("");
    const work = async () => {
      const custom = Object.fromEntries(
        Object.entries(mapping).map(([key, value]) => [key, value.split(/[\s,]+/).map((v) => v.trim()).filter(Boolean)]),
      );
      const r = await api<{ result: SyncResult; status: Status }>("/api/contacts", {
        action: "ldap.import",
        pageId,
        entries: [...picked],
        units: whole && unit ? [unit.dn] : [],
        mapping: custom,
      });
      if (!r.result.ok) throw new Error(syncSummary(r.result, t));
      showToast({
        text: r.result.created === 1 ? t("1 Kontakt übernommen", "1 contact imported") : t(`${r.result.created} Kontakte übernommen`, `${r.result.created} contacts imported`),
        detail: syncSummary(r.result, t),
        tone: "info",
      });
      await onImported(r.status);
      onClose();
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const unsubscribe = async (dn: string) => {
    const r = await api<{ status: Status }>("/api/contacts", { action: "ldap.unsubscribe", pageId, unit: dn });
    setUnits(r.status.units);
    await onImported(r.status);
  };
  return (
    <Modal sheet open wide title={t("Kontakte aus LDAP importieren", "Import contacts from LDAP")} onClose={onClose}>
      <p className="muted small">
        {t(
          "Wähle eine Organisationseinheit (OU) und die Personen, die übernommen werden. Name, Firma, Adresse und Telefon bleiben mit dem Verzeichnis abgeglichen und sind hier schreibgeschützt; Notizen und eigene Eigenschaften bleiben frei.",
          "Choose an organizational unit (OU) and the people to import. Name, company, address and phone stay in sync with the directory and are read-only here; notes and your own properties stay free.",
        )}
      </p>
      {units.length > 0 && (
        <div className="mx-0 mt-2.5 mb-0 text-md">
          <strong>{t("Ganze OUs, denen diese Datenbank folgt:", "Whole OUs this database follows:")}</strong>
          <ul className="mx-0 mt-1 mb-0 pl-4.5">
            {units.map((dn) => (
              <li key={dn} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <code className="wrap-anywhere">{dn}</code>
                <button type="button" className="text-button" onClick={() => {
                  unsubscribe(dn).catch((e) => onError(friendlyError(e instanceof Error ? e : undefined)));
                }}>
                  {t("Nicht mehr folgen", "Stop following")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="display-grid mx-0 my-3 min-h-75 grid-cols-[minmax(12.5rem,2fr)_minmax(0,3fr)] gap-3.5 ldap-narrow:grid-cols-[minmax(0,1fr)]">
        <nav className={cn(PANE, "ldap-narrow:max-h-[30vh]")} aria-label={t("Organisationseinheiten", "Organizational units")}>
          {root ? (
            <ul role="tree" className="m-0 list-none p-0">
              <UnitNode unit={root} pageId={pageId} depth={0} chosen={unit?.dn || ""} subscribed={units} onChoose={choose} initial={directory.data?.units} />
            </ul>
          ) : (
            !error && <p className="muted small">{t("Verzeichnis wird gelesen …", "Reading the directory …")}</p>
          )}
        </nav>
        <section className={PANE} aria-label={t("Personen", "People")}>
          <label className="mb-2 flex flex-row items-center gap-1.5 rounded-[0.5rem] border border-border bg-background px-2 py-0 focus-within:border-primary">
            <MagnifyingGlass size={15} aria-hidden />
            <input
              className="min-h-0 w-auto min-w-0 flex-1 [border:0] [background:none] px-0 py-1.75 shadow-off outline-none"
              type="search"
              value={query}
              placeholder={t("In dieser OU und darunter suchen", "Search this OU and below")}
              aria-label={t("Personen suchen", "Search people")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {unit && (
            <label className="checkbox-label mx-0 mt-1 mb-2 px-1 py-0">
              <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
              <span>
                {t(`Ganze OU „${unit.name}“ übernehmen (auch künftige)`, `Import the whole OU “${unit.name}” (also future members)`)}
                <small className="muted block">{t("Alle Personen darin und in Unter-OUs, neue kommen beim Abgleich dazu.", "Everyone in it and in sub-OUs; new people are added by the sync.")}</small>
              </span>
            </label>
          )}
          {!whole && people && people.length > 0 && (
            <label className="checkbox-label mx-0 mt-1 mb-2 px-1 py-0">
              <input
                type="checkbox"
                checked={allPicked}
                disabled={!selectable.length}
                onChange={(e) => setPicked(e.target.checked ? new Set([...picked, ...selectable.map((p) => p.dn)]) : new Set([...picked].filter((dn) => !selectable.some((p) => p.dn === dn))))}
              />
              {t("Alle auswählen", "Select all")}
            </label>
          )}
          {!people && !error && <p className="muted small">{t("Lädt …", "Loading …")}</p>}
          {people && !people.length && <p className="muted small">{t("Keine Personen in dieser OU.", "No people in this OU.")}</p>}
          <ul className="display-grid m-0 list-none gap-0.5 p-0">
            {people?.map((p) => (
              <li key={p.dn}>
                <label className="checkbox-label m-0 flex flex-row gap-2 rounded-[0.375rem] px-1 py-1.5 hover:bg-hover touch-hover:bg-hover">
                  <input
                    className="flex-none"
                    type="checkbox"
                    disabled={p.imported || whole}
                    checked={p.imported || whole || picked.has(p.dn)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(p.dn);
                      else next.delete(p.dn);
                      setPicked(next);
                    }}
                  />
                  <span className="display-grid min-w-0 flex-1">
                    <strong>{p.name}</strong>
                    <small className="muted truncate">{[p.position, p.company, p.email].filter(Boolean).join(" · ") || p.dn}</small>
                  </span>
                  {p.imported && <span className={cn("ldap-marker", SMALL_MARKER)}>{t("übernommen", "imported")}</span>}
                </label>
              </li>
            ))}
          </ul>
          {truncated && <p className="muted small">{t("Nur die ersten 500 Einträge – bitte die Suche nutzen.", "Only the first 500 entries – please use the search.")}</p>}
        </section>
      </div>
      <details>
        <summary className="cursor-pointer text-md font-semibold">{t("Zuordnung der Attribute", "Attribute mapping")}</summary>
        <p className="muted small">{t("Je Eigenschaft die LDAP-Attribute, das erste mit Wert gilt.", "Per property the LDAP attributes; the first one with a value wins.")}</p>
        <p className="muted small">
          {t("Freigegebene Attribute (weitere geben Administratoren frei):", "Allowed attributes (administrators can allow more):")} <code className="wrap-anywhere">{status.allowedAttributes.join(", ")}</code>
        </p>
        <div className="display-grid grid-cols-[repeat(auto-fill,minmax(10.625rem,1fr))] gap-x-3 gap-y-2">
          {MAPPING_KEYS.map(([key, de, en]) => (
            <label key={key} className="display-grid m-0 gap-0.75 text-sm text-secondary-text">
              {t(de, en)}
              <input className="[font-family:var(--font-mono)] text-sm" value={mapping[key] || ""} onChange={(e) => setMapping({ ...mapping, [key]: e.target.value })} spellCheck={false} />
            </label>
          ))}
        </div>
      </details>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || (!count && !whole)} onClick={() => {
          submit().catch((e) => setSubmitError(friendlyError(e instanceof Error ? e : undefined)));
        }}>
          {busy
            ? t("Wird übernommen …", "Importing …")
            : whole
              ? t("Ganze OU übernehmen", "Import whole OU")
              : t(`${count} übernehmen`, `Import ${count}`)}
        </button>
      </div>
    </Modal>
  );
}

// What an address book can carry besides the name (modules/contacts/carddav.ts CARD_PROPERTIES).
const CARD_PROPERTIES = ["company", "position", "email", "phone", "mobile", "address", "birthday", "tags", "note", "photo"] as const;
type CardProperty = (typeof CARD_PROPERTIES)[number];

// Read-only address book over CardDAV, like CalDAV for calendars.
function CardDavDialog({
  pageId,
  active,
  properties,
  onClose,
  onChange,
}: {
  pageId: string;
  active: boolean;
  properties?: CardProperty[];
  onClose: () => void;
  onChange: (on: boolean, properties?: CardProperty[]) => Promise<void>;
}) {
  const t = useT();
  const [access, setAccess] = useState<{ server: string; addressBook: string; username: string; password: string } | null>(null);
  // Which properties the phone gets: as the current access, else all.
  const [chosen, setChosen] = useState<Set<CardProperty>>(() => new Set(properties ?? CARD_PROPERTIES));
  const label = {
    company: t("Firma", "Company"),
    position: t("Position", "Position"),
    email: t("E-Mail", "E-mail"),
    phone: t("Telefon", "Phone"),
    mobile: t("Mobil", "Mobile"),
    address: t("Adresse", "Address"),
    birthday: t("Geburtstag", "Birthday"),
    tags: t("Tags", "Tags"),
    note: t("Notizen", "Notes"),
    photo: t("Foto", "Photo"),
  } satisfies Record<CardProperty, string>;
  const picked = () => CARD_PROPERTIES.filter((p) => chosen.has(p));
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: "carddav.create" | "carddav.revoke") => {
    setBusy(true);
    setError("");
    const work = async () => {
      const r = await api<{ server: string; addressBook: string; username: string; password: string }>("/api/contacts", {
        action,
        pageId,
        ...(action === "carddav.create" && { properties: picked() }),
      });
      setAccess(action === "carddav.create" ? r : null);
      await onChange(action === "carddav.create", action === "carddav.create" ? picked() : undefined);
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const profile = async () => {
    setBusy(true);
    setError("");
    const work = async () => {
      const { url } = await api<{ url: string }>("/api/contacts", { action: "carddav.profile", pageId, properties: picked() });
      const app = nativeApp();
      if (app?.openInBrowser) app.openInBrowser(url);
      else if (canInstallProfile()) location.assign(url);
      else setLink(url);
      await onChange(true, picked());
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const qr = (() => {
    if (!link) return null;
    try {
      const modules = qrModules(link);
      return { size: modules.length, path: qrPath(modules) };
    } catch {
      return null;
    }
  })();
  const copy = async (value: string) => {
    setError("");
    await navigator.clipboard.writeText(value);
  };
  const field = (label: string, value: string) => (
    <label className="display-grid gap-1 text-[0.8125rem]">
      {label}
      <span className="copy-field flex gap-fixed-6">
        <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="button compact" onClick={() => {
          copy(value).catch(() => setError(t("Kopieren nicht möglich.", "Copying is not possible.")));
        }}>
          <Copy size={14} /> {t("Kopieren", "Copy")}
        </button>
      </span>
    </label>
  );
  return (
    <Modal sheet open title={t("Als Adressbuch abonnieren", "Subscribe as address book")} onClose={onClose}>
      <section className="mt-4.5 display-grid gap-2.5 border-t border-border pt-4">
        <p className="muted small">
          {t(
            "Die Kontakte erscheinen in Apple Kontakte, Thunderbird oder DAVx⁵ (Android) – nur lesend: Änderungen machst du hier in K-Note. Du siehst dort nur, was du hier lesen darfst.",
            "The contacts appear in Apple Contacts, Thunderbird or DAVx⁵ (Android) – read-only: you make changes here in K-Note. You see there only what you may read here.",
          )}
        </p>
        {access ? (
          <>
            {field(t("Server", "Server"), access.server)}
            {field(t("Benutzername", "Username"), access.username)}
            {field(t("Passwort (nur jetzt sichtbar)", "Password (visible only now)"), access.password)}
            {field(t("Adressbuch-Adresse (Thunderbird, DAVx⁵)", "Address book address (Thunderbird, DAVx⁵)"), access.addressBook)}
            <p className="muted small">
              {t(
                "Apple: Einstellungen → Kontakte → Accounts → Account hinzufügen → Andere → CardDAV-Account.",
                "Apple: Settings → Contacts → Accounts → Add account → Other → CardDAV account.",
              )}
            </p>
          </>
        ) : (
          <>
          <fieldset className="m-0 display-grid gap-fixed-4 [border:0] p-0">
            <legend className="p-0 text-md font-semibold">{t("Was das Adressbuch zeigt", "What the address book shows")}</legend>
            <p className="muted small m-0">{t("Der Name immer, dazu:", "The name always, and:")}</p>
            <div className="display-grid grid-cols-[repeat(auto-fill,minmax(8.125rem,1fr))] gap-x-fixed-12 gap-y-fixed-4">
              {CARD_PROPERTIES.map((p) => (
                <label key={p} className="m-0 flex cursor-pointer flex-row items-center gap-fixed-8 text-md">
                  <input
                    type="checkbox"
                    checked={chosen.has(p)}
                    disabled={busy}
                    onChange={(e) =>
                      setChosen((c) => {
                        const next = new Set(c);
                        if (e.target.checked) next.add(p);
                        else next.delete(p);
                        return next;
                      })
                    }
                  />
                  {label[p]}
                </label>
              ))}
            </div>
            {active && <p className="muted small m-0">{t("Eine geänderte Auswahl gilt mit dem neuen Passwort.", "A changed choice applies with the new password.")}</p>}
          </fieldset>
          <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
            <button className="button" disabled={busy} onClick={() => {
              run("carddav.create").catch((e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)));
            }}>
              {active ? t("Neues Passwort erzeugen", "Create new password") : t("Zugang einrichten", "Set up access")}
            </button>
            {active && (
              <button className="button" disabled={busy} onClick={() => {
                run("carddav.revoke").catch((e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)));
              }}>
                {t("Zugang beenden", "End access")}
              </button>
            )}
            <button className="button" disabled={busy} onClick={() => {
              profile().catch((e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)));
            }}>
              {t("Auf iPhone, iPad oder Mac einrichten", "Set up on iPhone, iPad or Mac")}
            </button>
          </div>
          </>
        )}
        {link && (
          <div className="display-grid justify-items-center gap-2">
            <p className="muted small">{t("Mit der Kamera des iPhones oder iPads scannen – der Link gilt einmal und zehn Minuten.", "Scan with the camera of the iPhone or iPad – the link works once and for ten minutes.")}</p>
            {qr && (
              <svg className="totp-qr w-fixed-200 h-fixed-200 max-w-full" viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} shapeRendering="crispEdges" role="img" aria-label={t("QR-Code für das Profil", "QR code for the profile")}>
                <rect className="fill-white" x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} />
                <path className="fill-black" d={qr.path} />
              </svg>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>
    </Modal>
  );
}
