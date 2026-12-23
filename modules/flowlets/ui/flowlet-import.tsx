"use client";
// The import dialog's part for a Flowlet from the Marketplace
// (modules/editor-kit/ui/marketplace.tsx, modules/marketplace/flowlet-marketplace.ts): who published
// it, what it asks for in plain words, and what installing does in the
// chosen workspace – a new Flowlet, an update that waits to be activated,
// or why it is not possible.
import { Check, Prohibit } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { serverMessage } from "@/modules/i18n/server-message";
import { grantLabel } from "./flowlet-block";
import type { FlowletPreview } from "@/modules/flowlets/flowlet-preview";

// The paragraphs, notes and errors look like the import dialog's
// (modules/editor-kit/ui/marketplace.tsx).
const TEXT = "m-0 mb-2";
const ERROR = "m-0 mb-2 text-md text-marketplace-error dark:text-marketplace-error-dark marketplace-error";
const GRANTS = "m-0 mb-2 p-0 list-none text-md display-grid gap-1";
const GRANT = "flex items-start gap-2 min-w-0 wrap-anywhere [&>svg]:mt-0.5 [&>svg]:flex-none [&>svg]:text-muted-foreground";

export type { FlowletPreview };

export function FlowletImport({ name, flowlet, workspaceId }: { name: string; flowlet: FlowletPreview; workspaceId: string }) {
  const t = useT();
  const here = flowlet.workspaces[workspaceId];
  const update = here?.state === "update";
  const refusals = new Map<string | undefined, string>(Object.entries({
    current: t("Diese Version ist hier schon installiert.", "This version is already installed here."),
    older: t("Hier ist schon eine neuere Version installiert.", "A newer version is already installed here."),
    "other-publisher": t("Das hier installierte Flowlet stammt von jemand anderem. Es wird nicht ersetzt.", "The Flowlet installed here is by someone else. It will not be replaced."),
    blocked: t("Dieses Flowlet ist von der Administration gesperrt.", "This Flowlet is blocked by the administrators."),
  }));
  const refusal = refusals.get(here?.state);
  return (
    <>
      {flowlet.problem ? (
        <p className={ERROR} role="alert">
          {serverMessage(flowlet.problem)}
        </p>
      ) : (
        <p className={TEXT}>
          {update
            ? here.installed
              ? t(`Version ${flowlet.version} des Flowlets „${name}“ – aktiv ist Version ${here.installed}.`, `Version ${flowlet.version} of the Flowlet “${name}” – version ${here.installed} is active.`)
              : t(`Version ${flowlet.version} des Flowlets „${name}“.`, `Version ${flowlet.version} of the Flowlet “${name}”.`)
            : t(`Das Flowlet „${name}“, Version ${flowlet.version}, veröffentlicht von ${flowlet.publisher}.`, `The Flowlet “${name}”, version ${flowlet.version}, published by ${flowlet.publisher}.`)}
        </p>
      )}
      <p className={`muted ${TEXT}`}>
        {t("Blöcke:", "Blocks:")} {flowlet.blocks.map((b) => `${b.icon ? `${b.icon} ` : ""}${b.label}`).join(", ")}
      </p>
      {flowlet.grants.length ? (
        <>
          <p className={TEXT}>{t("Fragt nach:", "Asks for:")}</p>
          <ul className={GRANTS}>
            {flowlet.grants.map(({ grant, blocked }) => (
              <li key={grant} className={GRANT}>
                {blocked ? <Prohibit size={16} aria-hidden /> : <Check size={16} aria-hidden />}
                <span>
                  {grantLabel(grant, t)}
                  {here?.wider.includes(grant) && <strong> · {t("neu", "new||permission")}</strong>}
                  {blocked && <span className="muted"> · {t("von der Administration nicht erlaubt", "not allowed by the administrators")}</span>}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={TEXT}>{t("Fragt nach keinen Berechtigungen.", "Asks for no permissions.")}</p>
      )}
      {!flowlet.problem && (
        <p className={`muted ${TEXT}`}>
          {update
            ? t("Die neue Version lädt erst, wenn du sie in den Einstellungen aktivierst. Neue Berechtigungen gibt danach jemand im Block frei.", "The new version loads only once you activate it in the settings. New permissions are then approved in the block.")
            : t("Berechtigungen gibt frei, wer den ersten Block einfügt. Bis dahin lädt das Flowlet nicht.", "Whoever inserts the first block approves the permissions. Until then the Flowlet does not load.")}
        </p>
      )}
      {!flowlet.problem && refusal && (
        <p className={ERROR} role="alert">
          {refusal}
        </p>
      )}
    </>
  );
}
