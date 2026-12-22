// "Abmelden" for newsletters (docs/specs/mail.md "Organising"): the
// List-Unsubscribe header (RFC 2369) and List-Unsubscribe-Post (RFC 8058).
// A mailto: address is answered with a mail through the send queue, exactly
// with the subject and text the header asks for (RFC 6068) – nothing else
// of the person goes with it. An https: address is opened in a new tab
// without a referrer: the browser's security policy of Flowplan's pages
// allows connections only to Flowplan's own server, and the link is never
// handed to that server, so the one-click POST of RFC 8058 is not sent
// from here. Pure, for tests/mail-organise.test.ts.

export type MailtoUnsubscribe = { address: string; subject: string; body: string };
export type Unsubscribe = {
  mailto: MailtoUnsubscribe | null;
  https: string | null;
  // List-Unsubscribe-Post: List-Unsubscribe=One-Click (RFC 8058) is set.
  oneClick: boolean;
  // The list's name from List-Id ("Flowplan News" <news.flowplan.org>).
  list: string;
};

const header = (headers: { key: string; value: string }[], name: string) => headers.find((h) => h.key.toLowerCase() === name.toLowerCase())?.value ?? "";

const ADDRESS = /^[^\s@<>()",;:]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}$/i;

// Control characters other than tab and line breaks.
const CONTROLS = new RegExp(String.raw`[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]`, "g");

// A mailto: URL as RFC 6068 has it: the address (one; more are left out)
// and the subject and body to send. Null for anything else.
export function parseMailto(url: string): MailtoUnsubscribe | null {
  if (!/^mailto:/i.test(url)) return null;
  const rest = url.slice(7);
  const q = rest.indexOf("?");
  let to = q < 0 ? rest : rest.slice(0, q);
  const params = new URLSearchParams(q < 0 ? "" : rest.slice(q + 1).replace(/\+/g, "%2B"));
  let address: string;
  try {
    to = decodeURIComponent(to);
    address = (to.split(",")[0] || params.get("to")?.split(",")[0] || "").trim();
  } catch {
    return null;
  }
  if (!ADDRESS.test(address)) return null;
  const clean = (value: string | null, max: number) => (value ?? "").replace(CONTROLS, "").slice(0, max);
  return { address: address.toLowerCase(), subject: clean(params.get("subject"), 200).replace(/[\r\n]+/g, " ") || "unsubscribe", body: clean(params.get("body"), 2000) };
}

export function parseUnsubscribe(headers: { key: string; value: string }[]): Unsubscribe | null {
  const value = header(headers, "List-Unsubscribe");
  if (!value) return null;
  // <url>, <url> – only what is in angle brackets counts (RFC 2369).
  const urls = [...value.replace(/\r?\n[ \t]+/g, " ").matchAll(/<([^>]+)>/g)].map((m) => m[1].replace(/\s+/g, ""));
  let mailto: MailtoUnsubscribe | null = null;
  let https: string | null = null;
  for (const url of urls) {
    if (!mailto && /^mailto:/i.test(url)) mailto = parseMailto(url);
    else if (!https && /^https:\/\//i.test(url)) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === "https:" && !parsed.username && !parsed.password) https = parsed.toString();
      } catch {}
    }
  }
  if (!mailto && !https) return null;
  const oneClick = /list-unsubscribe\s*=\s*one-click/i.test(header(headers, "List-Unsubscribe-Post"));
  const listId = header(headers, "List-Id");
  const name = /^\s*"?([^"<]*?)"?\s*</.exec(listId)?.[1]?.trim() || /<([^>]+)>/.exec(listId)?.[1] || "";
  return { mailto, https, oneClick, list: name.slice(0, 100) };
}
