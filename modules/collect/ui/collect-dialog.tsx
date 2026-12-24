"use client";
// "Dateien sammeln" (#1661, modules/collect/collect-links.ts): the links through which
// people without an account send files into this folder – how each stands,
// how much has arrived, its address to copy – and the form for a new one
// or to change one. Opened from the folder's toolbar and its share dialog.
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowsClockwise, Check, Copy, DotsThree, Pause, PencilSimple, Play, Plus, Trash, TrayArrowDown } from "@phosphor-icons/react";
import { ASK, COLLECT_DEFAULT_DAYS, COLLECT_DEFAULTS, COLLECT_EMAIL_DAYS, COLLECT_LIMITS, COLLECT_TYPE_NAMES, type CollectLink, type CollectOptions, type CollectState } from "@/modules/collect/collect-config";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { errorMessage } from "@/modules/platform/error-message";
import { sizeText } from "@/modules/shared/size-text";
import { cn } from "@/modules/ui/cn";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { HiddenFeatureHint } from "@/modules/feature-modules/ui/hidden-feature-hint";
import { DatePart } from "@/modules/ui/ui/date-part";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { fromLocalInput, localInputValue, ProtectionChips } from "@/modules/publishing/ui/link-protection";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { PublicSharingNote, usePublicSharing } from "@/modules/publishing/ui/public-sharing-note";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Select } from "@/modules/ui/ui/select";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { COLLECT_NOTE, COLLECT_PROBLEM } from "./styles";

type T = (de: string, en: string) => string;
const stateText = (state: CollectState, t: T): string =>
  ({
    open: t("nimmt Dateien an", "takes files"),
    paused: t("pausiert", "paused"),
    ended: t("abgelaufen", "expired"),
    full: t("voll", "full"),
    folder: t("Ordner gesperrt oder archiviert", "folder locked or archived"),
    off: t("öffentliche Links sind ausgeschaltet", "public links are switched off"),
    creator: t("wer ihn erstellt hat, darf den Ordner nicht mehr teilen", "whoever made it may no longer share the folder"),
  })[state];

type LinkChange = { title: string; intro: string; options: CollectOptions; password?: string | null; expiresAt?: number | null };
type Command = Partial<LinkChange> & { action: "collect.create" | "collect.update" | "collect.renew" | "collect.delete"; id?: string; enabled?: boolean };

