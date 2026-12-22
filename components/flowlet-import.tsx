"use client";
// The import dialog's part for a Flowlet from the Marketplace
// (components/marketplace.tsx, lib/flowlet-marketplace.ts): who published
// it, what it asks for in plain words, and what installing does in the
// chosen workspace – a new Flowlet, an update that waits to be activated,
// or why it is not possible.
import { useT } from "./i18n";
import { serverMessage } from "@/lib/server-message";
import { grantLabel } from "./flowlet-block";
import type { flowletPreview } from "@/lib/flowlet-marketplace";

export type FlowletPreview = Awaited<ReturnType<typeof flowletPreview>>;

export function FlowletImport({ name, flowlet, workspaceId }: { name: string; flowlet: FlowletPreview; workspaceId: string }) {
  const t = useT();
  const here = flowlet.workspaces[workspaceId];
  const update = here?.state === "update";
  const refusal = {
    current: t("Diese Version ist hier schon installiert.", "This version is already installed here."),
    older: t("Hier ist schon eine neuere Version installiert.", "A newer version is already installed here."),
    "other-publisher": t("Das hier installierte Flowlet stammt von jemand anderem. Es wird nicht ersetzt.", "The Flowlet installed here is by someone else. It will not be replaced."),
    blocked: t("Dieses Flowlet ist von der Administration gesperrt.", "This Flowlet is blocked by the administrators."),
  }[here?.state as string];
  return (
    <>
      {flowlet.problem ? (
        <p className="marketplace-error" role="alert">
          {serverMessage(flowlet.problem)}
        </p>
      ) : (
        <p>
          {update
            ? here.installed
              ? t(`Version ${flowlet.version} des Flowlets „${name}“ – aktiv ist Version ${here.installed}.`, `Version ${flowlet.version} of the Flowlet “${name}” – version ${here.installed} is active.`)
              : t(`Version ${flowlet.version} des Flowlets „${name}“.`, `Version ${flowlet.version} of the Flowlet “${name}”.`)
            : t(`Das Flowlet „${name}“, Version ${flowlet.version}, veröffentlicht von ${flowlet.publisher}.`, `The Flowlet “${name}”, version ${flowlet.version}, published by ${flowlet.publisher}.`)}
        </p>
      )}
      <p className="muted">
        {t("Blöcke:", "Blocks:")} {flowlet.blocks.map((b) => `${b.icon ? `${b.icon} ` : ""}${b.label}`).join(", ")}
      </p>
      {flowlet.grants.length ? (
        <>
          <p>{t("Fragt nach:", "Asks for:")}</p>
          <ul className="marketplace-warnings">
            {flowlet.grants.map(({ grant, blocked }) => (
              <li key={grant}>
                {grantLabel(grant, t)}
                {here?.wider.includes(grant) && <strong> · {t("neu", "new||permission")}</strong>}
                {blocked && <span className="muted"> · {t("von der Administration nicht erlaubt", "not allowed by the administrators")}</span>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{t("Fragt nach keinen Berechtigungen.", "Asks for no permissions.")}</p>
      )}
      {!flowlet.problem && (
        <p className="muted">
          {update
            ? t("Die neue Version lädt erst, wenn du sie in den Einstellungen aktivierst. Neue Berechtigungen gibt danach jemand im Block frei.", "The new version loads only once you activate it in the settings. New permissions are then approved in the block.")
            : t("Berechtigungen gibt frei, wer den ersten Block einfügt. Bis dahin lädt das Flowlet nicht.", "Whoever inserts the first block approves the permissions. Until then the Flowlet does not load.")}
        </p>
      )}
      {!flowlet.problem && refusal && (
        <p className="marketplace-error" role="alert">
          {refusal}
        </p>
      )}
    </>
  );
}
