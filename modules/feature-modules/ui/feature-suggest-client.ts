import { serverMessage } from "@/modules/i18n/server-message";
import type { AiBlock } from "../feature-assistant/apply";

// The feature assistant's free text (#838, modules/ai/feature-suggest.ts): a
// proposal only, applied by the person with the switches. Here, not in
// modules/ai/client.ts (which re-exports it), so the assistant needs nothing
// of the AI module; the error carries the same localized message.
export async function suggestFeaturesAi(body: { text: string; locale: string; audience: "person" | "instance"; workspaceId?: string }, signal?: AbortSignal): Promise<{ blocks: AiBlock[] }> {
  const response = await fetch("/api/ai/features", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(data?.error || "Die KI-Anfrage ist fehlgeschlagen."));
  return data;
}
