"use client";
// "Neu in Flowplan" (#223): the curated release notes bundled with the server
// (release-notes/, modules/admin/release-notes.ts) – never a request to the internet.
// - After an update the bootstrap carries the versions since the person last
//   saw some (boot.updateNotes.pending, modules/admin/user-update-notes.ts): the dialog
//   opens once on the next app load, newest version first and unfolded, the
//   older ones folded; closing it in any way marks the running version as
//   seen. What it lists follows "Neuigkeiten nach Updates" (all, only
//   breaking changes, never).
// - "Was ist neu" in the account menu, the command palette and the settings
//   opens the same view with the latest versions whatever the setting
//   (releaseNotes.list).
// A bottom sheet on phones (also in the mobile apps' web view); published
// pages never show it (only the workspace app renders it).
import { useEffectEvent, useRef, useState, type ComponentType } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { ArrowSquareOut, Sparkle, ShieldCheck, TrendUp, Warning, Wrench, type IconProps } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { useWhatsNewRequests } from "@/modules/instance/update-notes-client";
import { noteText, RELEASE_NOTE_SECTIONS, type ReleaseNotes, type ReleaseNoteSection, type UpdateNotesBoot } from "@/modules/shared/update-notes-pref";

// Release notes cite upstream's issue numbers, so the links go there.
const ISSUES = "https://github.com/yannicschuller/flowplan/issues/";
const CHANGELOG = "https://github.com/anhdd-kuro/knote/blob/main/CHANGELOG.md";

const ICONS = {
  breaking: Warning,
  security: ShieldCheck,
  features: Sparkle,
  improvements: TrendUp,
  fixes: Wrench,
} satisfies Record<ReleaseNoteSection, ComponentType<IconProps>>;

// The dialog's parts (Tailwind, unit U4+): one foldable card per version,
// sections with an icon and a colour (whats-new-tints), breaking changes set
// apart. On a phone (the bottom sheet, 600px and below) the dialog spans the
// screen, the link takes its own line and the buttons share the width.
const VERSION = "min-w-0 border border-border rounded-md bg-surface";
// The fold arrow, turned when open (in right-to-left text it points the other way).
const SUMMARY =
  "flex flex-wrap items-center gap-x-2.5 gap-y-1 min-h-11 px-3.5 py-2.5 cursor-pointer rounded-md list-none list-outside [&::-webkit-details-marker]:hidden [&:hover]:bg-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-1 before:content-[''] before:w-[0.4375rem] before:h-[0.4375rem] before:me-0.5 before:border-r-[0.09375rem] before:border-b-[0.09375rem] before:border-r-muted-foreground before:border-b-muted-foreground before:[transform:rotate(-45deg)] before:[transition:transform_var(--motion-base)_var(--ease-out)] [[open]>&:not(:dir(rtl))]:before:[transform:rotate(45deg)] [&:dir(rtl)]:before:[transform:rotate(135deg)]";
const FLAG = "inline-flex items-center gap-1 ms-0 above-sheet:ms-auto py-px px-2.25 rounded-control bg-wn-breaking-bg text-wn-breaking text-sm font-semibold";
const SECTION = "pt-0.5 px-4 pb-2.5";
const BREAKING = "mt-0 mx-2.5 mb-2 pt-1 px-3 pb-2 rounded-[0.5rem] bg-wn-breaking-bg";
const HEADING = "flex items-center gap-1.75 mx-0 my-1.5 text-md font-semibold tracking-[0.01em]";
const HEADING_TONES = {
  breaking: "text-wn-breaking",
  security: "[&_svg]:text-wn-security",
  features: "[&_svg]:text-wn-features",
  improvements: "[&_svg]:text-wn-improvements",
  fixes: "[&_svg]:text-wn-fixes",
} satisfies Record<ReleaseNoteSection, string>;
const ITEMS = "m-0 ps-5.5 display-grid grid-cols-[minmax(0,1fr)] wrap-anywhere gap-1.25 leading-[1.45]";
const ISSUE = "ms-1.5 text-muted-foreground text-sm no-underline whitespace-nowrap [&:hover]:text-foreground [&:hover]:underline";
const CHANGELOG_LINK = "inline-flex items-center gap-1.25 me-auto text-secondary-text text-base admin-sheet:basis-full admin-sheet:min-h-11";

type Shown = { versions: ReleaseNotes[]; changelog: string; after: boolean } | null;

