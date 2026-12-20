"use client";
// Settings → Kalender & Issues: Google and Microsoft calendars, Apple
// Calendar by configuration profile (CalDAV), the device calendars the apps
// bring in, GitHub, GitLab and Forgejo/Gitea issues.
import { CalendarConnections } from "../../calendar-connections";
import { CalDavProfile } from "../../caldav-profile";
import { DeviceCalendarsSettings } from "../../device-calendars-settings";
import { IssueSyncSettings } from "../../issue-sync-settings";
import { useUserSettings } from "../user-context";

export default function ConnectionsSection() {
  const { boot, onError } = useUserSettings();
  return (
    <>
      {!boot.user.demo && <CalendarConnections onError={onError} />}
      {!boot.user.demo && <CalDavProfile onError={onError} />}
      {!boot.user.demo && <DeviceCalendarsSettings onError={onError} />}
      <IssueSyncSettings workspaceId={boot.workspace.id} onError={onError} />
    </>
  );
}
