import { connectDesktop, installHistory, installMouseButtons } from "@/modules/settings-kit/history-nav";
import { addBackCloser, installAppBack } from "@/modules/settings-kit/app-back";
import { installPhoneBack } from "@/modules/settings-kit/phone-back";
import { firstRun, installAppShortcuts } from "@/modules/mobile/app-shortcuts";
import { desktopApp, inDesktopApp, nativeApp, nativeSignedIn } from "@/modules/ui/native-app";
import { holdViewTransitions } from "@/modules/app-shell/view-transition";
import { actionLabel } from "../shortcut-labels";
import { TABLET_UP_MEDIA } from "@/modules/ui/phone-media";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "./use-shell-frames";
import type { ShortcutState } from "../shortcuts/use-shortcut-state";
export function useAppChrome({ env, frames, shortcutState }: { env: ShellEnvironment; frames: ShellFrames; shortcutState: ShortcutState }) {
  "use no memo";
  const { t } = env;
  const { desktopCollapsed, mainRef, mobile, setMobile } = frames;
  const { shortcutRef } = shortcutState;
  // "Back" in the apps (swipe from the edge, Android's back): closes what is
  // open, then goes up and to the place before (modules/settings-kit/app-back.ts). In a
  // browser on phones the same for what is open (modules/settings-kit/phone-back.ts).
  // The page after a sign-in tells the app once that it is there.
  useSubscription(() => {
    nativeSignedIn();
    return nativeApp() ? installAppBack() : installPhoneBack();
  }, []);
  // Back and forward (#125, modules/settings-kit/history-nav.ts): the arrows in the top bar
  // follow the tab's history; the desktop app's menu, swipe and mouse
  // buttons come through its bridge. Once per command, also when the key
  // event and the app's menu both report it (firstRun).
  useSubscription(() => {
    const stop = installHistory();
    const run = (command: "back" | "forward") => {
      if (firstRun(command)) shortcutRef.current(command);
    };
    connectDesktop(desktopApp()?.history, run);
    const stopMouse = inDesktopApp() ? installMouseButtons(run) : () => {};
    return () => {
      stop();
      stopMouse();
    };
  }, [shortcutRef]);
  // The apps' hardware keyboard: the shortcuts as key commands, listed when
  // ⌘ is held on the iPad (modules/mobile/app-shortcuts.ts).
  useSubscription(
    () =>
      installAppShortcuts(
        (action) => shortcutRef.current(action),
        (action) => (action === "shortcuts" ? t("Tastenkürzel", "Keyboard shortcuts") : actionLabel(action, t)),
      ),
    [shortcutRef, t],
  );
  // The navigation drawer on phones closes on back like a dialog.
  useSubscription(() => (mobile ? addBackCloser(() => setMobile(false)) : () => {}), [mobile, setMobile]);
  // While it is open, and until it has slid out (0.18 s, app/globals.css),
  // screens and pages change without a view transition: on iOS one that
  // captured the page while the drawer slid out of it (Einstellungen in the
  // drawer) left WebKit with a stale picture of the drawer, and the next
  // "Navigation" dimmed the page with the drawer still off screen. The
  // drawer's own slide is the animation (modules/app-shell/view-transition.ts).
  useSubscription(() => {
    if (!mobile) return () => {};
    const release = holdViewTransitions();
    return () => { window.setTimeout(release, 250); };
  }, [mobile]);
  // It exists in the phone layout (≤ 767 px, app/globals.css) and over the
  // page on wider windows whose sidebar is collapsed (#285): when the window
  // gets wider while it is open (a foldable such as iPhone Duo opens, the
  // phone turns, a window grows) and the sidebar is docked there, the
  // sidebar takes over, and the drawer closes – instead of staying open
  // unseen, taking the next "back" and coming back when the window narrows
  // again. The same when the collapsed sidebar is docked again.
  useSubscription(() => {
    if (!mobile) return () => {};
    const wide = matchMedia(TABLET_UP_MEDIA);
    const close = () => {
      if (wide.matches && !desktopCollapsed) setMobile(false);
    };
    close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [mobile, desktopCollapsed, setMobile]);
  // Open, the drawer is the place to be: focus moves into it (the page
  // beside it is inert, see .main below), and back to the page when it
  // closes with the focus still in it.
  useSubscription(() => {
    if (!mobile) return () => {};
    const sidebar = document.querySelector<HTMLElement>(".app-shell > .sidebar");
    const main = mainRef.current;
    if (sidebar && !sidebar.contains(document.activeElement)) sidebar.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (!active || active === document.body || sidebar?.contains(active)) main?.focus({ preventScroll: true });
    };
  }, [mobile, mainRef]);
}
