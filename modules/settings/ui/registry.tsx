"use client";
// The sections of modules/settings-kit/settings-sections.ts with their icon and the component
// that renders them. A new section: its metadata there, its component here
// (one file per section in ./user or ./admin). docs/settings-architecture.md
import type { SectionDef } from "@/modules/settings/ui/section-definition";
export type { SectionDef } from "@/modules/settings/ui/section-definition";
import type { ComponentType } from "react";
import {
  BellRinging,
  BellSimple,
  BookmarkSimple,
  CalendarBlank,
  CalendarPlus,
  ChatCircleDots,
  Database,
  DeviceMobile,
  EnvelopeSimple,
  FileArrowDown,
  Flag,
  FolderSimple,
  Gauge,
  HardDrives,
  Info,
  Key,
  ListChecks,
  LinkSimple,
  LockKey,
  MapPin,
  Megaphone,
  Microphone,
  Monitor,
  PaintBrush,
  Palette,
  PlugsConnected,
  Printer,
  Pulse,
  PuzzlePiece,
  ShareNetwork,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  Stack,
  Tag,
  Timer,
  UserCircle,
  Users,
  UsersThree,
  WebhooksLogo,
  type Icon,
} from "@phosphor-icons/react";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsArea } from "@/modules/settings-kit/settings-sections";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { AdminLoading } from "./shell";

// Each section loads with its page (lazyView): the workspace bundle
// carries none of them, the landing page only the tiles. The outline
// (AdminLoading) stands in while a section loads.
const Loading = () => <AdminLoading />;
const UsageSection = dynamic(() => loadView(() => import("./user/usage")), { ssr: false, loading: Loading });
const AccountSection = dynamic(() => loadView(() => import("./user/account")), { ssr: false, loading: Loading });
const MySecuritySection = dynamic(() => loadView(() => import("./user/security")), { ssr: false, loading: Loading });
const SharingSection = dynamic(() => loadView(() => import("./user/sharing")), { ssr: false, loading: Loading });
const AppearanceSection = dynamic(() => loadView(() => import("./user/appearance")), { ssr: false, loading: Loading });
const NotificationsSection = dynamic(() => loadView(() => import("./user/notifications")), { ssr: false, loading: Loading });
const AiSection = dynamic(() => loadView(() => import("./user/ai")), { ssr: false, loading: Loading });
const DevicesSection = dynamic(() => loadView(() => import("./user/devices")), { ssr: false, loading: Loading });
const ApiSection = dynamic(() => loadView(() => import("./user/api")), { ssr: false, loading: Loading });
const WebhooksSection = dynamic(() => loadView(() => import("./user/webhooks")), { ssr: false, loading: Loading });
const ConnectionsSection = dynamic(() => loadView(() => import("./user/connections")), { ssr: false, loading: Loading });
const DriveSection = dynamic(() => loadView(() => import("./user/drive")), { ssr: false, loading: Loading });
const ClipperSection = dynamic(() => loadView(() => import("./user/clipper")), { ssr: false, loading: Loading });
const WorkspaceSection = dynamic(() => loadView(() => import("./user/workspace")), { ssr: false, loading: Loading });
const WorkspaceLookSection = dynamic(() => loadView(() => import("./user/workspace-look")), { ssr: false, loading: Loading });
const LinkRulesSection = dynamic(() => loadView(() => import("./user/link-rules")), { ssr: false, loading: Loading });
const PrintSection = dynamic(() => loadView(() => import("./user/print").then((m) => ({ default: m.PrintSection }))), { ssr: false, loading: Loading });
const WorkspacePrintSection = dynamic(() => loadView(() => import("./user/print").then((m) => ({ default: m.WorkspacePrintSection }))), { ssr: false, loading: Loading });
const MembersSection = dynamic(() => loadView(() => import("./user/members")), { ssr: false, loading: Loading });
const GroupsSection = dynamic(() => loadView(() => import("./user/groups")), { ssr: false, loading: Loading });
const SpacesSection = dynamic(() => loadView(() => import("./user/spaces")), { ssr: false, loading: Loading });
const TagsSection = dynamic(() => loadView(() => import("./user/tags")), { ssr: false, loading: Loading });
const ExtensionsSection = dynamic(() => loadView(() => import("./user/extensions")), { ssr: false, loading: Loading });
const DataSection = dynamic(() => loadView(() => import("./user/data")), { ssr: false, loading: Loading });
const AppointmentsSection = dynamic(() => loadView(() => import("./user/appointments")), { ssr: false, loading: Loading });
const TimeSection = dynamic(() => loadView(() => import("./user/time")), { ssr: false, loading: Loading });
const MeetingsSection = dynamic(() => loadView(() => import("./user/meetings")), { ssr: false, loading: Loading });
const FeaturesSection = dynamic(() => loadView(() => import("./user/feature-modules")), { ssr: false, loading: Loading });
const WorkspaceFeaturesSection = dynamic(() => loadView(() => import("./user/workspace-features")), { ssr: false, loading: Loading });
const AboutSection = dynamic(() => loadView(() => import("./user/about")), { ssr: false, loading: Loading });
const UsersSection = dynamic(() => loadView(() => import("./admin/users")), { ssr: false, loading: Loading });
const SigninSection = dynamic(() => loadView(() => import("./admin/signin")), { ssr: false, loading: Loading });
const WorkspacesSection = dynamic(() => loadView(() => import("./admin/workspaces")), { ssr: false, loading: Loading });
const StorageSection = dynamic(() => loadView(() => import("./admin/storage")), { ssr: false, loading: Loading });
const ExportSection = dynamic(() => loadView(() => import("./admin/export")), { ssr: false, loading: Loading });
const MailSection = dynamic(() => loadView(() => import("./admin/mail")), { ssr: false, loading: Loading });
const PushSection = dynamic(() => loadView(() => import("./admin/push")), { ssr: false, loading: Loading });
const MessengersSection = dynamic(() => loadView(() => import("./admin/messengers")), { ssr: false, loading: Loading });
const DisplaysSection = dynamic(() => loadView(() => import("./admin/displays")), { ssr: false, loading: Loading });
const RoomsSection = dynamic(() => loadView(() => import("./admin/rooms")), { ssr: false, loading: Loading });
const AdminAiSection = dynamic(() => loadView(() => import("./admin/ai")), { ssr: false, loading: Loading });
const SecuritySection = dynamic(() => loadView(() => import("./admin/security")), { ssr: false, loading: Loading });
const SecurityCenterSection = dynamic(() => loadView(() => import("./admin/security-center")), { ssr: false, loading: Loading });
const AuditSection = dynamic(() => loadView(() => import("./admin/audit")), { ssr: false, loading: Loading });
const MonitoringSection = dynamic(() => loadView(() => import("./admin/monitoring")), { ssr: false, loading: Loading });
const GeneralSection = dynamic(() => loadView(() => import("./admin/general")), { ssr: false, loading: Loading });
const LimitsSection = dynamic(() => loadView(() => import("./admin/limits")), { ssr: false, loading: Loading });
const AdminExtensionsSection = dynamic(() => loadView(() => import("./admin/extensions")), { ssr: false, loading: Loading });
const MaintenanceSection = dynamic(() => loadView(() => import("./admin/maintenance")), { ssr: false, loading: Loading });
const ReportsSection = dynamic(() => loadView(() => import("./admin/reports")), { ssr: false, loading: Loading });

