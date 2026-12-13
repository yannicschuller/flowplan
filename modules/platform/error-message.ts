import { z } from "zod";

const withMessage = z.object({ message: z.string() });

export function errorMessage(cause: unknown): string | undefined {
  try {
    return withMessage.safeParse(cause).data?.message;
  } catch {
    return "Unknown error";
  }
}

export function errorText(cause: unknown): string {
  try {
    return errorMessage(cause) || String(cause);
  } catch {
    return "Unknown error";
  }
}
