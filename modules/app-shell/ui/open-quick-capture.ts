import { nativeQuickCapture } from "@/modules/ui/native-app";
// Quick capture: in the iPhone/Android app its own capture sheet – the one
// of the widgets (flowplan#1042, modules/ui/native-app.ts nativeQuickCapture) –,
// in browsers and older apps the dialog (modules/capture/ui/quick-capture.tsx).
export function openQuickCapture(open: (on: boolean) => void) {
  if (!nativeQuickCapture()) open(true);
}
