// Requests of the booking pages (#1655): no session, errors as sentences.
import { tr } from "@/lib/locale-tag";
import { serverAsk } from "@/lib/server-fetch";

export class AskError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function ask<T>(path: string, body?: unknown): Promise<T> {
  try {
    return (await serverAsk<object>(tr, `/api/book/${path}`, body)) as T;
  } catch (e) {
    const { message, status } = e as Error & { status?: number };
    // 0: no answer at all.
    throw new AskError(message, status ?? 0);
  }
}
