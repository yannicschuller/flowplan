"use client";
// The help menu (#846): the "?" at the bottom of the sidebar opens it –
// keyboard shortcuts, the documentation and "Feedback" (modules/app-shell/feedback.ts):
// report a bug, suggest an idea, ask in Discord, or the instance's own form;
// last the instance's legal pages and "Über K-Note" (#1704).
// On phones the Feedback entries are a part of the "Mehr" sheet
// (FeedbackSheetPart); the command palette has them as commands
// (modules/app-shell/ui/workspace-app.tsx). The "?" key still opens the shortcuts.
import type { ReactElement } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { BookOpen, Bug, ChatsCircle, Keyboard, Lightbulb, type Icon } from "@phosphor-icons/react";
import { bugReportUrl, DISCORD_URL, feedbackFormUrl, ideaUrl, type FeedbackContext, type FeedbackView } from "@/modules/app-shell/feedback";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { showNotice } from "@/modules/ui/ui/ui";

type T = (de: string, en: string) => string;
export type FeedbackEntry = {
  id: "bug" | "idea" | "discord";
  label: string;
  // Words the command palette finds it by.
  keywords: string;
  icon: Icon;
  // An address (`external`: another site, opened in a new tab), or – for a
  // form this person may not fill in – a message instead.
  href?: string;
  external?: boolean;
  onSelect?: () => void;
};

// The Feedback entries for what the instance chose. `context` is read when
// the entries are built (at opening), so the kind of page is current.
export function feedbackEntries(view: FeedbackView | undefined, context: () => FeedbackContext, t: T): FeedbackEntry[] {
  const target = view ?? { target: "github" as const };
  if (target.target === "off") return [];
  const bug = { id: "bug" as const, label: t("Fehler melden", "Report a bug"), keywords: t("feedback bug fehler problem melden issue", "feedback bug fehler problem report issue"), icon: Bug };
  const idea = {
    id: "idea" as const,
    label: t("Idee vorschlagen", "Suggest an idea"),
    keywords: t("feedback idee vorschlag wunsch funktion feature", "feedback idee idea suggestion wish feature request"),
    icon: Lightbulb,
  };
  if (target.target === "form") {
    const token = target.token;
    if (!token) {
      const refuse = () =>
        showNotice(
          t(
            "Das Feedback-Formular dieser Instanz ist für dich nicht freigegeben. Wende dich an die Administration.",
            "This instance’s feedback form is not shared with you. Please contact the administration.",
          ),
        );
      return [
        { ...bug, onSelect: refuse },
        { ...idea, onSelect: refuse },
      ];
    }
    const c = context();
    return [
      { ...bug, href: feedbackFormUrl(token, "bug", c) },
      { ...idea, href: feedbackFormUrl(token, "idea", c) },
    ];
  }
  const c = context();
  return [
    { ...bug, href: bugReportUrl(c), external: true },
    { ...idea, href: ideaUrl(c), external: true },
    {
      id: "discord",
      label: t("Im Discord fragen", "Ask in Discord"),
      keywords: t("feedback discord community frage hilfe chat", "feedback discord community question help chat"),
      icon: ChatsCircle,
      href: DISCORD_URL,
      external: true,
    },
  ];
}

// What a palette command or a button does with an entry.
export function openFeedbackEntry(entry: FeedbackEntry) {
  if (entry.onSelect) return entry.onSelect();
  if (!entry.href) return;
  if (entry.external) window.open(entry.href, "_blank", "noopener");
  else location.href = entry.href;
}

const linkProps = (entry: FeedbackEntry) => (entry.external ? { target: "_blank", rel: "noopener" } : {});

// The menu of the "?" symbol: `trigger` is the symbol's button.
export function HelpMenu({
  trigger,
  docsUrl,
  onShortcuts,
  feedback,
  info,
}: {
  trigger: ReactElement;
  docsUrl: string;
  onShortcuts: () => void;
  // Built when the menu opens.
  feedback: () => FeedbackEntry[];
  // The instance's legal pages and "Über K-Note" (#1704).
  info: { id: string; label: string; icon: Icon; href?: string; external?: boolean }[];
}) {
  const t = useT();
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown help-menu" side="top" align="start" sideOffset={6} collisionPadding={safeCollisionPadding()} aria-label={t("Hilfe", "Help")}>
          <Dropdown.Item className="dropdown-item" onSelect={onShortcuts}>
            <Keyboard />
            {t("Tastenkürzel", "Keyboard shortcuts")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" asChild>
            <a href={docsUrl} target="_blank" rel="noopener">
              <BookOpen />
              {t("Dokumentation", "Documentation")}
            </a>
          </Dropdown.Item>
          <FeedbackItems entries={feedback()} />
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Group aria-label={t("Über diese Instanz", "About this instance")}>
            {info.map(({ id, label, icon: InfoIcon, href, external }) => (
              <Dropdown.Item key={id} className="dropdown-item" asChild>
                <a href={href} {...(external ? { target: "_blank", rel: "noopener" } : {})}>
                  <InfoIcon />
                  {label}
                </a>
              </Dropdown.Item>
            ))}
          </Dropdown.Group>
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function FeedbackItems({ entries }: { entries: FeedbackEntry[] }) {
  const t = useT();
  if (!entries.length) return null;
  return (
    <>
      <Dropdown.Separator className="dropdown-separator" />
      <Dropdown.Group aria-label={t("Feedback", "Feedback")}>
        <Dropdown.Label className="menu-label">{t("Feedback", "Feedback")}</Dropdown.Label>
        {entries.map((entry) =>
          entry.href ? (
            <Dropdown.Item key={entry.id} className="dropdown-item" asChild>
              <a href={entry.href} data-feedback={entry.id} {...linkProps(entry)}>
                <entry.icon />
                {entry.label}
              </a>
            </Dropdown.Item>
          ) : (
            <Dropdown.Item key={entry.id} className="dropdown-item" data-feedback={entry.id} onSelect={entry.onSelect}>
              <entry.icon />
              {entry.label}
            </Dropdown.Item>
          ),
        )}
      </Dropdown.Group>
    </>
  );
}

// The Feedback part of the phone's "Mehr" sheet, below the places.
export function FeedbackSheetPart({ entries, onChosen }: { entries: FeedbackEntry[]; onChosen: () => void }) {
  const t = useT();
  if (!entries.length) return null;
  return (
    <section className="sidebar-more-account mt-fixed-10 pt-fixed-10 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] sidebar-more-feedback" aria-label={t("Feedback", "Feedback")}>
      <h3 className="sidebar-more-heading m-[0_0_theme(--spacing-fixed-4)] [font-size:var(--text-sidebar)] [font-weight:600] text-secondary-text">{t("Feedback", "Feedback")}</h3>
      <ul className="sidebar-more-account-list">
        {entries.map((entry) => (
          <li key={entry.id}>
            {entry.href ? (
              <a href={entry.href} data-feedback={entry.id} {...linkProps(entry)} onClick={onChosen}>
                <entry.icon size={22} aria-hidden />
                <span>{entry.label}</span>
              </a>
            ) : (
              <button
                type="button"
                data-feedback={entry.id}
                onClick={() => {
                  onChosen();
                  entry.onSelect?.();
                }}
              >
                <entry.icon size={22} aria-hidden />
                <span>{entry.label}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
