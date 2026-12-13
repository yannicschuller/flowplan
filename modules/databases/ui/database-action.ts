import { useCallback, useRef, useState } from "react";
import { ApiError, friendlyError, OfflineNotice, reportError } from "@/modules/ui/ui/ui";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { kindForStatus } from "@/modules/shared/error-kinds";

const privateDetail = /(?:https?:\/\/|\/api\/|\/share\/|bearer\s|token=|password=|secret=)/i;

function publicFailure(cause: unknown) {
  if (cause instanceof ApiError) {
    if (cause.status >= 400 && cause.status < 500 && !cause.transient && !privateDetail.test(cause.message)) return cause;
    return { kind: kindForStatus(cause.status) };
  }
  if (cause instanceof OfflineNotice) return cause;
  if (cause instanceof TypeError) return { kind: "offline" };
  return { kind: "unknown" };
}

export function databaseError(cause: unknown) {
  return friendlyError(publicFailure(cause));
}

export function validationError(cause: unknown) {
  if (cause instanceof Error && cause.constructor === Error && !privateDetail.test(cause.message)) return friendlyError(cause);
  return databaseError(cause);
}

export function reportDatabaseError(cause: unknown) {
  reportError(publicFailure(cause));
}

export function reportBackgroundError(cause: unknown) {
  reportError(publicFailure(cause), { background: true, toast: true });
}

export function useDatabaseAction(onError?: (message: string) => void) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function run<T>(action: () => Promise<T>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      return await action();
    } catch (error) {
      if (onError) onError(databaseError(error));
      else reportDatabaseError(error);
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, run };
}

export function useLatestRequest(scope: string) {
  const active = useRef<{ scope: string; revision: number } | null>(null);
  useLayoutSync(() => {
    active.current = { scope, revision: 0 };
    return () => { active.current = null; };
  }, [scope]);
  return useCallback(() => {
    const session = active.current;
    if (!session || session.scope !== scope) return () => false;
    const request = ++session.revision;
    return () => session === active.current && request === session.revision;
  }, [scope]);
}
