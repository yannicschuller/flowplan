// "Links prüfen" (#1176): what the link check of a database says about a
// record's link. Shared by the server (modules/api/link-check.ts) and the dialog
// (modules/databases/ui/link-check.tsx); no Node APIs here.

// ok: the address answers. redirected: it moved for good, `address` is where
// to. broken: there is nothing (404, 410, or no such name). unclear: anything
// else – a login, a timeout, a server that refuses programs –, never broken.
export const LINK_STATES = ["broken", "redirected", "unclear", "ok"] as const;
export type LinkState = (typeof LINK_STATES)[number];
export type LinkReason =
  | "gone" // 404, 410
  | "name" // the name does not exist
  | "login" // 401, 407
  | "blocked" // 403, 429 …: the site answers people, not programs
  | "server" // another error of the site
  | "timeout"
  | "connection" // refused, reset, unreachable
  | "certificate"
  | "redirects" // too many of them
  | "internal" // a private address: never asked
  | "unsupported"; // no http(s) address, credentials in it, an unusual port
export type LinkResult = {
  rowId: string;
  // The property's value as it was checked: a change applies only while the
  // record still has it.
  value: string;
  state: LinkState;
  reason?: LinkReason;
  // The HTTP status, where there was an answer.
  status?: number;
  // redirected: the new address.
  address?: string;
  // The new address is only the site's start page: often what a site does
  // with content it no longer has, so "take over all" leaves it out.
  home?: true;
};
export type LinkCheckAnswer = {
  results: LinkResult[];
  // Records whose links the call did not get to (slow sites): ask again.
  later: string[];
};

// Records in one call, calls of one person in an hour, and links in one run
// of the dialog.
export const LINK_CHECK_BATCH = 20;
export const LINK_CHECKS_PER_HOUR = 150;
export const LINK_CHECK_MAX = 2000;
// Records per call that writes results (modules/api/link-check-write.ts).
export const LINK_WRITE_BATCH = 500;

// The options written into a select property.
// i18n-table: 1 – [German, English] pairs
export const LINK_STATE_NAMES = {
  ok: ["Erreichbar", "Reachable"],
  redirected: ["Umgeleitet", "Redirected"],
  broken: ["Defekt", "Broken"],
  unclear: ["Unklar", "Unclear"],
} satisfies Record<LinkState, [string, string]>;
