// What the page with the editor and the administrators ask the server (#1664);
// what every office file on a page needs is in modules/files/office-client.ts.
import { postOffice } from "@/modules/files/office-client";
import type { OfficeSession } from "./office-sessions";
import type { OfficeCheck } from "./office-server";

export const openOfficeFile = (fileId: string, dark: boolean) => postOffice<OfficeSession>("open", { fileId, dark });
export const testOfficeServer = (url?: string) => postOffice<OfficeCheck>("test", url === undefined ? {} : { url });
