// What the page with the editor and the administrators ask the server (#1664);
// what every office file on a page needs is in modules/files/office-client.ts.
import { z } from "zod";
import { postOffice } from "@/modules/files/office-client";
import { OFFICE_MODES } from "@/modules/files/office-edit";
import { isOfficeExtension } from "@/modules/shared/office-formats";
import type { OfficeSession } from "./office-sessions";
import type { OfficeCheck } from "./office-server";

const session = z.object({ name: z.string(), mode: z.enum(OFFICE_MODES), action: z.string(), origin: z.string(), token: z.string(), ttl: z.number() }) satisfies z.ZodType<OfficeSession>;
const extensions = z.array(z.string().refine(isOfficeExtension));
const check = z.object({ product: z.enum(["collabora", "onlyoffice", "other"]), edit: extensions, view: extensions, signed: z.boolean(), host: z.string() }) satisfies z.ZodType<OfficeCheck>;

export const openOfficeFile = (fileId: string, dark: boolean) => postOffice("open", { fileId, dark }, session);
export const testOfficeServer = (url?: string) => postOffice("test", url === undefined ? {} : { url }, check);