export const ICONS = {
  BellRinging,
  BellSimple,
  BookmarkSimple,
  CalendarBlank,
  CalendarPlus,
  ChatCircleDots,
  Database,
  DeviceMobile,
  EnvelopeSimple,
  FileArrowDown,
  Flag,
  FolderSimple,
  Gauge,
  HardDrives,
  Info,
  Key,
  ListChecks,
  LinkSimple,
  LockKey,
  MapPin,
  Megaphone,
  Microphone,
  Monitor,
  PaintBrush,
  Palette,
  PlugsConnected,
  Printer,
  Pulse,
  PuzzlePiece,
  ShareNetwork,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  Stack,
  Tag,
  Timer,
  UserCircle,
  Users,
  UsersThree,
  WebhooksLogo,
} satisfies Record<string, Icon>;

const USER_COMPONENTS = {
  usage: UsageSection,
  account: AccountSection,
  sharing: SharingSection,
  security: MySecuritySection,
  appearance: AppearanceSection,
  notifications: NotificationsSection,
  ai: AiSection,
  devices: DevicesSection,
  api: ApiSection,
  webhooks: WebhooksSection,
  connections: ConnectionsSection,
  drive: DriveSection,
  clipper: ClipperSection,
  workspace: WorkspaceSection,
  look: WorkspaceLookSection,
  autolinks: LinkRulesSection,
  print: PrintSection,
  printpresets: WorkspacePrintSection,
  members: MembersSection,
  groups: GroupsSection,
  spaces: SpacesSection,
  tags: TagsSection,
  extensions: ExtensionsSection,
  data: DataSection,
  time: TimeSection,
  appointments: AppointmentsSection,
  meetings: MeetingsSection,
  features: FeaturesSection,
  workspacefeatures: WorkspaceFeaturesSection,
  about: AboutSection,
} satisfies Record<string, ComponentType>;

