import { tr } from "@/modules/i18n/locale-tag";

export function journalError(cause: unknown, ...secrets: string[]) {
  const detail = cause instanceof Error ? cause.message : "";
  if (!detail || /https?:\/\//i.test(detail) || secrets.some((secret) => secret && detail.includes(secret))) {
    return tr("Das hat nicht geklappt.", "That did not work.");
  }
  return detail;
}
