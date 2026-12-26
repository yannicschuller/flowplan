// What Flowplan's three office editors have in common
// (components/office/office-screen.tsx shows them).
import type { OfficeChannel } from "@/lib/office-channel";
import type { OpenedOffice } from "@/lib/office-live";

// What the screen asks of an editor.
export type OfficeEditorHandle = {
  // Gives the changes it still holds back to channel.push(), now.
  flush: () => void;
  // Everything as it is at this moment. Taken synchronously (`state` and
  // `file` may take their time, but from what was there at the call): the
  // screen only calls it when nothing is on its way, so it is the state up to
  // channel.seq. `state` is what an editor opened later starts from, `file`
  // the docx, xlsx or pptx.
  capture: () => { state: Promise<Uint8Array> | Uint8Array; file: () => Promise<Blob> };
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
