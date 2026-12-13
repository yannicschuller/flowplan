import { z } from "zod";

const withStatus = z.object({ status: z.number().nullish() });
const withMessage = z.object({ message: z.string() });
const zodFailure = z.object({ name: z.literal("ZodError") });

export function rejectionStatus(cause: unknown) {
  const result = withStatus.safeParse(cause);
  if (!result.success) throw new TypeError("Invalid rejection status");
  return result.data.status;
}

export function rejectionMessage(cause: unknown) {
  const result = withMessage.safeParse(cause);
  if (!result.success) throw new TypeError("Invalid rejection message");
  return result.data.message;
}

export function isZodRejection(cause: unknown) {
  return zodFailure.safeParse(cause).success;
}

export function hasStatus(cause: unknown, ...expected: number[]) {
  const status = withStatus.safeParse(cause).data?.status;
  return status != null && expected.includes(status);
}

export function zodOrBadRequest(cause: unknown) {
  return isZodRejection(cause) || hasStatus(cause, 400);
}

export function statusOrZod(expected: number) {
  return (cause: unknown) => hasStatus(cause, expected) || (expected === 400 && isZodRejection(cause));
}
