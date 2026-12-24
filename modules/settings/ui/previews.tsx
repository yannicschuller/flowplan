"use client";
// Graphical parts of the settings (#532): a live preview of a page in
// Darstellung & Sprache, the rings of Speicher & KI (also on the start
// page), an example notification per channel, the instance's features as
// switching tiles and the instance's storage as a stacked bar. No style
// attributes (CSP): sizes come from SVG attributes and <progress>, colours
// from the chart tokens; every picture has its words next to it or as its
// label.
import { useState } from "react";
import {
  Bell,
  ChatCircleDots,
  CheckSquare,
  DeviceMobile,
  EnvelopeSimple,
  type Icon,
} from "@phosphor-icons/react";
import { usePageIconPref } from "@/modules/documents/page-icon-pref-client";
import { useFullWidthPages } from "@/modules/document-model/page-width-pref-client";
import { useStrikeDoneTasks } from "@/modules/documents/done-strike-pref-client";
import { personalFontOf } from "@/modules/appearance/personal-font";
import { bundledFont, SYSTEM_FONT } from "@/modules/appearance/theme-fonts";
import { aiSummary, storageSummary } from "@/modules/admin/limits-summary";
import { useModuleShown } from "@/modules/feature-modules/feature-modules-client";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { QuotaStatus } from "@/modules/shared/quota-shared";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { cn } from "@/modules/ui/cn";
import { useUserSettings } from "./user-context";

// The previews' parts (Tailwind; the old CSS is app/settings-screen.css,
// which keeps the ring's colours and the stacked bar's, read by
// tests/chart-accent.test.ts and the focus spec's probe, and native progress bars). PREVIEW: the card around a
// preview. PILL: the small state of a preview ("Live", "an"/"aus").
const PREVIEW = "mb-5.5 rounded-[0.875rem] border border-border bg-surface px-4 pt-3.5 pb-4";
const PREVIEW_HEAD = "mb-3 flex items-center gap-2.5 text-base [&>:last-child]:ml-auto";
const PILL = "rounded-control px-2 py-px text-xs-plus font-semibold";

