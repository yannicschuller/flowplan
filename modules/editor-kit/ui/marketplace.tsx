"use client";
// The Flowplan Marketplace in the app (docs: Marketplace,
// modules/shared/marketplace-handover.ts, modules/marketplace/marketplace-package.ts):
//
//   PublishButton / PublishDialog  "Im Marketplace veröffentlichen …": the
//     details and pictures, then the package (built on this server) goes to
//     the marketplace: straight from the dialog once connected (#1542,
//     modules/editor-kit/ui/marketplace-direct.tsx), to its submit page by postMessage,
//     or as a saved file.
//   MarketplaceReceiver            #marketplace-import: says "ready" to the
//     marketplace window that opened this page, takes the template it sends
//     (only from the configured origin and the opener, only with a matching
//     checksum), keeps it in IndexedDB until the person is signed in, and
//     shows what an import would create; also for `.flowplan-template`
//     files (openTemplateFile).
//
// The instance never contacts the marketplace: everything goes through
// this browser.
import { useCallback, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { DownloadSimple, PaperPlaneTilt, PlugsConnected, Storefront, X } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import { checkEditorResponse, editorFailure } from "./editor-refusal";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { templateCategoryLabels, templateCategoryIds } from "@/modules/platform/template-categories";
import {
  MAX_PACKAGE_BYTES,
  browseAddress,
  marketplacePageAddress,
  checksumMatches,
  instanceReady,
  isImportHash,
  isSubmitReady,
  packageFileName,
  packageMessage,
  packageTitle,
  publishMeta,
  publishTitles,
  parseTemplateMessage,
  submitAddress,
  trustedSource,
  uploadAddress,
  READY_MS,
} from "@/modules/shared/marketplace-handover";
import { armDesktopMarketplace, marketplacePublishWay, nativeSaveFile } from "@/modules/ui/native-app";
import { grantProblem, readGrant, submissionMeta, submitDirect, type Finding, type License } from "@/modules/ui/marketplace-connect";
import { ConnectIntro, ConnectionNote, ERROR, FindingList, STATUS, SubmitTerms, Submitted, problemText, useMarketplaceConnection } from "./marketplace-direct";
import { PACKAGE_LIMITS, type MarketplaceKind } from "@/modules/shared/marketplace-format";
import type { MarketplaceClientConfig } from "@/modules/shared/marketplace-client-config";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { Bootstrap } from "@/modules/shared/types";
import type { ThemeFile } from "@/modules/appearance/ui-theme";
import type { PreviewLabels } from "@/modules/appearance/ui-theme-preview";
import type { FlowletPreview } from "@/modules/shared/flowlet-preview";

type FlowletImportView = React.ComponentType<{ name: string; flowlet: FlowletPreview; workspaceId: string }>;

// The dialogs' parts (unit U4+, Tailwind; they were modules/editor-kit/ui/marketplace.css).
// A field's label above its input.
const FIELD = "display-grid gap-1.25 min-w-0 text-md text-secondary-text";
const INPUT = "w-full min-w-0";
const TEXTAREA = "w-full min-w-0 resize-y min-h-0 h-auto";
const STATUS_OK = "m-0 text-md text-foreground font-medium";
const NOTES = "m-0 py-2.5 pr-3 pl-7 rounded-[0.5rem] bg-surface text-md display-grid gap-1";
const HEADING = "m-0 mb-2 text-md font-semibold text-secondary-text uppercase tracking-[0.04em]";
const HEADER_TEXT = "mt-1 mx-0 mb-0";
// Every paragraph of "What will be created".
const CREATES_TEXT = "m-0 mb-2";
const CODE = "font-code text-sm-plus";
const BANNER =
  "position-fixed left-1/2 bottom-5 [transform:translateX(-50%)] z-80 flex items-center gap-2.5 max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-md border border-border bg-background text-foreground shadow-raised text-base";

// The configuration of the open app (set by MarketplaceReceiver), for the
// buttons deep inside pages: workflow, whiteboard.
let current: MarketplaceClientConfig | null = null;
// Who is signed in here: a connection with the marketplace is one account's.
let personId: string | null = null;
const listeners = new Set<() => void>();
function setMarketplace(config: MarketplaceClientConfig | null) {
  if (current?.origin === config?.origin && current?.version === config?.version) return;
  current = config;
  listeners.forEach((l) => l());
}
// The receiver's configuration while it is mounted.
function provideMarketplace(config: MarketplaceClientConfig | null, person: string | null) {
  personId = person;
  setMarketplace(config);
  return () => {
    personId = null;
    setMarketplace(null);
  };
}
export function useMarketplace() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}

// This instance's origin in the browser (null while rendering on the server),
// for the #from= part of marketplace links.
const noSubscription = () => () => {};
function useInstanceOrigin() {
  return useSyncExternalStore(
    noSubscription,
    () => location.origin,
    () => null,
  );
}