export function CollectDialog({ folderId, onClose }: { folderId: string; onClose: () => void }) {
  const t = useT();
  const [form, setForm] = useState<CollectLink | "new" | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [copied, setCopied] = useState("");
  const publishing = moduleShownIn(useHiddenModules(), "publishing");
  const sharing = usePublicSharing(true);
  const mayMake = publishing && (!sharing || sharing.allowed);
  const { data: links, error: unread, refetch } = usePanelQuery(["collect-links", folderId], async (signal) => (await api<{ links: CollectLink[] }>(`/api/pages/${folderId}/collect-links`, undefined, {}, signal)).links);
  const problem = error || (unread ? errorMessage(unread) : "");
  // True when it worked; the list is read again either way.
  const send = async (body: Command): Promise<CollectLink | true | null> => {
    setBusy(true);
    setError("");
    try {
      const answer = await api<CollectLink | { ok: true }>("/api/command", { pageId: folderId, ...body });
      await refetch();
      return "id" in answer ? answer : true;
    } catch (e) {
      setError(errorMessage(e) ?? "");
      return null;
    } finally {
      setBusy(false);
    }
  };
  const copy = async (link: Pick<CollectLink, "id" | "url">) => {
    if (!(await copyToClipboard(link.url))) return setMessage(t("Bitte den Link im Textfeld kopieren.", "Please copy the link in the text field."));
    setCopied(link.id);
    setMessage(t("Link kopiert", "Link copied"));
    setTimeout(() => setCopied((c) => (c === link.id ? "" : c)), 1800);
  };
  const renew = async (link: CollectLink) => {
    if (!(await confirmDanger(t(`Neue Adresse für „${link.title}“? Die bisherige funktioniert dann nicht mehr.`, `New address for “${link.title}”? The current one stops working.`), t("Neue Adresse", "New address")))) return;
    if (await send({ action: "collect.renew", id: link.id })) setMessage(t("Der Link hat eine neue Adresse.", "The link has a new address."));
  };
  const remove = async (link: CollectLink) => {
    if (!(await confirmDanger(t(`Den Link „${link.title}“ löschen? Niemand kann darüber mehr Dateien schicken. Was schon da ist, bleibt.`, `Delete the link “${link.title}”? Nobody can send files through it any more. What has arrived stays.`), t("Löschen", "Delete")))) return;
    if (await send({ action: "collect.delete", id: link.id })) setMessage(t("Link gelöscht.", "Link deleted."));
  };
  return (
    <Modal open onClose={onClose} title={t("Dateien sammeln", "Collect files")} className="share-dialog collect-dialog">
      <div className="sh-root flex flex-col gap-3 [font-size:var(--text-md-plus)]">
        <p className={COLLECT_NOTE}>
          {t("Leute ohne Konto schicken Dateien über einen Link in diesen Ordner. Sie sehen nur deinen Titel, deinen Text und was sie selbst schicken, nie den Ordner.", "People without an account send files into this folder through a link. They only see your title, your text and what they send themselves, never the folder.")}
        </p>
        {problem && (
          <p role="alert" className={COLLECT_PROBLEM}>
            {problem}
          </p>
        )}
        {form ? (
          <CollectForm
            key={form === "new" ? "new" : form.id}
            link={form === "new" ? null : form}
            busy={busy}
            onCancel={() => setForm(null)}
            onSave={async (body) => {
              const saved = await send(form === "new" ? { action: "collect.create", ...body } : { action: "collect.update", id: form.id, ...body });
              if (!saved) return;
              setForm(null);
              setMessage(form === "new" ? t("Link erstellt.", "Link created.") : t("Gespeichert.", "Saved."));
              if (form === "new" && saved !== true) await copy(saved);
            }}
          />
        ) : !links ? (
          !problem && <ListSkeleton rows={2} />
        ) : (
          <>
            {links.length > 0 && (
              <ul className="sh-list m-0 flex list-none flex-col gap-3 p-0" aria-label={t("Links dieses Ordners", "Links of this folder")}>
                {links.map((link) => (
                  <li key={link.id} className="collect-link border-border not-first:border-t not-first:pt-3" data-state={link.state}>
                    <div className="sh-row -mx-1.5 flex items-center gap-3 rounded-control p-1.5">
                      <span className="sh-link-icon inline-flex size-8 flex-none items-center justify-center bg-surface text-secondary-text" aria-hidden>
                        <TrayArrowDown />
                      </span>
                      <span className="sh-who flex min-w-0">
                        <strong>{link.title}</strong>
                        <span className="sh-badges mt-0.5 flex flex-wrap items-center gap-1">
                          <span className={cn("tag", link.state === "open" && "tag-green")}>{stateText(link.state, t)}</span>
                          <ProtectionChips password={link.password} expiresAt={link.expiresAt} />
                        </span>
                        <small>
                          {link.files === 0
                            ? t("Noch nichts angekommen", "Nothing has arrived yet")
                            : `${link.files === 1 ? t("1 Datei", "1 file") : t(`${link.files} Dateien`, `${link.files} files`)} · ${sizeText(link.bytes)} · ${link.visits === 1 ? t("1 Besuch", "1 visit") : t(`${link.visits} Besuche`, `${link.visits} visits`)}`}
                        </small>
                      </span>
                      <Dropdown.Root>
                        <Dropdown.Trigger className="icon-button" aria-label={t(`Mehr zu ${link.title}`, `More for ${link.title}`)} disabled={busy}>
                          <DotsThree weight="bold" />
                        </Dropdown.Trigger>
                        <Dropdown.Portal>
                          <MenuContent className="dropdown" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                            <Dropdown.Item className="dropdown-item" onSelect={() => setForm(link)}>
                              <PencilSimple />
                              {t("Ändern …", "Change …")}
                            </Dropdown.Item>
                            <Dropdown.Item className="dropdown-item" onSelect={() => { send({ action: "collect.update", id: link.id, enabled: link.state === "paused" }).catch(reportError); }}>
                              {link.state === "paused" ? <Play /> : <Pause />}
                              {link.state === "paused" ? t("Fortsetzen", "Resume") : t("Pausieren", "Pause")}
                            </Dropdown.Item>
                            <Dropdown.Item className="dropdown-item" onSelect={() => { renew(link).catch(reportError); }}>
                              <ArrowsClockwise />
                              {t("Neue Adresse …", "New address …")}
                            </Dropdown.Item>
                            <Dropdown.Separator className="dropdown-separator" />
                            <Dropdown.Item className="dropdown-item danger" onSelect={() => { remove(link).catch(reportError); }}>
                              <Trash />
                              {t("Löschen …", "Delete …")}
                            </Dropdown.Item>
                          </MenuContent>
                        </Dropdown.Portal>
                      </Dropdown.Root>
                    </div>
                    <div className="sh-url collect-url mt-1 flex items-center gap-1.5">
                      <input readOnly aria-label={t(`Adresse von ${link.title}`, `Address of ${link.title}`)} value={link.url} onFocus={(e) => e.target.select()} />
                      <button type="button" className="button compact" aria-label={t(`Link ${link.title} kopieren`, `Copy link ${link.title}`)} onClick={() => { copy(link).catch(reportError); }}>
                        {copied === link.id ? <Check aria-hidden /> : <Copy aria-hidden />}
                        {t("Kopieren", "Copy")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {!publishing && <HiddenFeatureHint module="publishing" />}
            <PublicSharingNote status={sharing} />
            <button type="button" className={cn("button sh-new-link mt-0", links.length ? "compact" : "primary")} disabled={!mayMake || links.length >= COLLECT_LIMITS.linksPerFolder} onClick={() => setForm("new")}>
              <Plus aria-hidden />
              {t("Neuer Link zum Sammeln", "New link to collect files")}
            </button>
          </>
        )}
        <p role="status" className="sr-only">
          {message}
        </p>
      </div>
    </Modal>
  );
}

// A tick with its words in a row, not the label above a field.
const CHECK = cn("m-0 flex min-h-8 min-w-0 flex-row items-center gap-2 text-md font-normal text-foreground wrap-anywhere hover-none:min-h-11");

const number = (value: string) => (/^\d{1,7}$/.test(value.trim()) ? Number(value) : NaN);

function CollectForm({ link, busy, onSave, onCancel }: { link: CollectLink | null; busy: boolean; onSave: (body: LinkChange) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const formId = useId();
  const start = link?.options ?? COLLECT_DEFAULTS;
  const [title, setTitle] = useState(link?.title ?? ""),
    [intro, setIntro] = useState(link?.intro ?? ""),
    [password, setPassword] = useState(""),
    [noPassword, setNoPassword] = useState(false),
    [options, setOptions] = useState<CollectOptions>(start),
    // As typed: a field may be empty for a moment.
    [limits, setLimits] = useState({ visitFiles: String(start.visitFiles), visitMb: String(start.visitMb), files: String(start.files), mb: String(start.mb), fileMb: start.fileMb === null ? "" : String(start.fileMb) });
  const [expiry, setExpiry] = useState(() => localInputValue(link ? link.expiresAt : Date.now() + COLLECT_DEFAULT_DAYS * 86_400_000));
  const [firstExpiry] = useState(expiry);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutSync(() => heading.current?.focus(), []);
  const set = (change: Partial<CollectOptions>) => setOptions((o) => ({ ...o, ...change }));
  const value = { visitFiles: number(limits.visitFiles), visitMb: number(limits.visitMb), files: number(limits.files), mb: number(limits.mb), fileMb: limits.fileMb.trim() ? number(limits.fileMb) : null };
  const valid = Object.values(value).every((n) => n === null || n >= 1);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      title,
      intro,
      options: { ...options, ...value },
      ...((!!password || noPassword) && { password: password || null }),
      // Unchanged it is left alone: an end that has passed may stay so.
      ...((!link || expiry !== firstExpiry) && { expiresAt: fromLocalInput(expiry) }),
    }).catch(reportError);
  };
  const ask = (key: "name" | "email", label: string) => (
    <label className="m-0">
      {label}
      <Select aria-label={label} value={options[key]} onChange={(e) => set({ [key]: ASK.find((choice) => choice === e.target.value) ?? options[key] })}>
        {ASK.map((choice) => (
          <option key={choice} value={choice}>
            {choice === "off" ? t("Nicht fragen", "Don't ask") : choice === "optional" ? t("Freiwillig", "Optional") : t("Pflichtfeld", "Required")}
          </option>
        ))}
      </Select>
    </label>
  );
  const toggle = (key: "subfolders" | "followers", label: string, note: ReactNode) => (
    <div className="sh-opt relative flex min-h-11 items-center justify-between py-1">
      <span className="sh-opt-label flex min-w-0 flex-col gap-0.5 text-md">
        <span id={`${formId}-${key}`}>{label}</span>
        <small id={`${formId}-${key}-note`} className={COLLECT_NOTE}>{note}</small>
      </span>
      <button type="button" role="switch" className="switch" aria-checked={options[key]} aria-labelledby={`${formId}-${key}`} aria-describedby={`${formId}-${key}-note`} onClick={() => set({ [key]: !options[key] })}>
        <span />
      </button>
    </div>
  );
  const limit = (key: keyof typeof limits, label: string, max: number, placeholder?: string) => (
    <label className="m-0">
      {label}
      <input type="number" inputMode="numeric" min={1} max={max} step={1} required={key !== "fileMb"} placeholder={placeholder} value={limits[key]} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} />
    </label>
  );
  return (
    <form className="sh-panel-box collect-form m-0 flex min-w-0 flex-col gap-3 bg-surface" method="post" action="/api/auth/no-script" onSubmit={submit} aria-labelledby={`${formId}-head`}>
      <h3 id={`${formId}-head`} ref={heading} tabIndex={-1} className="m-0 text-base font-semibold outline-none">
        {link ? t("Link ändern", "Change link") : t("Neuer Link zum Sammeln", "New link to collect files")}
      </h3>
      <label className="m-0">
        {t("Titel", "Title")}
        <input required maxLength={COLLECT_LIMITS.title} placeholder={t("Zum Beispiel Fotos vom Sommerfest", "For example photos of the summer party")} value={title} onChange={(e) => setTitle(e.target.value)} />
        <small className={COLLECT_NOTE}>{t("Das sehen Besucher. Der Name des Ordners erscheint nirgends.", "Visitors see this. The folder's name appears nowhere.")}</small>
      </label>
      <label className="m-0">
        {t("Text (optional)", "Text (optional)")}
        <textarea className="text-md" rows={3} maxLength={COLLECT_LIMITS.intro} placeholder={t("Was brauchst du, und bis wann?", "What do you need, and by when?")} value={intro} onChange={(e) => setIntro(e.target.value)} />
      </label>
      <div className="sh-grid-2 display-grid at-sheet:gap-3">
        {ask("name", t("Name", "Name"))}
        {ask("email", t("E-Mail-Adresse", "E-mail address"))}
      </div>
      {options.email !== "off" && (
        <p className={COLLECT_NOTE}>
          {t(`Du siehst sie bei den Dateien. ${COLLECT_EMAIL_DAYS} Tage nach der letzten Datei wird sie gelöscht.`, `You see it with the files. It is deleted ${COLLECT_EMAIL_DAYS} days after the last file.`)}
        </p>
      )}
      {toggle("subfolders", t("Ein Unterordner pro Person", "A subfolder per person"), t("Mit dem angegebenen Namen, bei gleichen Namen mit einer Nummer.", "With the name they give, and a number when a name repeats."))}
      <div className="sh-grid-2 display-grid at-sheet:gap-3">
        <label className="m-0">
          {t("Endet am (optional)", "Ends on (optional)")}
          <DatePart type="datetime-local" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </label>
        <label className="m-0">
          {t("Passwort (optional)", "Password (optional)")}
          <input
            type="password"
            autoComplete="new-password"
            minLength={6}
            maxLength={200}
            disabled={noPassword}
            placeholder={link?.password ? t("Bleibt unverändert", "Stays unchanged") : t("Ohne Passwort", "No password")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
      </div>
      {link?.password && (
        <label className={CHECK}>
          <input
            type="checkbox" className="w-auto flex-none p-0"
            checked={noPassword}
            onChange={(e) => {
              setNoPassword(e.target.checked);
              setPassword("");
            }}
          />
          {t("Passwort entfernen", "Remove password")}
        </label>
      )}
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-0 p-0">
        <legend className="mb-1 p-0 text-sm text-secondary-text">{t("Arten von Dateien", "Kinds of files")}</legend>
        {COLLECT_TYPE_NAMES.map(([type, de, en]) => (
          <label key={type} className={CHECK}>
            <input type="checkbox" className="w-auto flex-none p-0" checked={options.types.includes(type)} onChange={(e) => set({ types: e.target.checked ? [...options.types, type] : options.types.filter((x) => x !== type) })} />
            {t(de, en)}
          </label>
        ))}
        <small className={cn(COLLECT_NOTE, "basis-full")}>{t("Ohne Auswahl kommt alles an, was auch du hochladen kannst.", "Without a choice everything arrives that you can upload yourself.")}</small>
      </fieldset>
      <details open={!valid || undefined}>
        <summary className="min-h-8 cursor-pointer text-md hover-none:min-h-11">{t("Grenzen", "Limits")}</summary>
        <div className="sh-grid-2 mt-2 display-grid at-sheet:gap-3">
          {limit("visitFiles", t("Dateien pro Besuch", "Files per visit"), COLLECT_LIMITS.visitFiles)}
          {limit("visitMb", t("MB pro Besuch", "MB per visit"), COLLECT_LIMITS.mb)}
          {limit("files", t("Dateien insgesamt", "Files altogether"), COLLECT_LIMITS.files)}
          {limit("mb", t("MB insgesamt", "MB altogether"), COLLECT_LIMITS.mb)}
          {limit("fileMb", t("Größte Datei in MB", "Largest file in MB"), COLLECT_LIMITS.mb, t("Wie für dich", "As for you"))}
        </div>
        <p className={cn(COLLECT_NOTE, "mt-2")}>{t("Die Dateien zählen zu deinem Speicher und dem des Arbeitsbereichs.", "The files count towards your storage and the workspace's.")}</p>
      </details>
      {toggle("followers", t("Auch wer dem Ordner folgt, erfährt davon", "The folder's followers hear of it too"), t("Sonst nur du: eine Nachricht pro Besuch, wenn alles da ist.", "Otherwise only you: one message per visit, once everything is there."))}
      <div className="sh-form-actions flex flex-wrap justify-end gap-2">
        <button type="button" className="button compact" onClick={onCancel}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button compact primary" disabled={busy || !title.trim() || !valid || (password.length > 0 && password.length < 6)}>
          {link ? t("Speichern", "Save") : t("Link erstellen", "Create link")}
        </button>
      </div>
    </form>
  );
}
