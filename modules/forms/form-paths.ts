// The addresses of a form and of a customer's request (routes
// app/forms/[token], app/api/forms/[token]/… and app/ticket/[token]).
import { clientPublicBase } from "@/modules/publishing/public-pages";

export const formPagePath = (token: string) => `/forms/${encodeURIComponent(token)}`;
export const formApiPath = (token: string, sub: "" | "/challenge" | "/suggestions" = "") => `/api/forms/${encodeURIComponent(token)}${sub}`;
export const ticketPath = (token: string) => `/ticket/${encodeURIComponent(token)}`;

// The link people open in the browser: a public form on the public
// address, a form for members on this one.
export const formLink = (token: string, isPublic: boolean) =>
  `${globalThis.location === undefined ? "" : isPublic ? clientPublicBase() : location.origin}${formPagePath(token)}`;
