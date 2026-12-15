// Quick capture's text field on phones (#1119): folded into "+ Text" under
// the title until the person opens it; this device remembers whether they
// want it open (localStorage, no setting). An open field with text stays
// open; an empty one folds again with the same control. Larger screens
// always show the field (modules/capture/ui/quick-capture.tsx).
export const CAPTURE_TEXT_OPEN_KEY = "flowplan-capture-text-open";

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

// Whether the person last left the field open on this device.
export function readCaptureTextOpen(store: Store | undefined = local()): boolean {
  try {
    return store?.getItem(CAPTURE_TEXT_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCaptureTextOpen(open: boolean, store: Store | undefined = local()) {
  try {
    store?.setItem(CAPTURE_TEXT_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* private mode or full: open for this time only */
  }
}

export type CaptureTextState = { phone: boolean; open: boolean; text: string };
// Whether the text field shows: always on larger screens; on phones when
// opened or when it holds text (an AI answer with text, too).
export const captureTextShown = ({ phone, open, text }: CaptureTextState) => !phone || open || text !== "";
// What the control under the title does: open the field, fold it (only an
// empty one), or nothing (larger screens, or a field with text).
export function captureTextToggle(state: CaptureTextState): "open" | "close" | null {
  if (!state.phone) return null;
  if (!captureTextShown(state)) return "open";
  return state.text === "" ? "close" : null;
}
