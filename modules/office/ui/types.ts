// What Flowplan's three office editors have in common
// (modules/office/ui/office-screen.tsx shows them).
import type { OfficeChannel } from "@/modules/office/office-channel";
import type { OpenedOffice } from "@/modules/office/office-live";

// What else than its own file an editor makes of what is open (download.tsx
// names them): a finished file, or a page to print, of which the browser's
// print dialog makes the PDF – with real text, every font and every script.
export type OfficeFormat = "pdf" | "md" | "html" | "txt" | "csv" | "ods" | "png";
// `note` says what of the file is not in it.
export type OfficeExport = { file: Blob; extension: string; note?: string } | { print: string };
// More than a page to print can hold.
export class TooLarge extends Error {}
export type OfficeFormats = Partial<Record<OfficeFormat, (name: string) => Promise<OfficeExport>>>;

// What the screen asks of an editor.
export type OfficeEditorHandle = {
  // Gives the changes it still holds back to channel.push(), now. `all`: the
  // person goes away or wants a file; also what is still being written in a
  // cell, which that ends.
  flush: (all?: boolean) => void;
  // The docx, xlsx or pptx of what this person sees at the call, own changes
  // that are still on their way included: for a file of their own.
  copy: () => Promise<Blob>;
  // Everything as the server has it at this moment. Taken synchronously (`state` and
  // `file` may take their time, but from what was there at the call): the
  // screen only calls it when nothing is on its way, so it is the state up to
  // channel.seq. `state` is what an editor opened later starts from, `file`
  // the docx, xlsx or pptx. Once more after the editor has gone
  // (register(null)), when its last changes have come back.
  capture: () => { state: Promise<Uint8Array> | Uint8Array; file: () => Promise<Blob> };
  // As it is at the call, after flush(). What makes them is loaded then.
  formats?: OfficeFormats;
};
export type OfficeEditorProps = {
  opened: OpenedOffice;
  // One of both: the state of a session under way, or the stored file.
  start: { state: Uint8Array } | { file: ArrayBuffer };
  // Updates come through channel.on("update") in one order for everybody,
  // the own ones too (`mine`); the editor listens in its first effect and
  // calls ready() once it shows the file and listens. Then the missing
  // updates come.
  channel: OfficeChannel;
  readOnly: boolean;
  dark: boolean;
  me: { id: string; name: string };
  register: (handle: OfficeEditorHandle | null) => void;
  ready: () => void;
  // What saving would lose (charts, pivot tables …), in the person's
  // language; told before the first change.
  onLosses: (what: string[]) => void;
  onError: (message: string) => void;
};
