"use client";
// Page owner and review date ("Prüfdatum"): a quiet hint on pages whose
// review is due, with "Geprüft", and the dialog to set owner and date. The
// page menu opens the dialog with the event "flowplan:page-review".
// Verified pages (#806, lib/page-verification.ts): the badge "Geprüft bis …"
// once the owner confirmed the review. Archived pages (lib/page-archive.ts):
// the banner "Archiviert – Wiederherstellen".
import { useEffect, useId, useState } from "react";
import { Archive, SealCheck, SealWarning } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { localeTag } from "@/lib/i18n";
import { dayLabel, verificationOf } from "@/lib/page-verification";
import { Select } from "./select";
import { Modal } from "./ui";
import { Segmented, SettingsBlock, SettingsGroup, SettingsRow } from "./settings-dialog";
import { PageAliases } from "./page-aliases";
import type { Page, User } from "@/lib/types";

type Member = Pick<User, "id" | "name"> & { guest?: number; disabled?: number };
type Act = (b: Record<string, unknown>) => Promise<unknown>;

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const openPageReview = (pageId: string) => window.dispatchEvent(new CustomEvent("flowplan:page-review", { detail: pageId }));

export function PageReview({ page, members, editable, act, userId }: { page: Page; members: Member[]; editable: boolean; act: Act; userId?: string }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const listen = (e: Event) => (e as CustomEvent<string>).detail === page.id && setOpen(true);
    window.addEventListener("flowplan:page-review", listen);
    return () => window.removeEventListener("flowplan:page-review", listen);
  }, [page.id]);
  const owner = members.find((m) => m.id === page.owner_id);
  const today = todayLocal();
  const due = !!page.review_at && page.review_at <= today;
  const verification = verificationOf(page, today);
  const isOwner = !!userId && page.owner_id === userId;
  const restore = async () => {
    setBusy(true);
    try {
      await act({ action: "page.unarchive", pageId: page.id });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {page.archived_at && (
        <div className="page-archived-banner" role="status">
          <Archive size={16} aria-hidden />
          <span>
            {t(`Archiviert am ${dayLabel(page.archived_at, tag)}.`, `Archived on ${dayLabel(page.archived_at, tag)}.`)}{" "}
            {t(
              "Die Seite fehlt in der Seitenleiste und in der Suche, Links führen weiter hierher.",
              "The page is left out of the sidebar and the search; links still lead here.",
            )}
          </span>
          {editable && (
            <button type="button" className="button compact" disabled={busy} onClick={() => void restore()}>
              {t("Wiederherstellen", "Restore")}
            </button>
          )}
        </div>
      )}
      {verification.state !== "none" && !due && (
        <p className="page-verified-badge" data-state={verification.state}>
          <SealCheck size={15} weight="fill" aria-hidden />
          <span>
            {verification.until
              ? t(`Geprüft bis ${dayLabel(verification.until, tag)}`, `Verified until ${dayLabel(verification.until, tag)}`)
              : t(`Geprüft am ${dayLabel(verification.at, tag)}`, `Verified on ${dayLabel(verification.at, tag)}`)}
            {owner && <span className="muted"> · {owner.name}</span>}
          </span>
        </p>
      )}
      {verification.state === "expired" && (
        <p className="page-verified-badge" data-state="expired">
          <SealWarning size={15} aria-hidden />
          <span>{t("Überprüfung fällig", "Review due")}</span>
        </p>
      )}
      {due && (
        <div className="page-review-banner" role="status">
          <SealCheck size={16} aria-hidden />
          <span>
            {owner
              ? t(`Diese Seite wartet auf eine Prüfung (Besitzer: ${owner.name}).`, `This page is waiting for a review (owner: ${owner.name}).`)
              : t("Diese Seite wartet auf eine Prüfung.", "This page is waiting for a review.")}
          </span>
          {editable && (
            <>
              <button type="button" className="text-button" onClick={() => setOpen(true)}>
                {t("Ändern", "Change")}
              </button>
              <button type="button" className="button compact" onClick={() => void act({ action: "page.review", pageId: page.id, done: true })}>
                {isOwner ? t("Als geprüft markieren", "Mark as verified") : t("Geprüft", "Reviewed")}
              </button>
            </>
          )}
        </div>
      )}
      {open && <PageReviewDialog page={page} members={members} editable={editable} act={act} isOwner={isOwner} onClose={() => setOpen(false)} />}
      <PageAliases page={page} editable={editable} act={act} />
    </>
  );
}

