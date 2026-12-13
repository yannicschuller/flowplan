import { z } from "zod";
import { useRef, useState } from "react";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { ApiError } from "@/modules/ui/ui/ui";

export function publishingError(cause: unknown, ...secrets: string[]) {
  const detail = cause instanceof ApiError && cause.status < 500 ? cause.message : "";
  if (!detail.trim() || /(?:[a-z]+:)?\/\/|\/(?:api|share)\//i.test(detail) || secrets.some((secret) => secret && detail.includes(secret)))
    return tr("Das hat nicht geklappt.", "That did not work.");
  return serverMessage(detail);
}

export function checkShareResponse(response: Response, data: { error?: string } | null) {
  if (!response.ok) throw new ApiError(z.string().safeParse(data?.error).data ?? "", response.status);
}

export function usePublishingAction(scope: string) {
  type Session = { scope: string; pending?: AbortController };
  const current = useRef<Session | null>(null);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  useLayoutSync(() => {
    const session: Session = { scope };
    current.current = session;
    return () => {
      current.current = null;
      session.pending?.abort();
      if (session.pending) setPendingScope(null);
    };
  }, [scope]);
  function begin() {
    const session = current.current;
    if (!session || session.scope !== scope || session.pending) return;
    session.pending = new AbortController();
    setPendingScope(scope);
    return session.pending.signal;
  }
  function finish(signal: AbortSignal) {
    const session = current.current;
    if (session?.pending?.signal !== signal) return;
    session.pending = undefined;
    setPendingScope(null);
  }
  function cancel() {
    const pending = current.current?.pending;
    if (!pending) return;
    pending.abort();
    finish(pending.signal);
  }
  return { busy: pendingScope === scope, begin, finish, cancel };
}
