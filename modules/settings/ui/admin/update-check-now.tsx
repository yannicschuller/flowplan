"use client";
// "Jetzt prüfen" next to the version's state (Administration → Name &
// Version): asks GitHub for the latest release right away instead of
// waiting for the daily check (modules/admin/update-check.ts checkUpdateNow – at most
// once a minute per instance), then loads /api/admin again, so the hint
// shows at once. Beside it the time of the last check.
import { z } from "zod";
import { useAdminAction } from "./parts";
import { useState } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { useAdmin } from "../admin-context";
import { ago } from "./monitoring-format";

export default function UpdateCheckNow({ checkedAt }: { checkedAt: number | null }) {
  const t = useT();
  const { mutate, load } = useAdmin();
  const [note, setNote] = useState("");
  const [busy, run] = useAdminAction(setNote);
  const check = async () =>
    (await run(async () => {
      setNote("");
      const answer = await mutate({ action: "admin.updateCheck" });
      await load();
      if (answer == null) throw new TypeError("Missing update check response");
      const result = z.util.isObject(answer) ? answer : undefined;
      const update = result?.reached && result.update;
      const latest = String(z.util.isObject(update) ? update.latest : undefined);
      setNote(
        !result?.reached
          ? t("GitHub war nicht erreichbar – es bleibt beim letzten bekannten Stand.", "GitHub could not be reached – the last known state stays.")
          : update
            ? t(`K-Note ${latest} ist verfügbar.`, `K-Note ${latest} is available.`)
            : t("Du hast die neueste Version.", "You have the latest version."),
      );
      return !!result?.reached;
    })) === true;
  return (
    <span className="update-check-now">
      <small>{checkedAt ? t(`Zuletzt geprüft: ${ago(checkedAt, t)}`, `Last checked: ${ago(checkedAt, t)}`) : t("Noch nicht geprüft", "Not checked yet")}</small>
      <ConfirmButton className="button compact" onClick={check} disabled={busy} icon={<ArrowsClockwise size={15} aria-hidden="true" />} done={t("Geprüft", "Checked||verified")}>
        {t("Jetzt prüfen", "Check now")}
      </ConfirmButton>
      <small role="status">{note}</small>
    </span>
  );
}