function PageReviewDialog({ page, members, editable, act, onClose, isOwner }: { page: Page; members: Member[]; editable: boolean; act: Act; onClose: () => void; isOwner: boolean }) {
  const t = useT();
  const id = useId();
  const [ownerId, setOwnerId] = useState(page.owner_id || "");
  const [reviewAt, setReviewAt] = useState(page.review_at || "");
  const [every, setEvery] = useState(page.review_every_days ? String(page.review_every_days) : "");
  const [busy, setBusy] = useState(false);
  const candidates = members.filter((m) => !m.guest && !m.disabled);
  const save = async (clear = false) => {
    setBusy(true);
    try {
      const days = Math.round(Number(every));
      const everyDays = clear || !every || !Number.isFinite(days) || days < 1 ? null : Math.min(3650, days);
      if ((ownerId || null) !== (page.owner_id || null) || clear)
        if (!(await act({ action: "page.owner", pageId: page.id, ownerId: clear ? null : ownerId || null }))) return;
      if (!(await act({ action: "page.review", pageId: page.id, reviewAt: clear ? null : reviewAt || null, everyDays }))) return;
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open sheet title={t("Besitzer und Prüfung", "Owner and review")} onClose={onClose}>
      <form
        className="page-review-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="muted">
          {t(
            "Der Besitzer kümmert sich um die Seite und wird erinnert, sobald das Prüfdatum erreicht ist.",
            "The owner looks after the page and is reminded once the review date has come.",
          )}
        </p>
        <SettingsGroup>
          <SettingsRow label={t("Besitzer", "Owner")}>
            <Select aria-label={t("Besitzer", "Owner")} value={ownerId} disabled={!editable} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">{t("Niemand", "Nobody")}</option>
              {candidates.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
        <SettingsGroup title={t("Prüfung", "Review||page")}>
          <SettingsRow label={t("Nächste Prüfung am", "Next review on")} htmlFor={`${id}-at`}>
            <input id={`${id}-at`} type="date" value={reviewAt} disabled={!editable} onChange={(e) => setReviewAt(e.target.value)} />
          </SettingsRow>
          <SettingsRow label={t("Danach alle … Tage", "Then every … days")} htmlFor={`${id}-every`}>
            <input
              id={`${id}-every`}
              className="page-review-every"
              type="number"
              min={1}
              max={3650}
              inputMode="numeric"
              placeholder={t("einmalig", "once")}
              value={every}
              disabled={!editable}
              onChange={(e) => setEvery(e.target.value)}
            />
          </SettingsRow>
          <SettingsBlock>
            <Segmented
              name={`${id}-preset`}
              label={t("Schnellwahl", "Quick choice")}
              value={every}
              disabled={!editable}
              onPick={setEvery}
              options={[
                { value: "", title: t("einmalig", "once") },
                ...[30, 90, 180, 365].map((days) => ({ value: String(days), title: days === 365 ? t("jährlich", "yearly") : t(`${days} Tage`, `${days} days`) })),
              ]}
            />
          </SettingsBlock>
        </SettingsGroup>
        {/* The owner confirms the review whenever they checked the page (#806). */}
        {editable && isOwner && page.review_at && (
          <p className="page-review-verify">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  if (await act({ action: "page.review", pageId: page.id, done: true })) onClose();
                } finally {
                  setBusy(false);
                }
              }}
            >
              <SealCheck size={15} aria-hidden /> {t("Als geprüft markieren", "Mark as verified")}
            </button>
            <span className="muted">
              {t("Leser sehen dann „Geprüft bis …“ mit dem nächsten Prüfdatum.", "Readers then see “Verified until …” with the next review date.")}
            </span>
          </p>
        )}
        <div className="modal-actions">
          {editable && (page.owner_id || page.review_at || page.review_every_days) && (
            <button type="button" className="button page-review-remove" disabled={busy} onClick={() => void save(true)}>
              {t("Entfernen", "Remove")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {editable ? t("Abbrechen", "Cancel") : t("Schließen", "Close")}
          </button>
          {editable && (
            <button className="button primary" disabled={busy}>
              {t("Speichern", "Save")}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