export function WhatsNew<Result>({
  notes,
  paused,
  onSeen,
}: {
  // The bootstrap's part (the level and what is pending).
  notes: UpdateNotesBoot | undefined;
  // Another dialog comes first (the introduction): wait for it.
  paused: boolean;
  onSeen: () => Promise<Result>;
}) {
  const t = useT();
  const [shown, setShown] = useState<Shown>(null);
  // After an update: once per app load, as soon as nothing else is open.
  const offered = useRef(false);
  // "Was ist neu" from a menu or the settings.
  const requests = useWhatsNewRequests();
  const handled = useRef(requests);
  const activeDialog = useRef<typeof setShown | null>(null);
  const showLatest = useEffectEvent(() => {
    api<{ versions: ReleaseNotes[]; changelog: string }>("/api/command", { action: "releaseNotes.list", limit: 5 })
      .then((r) => activeDialog.current?.({ versions: r.versions, changelog: r.changelog || CHANGELOG, after: false }))
      .catch((e) => reportError(e));
  });
  useSubscription(() => {
    activeDialog.current = setShown;
    if (!offered.current && !paused && notes?.pending?.length) {
      offered.current = true;
      setShown({ versions: notes.pending, changelog: notes.changelog || CHANGELOG, after: true });
    }
    if (requests !== handled.current) {
      handled.current = requests;
      showLatest();
    }
    return () => { activeDialog.current = null; };
  }, [notes, paused, requests]);

  const close = (then?: () => void) => {
    const wasAfter = shown?.after;
    setShown(null);
    const acknowledgement = wasAfter ? Promise.allSettled([onSeen()]) : undefined;
    then?.();
    return acknowledgement;
  };
  if (!shown) return null;
  const breakingOnly = shown.after && notes?.level === "breaking";
  return (
    <Modal
      open
      sheet
      wide
      className="above-sheet:w-[min(40rem,calc(100%-2rem))]"
      title={t("Neu in K-Note", "New in K-Note")}
      onClose={() => close()}
    >
      {shown.after && (
        <p className="-mt-2 mx-0 mb-4 text-secondary-text leading-[1.5]">
          {breakingOnly
            ? t(
                "K-Note wurde aktualisiert. Wie eingestellt siehst du nur die Breaking Changes – Änderungen, auf die du dich einstellen musst.",
                "K-Note was updated. As set, you only see the breaking changes – changes you need to adapt to.",
              )
            : t("K-Note wurde aktualisiert. Das hat sich seit deinem letzten Besuch geändert.", "K-Note was updated. This is what changed since your last visit.")}
        </p>
      )}
      {shown.versions.length ? (
        <div className="whats-new-tints display-grid grid-cols-[minmax(0,1fr)] gap-2.5">
          {shown.versions.map((notes, index) => (
            <VersionNotes key={notes.version} notes={notes} open={index === 0} />
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">{t("Für diese Version gibt es keine Versionshinweise.", "There are no release notes for this version.")}</p>
      )}
      <div className="modal-actions items-center flex-wrap admin-sheet:[&_.button]:flex-1">
        <a className={CHANGELOG_LINK} href={shown.changelog} target="_blank" rel="noopener">
          {t("Alle Änderungen auf GitHub", "Full changelog on GitHub")}
          <ArrowSquareOut size={14} aria-hidden />
        </a>
        <button type="button" className="button" onClick={() => close(() => (location.hash = "settings/appearance/update-notes"))}>
          {t("Einstellungen", "Settings")}
        </button>
        <button type="button" className="button primary" onClick={() => close()}>
          {t("Schließen", "Close")}
        </button>
      </div>
    </Modal>
  );
}

function VersionNotes({ notes, open }: { notes: ReleaseNotes; open: boolean }) {
  const t = useT();
  const locale = useLocale();
  const titles = {
    breaking: t("Breaking Changes", "Breaking changes"),
    security: t("Sicherheit", "Security"),
    features: t("Neu", "New"),
    improvements: t("Verbessert", "Improved"),
    fixes: t("Fehlerbehebungen", "Bug fixes"),
  } satisfies Record<ReleaseNoteSection, string>;
  const date = notes.date ? notes.date : "";
  const breaking = !!notes.breaking?.length;
  return (
    <details className={cn(VERSION, breaking && "border-wn-breaking-edge")} open={open}>
      <summary className={SUMMARY}>
        <strong>{t(`Version ${notes.version}`, `Version ${notes.version}`)}</strong>
        {date && <span className="text-muted-foreground text-md">{date}</span>}
        {breaking && (
          <span className={FLAG}>
            <Warning size={13} weight="bold" aria-hidden /> {t("Breaking Changes", "Breaking changes")}
          </span>
        )}
      </summary>
      {RELEASE_NOTE_SECTIONS.filter((s) => notes[s]?.length).map((s) => {
        const Icon = ICONS[s];
        return (
          <section key={s} className={s === "breaking" ? BREAKING : SECTION}>
            <h3 className={cn(HEADING, HEADING_TONES[s])}>
              <Icon size={16} weight={s === "breaking" ? "bold" : "regular"} aria-hidden />
              {titles[s]}
            </h3>
            <ul className={ITEMS}>
              {notes[s]!.map((item, i) => (
                <li key={i}>
                  {noteText(item, locale)}
                  {item.issues?.map((n) => (
                    <a key={n} className={ISSUE} href={`${ISSUES}${n}`} target="_blank" rel="noopener" title={t(`Issue #${n} auf GitHub`, `Issue #${n} on GitHub`)}>
                      #{n}
                    </a>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </details>
  );
}