// A ring of a share (0–1); null: no limit (a full, quiet ring).
export function Ring({ share, center, label, size = 92, tone = 1 }: { share: number | null; center: string; label: string; size?: number; tone?: 1 | 2 | 3 }) {
  const r = size / 2 - 8;
  const c = 2 * Math.PI * r;
  const value = share === null ? 0 : Math.max(0.015, Math.min(1, share));
  const level = share !== null && share >= 0.95 ? " full" : share !== null && share >= 0.8 ? " high" : "";
  return (
    <svg className={`sv-ring tone-${tone}${level}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${center}`}>
      <circle cx={size / 2} cy={size / 2} r={r} className={`sv-ring-track${share === null ? " unlimited" : ""}`} strokeWidth={10} fill="none" strokeDasharray={share === null ? "3 5" : undefined} />
      {share !== null && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="sv-ring-value"
          strokeWidth={10}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${value * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="sv-ring-text fill-foreground text-fixed-base font-demibold">
        {center}
      </text>
    </svg>
  );
}

// The text in a ring: the share in percent, "∞" without a limit, "–" off.
export const ringText = (share: number | null, off = false) => (share === null ? (off ? "–" : "∞") : `${Math.round(share * 100)} %`);

// ------------------------------------------------ Darstellung & Sprache

// A page as it looks with the person's settings: the theme and accent of
// the app around it (it is drawn with the same tokens), the page icon's
// place, the page width and struck-through tasks. `small`: the start page's
// thumbnail (no texts to read, only the shapes; its sizes stay as they are
// on phones, #639).
export function PagePreview({ small }: { small?: boolean }) {
  const t = useT();
  const pageIcon = usePageIconPref();
  const fullWidth = useFullWidthPages();
  const strike = useStrikeDoneTasks();
  const inline = pageIcon === "inline";
  // The window's three dots, a task's line and a done task (struck through when the person wants).
  const dot = cn("rounded-[50%] bg-border", small ? "size-0.75" : "size-2");
  const item = cn("flex items-center", small ? "gap-0.5" : "gap-1.75");
  const done = strike && "text-muted-foreground line-through";
  return (
    <div
      className={cn(
        "sv-preview-window overflow-hidden border border-border bg-background",
        small ? "small pointer-events-none rounded-[0.375rem] shadow-off" : "rounded-md shadow-raised",
      )}
      data-icon={pageIcon}
      data-full={fullWidth ? "true" : "false"}
      data-strike={strike ? "true" : "false"}
      aria-hidden
    >
      <div className={cn("flex border-b border-b-border bg-sidebar", small ? "gap-0.5 px-1 py-0.75" : "gap-1.25 px-2.5 py-1.75")}>
        <i className={dot} />
        <i className={dot} />
        <i className={dot} />
      </div>
      <div
        className={cn(
          "mx-auto font-ui [transition:max-width_0.25s_ease]",
          fullWidth ? "max-w-[calc(100%-2.5rem)]" : "max-w-[62%] main-narrow:max-w-[78%]",
          small ? "pt-1 pb-1.25 text-[0.1875rem]" : "pt-4 pb-4.5",
        )}
      >
        <div
          className={cn(
            "flex font-demibold",
            inline ? "flex-row items-center" : "flex-col",
            small ? "mb-0.5 gap-px text-[0.3125rem]" : cn("mb-2 text-[1.25rem]", inline ? "gap-2" : "gap-1"),
          )}
        >
          <span className={cn(small ? "text-[0.375rem]" : inline ? "text-[1.25rem]" : "text-[2rem]", "leading-none")}>🚀</span>
          <span>{t("Projekt Apollo", "Project Apollo")}</span>
        </div>
        <p className={cn("mx-0 mt-0 text-secondary-text", small ? "mb-0.5 text-[0.1875rem]" : "mb-2 text-md")}>
          {t("Ziele für das Quartal und was als Nächstes ansteht. ", "Goals for the quarter and what comes next. ")}
          <span className="text-primary underline">{t("Kickoff-Notizen", "Kickoff notes")}</span>
        </p>
        <ul className={cn("m-0 display-grid list-none p-0", small ? "gap-px text-[0.1875rem]" : "gap-1 text-md")}>
          <li className={cn(item, done)}>
            <CheckSquare size={small ? 9 : 15} weight="fill" className="text-primary" /> {t("Zeitplan abstimmen", "Agree on the schedule")}
          </li>
          <li className={cn(item, done)}>
            <CheckSquare size={small ? 9 : 15} weight="fill" className="text-primary" /> {t("Team einladen", "Invite the team")}
          </li>
          <li className={item}>
            <span
              className={cn(
                "border-solid border-muted-foreground",
                small ? "m-0 size-1.5 rounded-[0.0625rem] border" : "m-px size-3.25 rounded-[0.1875rem] border-[0.09375rem]",
              )}
            />{" "}
            {t("Erste Version testen", "Test the first version")}
          </li>
        </ul>
      </div>
    </div>
  );
}

export function AppearancePreview() {
  const t = useT();
  const { boot, theme } = useUserSettings();
  const pageIcon = usePageIconPref();
  const fullWidth = useFullWidthPages();
  const strike = useStrikeDoneTasks();
  const font = personalFontOf(boot.uiFont);
  const fontName = !font ? t("Standard", "Default") : font === SYSTEM_FONT ? t("Systemschrift", "System font") : (bundledFont(font)?.name ?? font);
  const themeName = theme === "dark" ? t("Dunkel", "Dark") : theme === "light" ? t("Hell", "Light") : t("Automatisch", "Automatic");
  return (
    <section className={PREVIEW} aria-labelledby="appearance-preview-title">
      <div className={PREVIEW_HEAD}>
        <strong id="appearance-preview-title">{t("Vorschau", "Preview")}</strong>
        <span
          className={cn(
            PILL,
            "inline-flex items-center gap-1.25 bg-live-soft text-live-text before:size-1.5 before:rounded-[50%] before:bg-chart-3 before:content-['']",
          )}
        >
          {t("Live", "Live")}
        </span>
      </div>
      <PagePreview />
      {/* The preview in words (the picture itself is decorative). */}
      <ul className="mx-0 mt-3 mb-0 flex list-none flex-wrap gap-1.5 p-0 [&>li]:rounded-control [&>li]:border [&>li]:border-border [&>li]:bg-background [&>li]:px-2.25 [&>li]:py-0.5 [&>li]:text-sm [&>li]:text-secondary-text">
        <li>{themeName}</li>
        <li>{t(`Schrift: ${fontName}`, `Font: ${fontName}`)}</li>
        <li>{pageIcon === "inline" ? t("Symbol neben dem Titel", "Icon next to the title") : t("Symbol über dem Titel", "Icon above the title")}</li>
        <li>{fullWidth ? t("Volle Breite", "Full width") : t("Normale Breite", "Normal width")}</li>
        <li>{strike ? t("Erledigtes durchgestrichen", "Done struck through") : t("Erledigtes nicht durchgestrichen", "Done not struck through")}</li>
        <li>
          {boot.lookChoice === "own"
            ? t("Eigener Akzent", "Own accent")
            : boot.plainLook
              ? t("K-Notes Akzent", "K-Note's accent")
              : t("Akzent des Arbeitsbereichs", "Workspace accent")}
        </li>
      </ul>
    </section>
  );
}

// ------------------------------------------------------------ Speicher & KI

// A ring with its words (Speicher & KI). The rings share the card's width
// and stack when it is narrow; long translated labels wrap instead of
// running into the next ring (#576).
const USAGE_ITEM = "flex min-w-0 items-center gap-3 [&>.sv-ring]:shrink-0";
const USAGE_TEXT = "display-grid min-w-0 gap-0.5 text-md wrap-anywhere";

// Speicher & KI at a glance: the person's storage and AI quota as rings,
// live from the bootstrap and the quota (no history: no trend).
export function UsageOverview({ quota }: { quota: QuotaStatus | null }) {
  const t = useT();
  const { boot } = useUserSettings();
  const limits = boot.myLimits;
  const storage = limits ? storageSummary(limits, t, LOCALE_TAG) : null;
  const ai = aiSummary(boot.ai, quota, t, LOCALE_TAG);
  // The AI switched off in Funktionen (#1374): storage only.
  const aiShown = useModuleShown("ai");
  return (
    <SettingGroup id="usage-overview" title={t("Auf einen Blick", "At a glance")}>
      <div className="display-grid grid-cols-[repeat(auto-fit,minmax(13.75rem,1fr))] gap-3.5 px-4 pt-3.5 pb-4 main-narrow:grid-cols-[minmax(0,1fr)]">
        {storage && (
          <div className={USAGE_ITEM}>
            <Ring share={storage.share} center={ringText(storage.share)} label={t("Speicher", "Storage")} />
            <div className={USAGE_TEXT}>
              <strong>{t("Speicher", "Storage")}</strong>
              <span className="text-secondary-text">{storage.text}</span>
            </div>
          </div>
        )}
        {aiShown && (
        <div className={USAGE_ITEM}>
          <Ring share={ai.share} tone={2} center={ringText(ai.share, ai.state === "off")} label={t("KI-Kontingent", "AI quota")} />
          <div className={USAGE_TEXT}>
            <strong>{t("KI-Kontingent", "AI quota")}</strong>
            <span className="text-secondary-text">{ai.text || t("keine KI auf dieser Instanz", "no AI on this instance")}</span>
          </div>
        </div>
        )}
      </div>
    </SettingGroup>
  );
}

// ------------------------------------------------------- Benachrichtigungen

type Channel = "inbox" | "push" | "email" | "messenger";

// An example notification (push, inbox, chat app): the card, its app or
// person, its words and its time.
const NOTE = "flex w-[min(26.25rem,100%)] items-start gap-2.5 rounded-[0.875rem] px-3 py-2.5 text-md";
const NOTE_APP = "display-grid size-7.5 shrink-0 place-items-center rounded-[0.5rem] font-bold text-primary-foreground";
const NOTE_TEXT = "display-grid min-w-0 flex-1 gap-0.5";
const NOTE_SMALL = "text-xs-plus text-muted-foreground";

export function NotificationPreview() {
  const t = useT();
  const { boot } = useUserSettings();
  const [channel, setChannel] = useState<Channel>("push");
  const on = boot.notificationPrefs?.mention?.[channel] ?? true;
  const channels: { id: Channel; label: string; Icon: Icon }[] = [
    { id: "inbox", label: t("In der App", "In the app"), Icon: Bell },
    { id: "push", label: t("Push", "Push"), Icon: DeviceMobile },
    { id: "email", label: t("E-Mail", "E-mail"), Icon: EnvelopeSimple },
    { id: "messenger", label: t("Chat-App", "Chat app"), Icon: ChatCircleDots },
  ];
  const who = "Anna";
  const page = t("Q3-Planung", "Q3 planning");
  const text = t(`${who} hat dich in „${page}“ erwähnt: „Kannst du bis Freitag drüberschauen?“`, `${who} mentioned you in “${page}”: “Could you take a look by Friday?”`);
  return (
    <section className={PREVIEW} aria-label={t("Vorschau einer Benachrichtigung", "Preview of a notification")}>
      <div className={PREVIEW_HEAD}>
        <strong>
          {t("So sieht eine Erwähnung aus", "What a mention looks like")} <span className="text-xs-plus italic">{t("Beispiel", "Example")}</span>
        </strong>
        <span className={cn(PILL, on ? "bg-live-soft text-live-on-text" : "bg-hover text-muted-foreground")}>{on ? t("an", "on||switch") : t("aus", "off")}</span>
      </div>
      <div
        className="mx-0 mt-0 mb-3 inline-flex max-w-full flex-wrap gap-0.5 rounded-control text-sm border border-border bg-surface p-0.75 [justify-self:start] main-narrow:flex main-narrow:justify-self-stretch"
        role="tablist"
        aria-label={t("Kanal", "Channel")}
      >
        {channels.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={channel === c.id}
            className="inline-flex min-h-7.5 cursor-pointer items-center gap-1.5 rounded-control px-2.5 py-1 font-scope text-secondary-text [background:none] [border:0] hover-any:not-aria-selected:text-foreground aria-selected:text-primary aria-selected:shadow-scope-on aria-selected:[background:var(--bg)] main-narrow:grow main-narrow:shrink-0 main-narrow:justify-center"
            onClick={() => setChannel(c.id)}
          >
            <c.Icon size={14} aria-hidden /> {c.label}
          </button>
        ))}
      </div>
      <div
        className={cn(
          "relative display-grid min-h-33 place-items-center rounded-md border border-border p-4",
          channel === "push" ? "bg-notify-push" : "bg-background",
          !on && "text-muted-foreground [&>:first-child]:opacity-35 [&>:first-child]:[filter:grayscale(1)]",
        )}
        aria-hidden
      >
        {channel === "push" && (
          <div className="w-[min(22.5rem,100%)]">
            <div className={cn(NOTE, "bg-notify-glass shadow-raised")}>
              <span className={cn(NOTE_APP, "bg-primary")}>F</span>
              <div className={NOTE_TEXT}>
                <strong>K-Note</strong>
                <span>{text}</span>
              </div>
              <small className={NOTE_SMALL}>{t("jetzt", "now")}</small>
            </div>
          </div>
        )}
        {channel === "inbox" && (
          <div className={cn(NOTE, "border border-border bg-notify-glass shadow-off")}>
            <span className={cn(NOTE_APP, "rounded-[50%] bg-chart-5")}>A</span>
            <div className={NOTE_TEXT}>
              <span>{text}</span>
              <small className={NOTE_SMALL}>{t("vor 1 Min. · Posteingang", "1 min ago · Inbox")}</small>
            </div>
            <i className="mt-1.5 size-2 rounded-[50%] bg-primary" />
          </div>
        )}
        {channel === "email" && (
          <div className="w-[min(27.5rem,100%)] overflow-hidden rounded-md border border-border bg-background text-md">
            <div className="display-grid gap-0.5 border-b border-b-border bg-surface px-3 py-2.5">
              <strong>{t(`${who} hat dich erwähnt`, `${who} mentioned you`)}</strong>
              <small className="text-muted-foreground">K-Note · {t("an dich", "to you")}</small>
            </div>
            <p className="mx-3 my-2.5">{text}</p>
            <span className="mx-3 mt-0 mb-3 inline-block rounded-control bg-primary px-3 py-1.25 text-sm-plus font-semibold text-primary-foreground">{t("Seite öffnen", "Open page")}</span>
          </div>
        )}
        {channel === "messenger" && (
          <div className={cn(NOTE, "border border-l-3 border-border border-l-chart-3 bg-notify-glass shadow-off")}>
            <span className={cn(NOTE_APP, "bg-primary")}>F</span>
            <div className={NOTE_TEXT}>
              <strong>K-Note Bot</strong>
              <span>{text}</span>
            </div>
          </div>
        )}
        {!on && <p className="absolute inset-x-3 top-auto bottom-2 m-0 text-center text-sm-plus text-secondary-text">{t("Auf diesem Kanal bekommst du keine Erwähnungen.", "You get no mentions on this channel.")}</p>}
      </div>
      <p className="mx-0 mt-2.5 mb-0 text-sm text-muted-foreground">{t("Beispiel – Name, Seite und Text sind ausgedacht; an/aus folgt deiner Einstellung „Erwähnungen“.", "Example – name, page and text are made up; on/off follows your “Mentions” setting.")}</p>
    </section>
  );
}

