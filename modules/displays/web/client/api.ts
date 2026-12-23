// The requests of the display (docs/specs/displays.md). The token is an
// HttpOnly cookie: this page never sees it.
import type { JsonValue } from "@/modules/shared/json-value";

export type Answer = { status: number; data: any; etag: string | null; headers: Headers };
export class Failure extends Error {
  // status 0: the server could not be reached.
  constructor(
    public status: number,
    public code: string,
    message: string,
    public data: any = null,
    public retryAfter = 0,
  ) {
    super(message);
  }
}
// What a "catch" holds: a refusal as it is, an error of the page itself with
// the status -1, which is no answer of the server.
export const failureOf = (cause: unknown) => (cause instanceof Failure ? cause : new Failure(-1, "error", cause instanceof Error ? cause.message : String(cause)));
// Nobody reads it on a television, but a remote console does.
export const report = (error: Error) => console.error("Display:", error);
export const isText = (value: JsonValue | undefined): value is string => typeof value === "string";
let lang = "en";
export function setRequestLang(next: string) {
  lang = next;
}
export const address = (path: string) => `/api/display/${path}${path.indexOf("?") < 0 ? "?" : "&"}lang=${encodeURIComponent(lang)}`;

const TIMEOUT_MS = 20_000;
export async function request(method: string, path: string, options: { body?: unknown; key?: string; etag?: string | null } = {}): Promise<Answer> {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
  try {
    let response: Response, data: any;
    try {
      response = await fetch(address(path), {
        method,
        // Named: older browsers send no cookies on their own.
        credentials: "same-origin",
        cache: "no-store",
        signal: control.signal,
        headers: {
          ...(options.body !== undefined && { "Content-Type": "application/json" }),
          ...(!!options.key && { "Idempotency-Key": options.key }),
          ...(!!options.etag && { "If-None-Match": options.etag }),
        },
        ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
      });
      const text = response.status === 304 ? "" : await response.text();
      data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        // A proxy's error page.
        if (response.ok) throw new Error("no JSON");
      }
    } catch {
      throw new Failure(0, "offline", "");
    }
    if (!response.ok && response.status !== 304)
      throw new Failure(response.status, String((data && data.code) || response.status), String((data && data.error) || ""), data, Number(response.headers.get("Retry-After")) || 0);
    return { status: response.status, data, etag: response.headers.get("ETag"), headers: response.headers };
  } finally {
    clearTimeout(timer);
  }
}

// crypto.randomUUID exists only in newer browsers and over HTTPS.
export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => (byte + 256).toString(16).slice(1)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
