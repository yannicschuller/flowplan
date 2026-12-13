import { errorMessage } from "@/modules/platform/error-message";
import { tr } from "@/modules/i18n/locale-tag";

export function aiError(cause: unknown, secret?: string | null) {
  const message = cause instanceof Error ? errorMessage(cause) : undefined;
  if (!message?.trim() || /https?:\/\/|\bBearer\s+|\bsk-[\w-]+/i.test(message) || (secret && message.includes(secret))) {
    return tr("Das hat nicht geklappt.", "That did not work.");
  }
  return message;
}
