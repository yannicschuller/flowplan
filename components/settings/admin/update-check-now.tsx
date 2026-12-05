"use client";
// "Jetzt prüfen" next to the version's state (Administration → Name &
// Version): asks GitHub for the latest release right away instead of
// waiting for the daily check (lib/update-check.ts checkUpdateNow – at most
// once a minute per instance), then loads /api/admin again, so the hint
// shows at once. Beside it the time of the last check.
import { useState } from "react";
import { ArrowsClockwise, SpinnerGap } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { useAdmin } from "../admin-context";
import { ago } from "./monitoring-format";

type Result = { update: { latest: string } | null; checkedAt: number; reached: boolean };

export default function UpdateCheckNow({ checkedAt }: { checkedAt: number | null }) {
  const t = useT();
  const { mutate, load } = useAdmin();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const check = async () => {
    setBusy(true);
    setNote("");
    try {
      const result = (await mutate({ action: "admin.updateCheck" })) as Result;
      await load();
      setNote(
        !result.reached
          ? t("GitHub war nicht erreichbar – es bleibt beim letzten bekannten Stand.", "GitHub could not be reached – the last known state stays.")
          : result.update
            ? t(`Flowplan ${result.update.latest} ist verfügbar.`, `Flowplan ${result.update.latest} is available.`)
            : t("Du hast die neueste Version.", "You have the latest version."),
      );
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="update-check-now">
      <small>{checkedAt ? t(`Zuletzt geprüft: ${ago(checkedAt, t)}`, `Last checked: ${ago(checkedAt, t)}`) : t("Noch nicht geprüft", "Not checked yet")}</small>
      <button type="button" className="button compact" onClick={() => void check()} disabled={busy} aria-busy={busy}>
        {busy ? <SpinnerGap size={15} className="spin" aria-hidden="true" /> : <ArrowsClockwise size={15} aria-hidden="true" />}
        {busy ? t("Prüfe …", "Checking …") : t("Jetzt prüfen", "Check now")}
      </button>
      <small role="status">{note}</small>
    </span>
  );
}
