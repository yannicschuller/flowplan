import { ApiError, friendlyError } from "@/modules/ui/ui/ui";

export function calendarError(error: Error | undefined) {
  return error instanceof ApiError && error.message ? error.message : friendlyError(error instanceof TypeError ? error : undefined);
}
