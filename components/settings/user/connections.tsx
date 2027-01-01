"use client";
// Settings → Kalender & Issues: one list of the connected calendars (Google,
// Microsoft, CalDAV and the device calendars the apps bring in) with
// "Kalender verbinden", the calendars for iPhone, iPad and Mac by
// configuration profile (CalDAV, folded), then GitHub, GitLab and
// Forgejo/Gitea issues.
import { CalendarConnections } from "../../calendar-connections";
import { CalDavProfile } from "../../caldav-profile";
import { IssueSyncSettings } from "../../issue-sync-settings";
import { useUserSettings } from "../user-context";

export default function ConnectionsSection() {
  const { boot, owner, onError } = useUserSettings();
  return (
    <>
      {!boot.user.demo && <CalendarConnections onError={onError} />}
      {!boot.user.demo && <CalDavProfile onError={onError} />}
      {/* Nobody else has this group: a failed load must not show them one. */}
      {(owner || boot.user.isAdmin) && <IssueSyncSettings workspaceId={boot.workspace.id} onError={onError} />}
    </>
  );
}