// A plain link to the marketplace (new tab); nothing when it is off.
export function MarketplaceLink({ config, path, className, children }: { config?: MarketplaceClientConfig | null; path?: string; className?: string; children: React.ReactNode }) {
  const href = browseAddress(config, useInstanceOrigin(), path);
  // Hidden with the marketplace block (#836).
  const shown = moduleShownIn(useHiddenModules(), "marketplace");
  if (!shown || !href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

type T = (de: string, en: string) => string;
export const kindLabel = (kind: string, t: T) =>
  ({
    document: t("Dokumentvorlage", "Document template"),
    database: t("Datenbankvorlage", "Database template"),
    workflow: t("Workflow", "Workflow"),
    whiteboard: t("Whiteboard-Vorlage", "Whiteboard template"),
    appearance: t("Erscheinungsbild", "Appearance"),
    "link-rules": t("Automatische Links", "Automatic links"),
    theme: t("Theme", "Theme"),
    flowlet: "Flowlet",
  })[kind] ?? kind;
const languages = (t: T) => [
  ["de", "Deutsch"],
  ["en", "English"],
  ["fr", "Français"],
  ["zh", "中文"],
  ["multi", t("Mehrsprachig", "Multilingual")],
];

async function saveFile(name: string, bytes: ArrayBuffer, signal: AbortSignal) {
  if (signal.aborted) return;
  const saved = await nativeSaveFile(name, new Blob([bytes], { type: "application/zip" }));
  if (!saved && !signal.aborted) downloadFile(name, bytes);
}
function downloadFile(name: string, bytes: ArrayBuffer) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  a.download = name;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}

/* ---------- Publishing ---------- */

// The texts of a theme's pictures (modules/appearance/ui-theme-preview.ts), in the
// publisher's language.
const previewLabels = (t: T): PreviewLabels => ({
  light: t("Hell", "Light"),
  dark: t("Dunkel", "Dark"),
  primary: t("Speichern", "Save"),
  secondary: t("Abbrechen", "Cancel"),
  field: t("Suchen …", "Search …"),
  chips: [t("Geplant", "Planned"), t("Offen", "Open||status"), t("Fertig", "Done")],
  menu: [t("Favorit", "Favourite"), t("Umbenennen", "Rename"), t("Verschieben", "Move")],
  dialogTitle: t("Seite löschen?", "Delete the page?"),
  dialogText: t("Sie kommt in den Papierkorb.", "It goes to the trash."),
  cancel: t("Abbrechen", "Cancel"),
  confirm: t("Löschen", "Delete"),
  table: [t("Name", "Name"), t("Fällig", "Due"), t("Status", "Status")],
  rows: [
    [t("Entwurf", "Draft"), "12.", t("Offen", "Open||status")],
    [t("Prüfung", "Review||page"), "14.", t("Geplant", "Planned")],
    [t("Start", "Launch"), "20.", t("Fertig", "Done")],
  ],
  card: t("Kundenportal", "Client portal"),
  home: t("Startseite", "Home"),
  greeting: t("Guten Morgen", "Good morning"),
  recent: t("Zuletzt geöffnet", "Recently opened"),
  tasks: t("Meine Aufgaben", "My tasks"),
  pages: [t("Handbuch", "Handbook"), t("Projektstart", "Project kickoff"), t("Aufgaben", "Tasks"), t("Wochenplan", "Weekly plan"), t("Ideen", "Ideas"), t("Archiv", "Archive||folder")],
  docTitle: t("Projektstart", "Project kickoff"),
  heading: t("Warum wir das machen", "Why we are doing this"),
  paragraph: t("Ein kurzer Absatz, ruhig gesetzt.", "A short paragraph, set calmly."),
  callout: t("Ein Hinweis in der Akzentfläche.", "A note on the accent's tint."),
  quote: t("Ein Zitat.", "A quote."),
  code: "const theme = 'clear';",
  dbTitle: t("Aufgaben", "Tasks"),
  views: [t("Tabelle", "Table"), t("Board", "Board"), t("Kalender", "Calendar")],
});

// `theme`: a theme's file, for the pictures the dialog draws of it (docs/specs/themes.md).
export type PublishSource = { kind: MarketplaceKind; workspaceId: string; id?: string | null; title?: string; theme?: ThemeFile };
type Draft = { kind: MarketplaceKind; title: string; category: string; minVersion: string; notes: { code: string; count?: number }[] };
type Picture = { file: File; url: string };
// "file": no hand-over possible here (or no answer) – the package was saved
// as a file, to upload on the marketplace's submit page.
type FileReason = "desktop" | "app" | "blocked" | "silent";
type Sending = { step: "idle" } | { step: "building" } | { step: "waiting" } | { step: "sent" } | { step: "file"; reason: FileReason } | { step: "submitting" } | { step: "submitted"; url: string; findings: Finding[] } | { step: "error"; message: string; findings?: Finding[] };

export function PublishButton({ config, source, className = "button compact", label }: { config?: MarketplaceClientConfig | null; source: PublishSource; className?: string; label?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const shown = moduleShownIn(useHiddenModules(), "marketplace");
  if (!config || !shown) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <Storefront aria-hidden /> {label ?? t("Im Marketplace veröffentlichen …", "Publish to the marketplace …")}
      </button>
      {open && <PublishDialog config={config} source={source} onClose={() => setOpen(false)} />}
    </>
  );
}

const defaultSummary = (kind: MarketplaceKind, title: string) => {
  const de = {
    document: `Dokumentvorlage „${title}“.`,
    database: `Datenbankvorlage „${title}“.`,
    workflow: `Workflow „${title}“.`,
    whiteboard: `Whiteboard-Vorlage „${title}“.`,
    appearance: "Erscheinungsbild für einen Arbeitsbereich: Akzentfarbe, Hintergrund und Schriften.",
    "link-rules": "Regeln für automatische Links.",
    theme: `Theme „${title}“: Farben, Schriften und Größen der Oberfläche.`,
    flowlet: `Flowlet „${title}“.`,
  } satisfies Record<MarketplaceKind, string>;
  const en = {
    document: `Document template “${title}”.`,
    database: `Database template “${title}”.`,
    workflow: `Workflow “${title}”.`,
    whiteboard: `Whiteboard template “${title}”.`,
    appearance: "Appearance for a workspace: accent colour, background and typefaces.",
    "link-rules": "Rules for automatic links.",
    theme: `Theme “${title}”: colours, typefaces and sizes of the interface.`,
    flowlet: `Flowlet “${title}”.`,
  } satisfies Record<MarketplaceKind, string>;
  return { de: de[kind], en: en[kind] };
};

export function PublishDialog({ config, source, onClose }: { config: MarketplaceClientConfig; source: PublishSource; onClose: () => void }) {
  return <PublishForm key={JSON.stringify([source.kind, source.workspaceId, source.id, config.origin])} config={config} source={source} onClose={onClose} />;
}

function PublishForm({ config, source, onClose }: { config: MarketplaceClientConfig; source: PublishSource; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [draft, setDraft] = useState<Draft | null>(null),
    [loadError, setLoadError] = useState(""),
    [titleDe, setTitleDe] = useState(""),
    [titleEn, setTitleEn] = useState(""),
    [summaryDe, setSummaryDe] = useState(""),
    [summaryEn, setSummaryEn] = useState(""),
    [category, setCategory] = useState("other"),
    [tags, setTags] = useState(""),
    [language, setLanguage] = useState<string>(locale === "de" ? "de" : locale === "fr" || locale === "zh" ? locale : "en"),
    [pictures, setPictures] = useState<Picture[]>([]),
    [pictureError, setPictureError] = useState(""),
    [license, setLicense] = useState<License>("CC-BY-4.0"),
    [rights, setRights] = useState(false),
    [sending, setSending] = useState<Sending>({ step: "idle" });
  const stop = useRef<() => void>(() => {});
  const downloadController = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  // Blob URLs of the pictures: a removed one is revoked in removePicture, the
  // rest when the form goes (its ref also stops the package and the download) – never those still shown (#760).
  const pictureUrls = useRef(new Set<string>());
  const endWithForm = useCallback(
    () => () => {
      stop.current();
      downloadController.current?.abort();
      for (const url of pictureUrls.current) URL.revokeObjectURL(url);
    },
    [],
  );
  function removePicture(picture: Picture) {
    URL.revokeObjectURL(picture.url);
    pictureUrls.current.delete(picture.url);
    setPictures(pictures.filter((x) => x !== picture));
  }
  const showDraft = (d: Draft) => {
    setDraft(d);
    const name = d.title || source.title || (d.kind === "appearance" ? t("Erscheinungsbild", "Appearance") : d.kind === "link-rules" ? t("Automatische Links", "Automatic links") : "");
    // The page's title goes into the field of the interface language
    // (English for every language but German); the other one stays to fill in.
    const prefill = publishTitles(locale, name);
    setTitleDe(prefill.de);
    setTitleEn(prefill.en);
    const s = defaultSummary(d.kind, name);
    setSummaryDe(s.de.slice(0, PACKAGE_LIMITS.summary));
    setSummaryEn(s.en.slice(0, PACKAGE_LIMITS.summary));
    setCategory(templateCategoryIds.some((category) => category === d.category) ? d.category : "other");
  };
  const showDraftError = (cause: unknown) => setLoadError(editorFailure(cause, t("Das hat nicht geklappt.", "That didn't work.")));
  const loadDraft = useCallback(async (): Promise<Draft> => {
    const query = new URLSearchParams({ kind: source.kind, workspace: source.workspaceId, ...(!!source.id && { id: source.id }) });
    const r = await fetch(`/api/marketplace/draft?${query}`);
    await checkEditorResponse(r);
    return await r.json();
  }, [source.kind, source.workspaceId, source.id]);
  useAbortableTask(loadDraft, { onSuccess: showDraft, onError: showDraftError });
  // A theme: four pictures drawn from its tokens – the components, home, a
  // document and a database, light and dark side by side. Without them the
  // dialog works as before: pictures can still be added by hand.
  const theme = source.kind === "theme" ? source.theme : undefined;
  const drawPictures = useCallback(async () => (theme ? (await import("@/modules/appearance/theme-preview-images")).renderThemePreviews(theme, previewLabels(t)) : []), [theme, t]);
  const showDrawn = (files: File[]) => {
    if (!files.length || pictures.length) return;
    const drawn = files.map((file) => ({ file, url: URL.createObjectURL(file) }));
    for (const picture of drawn) pictureUrls.current.add(picture.url);
    setPictures(drawn);
  };
  useAbortableTask(drawPictures, { onSuccess: showDrawn, onError: () => {} });

  function addPictures(files: FileList | null) {
    setPictureError("");
    const next = [...pictures];
    for (const file of Array.from(files || [])) {
      if (next.length >= PACKAGE_LIMITS.previews) {
        setPictureError(t("Höchstens 4 Bilder.", "At most 4 pictures."));
        break;
      }
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        setPictureError(t("Nur PNG-, JPEG- oder WebP-Bilder.", "Only PNG, JPEG or WebP pictures."));
        continue;
      }
      if (file.size > PACKAGE_LIMITS.previewBytes) {
        setPictureError(t("Jedes Bild darf höchstens 1 MB groß sein.", "Each picture may be 1 MB at most."));
        continue;
      }
      const url = URL.createObjectURL(file);
      pictureUrls.current.add(url);
      next.push({ file, url });
    }
    setPictures(next);
  }

  const fields = { titleDe, titleEn, summaryDe, summaryEn, category, tags, language };
  const meta = () => publishMeta(fields);
  const title = packageTitle(language, { de: titleDe, en: titleEn });
  async function build() {
    const body = new FormData();
    body.set("kind", source.kind);
    body.set("workspaceId", source.workspaceId);
    if (source.id) body.set("id", source.id);
    body.set("meta", JSON.stringify(meta()));
    for (const p of pictures) body.append("preview", p.file);
    const response = await fetch("/api/marketplace/package", { method: "POST", body, headers: { "Idempotency-Key": crypto.randomUUID() } });
    await checkEditorResponse(response);
    return { name: packageFileName(title.trim()), bytes: await response.arrayBuffer() };
  }
  const valid = !!titleEn.trim() && !!(summaryDe.trim() || summaryEn.trim()) && !!draft;

  function beginPublish() {
    setDownloadError("");
    stop.current();
    const controller = new AbortController();
    stop.current = () => controller.abort();
    setSending({ step: "building" });
    return controller.signal;
  }
  function download() {
    downloadController.current?.abort();
    const controller = new AbortController();
    downloadController.current = controller;
    const { signal } = controller;
    setDownloading(true);
    setDownloadError("");
    if (sending.step === "error") setSending({ step: "idle" });
    build()
      .then(({ name, bytes }) => saveFile(name, bytes, signal))
      .catch((error) => {
        if (!signal.aborted) setDownloadError(editorFailure(error));
      })
      .finally(() => {
        if (!signal.aborted) setDownloading(false);
      });
  }
  // Opened in the click (popup blockers), with its opener: the submit page
  // says "ready" to us and gets the package – only from and to the
  // configured origin and only that window. The desktop app opens it in a
  // window of its own when armed right before (modules/ui/native-app.ts).
  // `opened`: the connect window of a marketplace that turned out to be too
  // old for direct submissions goes on to the submit page.
  function openMarketplace(opened?: Window) {
    const signal = beginPublish();
    const way = marketplacePublishWay();
    let win: Window | null = opened ?? null;
    if (opened) opened.location.href = submitAddress(config.origin, location.origin);
    else if (way === "handover") {
      armDesktopMarketplace(config.origin);
      try {
        win = window.open(submitAddress(config.origin, location.origin), "_blank");
      } catch {
        win = null;
      }
    }
    const pkg = build();
    const failed = (cause: unknown) => {
      if (!signal.aborted) setSending({ step: "error", message: editorFailure(cause) });
    };
    let ready = false;
    function handToFile(reason: FileReason) {
      pkg.then(async ({ name, bytes }) => {
        if (signal.aborted || ready) return;
        await saveFile(name, bytes, signal);
        if (signal.aborted || ready) return;
        if (reason === "desktop") window.open(uploadAddress(config.origin, location.origin), "_blank", "noopener");
        setSending({ step: "file", reason });
      }).catch((error) => {
        if (!ready) failed(error);
      });
    }
    if (way !== "handover") {
      handToFile(way === "app-file" ? "app" : "desktop");
      return;
    }
    if (!win) {
      handToFile("blocked");
      return;
    }
    const target = win;
    const onMessage = (event: MessageEvent) => {
      if (!trustedSource(event, config.origin, target) || !isSubmitReady(event.data)) return;
      ready = true;
      window.clearTimeout(timer);
      pkg.then(({ name, bytes }) => {
        if (signal.aborted) return;
        const copy = bytes.slice(0);
        target.postMessage(packageMessage(name, copy), config.origin, [copy]);
        setSending({ step: "sent" });
      }).catch(failed);
    };
    const timer = window.setTimeout(() => {
      if (!ready) handToFile("silent");
    }, READY_MS);
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", cleanup, { once: true });
    pkg.then(() => {
      if (!signal.aborted && !ready) setSending({ step: "waiting" });
    }).catch((error) => {
      cleanup();
      failed(error);
    });
  }

  // Without a window (the browser blocked it) or with that of a marketplace
  // too old to connect: on to its submit page.
  const [person] = useState(personId);
  const connection = useMarketplaceConnection(config.origin, person, (win) => {
    if (valid) openMarketplace(win ?? undefined);
    else win?.close();
    return valid;
  });
  // Straight to the marketplace with the connection's token. The connection
  // is asked first: when it ended, the person connects again and nothing
  // typed is lost.
  async function submitHere() {
    // Another tab may have disconnected meanwhile.
    const grant = person ? readGrant(person, config.origin) ?? connection.grant : null;
    if (!grant || !draft || !rights) return;
    const signal = beginPublish();
    const failed = (problem: Parameters<typeof problemText>[0], findings: Finding[] = []) => {
      if (problem === "disconnected") connection.drop();
      setSending({ step: "error", message: problemText(problem, t), findings: findings.filter((f) => f.level === "error") });
    };
    try {
      const ended = await grantProblem(grant);
      if (signal.aborted) return;
      if (ended) {
        failed(ended);
        return;
      }
      const pkg = await build();
      if (signal.aborted) return;
      if (pkg.bytes.byteLength > MAX_PACKAGE_BYTES) {
        failed("too_large");
        return;
      }
      setSending({ step: "submitting" });
      const result = await submitDirect(grant, pkg, submissionMeta(fields, { minVersion: draft.minVersion, license, rights }));
      if (signal.aborted) return;
      if (result.ok) setSending({ step: "submitted", url: result.url, findings: result.findings });
      else failed(result.problem, result.findings);
    } catch (error) {
      if (!signal.aborted) setSending({ step: "error", message: editorFailure(error) });
    }
  }

  function connectHere() {
    stop.current();
    setSending({ step: "idle" });
    connection.connect();
  }

  const busy = downloading || sending.step === "building" || sending.step === "submitting";
  const direct = connection.offered ? (connection.grant ? "connected" : "connect") : null;
  const host = new URL(config.origin).host;
  const note = (n: { code: string; count?: number }) =>
    n.code === "images-dropped"
      ? t(`${n.count} Elemente bleiben hier (hochgeladene Bilder und Datensatzkarten gibt es nur in diesem Arbeitsbereich).`, `${n.count} elements stay here (uploaded pictures and record cards only exist in this workspace).`)
      : n.code === "references-cleared"
        ? t(`${n.count} Verweise auf Seiten, Personen oder Zugänge dieses Arbeitsbereichs werden beim Import neu zugeordnet oder geleert. Namen von Personen und die Adresse dieser Instanz kommen nicht mit.`, `${n.count} references to pages, people or credentials of this workspace are matched again or cleared on import. Names of people and the address of this instance are not included.`)
        : n.code === "theme-fonts"
          ? t(`${n.count} hochgeladene Schriften bleiben hier; ihre Stellen nehmen wieder die Standardschrift.`, `${n.count} uploaded typefaces stay here; their places take the default typeface again.`)
        : n.code === "flowlet-source"
          ? t(`Alle ${n.count} Dateien des Flowlets werden öffentlich, samt Quelltext. Prüfe, dass keine Zugangsdaten darin stehen.`, `All ${n.count} files of the Flowlet become public, including their source. Check that they contain no credentials.`)
        : n.code === "fonts"
          ? t(`Enthält ${n.count} hochgeladene Schriften – veröffentliche nur Schriften, deren Lizenz das erlaubt.`, `Contains ${n.count} uploaded typefaces – only publish typefaces whose licence allows it.`)
          : n.code === "study-never"
            ? t("Lernstände und Wiederholungen kommen nie mit: Wer den Stapel übernimmt, beginnt mit neuen Karten.", "Learning progress and reviews are never included: whoever takes over the deck starts with new cards.")
            : n.code === "people-cleared"
              ? t(
                  `${n.count} Angaben zu Personen bleiben hier: Erwähnungen werden zu „@Person“, Aufgaben verlieren ihre Zuweisung (das Fälligkeitsdatum bleibt), Personen-Eigenschaften und E-Mail-Adressen von Mitgliedern kommen nicht mit.`,
                  `${n.count} details about people stay here: mentions become “@Person”, tasks lose who they are assigned to (the due date stays), person properties and members’ e-mail addresses are not included.`,
                )
              : t("Zugangsdaten, Läufe und Webhook-Adressen kommen nie mit.", "Credentials, runs and webhook addresses are never included.");
  return (
    <Modal open onClose={onClose} title={t("Im Marketplace veröffentlichen", "Publish to the marketplace")} subtitle={kindLabel(source.kind, t)} sheet>
      {loadError ? (
        <>
          <p className={ERROR} role="alert">
            {loadError}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Schließen", "Close")}
            </button>
          </div>
        </>
      ) : !draft ? (
        <p className="muted">{t("Wird vorbereitet …", "Preparing …")}</p>
      ) : sending.step === "submitted" ? (
        <Submitted url={sending.url} title={title.trim()} findings={sending.findings} onClose={onClose} />
      ) : (
        <form
          ref={endWithForm}
          className="display-grid gap-3.5 min-w-0"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || busy) return;
            if (direct === "connected") return submitHere();
            if (!direct) openMarketplace();
          }}
        >
          <label className={FIELD}>
            {t("Titel (Deutsch, optional)", "Title (German, optional)")}
            <input className={INPUT} value={titleDe} onChange={(e) => setTitleDe(e.target.value)} maxLength={PACKAGE_LIMITS.title} lang="de" />
          </label>
          <label className={FIELD}>
            {t("Titel (Englisch)", "Title (English)")}
            <input className={INPUT} value={titleEn} onChange={(e) => setTitleEn(e.target.value)} maxLength={PACKAGE_LIMITS.title} lang="en" required aria-describedby="marketplace-title-en-hint" />
            <span id="marketplace-title-en-hint" className="muted text-sm font-normal">
              {t("Pflicht – der Marketplace zeigt ihn auf englischen Seiten, den deutschen auf deutschen.", "Required – the marketplace shows it on English pages, the German one on German pages.")}
            </span>
          </label>
          <label className={FIELD}>
            {t("Kurzbeschreibung (Deutsch)", "Summary (German)")}
            <textarea className={TEXTAREA} value={summaryDe} onChange={(e) => setSummaryDe(e.target.value)} maxLength={PACKAGE_LIMITS.summary} rows={2} />
          </label>
          <label className={FIELD}>
            {t("Kurzbeschreibung (Englisch)", "Summary (English)")}
            <textarea className={TEXTAREA} value={summaryEn} onChange={(e) => setSummaryEn(e.target.value)} maxLength={PACKAGE_LIMITS.summary} rows={2} />
          </label>
          <div className="display-grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <label className={FIELD}>
              {t("Kategorie", "Category")}
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {Object.entries(templateCategoryLabels(t)).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            <label className={FIELD}>
              {t("Sprache", "Language")}
              <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                {languages(t).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <label className={FIELD}>
            {t("Tags (mit Komma getrennt)", "Tags (separated by commas)")}
            <input className={INPUT} value={tags} onChange={(e) => setTags(e.target.value)} maxLength={400} placeholder={t("z. B. Team, Planung", "e.g. team, planning")} />
          </label>
          <fieldset className="m-0 p-0 [border:0] min-w-0 display-grid gap-2">
            <legend className="text-md text-secondary-text mb-1.5">{t("Vorschaubilder (bis zu 4)", "Preview pictures (up to 4)")}</legend>
            <div className="marketplace-thumbs flex flex-wrap gap-2 items-center">
              {pictures.map((p, i) => (
                <figure key={p.url} className="relative m-0 w-24 h-16 border border-border rounded-[0.5rem] overflow-hidden bg-surface">
                  <img className="w-full h-full object-cover block" src={p.url} alt={t(`Vorschaubild ${i + 1}`, `Preview picture ${i + 1}`)} />
                  <button type="button" className="icon-button absolute top-0.5 right-0.5 size-6 [background:var(--bg)] rounded-control" aria-label={t(`Vorschaubild ${i + 1} entfernen`, `Remove preview picture ${i + 1}`)} onClick={() => removePicture(p)}>
                    <X aria-hidden />
                  </button>
                </figure>
              ))}
              {pictures.length < PACKAGE_LIMITS.previews && (
                <label className="button compact marketplace-add-picture">
                  {t("Bild hinzufügen", "Add picture")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    hidden
                    onChange={(e) => {
                      addPictures(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              )}
            </div>
            <p className="muted">
              {source.kind === "document" || source.kind === "database"
                ? t("K-Note erstellt kein Bild der Vorlage – füge am besten selbst ein Bildschirmfoto hinzu (PNG, JPEG oder WebP, je höchstens 1 MB).", "K-Note doesn't create a picture of the template – best add a screenshot yourself (PNG, JPEG or WebP, 1 MB each at most).")
                : t("PNG, JPEG oder WebP, je höchstens 1 MB.", "PNG, JPEG or WebP, 1 MB each at most.")}
            </p>
            {pictureError && <p className={ERROR}>{pictureError}</p>}
          </fieldset>
          {draft.notes.length > 0 && (
            <ul className={NOTES}>
              {draft.notes.map((n) => (
                <li key={n.code}>{note(n)}</li>
              ))}
            </ul>
          )}
          {direct === "connect" && <ConnectIntro host={host} />}
          {connection.offered && connection.grant && (
            <SubmitTerms origin={config.origin} grant={connection.grant} license={license} onLicense={setLicense} rights={rights} onRights={setRights} onDisconnect={connection.disconnect} busy={busy} />
          )}
          {!direct && (
            <p className="muted m-0">
              {t(
                `Auf ${host} meldest du dich an, wählst die Lizenz (Standard: CC BY 4.0) und bestätigst, dass du die Rechte am Inhalt hast. Erst nach der Prüfung ist die Vorlage öffentlich.`,
                `On ${host} you sign in, choose the licence (default: CC BY 4.0) and confirm that you hold the rights to the content. The template becomes public only after the review.`,
              )}
            </p>
          )}
          <ConnectionNote state={connection.state} />
          {sending.step === "submitting" && <p className={STATUS} role="status">{t("Wird an den Marketplace gesendet …", "Sending to the marketplace …")}</p>}
          {sending.step === "waiting" && <p className={STATUS} role="status">{t("Warte auf den Marketplace …", "Waiting for the marketplace …")}</p>}
          {sending.step === "sent" && <p className={STATUS_OK} role="status">{t("An den Marketplace übergeben – dort geht es weiter.", "Handed over to the marketplace – continue there.")}</p>}
          {sending.step === "file" && (
            <p className={STATUS_OK} role="status">
              {sending.reason === "desktop"
                ? t("Die Desktop-App öffnet den Marketplace im Browser. Die Datei wurde gespeichert – lade sie dort unter „Datei hochladen“ hoch.", 'The desktop app opens the marketplace in the browser. The file has been saved – upload it there under "Upload a .flowplan-template file".')
                : sending.reason === "app"
                  ? t("Die App öffnet den Marketplace im Browser. Sichere die Datei und lade sie dort unter „Datei hochladen“ hoch.", 'The app opens the marketplace in the browser. Save the file and upload it there under "Upload a .flowplan-template file".')
                  : sending.reason === "blocked"
                    ? t("Dein Browser hat das neue Fenster blockiert. Die Datei wurde gespeichert – öffne den Marketplace und lade sie dort unter „Datei hochladen“ hoch.", 'Your browser blocked the new window. The file has been saved – open the marketplace and upload it there under "Upload a .flowplan-template file".')
                    : t("Der Marketplace hat sich nicht gemeldet. Die Datei wurde gespeichert – lade sie dort unter „Datei hochladen“ hoch.", 'The marketplace didn\'t answer. The file has been saved – upload it there under "Upload a .flowplan-template file".')}{" "}
              <a href={uploadAddress(config.origin, location.origin)} target="_blank" rel="noopener noreferrer">
                {t("Marketplace öffnen", "Open the marketplace")}
              </a>
            </p>
          )}
          {downloadError && <p className={ERROR} role="alert">{downloadError}</p>}
          {sending.step === "error" && (
            <div className={ERROR} role="alert">
              {sending.message}
              {!!sending.findings?.length && <FindingList findings={sending.findings} />}
            </div>
          )}
          <div className="modal-actions flex-wrap max-sm:[&>.button]:flex-[1_1_100%] max-sm:[&>.button]:justify-center">
            <button type="button" className="button" disabled={!valid || busy} onClick={download}>
              <DownloadSimple aria-hidden /> {t("Als Datei herunterladen", "Download as a file")}
            </button>
            <button type={direct ? "button" : "submit"} className={direct ? "button" : "button primary"} disabled={!valid || busy} onClick={direct ? () => openMarketplace() : undefined}>
              <Storefront aria-hidden /> {busy && !direct ? t("Wird erstellt …", "Building …") : t("Im Marketplace öffnen", "Open in the marketplace")}
            </button>
            {direct === "connect" && (
              <button type="button" className="button primary" disabled={busy} onClick={connectHere}>
                <PlugsConnected aria-hidden /> {t("Verbinden …", "Connect …")}
              </button>
            )}
            {direct === "connected" && (
              <button type="submit" className="button primary" disabled={!valid || busy}>
                <PaperPlaneTilt aria-hidden /> {sending.step === "building" ? t("Wird erstellt …", "Building …") : sending.step === "submitting" ? t("Wird gesendet …", "Sending …") : t("Zur Prüfung einreichen", "Submit for review")}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}

/* ---------- Importing ---------- */

// Kept across the sign-in (and a reload) in this browser only.
const DB = "flowplan-marketplace";
const STORE = "pending";
const PENDING_KEY = "template";
const PENDING_MS = 24 * 60 * 60 * 1000;
type Pending = { bytes: ArrayBuffer; name: string; at: number; title?: string; kind?: string; author?: string };
function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        try {
          const tx = open.result.transaction(STORE, mode);
          const request = run(tx.objectStore(STORE));
          tx.oncomplete = () => {
            open.result.close();
            resolve(request ? request.result : undefined);
          };
          tx.onabort = tx.onerror = () => {
            open.result.close();
            resolve(undefined);
          };
        } catch {
          open.result.close();
          resolve(undefined);
        }
      };
    } catch {
      resolve(undefined);
    }
  });
}
const savePending = (p: Pending) => idb("readwrite", (s) => s.put(p, PENDING_KEY));
const clearPending = () => idb("readwrite", (s) => s.delete(PENDING_KEY));
async function loadPending() {
  const p = await idb<Pending>("readonly", (s) => s.get(PENDING_KEY));
  if (!p || !(p.bytes instanceof ArrayBuffer) || Date.now() - p.at > PENDING_MS) return null;
  return p;
}

// "Vorlage aus Datei importieren": hands a `.flowplan-template` file to the
// receiver of the open app.
const FILE_EVENT = "flowplan:marketplace-file";
export function openTemplateFile(file: File) {
  window.dispatchEvent(new CustomEvent(FILE_EVENT, { detail: file }));
}
export function TemplateFileButton({ config, className = "button compact" }: { config?: MarketplaceClientConfig | null; className?: string }) {
  const t = useT();
  if (!config) return null;
  return (
    <label className={className}>
      {t("Vorlage aus Datei importieren …", "Import template from file …")}
      <input
        type="file"
        accept=".flowplan-template,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) openTemplateFile(file);
        }}
      />
    </label>
  );
}

type Preview = {
  kind: MarketplaceKind;
  title: string;
  summary: { de: string; en: string };
  category: string;
  tags: string[];
  language: string;
  minVersion: string;
  license: string | null;
  author: string | null;
  url: string | null;
  previews: string[];
  size: number;
  flowlet?: FlowletPreview;
  creates: {
    name?: string;
    files?: number;
    fields?: number;
    views?: number;
    rows?: number;
    cards?: number;
    items?: number;
    dropped?: number;
    accent?: string | null;
    background?: string | null;
    fonts?: string[];
    rules?: { name: string; pattern: string; template: string }[];
    invalid?: number;
    workflow?: { nodes: { type: string; label: string; name: [string, string] | null }[]; hosts: string[]; ai: boolean; email: boolean; chat: boolean; webhook: boolean; references: number; gaps?: string[] };
  };
};

type ReceiverProps = {
  config: MarketplaceClientConfig | null | undefined;
  onSwitchWorkspace?: (id: string) => void | Promise<void>;
  onImported?: (result: { kind: string; pageId?: string }) => void | Promise<void>;
} & (
  | { boot?: undefined; FlowletImport?: undefined }
  // Signed in: the app's bootstrap (workspaces, spaces, pages of the open
  // workspace) and what the import dialog shows of a Flowlet
  // (modules/flowlets/ui/flowlet-import.tsx).
  | { boot: Bootstrap; FlowletImport: FlowletImportView }
);

export function MarketplaceReceiver({ config, boot, onSwitchWorkspace, onImported, FlowletImport }: ReceiverProps) {
  const t = useT();
  const [selected, setSelected] = useState<{ item: Pending; id: number } | null>(null),
    [received, setReceived] = useState<string | null>(null),
    [rejected, setRejected] = useState("");
  const pending = selected?.item;
  const selection = useRef(0);
  const signedIn = !!boot;
  const origin = config?.origin ?? null;
  const guest = !!boot?.workspace.guest;
  const person = boot?.user.id ?? null;
  // Guests never publish (the server refuses as well).
  const provided = boot && config && !guest ? config : null;
  useSubscription(() => provideMarketplace(provided, person), [provided, person]);

  // #marketplace-import: ready to the opener, the template from it.
  const latestReceiver = useEffectEvent(() => ({ config, signedIn, t }));
  useSubscription(() => {
    const { config, signedIn, t } = latestReceiver();
    if (!config || origin === null || !isImportHash(location.hash)) return () => {};
    const opener: Window | null = window.opener;
    if (!opener) return () => {};
    let done = false;
    let active = true;
    const onMessage = (event: MessageEvent) => {
      if (done || !trustedSource(event, origin, opener)) return;
      const message = parseTemplateMessage(event.data);
      if (!message) return;
      done = true;
      const current = ++selection.current;
      checksumMatches(message).then(async (matches) => {
        if (!active || current !== selection.current) return;
        if (!matches) {
          setRejected(t("Die empfangene Vorlage stimmt nicht mit ihrer Prüfsumme überein – nicht übernommen.", "The template received does not match its checksum – not taken over."));
          return;
        }
        const entry: Pending = { bytes: message.bytes, name: `${message.slug || "vorlage"}.flowplan-template`, at: Date.now(), title: message.title, kind: message.kind, author: message.author };
        const saved = await savePending(entry);
        if (!active || current !== selection.current) return;
        if (!signedIn && !saved) {
          setRejected(t("Das hat nicht geklappt.", "That didn't work."));
          return;
        }
        window.history.replaceState(null, "", `${location.pathname}${location.search}${signedIn ? "#home" : ""}`);
        setReceived(message.title || "");
        setSelected({ item: entry, id: current });
      }).catch((error) => {
        if (active && current === selection.current) setRejected(editorFailure(error));
      });
    };
    window.addEventListener("message", onMessage);
    // Said a few times: the marketplace may still be getting ready.
    let tries = 0;
    const say = () => {
      if (done) return;
      const before = tries;
      tries += 1;
      if (before > 5) return;
      try {
        opener.postMessage(instanceReady(config.version), origin);
      } catch (error) {
        if (tries > 5) setRejected(editorFailure(error));
      }
    };
    say();
    const timer = window.setInterval(say, 1500);
    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
      window.clearInterval(timer);
    };
  }, [origin]);

  // Signed in: a template that waited for it.
  const loadWaiting = useCallback(async (signal: AbortSignal) => {
    if (!config || !signedIn) return;
    const current = selection.current;
    try {
      const p = await loadPending();
      if (!signal.aborted && current === selection.current && p) setSelected((now) => now ?? { item: p, id: current });
    } catch (error) {
      if (!signal.aborted && current === selection.current) setRejected(editorFailure(error));
    }
  }, [config, signedIn]);
  useAbortableTask(loadWaiting, { onError: (error) => setRejected(editorFailure(error)) });

  // A file from "Vorlage aus Datei importieren".
  useSubscription(() => {
    if (!config) return () => {};
    let active = true;
    const onFile = (event: Event) => {
      const file = (event instanceof CustomEvent ? event.detail : undefined);
      if (!(file instanceof File)) return;
      if (file.size > MAX_PACKAGE_BYTES) {
        showToast({ text: t("Die Vorlage darf höchstens 25 MB groß sein.", "The template may be 25 MB at most."), tone: "error" });
        return;
      }
      const current = ++selection.current;
      file.arrayBuffer().then((bytes) => {
        if (active && current === selection.current) setSelected({ item: { bytes, name: file.name, at: Date.now() }, id: current });
      }).catch((error) => {
        if (active && current === selection.current) setRejected(editorFailure(error));
      });
    };
    window.addEventListener(FILE_EVENT, onFile);
    return () => {
      active = false;
      window.removeEventListener(FILE_EVENT, onFile);
    };
  }, [config, t]);

  if (!config) return null;
  if (!signedIn)
    return received !== null || rejected ? (
      <div className={rejected ? `${BANNER} border-marketplace-error` : BANNER} role="status">
        {rejected ||
          (received
            ? t(`Vorlage „${received}“ aus dem Marketplace empfangen. Melde dich an, um sie zu übernehmen.`, `Template “${received}” received from the marketplace. Sign in to take it over.`)
            : t("Vorlage aus dem Marketplace empfangen. Melde dich an, um sie zu übernehmen.", "Template received from the marketplace. Sign in to take it over."))}
      </div>
    ) : null;
  return (
    <>
      {rejected && (
        <div className={`${BANNER} border-marketplace-error`} role="alert">
          {rejected}
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} onClick={() => setRejected("")}>
            <X aria-hidden />
          </button>
        </div>
      )}
      {pending && boot && (
        <ImportDialog
          key={selected.id}
          pending={pending}
          boot={boot}
          onSwitchWorkspace={onSwitchWorkspace}
          FlowletImport={FlowletImport}
          onClose={async (imported) => {
            await clearPending();
            setSelected((current) => current === selected ? null : current);
            if (imported) {
              try {
                await onImported?.(imported);
              } catch (error) {
                showToast({ text: editorFailure(error), tone: "error" });
              }
            }
          }}
        />
      )}
    </>
  );
}

