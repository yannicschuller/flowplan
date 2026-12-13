import { ApiError } from "@/modules/ui/ui/ui";
import { authMessage, authRefusal } from "./auth-action";

export function accountMessage(cause: unknown) {
  if (!(cause instanceof ApiError) || cause.transient) return authMessage(cause);
  return authRefusal(cause.status, cause.message, cause.data);
}
