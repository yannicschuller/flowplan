"use client";
// Following a page, who has read it and what changed since one's own last
// visit (components of the page header and above the content).
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useLocale, useT } from "./i18n";
import { translate, type Locale } from "@/lib/i18n";
import { useRef, useState } from "react";
import { Bell, CheckCircle, Eye, X } from "@phosphor-icons/react";
import { AnchoredPopover } from "./meeting-popover";
import { Avatar, Modal } from "./ui";
import { TextChanges } from "./version-changes";
import type { TextChange } from "@/lib/text-diff";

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
export function ago(ms: number, now = Date.now(), locale: Locale = "de") {
  const t = translate(locale);
  const minutes = Math.round((now - ms) / 60_000);
  if (minutes < 1) return t("gerade eben", "just now");
  if (minutes < 60) return t(`vor ${minutes} Min.`, `${minutes} min ago`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t(`vor ${hours} Std.`, `${hours} h ago`);
  const days = Math.round(hours / 24);
  if (days === 1) return t("gestern", "yesterday");
  if (days < 30) return t(`vor ${days} Tagen`, `${days} days ago`);
  return new Date(ms).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric" });
}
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
// Nothing to press in the list: it takes the focus itself, for Escape and
// the keys that scroll it.
const takeFocus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

export function ReadersButton({ readers }: { readers: Reader[] }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const others = readers.filter((r) => !r.self);
  if (!others.length) return null;
  const label = t(`Gesehen von ${others.length}`, `Seen by ${others.length}`);
  const close = (reason: "escape" | "away") => {
    setOpen(false);
    // A phone's sheet holds the focus until it is gone.
    if (reason === "escape") requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  return (
    <>
      <button ref={button} type="button" className="icon-button readers-button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Eye size={19} />
        <small>{others.length}</small>
      </button>
      {open && (
        <AnchoredPopover anchor={button.current} align="end" label={label} className="readers-popover" onClose={close}>
          <div ref={takeFocus} className="readers-menu" tabIndex={0}>
            <p className="menu-label">{t("Gesehen von", "Seen by")}</p>
            <ul>
              {others.slice(0, READERS_SHOWN).map((reader) => (
                <li className="reader" key={reader.id}>
                  <Avatar name={reader.name} userId={reader.id} small />
                  <span>
                    <strong>{reader.name}</strong>
                    <small>{ago(reader.seenAt, Date.now(), locale)}</small>
                  </span>
                  {reader.current ? (
                    <CheckCircle size={16} weight="fill" className="reader-current" role="img" aria-label={t("Neuester Stand gesehen", "Saw the latest state")} />
                  ) : (
                    <span className="reader-stale" title={t("Hat die letzten Änderungen noch nicht gesehen", "Has not seen the latest changes yet")}>
                      {t("älter", "older")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {/* The button counts everyone; the list says how many it leaves out (#756). */}
            {others.length > READERS_SHOWN && (
              <p className="readers-more" data-testid="readers-more">
                {t(`${others.length - READERS_SHOWN} weitere`, `${others.length - READERS_SHOWN} more`)}
              </p>
            )}
          </div>
        </AnchoredPopover>
      )}
    </>
  );
}

export function SinceVisitBanner({
  since,
  onDismiss,
}: {
  since: SinceVisit;
  onDismiss: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const hasText = !!since.changes?.some((c) => c.type !== "same");
  return (
    <div className="since-visit" role="status">
      <span className="since-visit-dot" aria-hidden="true" />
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
