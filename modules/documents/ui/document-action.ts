import { useCallback, useMemo, useRef } from "react";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { showToast } from "@/modules/ui/ui/toast";
import { ApiError } from "@/modules/ui/ui/ui";

export function documentError(cause: unknown, ...privateText: string[]) {
  const detail = cause instanceof ApiError && cause.status >= 400 && cause.status < 500 ? cause.message : "";
  if (!detail || /https?:\/\//i.test(detail) || privateText.some((value) => value && detail.includes(value)))
    return tr("Das hat nicht geklappt.", "That did not work.");
  return serverMessage(detail);
}

export function documentFailed(cause: unknown) {
  showToast({ tone: "error", text: documentError(cause) });
}

export function useDocumentScope(key: string) {
  const scope = useMemo(() => ({ key }), [key]);
  const active = useRef<typeof scope | null>(null);
  useLayoutSync(() => {
    active.current = scope;
    return () => { active.current = null; };
  }, [scope]);
  return useCallback(() => active.current === scope && !!scope.key, [scope]);
}
