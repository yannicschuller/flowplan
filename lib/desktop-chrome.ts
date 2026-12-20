// The desktop app's window frame (flowplan-desktop 1.5.0, its README
// "Window frame", contract version 1): the workspace says on every load
// that it makes room for the traffic lights in its top bar (macOS), for the
// system's window buttons over the top bar's right end with the top bar as
// the title bar (Windows and Linux, `overlay`, #1374; older apps ignore the
// key) and lets Mica show through its sidebar (Windows 11) –
// app/desktop-chrome.css does all three, keyed on the attributes the app
// sets on <html>. The app remembers
// the opt-in per profile and turns it off again for an instance that stops
// sending it (an older server). Browsers and older apps have no
// windowChrome: nothing happens.
import { desktopApp } from "./native-app";

export function optInDesktopChrome(app: { windowChrome?: { optIn?: unknown } } | undefined = desktopApp()) {
  const chrome = app?.windowChrome;
  if (!chrome || typeof chrome.optIn !== "function") return false;
  try {
    (chrome.optIn as (features: { titleBar: boolean; material: boolean; overlay: boolean }) => void)({ titleBar: true, material: true, overlay: true });
    return true;
  } catch {
    return false;
  }
}
