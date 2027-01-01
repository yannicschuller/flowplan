// Recently thrown request errors by their message: components that hand
// only `error.message` to an onError prop still get the right kind
// (classifyError, lib/error-kinds.ts). A file of its own: the pages before the
// sign-in (lib/server-fetch.ts) only remember, they classify nothing.
type Remembered = { status: number; transient: boolean; explained: boolean; at: number };
const recent = new Map<string, Remembered>();
export function rememberError(message: string, status: number, transient = false, explained = false) {
  recent.delete(message);
  recent.set(message, { status, transient, explained, at: Date.now() });
  if (recent.size > 30) recent.delete(recent.keys().next().value!);
}
export function recallError(message: string) {
  const hit = recent.get(message);
  return hit && Date.now() - hit.at < 120_000 ? hit : null;
}
