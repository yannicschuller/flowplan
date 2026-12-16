// What every provider of the image library (#831, #1128, modules/files/image-library.ts)
// offers: modules/files/image-provider-pexels.ts, -pixabay.ts and -openverse.ts. A
// provider only builds addresses and reads answers; every request goes
// through the library's fetch (ctx.get), which first checks the address
// against the provider's allow-list (allowedUrl) and then asks the host
// through the SSRF-safe fetch, without redirects.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import type { CoverCredit, CoverProvider } from "@/modules/ui/cover-credit";

export type ProviderId = CoverProvider;
export const PROVIDERS: readonly ProviderId[] = ["pexels", "pixabay", "openverse"];

export type LibraryAnswer = { status: number; type: string; data: Buffer };
export type LibraryRequest = { headers: Record<string, string>; maxBytes: number; timeout: number; accept: string; method?: "GET" | "POST"; body?: string };
export type LibraryFetch = (url: string, options: LibraryRequest) => Promise<LibraryAnswer>;
export type GetOptions = { headers?: Record<string, string>; maxBytes: number; timeout: number; accept: string; method?: "GET" | "POST"; body?: string };

// A picture as the server knows it: `src` names its thumbnail for
// GET /api/image-library/thumb (checked again there), `downloads` are the
// addresses to take the picture from, best first – never sent to browsers.
export type ProviderPhoto = {
  id: number | string;
  width: number;
  height: number;
  alt: string;
  color: string;
  src: string;
  downloads: string[];
  credit: CoverCredit;
};
export type ProviderList = { photos: ProviderPhoto[]; more: boolean };

export type ProviderContext = {
  // The provider's API key ("" for Openverse, whose optional credentials
  // come from the environment).
  key: string;
  get: (url: string, options: GetOptions) => Promise<LibraryAnswer>;
};

export type ImageProvider = {
  id: ProviderId;
  label: string;
  apiHost: string;
  // Results per page and the last page offered.
  maxPage: number;
  // How long the answers of a search and of a single picture are kept –
  // they are the same for everyone (Pixabay asks for 24 hours).
  listCacheMs: number;
  photoCacheMs: number;
  allowedUrl: (raw: string) => boolean;
  // One page of results; without a query the provider's own selection.
  list: (ctx: ProviderContext, query: string, page: number) => Promise<ProviderList>;
  // The id a browser sends for an import, checked.
  photoId: z.ZodType<number | string>;
  photo: (ctx: ProviderContext, id: number | string) => Promise<ProviderPhoto | null>;
  // The address of a thumbnail from a result's `src`, or null.
  thumbnailUrl: (src: string) => string | null;
  // Headers for a thumbnail or picture request (Openverse's token for its
  // own thumbnails); none by default – keys go only to the API.
  pictureHeaders?: (ctx: ProviderContext, url: string) => Promise<Record<string, string>>;
  // Whether an answer says the key (or credentials) were refused.
  keyRefused: (answer: LibraryAnswer) => boolean;
};

// The parts of an https address, or null for anything else (credentials,
// ports, other schemes).
export function httpsUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
}
export const clip = (value: z.JSONType | undefined, max: number) =>
  (z.string().safeParse(value).data ?? "")
    .replace(new RegExp(String.raw`[\u0000-\u001F\u007F]`, "g"), " ")
    .trim()
    .slice(0, max);
export const size = (value: z.JSONType | undefined) => Math.max(0, Math.round(z.number().safeParse(value).data ?? 0));
export function parseJson(answer: LibraryAnswer): z.JSONType {
  try {
    return JSON.parse(answer.data.toString("utf8"));
  } catch {
    return null;
  }
}
export const noAnswer = (host: string) => new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host });
