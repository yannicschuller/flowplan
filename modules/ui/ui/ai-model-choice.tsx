"use client";
// Choosing the model (#538): when a person's groups and roles allow more
// than one model of the instance's provider (AiStatus.provider.choice,
// modules/ai/model-policy.ts), the AI panel, the writing assistant, the AI
// actions and Einstellungen → KI let them pick one. The choice is stored on
// the server (command ai.settings { instanceModel }) and applies at once to
// every feature, on every device; workflows keep the default. The server
// checks it against the allowed set – the browser only offers.
import { errorMessage } from "@/modules/platform/error-message";
import { useId, useState } from "react";
import { api } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { cn } from "@/modules/ui/cn";
import { modelDisplayName, modelFamilyName } from "@/modules/shared/ask-suggestions";
import type { AiStatus } from "@/modules/shared/features";
import type { ModelTier } from "@/modules/shared/quota-shared";

type T = (de: string, en: string) => string;
export type AiModelChoiceInfo = NonNullable<NonNullable<AiStatus["provider"]>["choice"]>;

// i18n-table: 1 – [German, English] pairs
const TIER_HINTS = {
  fast: ["schnell & günstig", "fast & low-cost"],
  balanced: ["ausgewogen", "balanced"],
  strong: ["am stärksten", "most capable"],
} satisfies Record<ModelTier, readonly [string, string]>;
export const tierHint = (tier: ModelTier, t: T) => t(TIER_HINTS[tier][0], TIER_HINTS[tier][1]);
const nameOf = (model: string) => modelDisplayName(model) || model;

// A model rule with the choice (#538): "Bis Opus – frei wählbar" – that
// model or one of the instance's smaller ones, the person's choice.
export const upToLabel = (model: string, t: T) => {
  const name = modelFamilyName(model);
  return t(`Bis ${name} – frei wählbar`, `Up to ${name} – your choice`);
};

// Tell the workspace to load the AI status again (modules/app-shell/ui/workspace-app.tsx).
export const announceAiChange = () => window.dispatchEvent(new Event("flowplan:ai-changed"));

// Stores the choice ('' = the default) and announces it.
async function storeChoice(model: string, choice: AiModelChoiceInfo) {
  await api("/api/command", { action: "ai.settings", instanceModel: model === choice.default ? "" : model });
  announceAiChange();
}

// The picked model shows at once and stays until the AI status has it.
function useChoice(current: string, choice: AiModelChoiceInfo, onChanged?: () => void | Promise<void>) {
  const [picked, setPicked] = useState<{ current: string; model: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (picked && picked.current !== current) setPicked(null);
  const pick = async (model: string) => {
    if (model === (picked?.model ?? current)) return;
    setPicked({ current, model });
    setBusy(true);
    setError("");
    try {
      await storeChoice(model, choice);
      await onChanged?.();
    } catch (e) {
      setPicked(null);
      setError(errorMessage(e) ?? "");
    } finally {
      setBusy(false);
    }
  };
  return { value: picked?.model ?? current, busy, error, pick };
}

// The model choice in the AI panel's model details (#538): the group and a
// model as a row with its radio (chosen: blue tint, on dark the hover
// colour).
const MODEL_CHOICE = "mx-0 mt-0 mb-2.5 display-grid min-w-0 gap-0.5 border-x-0 border-t-0 border-b [border-style:none_none_solid] border-x-current border-t-current border-b-border px-0 pt-0 pb-2.5";
const OPTION = "m-0 flex cursor-pointer flex-row items-start gap-2 rounded-[0.5rem] px-2 py-1.5 text-foreground focus-within:shadow-focus-ring";
const OPTION_INPUT = "mx-0 mt-0.5 mb-0 h-4 w-4 flex-none p-0 accent-primary focus:shadow-off";
// An error of the choice; the class last, as the selection rule of the old
// CSS takes elements whose class attribute ends in "-error" (app/globals.css).
const ERROR = "mx-0 mt-1 mb-0 text-sm text-danger ai-model-choice-error";

// The quota note: a smaller model stretches a quota that counts cost.
function QuotaNote({ choice }: { choice: AiModelChoiceInfo }) {
  const t = useT();
  if (!choice.costQuota) return null;
  return <p className="mx-0 mt-1 mb-0 text-sm text-secondary-text">{t("Dein Kontingent zählt Kosten – mit kleineren Modellen reicht es länger.", "Your quota counts cost – smaller models make it last longer.")}</p>;
}

// A radio group: in the AI panel's model details.
export function AiModelRadios({ current, choice, onChanged }: { current: string; choice: AiModelChoiceInfo; onChanged?: () => void | Promise<void> }) {
  const t = useT();
  const name = useId();
  const { value, busy, error, pick } = useChoice(current, choice, onChanged);
  return (
    <fieldset className={MODEL_CHOICE} aria-busy={busy || undefined}>
      <legend className="mb-1 p-0 text-sm text-muted-foreground">{t("Modell wählen", "Choose the model")}</legend>
      {choice.models.map((m) => (
        <label key={m.model} className={cn(OPTION, value === m.model ? "bg-blue-light dark:bg-hover" : "hover:bg-hover")}>
          <input className={OPTION_INPUT} type="radio" name={name} value={m.model} checked={value === m.model} onChange={async () => { await pick(m.model); }} />
          <span className="display-grid min-w-0">
            <span className="font-medium wrap-anywhere">
              {nameOf(m.model)}
              {m.model === choice.default && <small className="font-normal text-muted-foreground">{t(" · Standard", " · default")}</small>}
            </span>
            <small className="text-xs-plus text-muted-foreground">{tierHint(m.tier, t)}</small>
          </span>
        </label>
      ))}
      <QuotaNote choice={choice} />
      {error && (
        <p className={ERROR} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

// A compact select: beside the provider line of the writing assistant and
// the AI actions, and as "Standardmodell" in Einstellungen → KI.
export function AiModelSelect({ current, choice, id, className = "", label, onChanged }: { current: string; choice: AiModelChoiceInfo; id?: string; className?: string; label?: string; onChanged?: () => void | Promise<void> }) {
  const t = useT();
  const { value, busy, error, pick } = useChoice(current, choice, onChanged);
  return (
    <>
      <Select id={id} className={className} aria-label={id ? undefined : (label ?? t("Modell", "Model"))} value={value} aria-busy={busy || undefined} onChange={async (e) => { await pick(e.target.value); }}>
        {choice.models.map((m) => (
          <option key={m.model} value={m.model}>
            {`${nameOf(m.model)} · ${tierHint(m.tier, t)}${m.model === choice.default ? t(" (Standard)", " (default)") : ""}`}
          </option>
        ))}
      </Select>
      {error && (
        <span className={ERROR} role="alert">
          {error}
        </span>
      )}
    </>
  );
}
