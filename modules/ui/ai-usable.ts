import type { AiFeature, AiStatus } from "@/modules/shared/features";

// Whether the AI is switched off in Funktionen (#1374) – by the person, the
// workspace or the instance (modules/instance/feature-modules.ts). The browser's state of
// the switches lives in modules/feature-modules/feature-modules-client.ts, a layer above
// `ui`; it registers its reading here when it loads. Until then nothing is
// switched off, as in its own state before the bootstrap.
let aiShownNow: () => boolean = () => true;
export function registerAiShown(read: () => boolean) {
  aiShownNow = read;
}
export const aiShown = () => aiShownNow();

// Whether the feature can be used (boot.ai from the bootstrap) – never with
// the AI switched off in Funktionen: then no AI entry point shows anywhere
// (tests/ai-off.test.ts). Cut out of modules/ai/client.ts, which re-exports it:
// the setup link dialog of admin shows the feature assistant only for a usable one.
export const aiUsable = (status: AiStatus | null | undefined, feature: AiFeature) => aiShown() && !!status?.features[feature]?.ok;

// Whether the AI may read this page (false: show "KI hat keinen Zugriff"). Cut verbatim out of
// modules/ai/client.ts, which re-exports it, for the on-device routes and the AI context that
// notebooks and whiteboards show.
export const aiPageReadable = (status: AiStatus | null | undefined, pageId: string) => !!status?.enabled && !status.excludedPages.includes(pageId);