const ADMIN_COMPONENTS = {
  users: UsersSection,
  signin: SigninSection,
  workspaces: WorkspacesSection,
  storage: StorageSection,
  export: ExportSection,
  mail: MailSection,
  push: PushSection,
  messengers: MessengersSection,
  displays: DisplaysSection,
  rooms: RoomsSection,
  ai: AdminAiSection,
  security: SecuritySection,
  threats: SecurityCenterSection,
  reports: ReportsSection,
  audit: AuditSection,
  monitoring: MonitoringSection,
  general: GeneralSection,
  limits: LimitsSection,
  extensions: AdminExtensionsSection,
  maintenance: MaintenanceSection,
} satisfies Record<string, ComponentType>;

const hasIcon = (name: string): name is keyof typeof ICONS => Object.hasOwn(ICONS, name);

// The code of each section, to load ahead (preloadSection): the same
// imports as above, so the same chunks. A section's chunk then arrives
// while the pointer rests on its link or the address names it, not only
// once the page mounts it.
const PRELOAD = {
  "settings/usage": () => import("./user/usage"),
  "settings/account": () => import("./user/account"),
  "settings/sharing": () => import("./user/sharing"),
  "settings/security": () => import("./user/security"),
  "settings/appearance": () => import("./user/appearance"),
  "settings/notifications": () => import("./user/notifications"),
  "settings/ai": () => import("./user/ai"),
  "settings/devices": () => import("./user/devices"),
  "settings/api": () => import("./user/api"),
  "settings/webhooks": () => import("./user/webhooks"),
  "settings/connections": () => import("./user/connections"),
  "settings/drive": () => import("./user/drive"),
  "settings/clipper": () => import("./user/clipper"),
  "settings/workspace": () => import("./user/workspace"),
  "settings/look": () => import("./user/workspace-look"),
  "settings/autolinks": () => import("./user/link-rules"),
  "settings/print": () => import("./user/print"),
  "settings/printpresets": () => import("./user/print"),
  "settings/members": () => import("./user/members"),
  "settings/groups": () => import("./user/groups"),
  "settings/spaces": () => import("./user/spaces"),
  "settings/tags": () => import("./user/tags"),
  "settings/extensions": () => import("./user/extensions"),
  "settings/data": () => import("./user/data"),
  "settings/appointments": () => import("./user/appointments"),
  "settings/time": () => import("./user/time"),
  "settings/meetings": () => import("./user/meetings"),
  "settings/features": () => import("./user/feature-modules"),
  "settings/workspacefeatures": () => import("./user/workspace-features"),
  "settings/about": () => import("./user/about"),
  "admin/users": () => import("./admin/users"),
  "admin/signin": () => import("./admin/signin"),
  "admin/workspaces": () => import("./admin/workspaces"),
  "admin/storage": () => import("./admin/storage"),
  "admin/export": () => import("./admin/export"),
  "admin/mail": () => import("./admin/mail"),
  "admin/push": () => import("./admin/push"),
  "admin/messengers": () => import("./admin/messengers"),
  "admin/displays": () => import("./admin/displays"),
  "admin/rooms": () => import("./admin/rooms"),
  "admin/ai": () => import("./admin/ai"),
  "admin/security": () => import("./admin/security"),
  "admin/threats": () => import("./admin/security-center"),
  "admin/reports": () => import("./admin/reports"),
  "admin/audit": () => import("./admin/audit"),
  "admin/monitoring": () => import("./admin/monitoring"),
  "admin/general": () => import("./admin/general"),
  "admin/limits": () => import("./admin/limits"),
  "admin/extensions": () => import("./admin/extensions"),
  "admin/maintenance": () => import("./admin/maintenance"),
} satisfies Record<string, () => Promise<object>>;
const hasPreload = (key: string): key is keyof typeof PRELOAD => Object.hasOwn(PRELOAD, key);
const preloaded = new Set<string>();
export function preloadSection(area: SettingsArea, id: string) {
  const key = `${area}/${id}`;
  if (!hasPreload(key) || preloaded.has(key)) return;
  preloaded.add(key);
  // A failed preload is tried again when the section opens (loadView).
  PRELOAD[key]().catch(() => preloaded.delete(key));
}

export function sectionDefs(area: SettingsArea): SectionDef[] {
  const components: Record<string, ComponentType> = area === "admin" ? ADMIN_COMPONENTS : USER_COMPONENTS;
  return SETTINGS_SECTIONS.filter((s) => s.area === area && components[s.id]).map((s) => ({ ...s, Icon: hasIcon(s.icon) ? ICONS[s.icon] : SlidersHorizontal, Component: components[s.id] }));
}
export const groupsOf = (area: SettingsArea) => SETTINGS_GROUPS.filter((g) => g.area === area);
