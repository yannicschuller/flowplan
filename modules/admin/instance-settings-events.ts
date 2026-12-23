// What a change of the instance settings means beyond the stored values:
// security events for who may get in, audit entries for the switches with
// consequences of their own. After admin.settings (modules/api/api.ts) and after
// the instance settings file's import (modules/admin-console/settings-file.ts) alike.
import { audit } from "@/modules/platform/db";
import type { InstanceSettings } from "@/modules/instance/instance-settings";
import { modulesOffChange } from "@/modules/feature-modules/instance-modules";
import { securityEvent } from "@/modules/auth/security-events";
import type { Identity } from "@/modules/shared/types";

export async function instanceSettingsChanged(user: Identity, previous: InstanceSettings, saved: InstanceSettings) {
  // Who may get in, and how: sign-up for anyone, demo accounts,
  // invitation links (#320) and the two-factor requirement – a
  // security event each; opening them alerts the administrators
  // (modules/auth/security-detect.ts, #321).
  for (const key of ["allowSignup", "publicDemo", "inviteLinks"] as const)
    if (previous[key] !== saved[key]) securityEvent("admin.settings", { actorId: user.id, detail: `${key} ${saved[key] ? "on" : "off"}` });
  // The mail client (docs/specs/mail.md) and its AI: whether mail text may
  // pass this server at all is a privacy decision, so each change is a
  // security event of its own.
  for (const key of ["mailClient", "mailClientAi"] as const)
    if (previous[key] !== saved[key]) securityEvent("admin.settings", { actorId: user.id, detail: `${key} ${saved[key] ? "on" : "off"}` });
  // Displays (#1473): a way in for devices without a person.
  for (const key of ["displays", "memberDisplays"] as const)
    if (previous[key] !== saved[key]) securityEvent("admin.settings", { actorId: user.id, detail: `${key} ${saved[key] ? "on" : "off"}` });
  if (previous.twoFactor !== saved.twoFactor) securityEvent("admin.settings", { actorId: user.id, detail: `twoFactor ${previous.twoFactor}→${saved.twoFactor}` });
  // Switching the emergency access (#281) suspends or resumes every
  // granted access: a security event of its own.
  if (previous.emergencyAccess !== saved.emergencyAccess) await audit(user.id, "admin.emergency", "instance", saved.emergencyAccess ? "on" : "off");
  // The inactivity message (#282) likewise.
  if (previous.deadManSwitch !== saved.deadManSwitch) await audit(user.id, "admin.deadman", "instance", saved.deadManSwitch ? "on" : "off");
  // Starter content for new accounts (#381): which space, if any.
  if (previous.starterSpace !== saved.starterSpace) await audit(user.id, "admin.starter", saved.starterSpace || "instance", saved.starterSpace ? "on" : "off");
  // Reports on public pages (modules/publishing/content-reports.ts): on or off.
  if (previous.contentReports !== saved.contentReports) await audit(user.id, "admin.contentReports", "instance", saved.contentReports ? "on" : "off");
  // Features switched off for the instance (#386): which went off, which on.
  const offChange = modulesOffChange(previous.modulesOff, saved.modulesOff);
  if (offChange) await audit(user.id, "admin.modulesOff", "instance", offChange);
}
