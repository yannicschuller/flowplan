"use client";
// "Schutzpasswort" in a space's settings (#950, modules/page-locks/protected-pages.ts):
// who manages the space sets it, changes it with the current one or
// removes it (every protected page of the space opens again). Pages are
// protected with "Mit Passwort schützen" in their page menu. A lock against glances on the
// server – not encryption: for that there are encrypted spaces.
// Loaded with the dialog (modules/settings/ui/space-manager.tsx).
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { LockKey } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { PasswordInput } from "@/modules/ui/ui/password-input";

type Status = { set: boolean; setBy: string | null; setAt: number | null; pages: number; manage: boolean; reset: boolean; unlockedUntil: number | null };

export default function SpaceProtection(props: Parameters<typeof ProtectionForm>[0]) {
  return <ProtectionForm key={props.spaceId} {...props} />;
}

function ProtectionForm({ spaceId, onError }: { spaceId: string; onError: (message: string) => void }) {
  const active = useDocumentScope(spaceId);
  const t = useT();
  const [status, setStatus] = useState<Status | null>(null),
    [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [repeat, setRepeat] = useState(""),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState("");
  const request = useRef(0);
  const load = useCallback(() => {
      const mine = ++request.current;
      return api<Status>("/api/command", { action: "protection.status", spaceId })
        .then((value) => { if (active() && mine === request.current) setStatus(value); })
        .catch((e) => { if (active() && mine === request.current) onError(documentError(e)); });
    }, [spaceId, onError, active]);
  useAbortableTask(load, { onError: documentFailed });
  if (!status?.manage) return null;
  const save = async (remove: boolean) => {
    if (!remove && next !== repeat) return onError(t("Die beiden Passwörter sind nicht gleich.", "The two passwords differ."));
    if (
      remove &&
      !(await confirmDanger(
        status.pages === 1
          ? t("Schutzpasswort entfernen? Die geschützte Seite ist dann für alle mit Zugriff wieder offen.", "Remove the protection password? The protected page is then open again to everyone with access.")
          : status.pages
            ? t(
                `Schutzpasswort entfernen? Die ${status.pages} geschützten Seiten sind dann für alle mit Zugriff wieder offen.`,
                `Remove the protection password? The ${status.pages} protected pages are then open again to everyone with access.`,
              )
            : t("Schutzpasswort entfernen?", "Remove the protection password?"),
        t("Entfernen", "Remove"),
      ))
    )
      return;
    if (!active()) return;
    setBusy(true);
    setNote("");
    const work = async () => {
      try {
        await api("/api/command", {
          action: "protection.set",
          spaceId,
          password: remove ? null : next,
          ...(status.set && { current }),
        });
        if (!active()) return;
        setNote(remove ? t("Schutzpasswort entfernt.", "Protection password removed.") : status.set ? t("Schutzpasswort geändert.", "Protection password changed.") : t("Schutzpasswort festgelegt.", "Protection password set."));
        setCurrent("");
        setNext("");
        setRepeat("");
        await load();
      } catch (e) {
        if (active()) onError(documentError(e, current, next, repeat));
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  // Enter saves this part, not the whole dialog.
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!busy && next.length >= 8 && next === repeat && (!status.set || current)) save(false).catch(documentFailed);
  };
  return (
    <fieldset className="space-protection">
      <legend>
        <LockKey size={16} aria-hidden /> {t("Schutzpasswort", "Protection password")}
      </legend>
      <p className="muted small">
        {t(
          "Seiten dieses Bereichs, die mit Passwort geschützt sind, öffnen sich erst mit diesem Passwort oder einem Passkey – für 15 Minuten. Das schützt vor neugierigen Blicken, ist aber keine Verschlüsselung: Für echte Verschlüsselung nutze einen verschlüsselten Bereich.",
          "Pages of this space protected with password open only with this password or a passkey – for 15 minutes. This protects against prying eyes but is not encryption: for real encryption use an encrypted space.",
        )}
      </p>
      {status.set && (
        <p className="small">
          {status.setBy
            ? t(`Festgelegt von ${status.setBy}.`, `Set by ${status.setBy}.`)
            : t("Festgelegt.", "Set.")}{" "}
          {status.pages === 1 ? t("1 geschützte Seite.", "1 protected page.") : t(`${status.pages} geschützte Seiten.`, `${status.pages} protected pages.`)}
        </p>
      )}
      {status.set && (
        <label>
          {t("Aktuelles Schutzpasswort", "Current protection password")}
          <PasswordInput autoComplete="off" maxLength={200} value={current} disabled={busy} onChange={(e) => setCurrent(e.target.value)} onKeyDown={enter} />
        </label>
      )}
      <label>
        {status.set ? t("Neues Schutzpasswort", "New protection password") : t("Schutzpasswort", "Protection password")}
        <PasswordInput autoComplete="new-password" minLength={8} maxLength={200} value={next} disabled={busy} onChange={(e) => setNext(e.target.value)} onKeyDown={enter} />
      </label>
      <label>
        {t("Wiederholen", "Repeat")}
        <PasswordInput autoComplete="new-password" minLength={8} maxLength={200} value={repeat} disabled={busy} onChange={(e) => setRepeat(e.target.value)} onKeyDown={enter} />
      </label>
      <div className="space-protection-actions flex flex-wrap gap-fixed-8">
        <button type="button" className="button" disabled={busy || next.length < 8 || next !== repeat || (status.set && !current)} onClick={() => save(false).catch(documentFailed)}>
          {status.set ? t("Passwort ändern", "Change password") : t("Schutzpasswort festlegen", "Set protection password")}
        </button>
        {status.set && (
          <button type="button" className="button danger" disabled={busy || !current} onClick={() => save(true).catch(documentFailed)}>
            {t("Entfernen", "Remove")}
          </button>
        )}
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </fieldset>
  );
}
