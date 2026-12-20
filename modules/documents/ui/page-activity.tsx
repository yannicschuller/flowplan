"use client";
// Following a page, who has read it and what changed since one's own last
// visit (components of the page header and above the content).
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { ago } from "@/modules/ui/ui/format";
import { useState } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { Bell, CheckCircle, X } from "@phosphor-icons/react";
import { Avatar, Modal } from "@/modules/ui/ui/ui";
import { TextChanges } from "./version-changes";
import type { TextChange } from "@/modules/document-model/text-diff";

export type Reader = {
  id: string;
  name: string;
  seenAt: number;
  current: boolean;
  self: boolean;
};
export type SinceVisit = {
  seenAt: number;
  editors: string[];
  changes: TextChange[] | null;
  rows: number;
};
const names = (list: string[], t: (de: string, en: string) => string) =>
  list.length <= 2
    ? list.join(t(" und ", " and "))
    : t(`${list.slice(0, 2).join(", ")} und ${list.length - 2} weitere`, `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`);

export function FollowButton({
  following,
  followers,
  onToggle,
  className = "",
}: {
  following: boolean;
  followers: number;
  onToggle: (follow: boolean) => void;
  className?: string;
}) {
  const t = useT();
  const label = following
    ? t("Du folgst dieser Seite – Änderungen landen im Posteingang", "You follow this page – changes land in your inbox")
    : t("Seite folgen: bei Änderungen benachrichtigen", "Follow page: get notified about changes");
  return (
    <button
      type="button"
      className={`icon-button follow-button ${following ? "active" : ""}${className ? ` ${className}` : ""}`}
      title={`${label}${followers === 1 ? t(" (1 Person folgt)", " (1 follower)") : followers ? t(` (${followers} folgen)`, ` (${followers} followers)`) : ""}`}
      aria-label={following ? t("Nicht mehr folgen", "Unfollow") : t("Seite folgen", "Follow page")}
      aria-pressed={following}
      onClick={() => onToggle(!following)}
    >
      <Bell size={20} weight={following ? "fill" : "regular"} />
    </button>
  );
}

// How many readers the "Gesehen von" list shows; the server sends up to 50.
const READERS_SHOWN = 20;
// How many faces the top bar shows; the rest is counted.
const FACEPILE_SHOWN = 3;

export function ReadersButton({ readers }: { readers: Reader[] }) {
  // "ago" reads the clock; the compiler would cache it on `readers`.
  "use no memo";
  const t = useT();
  const locale = useLocale();
  const others = readers.filter((r) => !r.self);
  if (!others.length) return null;
  return (
    <Dropdown.Root>
      {/* A facepile of the latest readers (the list below names all of them). */}
      <Dropdown.Trigger className="icon-button readers-button" aria-label={t(`Gesehen von ${others.length}`, `Seen by ${others.length}`)}>
        <span className="facepile" aria-hidden="true">
          {others.slice(0, FACEPILE_SHOWN).map((reader) => (
            <Avatar key={reader.id} name={reader.name} userId={reader.id} small />
          ))}
        </span>
        {others.length > FACEPILE_SHOWN && <small>+{others.length - FACEPILE_SHOWN}</small>}
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown readers-menu" align="end" sideOffset={6}>
          <Dropdown.Label className="menu-label">{t("Gesehen von", "Seen by")}</Dropdown.Label>
          {others.slice(0, READERS_SHOWN).map((reader) => (
            <div className="reader" key={reader.id}>
              <Avatar name={reader.name} userId={reader.id} small />
              <span>
                <strong>{reader.name}</strong>
                <small>{ago(reader.seenAt, Date.now(), locale)}</small>
              </span>
              {reader.current ? (
                <CheckCircle size={16} weight="fill" className="reader-current" aria-label={t("Neuester Stand gesehen", "Saw the latest state")} />
              ) : (
                <span className="reader-stale [font-size:var(--text-sm)] text-muted-foreground" title={t("Hat die letzten Änderungen noch nicht gesehen", "Has not seen the latest changes yet")}>
                  {t("älter", "older")}
                </span>
              )}
            </div>
          ))}
          {/* The trigger counts everyone; the list says how many it leaves out (#756). */}
          {others.length > READERS_SHOWN && (
            <p className="readers-more" data-testid="readers-more">
              {t(`${others.length - READERS_SHOWN} weitere`, `${others.length - READERS_SHOWN} more`)}
            </p>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function SinceVisitBanner({
  since,
  onDismiss,
}: {
  since: SinceVisit;
  onDismiss: () => void;
}) {
  // "ago" reads the clock; the compiler would cache it on `since`.
  "use no memo";
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const hasText = !!since.changes?.some((c) => c.type !== "same");
  return (
    <div className="since-visit items-center gap-fixed-10 m-[0_0_theme(--spacing-fixed-16)] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)_theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] [background:var(--blue-light)] [font-size:var(--text-md)]" role="status">
      <span className="since-visit-dot w-fixed-8 h-fixed-8 rounded-[50%] [background:var(--blue)] flex-none" aria-hidden="true" />
      <span>
        {t("Seit deinem letzten Besuch (", "Since your last visit (")}{ago(since.seenAt, Date.now(), locale)}{t(") geändert von", ") changed by")}{" "}
        <strong>{names(since.editors, t)}</strong>
        {since.rows > 0 &&
          (since.rows === 1
            ? t(" · 1 Eintrag bearbeitet", " · 1 record edited")
            : t(` · ${since.rows} Einträge bearbeitet`, ` · ${since.rows} records edited`))}
      </span>
      {hasText && (
        <button type="button" className="text-button" onClick={() => setOpen(true)}>
          {t("Änderungen zeigen", "Show changes")}
        </button>
      )}
      <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Close notice")} onClick={onDismiss}>
        <X size={14} />
      </button>
      {open && since.changes && (
        <Modal sheet open wide title={t("Seit deinem letzten Besuch", "Since your last visit")} onClose={() => setOpen(false)}>
          <TextChanges changes={since.changes} />
        </Modal>
      )}
    </div>
  );
}
