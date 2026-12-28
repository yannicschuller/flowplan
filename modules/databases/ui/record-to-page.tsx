"use client";
// "Turn into page": a record leaves its database and becomes a standalone
// document page at a chosen place (#1086: the dialog says so plainly and
// points to linking or mentioning for showing a record elsewhere).
// Like "Move into database …" the dialog says first what changes: what
// comes along, the properties (kept as a list at the top, or dropped),
// access set on the record that ends, and relations to it.
import { databaseError, validationError } from "./database-action";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState } from "react";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { useT } from "@/modules/i18n/ui/i18n";
import { hasPendingUploads, isPendingRow } from "@/modules/ui/offline-pending";
import { Select } from "@/modules/ui/ui/select";
import { api, deviceOffline, Modal, offlineNotice } from "@/modules/ui/ui/ui";

type Target = { spaceId: string; parentId: string | null; title: string; space: string };
type Plan = {
  title: string;
  properties: { name: string; text: string }[];
  comments: number;
  versions: number;
  restricted: boolean;
  relations: number;
  targets: Target[];
  target: { spaceId: string; parentId: string | null } | null;
};
const keyOf = (t: { spaceId: string; parentId: string | null }) => `${t.spaceId}:${t.parentId || ""}`;

export function RecordToPage(props: Parameters<typeof RecordToPageBody>[0]) {
  return <RecordToPageBody key={JSON.stringify([props.pageId, props.rowId])} {...props} />;
}

function RecordToPageBody({
  pageId,
  rowId,
  onClose,
  onMoved,
  onError,
}: {
  pageId: string;
  rowId: string;
  onClose: () => void;
  onMoved: (pageId: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [target, setTarget] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const submitting = useRef<AbortController | null>(null);
  const loadPlan = useEffectEvent((controller: AbortController) => {
    api<Plan>(`/api/pages/${pageId}/rows/${rowId}/to-page`, undefined, {}, controller.signal)
      .then((p) => {
        if (controller.signal.aborted) return;
        setPlan(p);
        setTarget(p.target ? keyOf(p.target) : "");
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        onError(databaseError(e));
        onClose();
      });
  });
  useSubscription(() => {
    const controller = new AbortController();
    loadPlan(controller);
    return () => {
      controller.abort();
      submitting.current?.abort();
      submitting.current = null;
    };
  }, []);
  const chosen = plan?.targets.find((x) => keyOf(x) === target);
  const title = plan?.title || t("Ohne Titel", "Untitled");
  function checkReady() {
    if (deviceOffline()) throw new Error(offlineNotice());
    if (isPendingRow(pageId, rowId)) throw new Error(t("Geht, sobald der Eintrag synchronisiert ist.", "Available once the record is synced."));
    if (hasPendingUploads(pageId)) throw new Error(t("Bitte warte, bis die Anhänge hochgeladen sind.", "Please wait until the attachments are uploaded."));
  }
  return (
    <Modal sheet open onClose={() => !submitting.current && onClose()} title={t("In Seite umwandeln", "Turn into page")}>
      {!plan ? (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      ) : !plan.targets.length ? (
        <p className="muted">{t("Es gibt keinen Ort, an dem du Seiten erstellen darfst.", "There is no place where you may create pages.")}</p>
      ) : (
        <form
          className="page-to-record"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!chosen || submitting.current) return;
            const request = new AbortController();
            submitting.current = request;
            setBusy(true);
            let validating = true;
            try {
              // The command copies the server document and trashes the record.
              checkReady();
              await flushOpenDocuments([pageId], rowId);
              if (request.signal.aborted) return;
              checkReady();
              validating = false;
              const r = await api<{ id: string }>("/api/command", {
                action: "record.toPage",
                pageId,
                rowId,
                spaceId: chosen.spaceId,
                parentId: chosen.parentId,
                keepProperties: keep,
              });
              if (!request.signal.aborted) onMoved(r.id);
            } catch (error) {
              if (request.signal.aborted) return;
              submitting.current = null;
              setBusy(false);
              onError(validating ? validationError(error) : databaseError(error));
            }
          }}
        >
          <p>
            {t(
              `„${title}“ verlässt seine Datenbank und wird eine eigenständige Seite – mit Titel, Symbol, Titelbild, Inhalt, Dateien, ${plan.comments} Kommentar(en) und ${plan.versions} Version(en). Links auf den Eintrag führen danach zur neuen Seite.`,
              `“${title}” leaves its database and becomes a standalone page – with its title, icon, cover, content, files, ${plan.comments} comment(s) and ${plan.versions} version(s). Links to the record then lead to the new page.`,
            )}
          </p>
          {/* #1086: to show a record elsewhere, it stays in its database. */}
          <p className="muted small">
            {t(
              "Du willst den Eintrag nur auf einem Whiteboard oder anderswo zeigen? Dann verknüpfe oder erwähne ihn, statt ihn umzuwandeln – auf Whiteboards mit „Seite verknüpfen“.",
              "Only want to show the record on a whiteboard or elsewhere? Link or mention it instead of turning it into a page – on whiteboards with “Link page”.",
            )}
          </p>
          <label>
            {t("Ort", "Location||position")}
            <Select disabled={busy} value={target} onChange={(e) => setTarget(e.target.value)}>
              {plan.targets.map((x) => (
                <option key={keyOf(x)} value={keyOf(x)}>
                  {x.parentId ? x.title || t("Ohne Titel", "Untitled") : t(`${x.title} (oberste Ebene)`, `${x.title} (top level)`)}
                  {x.space ? ` · ${x.space}` : ""}
                </option>
              ))}
            </Select>
          </label>
          {plan.properties.length > 0 && (
            <>
              <label className="checkbox-label">
                <input type="checkbox" disabled={busy} checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                {t("Eigenschaften als Liste oben auf der Seite behalten", "Keep the properties as a list at the top of the page")}
              </label>
              <ul className={`record-to-page-properties m-[0_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)_theme(--spacing-fixed-8)_theme(--spacing-fixed-28)] [font-size:var(--text-md)]${keep ? "" : " dropped"}`}>
                {plan.properties.slice(0, 12).map((p, i) => (
                  <li key={i}>
                    <strong>{p.name}:</strong> {p.text}
                  </li>
                ))}
                {plan.properties.length > 12 && <li className="muted">{t(`und ${plan.properties.length - 12} weitere`, `and ${plan.properties.length - 12} more`)}</li>}
              </ul>
            </>
          )}
          {(plan.restricted || plan.relations > 0) && (
            <div className="page-to-record-ends m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
              <strong>{t("Das endet:", "This ends:")}</strong>{" "}
              {[
                plan.restricted ? t("die eigenen Rechte des Eintrags", "the record's own permissions") : "",
                plan.relations ? t(`Relationen von ${plan.relations} Eintrag/Einträgen auf diesen Eintrag`, `relations from ${plan.relations} record(s) to this record`) : "",
              ]
                .filter(Boolean)
                .join(", ")}
              .
            </div>
          )}
          <p className="muted small">
            {t(
              "Die Seite folgt den Rechten ihres Orts. Der Eintrag selbst kommt in den Papierkorb.",
              "The page follows the permissions of its location. The record itself goes to the trash.",
            )}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" disabled={busy} onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy || !chosen}>
              {busy ? t("Wird umgewandelt …", "Turning into page …") : t("Umwandeln", "Turn into page")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
