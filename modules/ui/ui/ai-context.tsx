"use client";
// The AI status of the open workspace (bootstrap → ai) for the writing
// assistant and the summaries, wherever they appear: the editor, the text
// menu, the page menu, databases and records. Entry points are hidden when
// the feature is not usable for this person and disabled with a hint on
// pages the AI may not read.
//
// On the Flowplan apps for iPhone, iPad and Mac some features also run on
// the device (Apple's model, modules/ui/device.ts): entry points that pass
// { device: true } appear there even without the server's AI.
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useSubscription } from "./effects";
import { Cloud, DeviceMobile, HardDrives } from "@phosphor-icons/react";
import { aiLocale } from "@/modules/i18n/i18n";
import { AI_PROVIDER_NAMES, AI_PROVIDER_NAMES_EN, type AiFeature, type AiStatus } from "@/modules/shared/features";
import { aiPageReadable, aiUsable } from "@/modules/ui/ai-usable";
import { aiRoute, checkDeviceAi, DEVICE_MODEL_NAME, deviceAiState, deviceModel, subscribeDeviceAi, type AiRoute, type DeviceAiState } from "@/modules/ui/device";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { AiModelSelect } from "./ai-model-choice";
import { cn } from "@/modules/ui/cn";

type AiContextValue = { status: AiStatus | null; workspaceId: string | null };
const AiContext = createContext<AiContextValue>({ status: null, workspaceId: null });

export function AiProvider({ status, workspaceId, children }: AiContextValue & { children: ReactNode }) {
  // The same value while the status is: every render of the app (opening
  // the navigation, #1314) otherwise rendered every reader again, the open
  // document's editor among them.
  const value = useMemo(() => ({ status, workspaceId }), [status, workspaceId]);
  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}
export function useAi() {
  return useContext(AiContext);
}

// "hidden": no entry point; "blocked": shown but disabled (the hint says
// why); "ok": usable.
export type AiAvailability = "hidden" | "blocked" | "ok";
export function useAiAvailability(feature: AiFeature, pageId: string | null | undefined, options?: { device?: boolean; encrypted?: boolean }): AiAvailability {
  const { status } = useAi();
  const route = useAiRoute(feature, pageId, { ...options, status, enabled: !!options?.device });
  if (options?.device) return route.availability;
  if (!aiUsable(status, feature)) return "hidden";
  return pageId && !aiPageReadable(status, pageId) ? "blocked" : "ok";
}

// Whether this device can run Apple's model (asked once the server allows
// it here, again when the app comes back to the foreground).
const SERVER_STATE: DeviceAiState = { bridge: false, checked: false, availability: null };
const serverState = () => SERVER_STATE;
function watchDeviceAi() {
  checkDeviceAi().catch((error) => {
    throw error;
  });
  const again = async () => {
    if (document.visibilityState === "visible") await checkDeviceAi(true);
  };
  document.addEventListener("visibilitychange", again);
  return () => document.removeEventListener("visibilitychange", again);
}
export function useDeviceAi(wanted: boolean): DeviceAiState {
  const state = useSyncExternalStore(subscribeDeviceAi, deviceAiState, serverState);
  useSubscription(() => (wanted ? watchDeviceAi() : () => {}), [wanted]);
  return state;
}
// Where an action runs (modules/ai/device.ts aiRoute). With enabled: false the
// device is never asked (the server alone decides).
export function useAiRoute(
  feature: AiFeature,
  pageId: string | null | undefined,
  options: { encrypted?: boolean; status?: AiStatus | null; enabled?: boolean } = {},
): AiRoute {
  const context = useAi();
  const locale = aiLocale(useLocale());
  const status = options.status === undefined ? context.status : options.status;
  const wanted = options.enabled !== false && !!status?.device?.features[feature];
  const device = useDeviceAi(wanted);
  return aiRoute({ status, feature, pageId, encrypted: options.encrypted, device: wanted ? device.availability : null, locale });
}
export const useAiBlockedHint = () => {
  const t = useT();
  return t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page");
};

// "Ollama · llama3.1 · lokal" / "OpenAI-kompatibel · gpt-4.1 · Daten gehen
// an api.openai.com" – where the text goes, shown wherever AI runs.
export function aiProviderFooter(provider: AiStatus["provider"], t: (de: string, en: string) => string) {
  if (!provider) return t("Kein KI-Anbieter", "No AI provider");
  const name = t(AI_PROVIDER_NAMES[provider.kind], AI_PROVIDER_NAMES_EN[provider.kind]);
  const parts = [name, provider.model].filter(Boolean);
  return `${parts.join(" · ")} · ${provider.local ? t("lokal", "local") : t(`Daten gehen an ${provider.host || name}`, `Data goes to ${provider.host || name}`)}`;
}
// "Auf diesem Gerät": a blue pill. ai-device-chip is the hook of the specs and
// of the writer's job line (app/globals.css .ai-writer-job .ai-device-chip).
const DEVICE_CHIP =
  "ai-device-chip inline-flex flex-none items-center gap-1 rounded-[62.4375rem] bg-blue-light px-1.75 py-px text-xs leading-[1.125rem] font-semibold whitespace-nowrap text-primary";
// The provider line under an AI result: icon, text cut with an ellipsis, a
// line above. ai-footer (and device) are hooks of the specs. External: the
// data leaves the server, the icon in the signal colour.
const FOOTER =
  "ai-footer m-0 flex items-center gap-1.5 border-t border-t-border pt-1.5 text-xs-plus text-muted-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap";
const EXTERNAL = "[&_svg]:text-signal";

// Where a result came from: the device's own model (Apple Intelligence,
// Gemini Nano on Android).
export function DeviceAiChip() {
  const t = useT();
  const name = DEVICE_MODEL_NAME[deviceModel()];
  return (
    <span className={DEVICE_CHIP} title={t(`Mit ${name} auf diesem Gerät erstellt – der Text hat das Gerät nicht verlassen.`, `Made with ${name} on this device – the text did not leave the device.`)}>
      <DeviceMobile size={12} weight="bold" aria-hidden />
      {t("Auf diesem Gerät", "On this device")}
    </span>
  );
}

export function AiProviderFooter({ device = false }: { device?: boolean }) {
  const t = useT();
  const { status } = useAi();
  if (device)
    return (
      <p className={cn(FOOTER, "device [&_svg]:text-primary")} title={t("Der Text verlässt das Gerät nicht.", "The text does not leave the device.")}>
        <DeviceMobile size={13} aria-hidden />
        <span>{t(`${DEVICE_MODEL_NAME[deviceModel()]} · nur auf diesem Gerät`, `${DEVICE_MODEL_NAME[deviceModel()]} · only on this device`)}</span>
      </p>
    );
  const provider = status?.provider || null;
  const Icon = provider?.local ? HardDrives : Cloud;
  // Several models allowed (#538): the model can be picked right here.
  if (provider?.choice)
    return (
      <div className={cn(FOOTER, "flex-wrap [&>span]:min-w-0", !provider.local && EXTERNAL)}>
        <Icon size={13} aria-hidden />
        <span>{aiProviderFooter({ ...provider, model: "" }, t)}</span>
        <AiModelSelect className="ml-auto h-6 max-w-full px-1.5 py-0 text-xs-plus" current={provider.model} choice={provider.choice} label={t("Modell", "Model")} />
      </div>
    );
  return (
    <p className={cn(FOOTER, provider && !provider.local && EXTERNAL)}>
      <Icon size={13} aria-hidden />
      <span>{aiProviderFooter(provider, t)}</span>
    </p>
  );
}