const MARKETPLACE_TARGET_PAGE_KINDS = new Set(["document", "database", "whiteboard", "workflow", "collection"]);

function ImportDialog({
  pending,
  boot,
  onSwitchWorkspace,
  onClose,
  FlowletImport,
}: {
  pending: Pending;
  boot: Bootstrap;
  onSwitchWorkspace?: (id: string) => void | Promise<void>;
  onClose: (imported?: { kind: string; pageId?: string }) => void | Promise<void>;
  FlowletImport: FlowletImportView;
}) {
  const t = useT();
  const locale = useLocale();
  const config = boot.instance?.marketplace;
  const instanceOrigin = useInstanceOrigin();
  const [preview, setPreview] = useState<Preview | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [spaceId, setSpaceId] = useState(""),
    [parentId, setParentId] = useState(""),
    [mine, setMine] = useState(false);
  const file = useCallback(() => new File([pending.bytes], pending.name || "vorlage.flowplan-template", { type: "application/zip" }), [pending]);
  const loadPreview = useCallback(async (): Promise<Preview> => {
    const body = new FormData();
    body.set("file", file());
    body.set("preview", "1");
    const r = await fetch("/api/marketplace/import", { method: "POST", body, headers: { "Idempotency-Key": crypto.randomUUID() } });
    await checkEditorResponse(r);
    return await r.json();
  }, [file]);
  useAbortableTask(loadPreview, { onSuccess: setPreview, onError: (e) => setError(editorFailure(e)) });

  const ws = boot.workspace;
  const kind = preview?.kind;
  // A Flowlet: whoever may create Flowlets there, and only where there is something to install.
  const flowlet = preview?.flowlet;
  const flowletHere = flowlet?.workspaces[ws.id];
  const installs = (id: string) => !!flowlet?.workspaces[id]?.may && ["new", "update"].includes(flowlet.workspaces[id].state);
  const ownerOnly = kind === "appearance" || kind === "link-rules" || (kind === "theme" && !mine);
  const workspaces = boot.workspaces.filter((w) => !w.guest && (flowlet ? installs(w.id) : ownerOnly ? w.role === "owner" : w.role === "owner" || w.role === "editor"));
  const allowedHere = workspaces.some((w) => w.id === ws.id);
  const spaces = boot.spaces.filter((s) => !s.deleted_at);
  const needsSpace = kind === "workflow";
  const spaceChoice = kind === "document" || kind === "database" || kind === "workflow";
  // A new workspace or kind of package: the space and parent are chosen anew
  // (also on the first render, as an effect would), while rendering.
  const targetKey = `${ws.id}:${needsSpace}`;
  const [targetSeen, setTargetSeen] = useState<string | null>(null);
  if (targetSeen !== targetKey) {
    setTargetSeen(targetKey);
    if (needsSpace && !spaces.some((s) => s.id === spaceId)) setSpaceId(spaces[0]?.id ?? "");
    if (!needsSpace && spaceId && !spaces.some((s) => s.id === spaceId)) setSpaceId("");
    setParentId("");
  }
  const parents = boot.pages.filter((p) => p.space_id === spaceId && !p.deleted_at && MARKETPLACE_TARGET_PAGE_KINDS.has(p.kind));

  function run(action: () => Promise<void> | void) {
    if (busy) return;
    setBusy(true);
    setError("");
    async function complete() {
      await action();
    }
    complete().catch((error) => setError(editorFailure(error))).finally(() => setBusy(false));
  }
  function discard() {
    run(() => onClose());
  }
  function importNow() {
    if (!preview) return;
    run(async () => {
      const body = new FormData();
      body.set("file", file());
      body.set("workspaceId", ws.id);
      if (spaceChoice && spaceId) body.set("spaceId", spaceId);
      if (kind === "workflow" && parentId) body.set("parentId", parentId);
      if (mine) body.set("private", "true");
      const response = await fetch("/api/marketplace/import", { method: "POST", body, headers: { "Idempotency-Key": crypto.randomUUID() } });
      await checkEditorResponse(response);
      const result: { kind: string; pageId?: string; unresolved?: number; added?: number; dropped?: number; updated?: boolean; active?: boolean } = await response.json();
      showToast({
        text:
          result.kind === "workflow"
            ? t("Workflow übernommen – pausiert, als Entwurf.", "Workflow taken over – paused, as a draft.")
            : result.kind === "link-rules"
              ? t(`${result.added ?? 0} Linkregeln hinzugefügt.`, `${result.added ?? 0} link rules added.`)
              : result.kind === "appearance"
                ? t("Erscheinungsbild übernommen.", "Appearance taken over.")
                : result.kind === "theme"
                  ? t("Theme installiert – wähle es unter Einstellungen → Darstellung → Themes.", "Theme installed – choose it under Settings → Appearance → Themes.")
                : result.kind === "flowlet"
                  ? result.updated && !result.active
                    ? t("Neue Version geladen. Aktiviere sie unter Einstellungen → Block-Erweiterungen.", "New version added. Activate it under Settings → Block extensions.")
                    : t("Flowlet installiert. Füge es mit /Flowlet in eine Seite ein.", "Flowlet installed. Insert it into a page with /Flowlet.")
                : t("Vorlage übernommen.", "Template taken over."),
        tone: "info",
      });
      await onClose({ kind: result.kind, pageId: result.pageId });
    });
  }

  const summary = preview ? (locale === "de" ? preview.summary.de || preview.summary.en : preview.summary.en || preview.summary.de) : "";
  const c = preview?.creates;
  const what = !preview || !c
    ? null
    : preview.kind === "document"
      ? c.files
        ? t(`Eine Dokumentvorlage „${c.name}“ mit ${c.files} Anhängen in der Vorlagengalerie.`, `A document template “${c.name}” with ${c.files} attachments in the template gallery.`)
        : t(`Eine Dokumentvorlage „${c.name}“ in der Vorlagengalerie.`, `A document template “${c.name}” in the template gallery.`)
      : preview.kind === "database" && c.cards !== undefined
        ? t(`Ein Lernkarten-Stapel „${c.name}“ mit ${c.cards} Karten aus ${c.rows} Einträgen – alle neu für dich, ohne Lernstände.`, `A flashcard deck “${c.name}” with ${c.cards} cards from ${c.rows} records – all new for you, without learning progress.`)
      : preview.kind === "database"
        ? t(`Eine Datenbankvorlage „${c.name}“ mit ${c.fields} Eigenschaften, ${c.views} Ansichten und ${c.rows} Beispieleinträgen.`, `A database template “${c.name}” with ${c.fields} properties, ${c.views} views and ${c.rows} sample records.`)
        : preview.kind === "whiteboard"
          ? t(`Eine Whiteboard-Vorlage „${c.name}“ mit ${c.items} Elementen (unter „Eigene Vorlagen“ jedes Whiteboards).`, `A whiteboard template “${c.name}” with ${c.items} elements (under “Own templates” of every whiteboard).`)
          : preview.kind === "workflow"
            ? t(`Eine neue Workflow-Seite „${c.name}“.`, `A new workflow page “${c.name}”.`)
            : preview.kind === "appearance"
              ? t("Das Erscheinungsbild des Arbeitsbereichs – es ersetzt das jetzige.", "The workspace's appearance – it replaces the current one.")
              : preview.kind === "theme"
                ? mine
                  ? t(`Ein Theme „${c.name}“ für dich – angewendet wird es erst, wenn du es wählst.`, `A theme “${c.name}” for you – it applies only once you choose it.`)
                  : t(`Ein Theme „${c.name}“ für den Arbeitsbereich – angewendet wird es erst, wenn es gewählt wird.`, `A theme “${c.name}” for the workspace – it applies only once it is chosen.`)
              : t(`${c.rules?.length ?? 0} Regeln für automatische Links, zu den vorhandenen hinzugefügt.`, `${c.rules?.length ?? 0} rules for automatic links, added to the existing ones.`);
  const wf = c?.workflow;
  // The node's kind in the reader's language (the server sends both).
  const nodeName = (n: { type: string; name: [string, string] | null }) => (n.name ? (locale === "de" ? n.name[0] : n.name[1]) : n.type);
  return (
    <Modal open onClose={discard} title={flowlet ? t("Flowlet installieren", "Install Flowlet") : t("Vorlage übernehmen", "Take over template")} subtitle={preview ? kindLabel(preview.kind, t) : undefined} sheet wide>
      {error && !preview ? (
        <>
          <p className={ERROR} role="alert">
            {error}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={discard}>
              {t("Verwerfen", "Discard")}
            </button>
          </div>
        </>
      ) : !preview ? (
        <p className="muted">{t("Vorlage wird geprüft …", "Checking the template …")}</p>
      ) : (
        <div className="display-grid gap-3.5 min-w-0">
          <header>
            <h3 className="m-0 mb-1 text-[1.125rem]">{preview.title}</h3>
            <p className={`muted ${HEADER_TEXT}`}>
              {[kindLabel(preview.kind, t), preview.author ? t(`von ${preview.author}`, `by ${preview.author}`) : null, preview.license ? t(`Lizenz ${preview.license}`, `Licence ${preview.license}`) : null].filter(Boolean).join(" · ")}
            </p>
            {summary && <p className={HEADER_TEXT}>{summary}</p>}
            {preview.url && (
              <p className={`muted ${HEADER_TEXT}`}>
                <a href={marketplacePageAddress(preview.url, config, instanceOrigin)} target="_blank" rel="noopener noreferrer">
                  {t("Im Marketplace ansehen", "View in the marketplace")}
                </a>
              </p>
            )}
          </header>
          {preview.previews.length > 0 && (
            <div className="flex gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-1">
              {preview.previews.map((src, i) => (
                <img key={i} className="h-35 max-w-full rounded-[0.5rem] border border-border object-cover flex-none" src={src} alt={t(`Vorschau ${i + 1}`, `Preview ${i + 1}`)} />
              ))}
            </div>
          )}
          <section>
            <h4 className={HEADING}>{t("Was entsteht", "What will be created")}</h4>
            {flowlet ? <FlowletImport name={c?.name ?? preview.title} flowlet={flowlet} workspaceId={ws.id} /> : <p className={CREATES_TEXT}>{what}</p>}
            {preview.kind === "whiteboard" && !!c?.dropped && <p className={`muted ${CREATES_TEXT}`}>{t(`${c.dropped} Elemente werden nicht übernommen (Bilder ohne https-Adresse, Datensatzkarten).`, `${c.dropped} elements are left out (pictures without an https address, record cards).`)}</p>}
            {preview.kind === "appearance" && (
              <p className={`${CREATES_TEXT} flex items-center gap-2 flex-wrap`}>
                {c?.accent && <span className="size-4.5 rounded-[50%] border border-border" style={{ background: c.accent }} aria-hidden />}
                {c?.accent ? t(`Akzentfarbe ${c.accent}`, `Accent colour ${c.accent}`) : t("K-Notes Akzentfarbe", "K-Note's accent colour")}
                {c?.fonts?.length ? ` · ${t(`Schriften: ${c.fonts.join(", ")}`, `Typefaces: ${c.fonts.join(", ")}`)}` : ""}
              </p>
            )}
            {preview.kind === "link-rules" && (
              <ul className="m-0 pl-4.5 display-grid gap-1 text-md wrap-anywhere">
                {c?.rules?.map((r, i) => (
                  <li key={i}>
                    {r.name && <strong>{r.name}: </strong>}
                    <code className={CODE}>{r.pattern}</code> → <code className={CODE}>{r.template}</code>
                  </li>
                ))}
              </ul>
            )}
            {wf && (
              <>
                <p className={`${CREATES_TEXT} font-medium`}>{t("Kommt pausiert an: als Entwurf, den du prüfst und selbst aktivierst.", "Arrives paused: as a draft that you check and activate yourself.")}</p>
                <ol className="m-0 mb-2.5 pl-5.5 display-grid gap-0.75 text-md-plus max-h-55 overflow-auto">
                  {wf.nodes.map((n, i) => (
                    <li key={i}>
                      <strong>{n.label}</strong> <span className="muted">{nodeName(n)}</span>
                    </li>
                  ))}
                </ol>
                <ul className={`${NOTES} empty:hidden`}>
                  {wf.hosts.length > 0 && <li>{t(`Spricht externe Dienste an: ${wf.hosts.join(", ")}`, `Talks to external services: ${wf.hosts.join(", ")}`)}</li>}
                  {wf.ai && <li>{t("Nutzt KI-Schritte (der KI-Anbieter dieser Instanz).", "Uses AI steps (this instance's AI provider).")}</li>}
                  {wf.email && <li>{t("Verschickt oder empfängt E-Mails.", "Sends or receives e-mail.")}</li>}
                  {wf.chat && <li>{t("Schreibt in Chat-Apps.", "Posts to chat apps.")}</li>}
                  {wf.webhook && <li>{t("Startet über einen Webhook.", "Starts from a webhook.")}</li>}
                  {!!wf.gaps?.length && <li>{t(`Nach dem Import im Editor festzulegen: ${wf.gaps.join(", ")}`, `To set in the editor after the import: ${wf.gaps.join(", ")}`)}</li>}
                  {wf.references > 0 && <li>{t(`${wf.references} Verweise werden mit Seiten dieses Arbeitsbereichs gleichen Namens verbunden, der Rest bleibt leer.`, `${wf.references} references are connected to pages of this workspace with the same name, the rest stays empty.`)}</li>}
                </ul>
              </>
            )}
          </section>
          <section className="display-grid gap-2.5">
            <h4 className={HEADING}>{t("Wohin", "Where to")}</h4>
            <label className={FIELD}>
              {t("Arbeitsbereich", "Workspace")}
              <Select value={ws.id} disabled={busy || !onSwitchWorkspace} onChange={(e) => run(async () => { await onSwitchWorkspace?.(e.target.value); })}>
                {/* Only where the import may go (as MovePageDialog, #767); the
                    open workspace stays listed so the select shows it, with
                    the note below. */}
                {boot.workspaces
                  .filter((w) => w.id === ws.id || workspaces.some((x) => x.id === w.id))
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </Select>
            </label>
            {!allowedHere && flowlet && !flowlet.problem && !flowletHere?.may && (
              <p className={ERROR}>{t("Hier dürfen das nur Eigentümer und Gruppen mit dem Recht „Flowlets erstellen“, beim Aktualisieren wer das Flowlet verwaltet.", "Only owners and groups with the permission “Create Flowlets” may do this here; for an update, whoever manages the Flowlet.")}</p>
            )}
            {!allowedHere && !flowlet && (
              <p className={ERROR}>
                {ownerOnly ? t("Das dürfen nur Eigentümer dieses Arbeitsbereichs.", "Only owners of this workspace may do this.") : t("Hier darfst du nichts erstellen.", "You may not create anything here.")}
              </p>
            )}
            {spaceChoice && (
              <label className={FIELD}>
                {t("Bereich", "Space")}
                <Select value={spaceId} onChange={(e) => setSpaceId(e.target.value)} disabled={busy}>
                  {!needsSpace && <option value="">{t("Ganzer Arbeitsbereich", "Whole workspace")}</option>}
                  {spaces.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {kind === "workflow" && spaceId && (
              <label className={FIELD}>
                {t("Unter der Seite", "Below the page")}
                <Select value={parentId} onChange={(e) => setParentId(e.target.value)} disabled={busy}>
                  <option value="">{t("Oberste Ebene", "Top level")}</option>
                  {parents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title || t("Ohne Titel", "Untitled")}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {(kind === "document" || kind === "database" || kind === "whiteboard" || kind === "theme") && (
              <label className="checkbox-label">
                <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
                {t("Nur für mich", "Only for me")}
              </label>
            )}
          </section>
          {error && (
            <p className={ERROR} role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="button" disabled={busy} onClick={discard}>
              {t("Verwerfen", "Discard")}
            </button>
            <button type="button" className="button primary" disabled={busy || !allowedHere || (needsSpace && !spaceId)} onClick={importNow}>
              {busy
                ? t("Wird übernommen …", "Taking over …")
                : !flowlet
                  ? t("Übernehmen", "Take over")
                  : flowletHere?.state === "update"
                    ? t("Neue Version holen", "Get the new version")
                    : t("Installieren", "Install")}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
