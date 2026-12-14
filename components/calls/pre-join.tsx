"use client";
// Before joining a call from a page, a conversation or a meeting: the
// device check (./device-check.tsx) in the call's column, with "Beitreten"
// (the choice made here, remembered on this device) and "Direkt beitreten"
// (at once, muted with the camera off – the documented default). Closing
// the column joins nothing. Shown by the call screen while the call store
// says `prepare` (components/calls/call-store.ts).
import { useState } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { SidePanel } from "../side-panel";
import { cancelJoin, confirmJoin } from "./call-store";
import { DeviceCheck, initialJoinStart } from "./device-check";
import { avatarPicture } from "../ui";
import type { JoinStart } from "./call-session";

export function PreJoinPanel({ self }: { self: { id: string; name: string } }) {
  const t = useT();
  const [value, setValue] = useState<JoinStart>(() => initialJoinStart(true));
  const [busy, setBusy] = useState(false);
  const join = (start: JoinStart | null) => {
    setBusy(true);
    void confirmJoin(start);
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
      <div className="pre-join" aria-label={t("Gerätetest", "Device check")} role="region">
        <p className="pre-join-intro">{t("Prüf kurz Kamera, Mikrofon und Lautsprecher – und wie du beitrittst.", "A quick check of camera, microphone and speaker – and how you join.")}</p>
        <DeviceCheck value={value} onChange={setValue} remember name={self.name} picture={avatarPicture(self.id)} />
        <div className="pre-join-actions">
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
