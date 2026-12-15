"use client";
// Before joining a call from a page, a conversation or a meeting: the
// device check (./device-check.tsx) in the call's column, with "Beitreten"
// (the choice made here, remembered on this device) and "Direkt beitreten"
// (at once, muted with the camera off – the documented default). Closing
// the column joins nothing. Shown by the call screen while the call store
// says `prepare` (modules/calls/ui/call-store.ts).
import { useState } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { showError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { SidePanel } from "@/modules/settings-kit/ui/side-panel";
import { activeCall, cancelJoin, closeCall, confirmJoin } from "./call-store";
import { DeviceCheck, initialJoinStart } from "./device-check";
import { useAvatarPicture } from "@/modules/ui/ui/ui";
import type { JoinStart } from "./call-session";

export function PreJoinPanel({ self }: { self: { id: string; name: string } }) {
  const t = useT();
  // The profile picture while the camera is off (#1125).
  const picture = useAvatarPicture(self.id);
  const [value, setValue] = useState<JoinStart>(() => initialJoinStart(true));
  const [busy, setBusy] = useState(false);
  const join = (start: JoinStart | null) => {
    setBusy(true);
    const joining = confirmJoin(start);
    const pending = activeCall();
    joining.catch(() => {
      setBusy(false);
      if (pending && !pending.session && !pending.prepare && activeCall() === pending) {
        closeCall().catch(() => console.warn("Call cleanup failed"));
      }
      showError("unknown");
    });
  };
  return (
    <SidePanel
      kind="call"
      owner="call"
      label={t("Anruf", "Call")}
      title={t("Vor dem Beitreten", "Before you join")}
      icon={<PhoneCall size={18} className="side-panel-icon" aria-hidden />}
      onClose={cancelJoin}
    >
      <div className="pre-join flex min-h-full flex-col gap-4 px-4 pt-3 pb-0" aria-label={t("Gerätetest", "Device check")} role="region">
        <p className="m-0 text-md leading-normal text-secondary-text">{t("Prüf kurz Kamera, Mikrofon und Lautsprecher – und wie du beitrittst.", "A quick check of camera, microphone and speaker – and how you join.")}</p>
        <DeviceCheck value={value} onChange={setValue} remember name={self.name} picture={picture} />
        <div className="no-select position-sticky bottom-0 z-1 -mx-4 mt-auto mb-0 flex flex-wrap justify-end gap-2 border-t border-t-border bg-background px-4 pt-3 pb-[calc(0.75rem+var(--safe-bottom,0rem))] [&_.button.primary]:flex-auto">
          <button type="button" className="button" disabled={busy} onClick={() => join(null)}>
            {t("Direkt beitreten", "Join right away")}
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={() => join(value)}>
            <PhoneCall size={16} aria-hidden /> {t("Beitreten", "Join")}
          </button>
        </div>
      </div>
    </SidePanel>
  );
}