// ------------------------------------- Instanz → Speicher & Sicherung

export const sizeText = (bytes: number) => {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} GB` : `${mb.toLocaleString(LOCALE_TAG, { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB`;
};

// What the instance stores: database and files as one stacked bar, and the
// accounts with the most files as bars (live, /api/admin). Also the start
// page's storage tile (StorageStack alone).
export function StorageStack({ databaseBytes, uploadBytes }: { databaseBytes: number; uploadBytes: number }) {
  const t = useT();
  const total = databaseBytes + uploadBytes || 1;
  const db = (databaseBytes / total) * 100;
  return (
    <div className="sv-stack px-4 pt-3.5 pb-1.5">
      <svg className="block h-3.5 w-full overflow-hidden rounded-full" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label={t(`Datenbank ${sizeText(databaseBytes)}, Dateien ${sizeText(uploadBytes)}`, `Database ${sizeText(databaseBytes)}, files ${sizeText(uploadBytes)}`)}>
        <rect x={0} y={0} width={db} height={10} className="sv-stack-a fill-chart-1" />
        <rect x={db} y={0} width={100 - db} height={10} className="sv-stack-b fill-chart-3" />
      </svg>
      <ul className="sv-legend mx-0 mt-2 mb-0 flex list-none flex-wrap gap-4 p-0 text-md text-secondary-text [&_strong]:text-foreground [&>li]:flex [&>li]:items-center [&>li]:gap-1.5">
        <li>
          <i className="size-2.5 rounded-[0.1875rem] bg-chart-1" /> {t("Datenbank", "Database")} <strong>{sizeText(databaseBytes)}</strong>
        </li>
        <li>
          <i className="size-2.5 rounded-[0.1875rem] bg-chart-3" /> {t("Dateien", "Files")} <strong>{sizeText(uploadBytes)}</strong>
        </li>
      </ul>
    </div>
  );
}

export function InstanceStorageChart({ databaseBytes, uploadBytes, accounts }: { databaseBytes: number; uploadBytes: number; accounts: { name: string; bytes: number }[] }) {
  const t = useT();
  // Only accounts that store something; names may repeat (keys by place).
  const top = accounts.filter((a) => a.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  const max = Math.max(1, ...top.map((a) => a.bytes));
  return (
    <SettingGroup id="storage-chart" title={t("Auf einen Blick", "At a glance")} description={t(`Zusammen ${sizeText(databaseBytes + uploadBytes)} – live aus der Instanz.`, `${sizeText(databaseBytes + uploadBytes)} in total – live from the instance.`)}>
      <StorageStack databaseBytes={databaseBytes} uploadBytes={uploadBytes} />
      {top.length > 0 && (
        <div className="display-grid grid-cols-[fit-content(45%)_minmax(3rem,1fr)_auto] gap-x-2.5 gap-y-1.5 px-4 pt-2.5 pb-4 text-md">
          <strong className="col-span-full">{t("Die meisten Dateien", "Most files")}</strong>
          {top.map((a, i) => (
            <div key={i} className="sv-hbar col-span-full display-grid grid-cols-subgrid items-center">
              <span className="truncate">{a.name}</span>
              <progress max={1000} value={Math.round((a.bytes / max) * 1000)} aria-label={`${a.name}: ${sizeText(a.bytes)}`} />
              <strong className="text-right font-[550]">{sizeText(a.bytes)}</strong>
            </div>
          ))}
        </div>
      )}
    </SettingGroup>
  );
}
