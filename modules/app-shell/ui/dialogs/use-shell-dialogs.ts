import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { PAGE_REMINDER_EVENT, type PageReminderTarget } from "@/modules/notifications/ui/page-reminder-open";
import type { OnboardingStep } from "@/modules/onboarding/ui/onboarding";
import type { AskRequest } from "@/modules/ai/ui/ai-ask";
import type { AiSummaryTarget } from "@/modules/ai/ui/ai-summary";
import { type AiCardsStart } from "@/modules/ui/ui/flashcards-ai";
import { useState } from "react";
import type { Space } from "@/modules/shared/types";
import { type ContentManagerOpen } from "../lazy-views";
import type { WorkspaceAppProps } from "../workspace-app-props";
export function useShellDialogs({ props }: { props: WorkspaceAppProps }) {
  "use no memo";
  const { initial } = props;
  // The AI flashcards dialog and where it was opened from (the study
  // view, a selection in the editor, the command palette).
  const [aiCards, setAiCards] = useState<AiCardsStart | null>(null);
  // The study session started from "Lernen: <Stapel>" in the palette.
  const [studyDeck, setStudyDeck] = useState<{ pageId: string; title: string } | null>(null);
  // "KI fragen", the panel on the right (modules/ai/ui/ai-ask.tsx): null while
  // closed, otherwise the last request to open it (with an optional first
  // question).
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const [capture, setCapture] = useState(false);
  // Raised to open the start page's editor (command palette).
  const [customizeHome, setCustomizeHome] = useState(0);
  // "In Datenbank verschieben …" for a page, with a database chosen when
  // the page was dropped onto one (#905).
  const [toRecord, setToRecord] = useState<{ pageId: string; databaseId?: string } | null>(null);
  // The same for several selected pages (#926): dragged onto a database,
  // or "Move" with a database and "as records".
  const [toRecords, setToRecords] = useState<{ pageIds: string[]; databaseId?: string } | null>(null);
  const [tasksToDatabase, setTasksToDatabase] = useState(false);
  const [share, setShare] = useState(false);
  const [shareMounted, setShareMounted] = useState(false);
  const [pageExport, setPageExport] = useState(false);
  const [pageQr, setPageQr] = useState(false);
  // "Eingang sortieren" (#940): the capture inbox whose sort view is open.
  const [inboxSort, setInboxSort] = useState<string | null>(null);
  // The page shown as Markdown ("Als Markdown bearbeiten").
  const [sourcePage, setSourcePage] = useState<string | null>(null);
  const [spaceExport, setSpaceExport] = useState<string | null>(null);
  // "Im Web veröffentlichen …" of a space (modules/publishing/space-publication.ts).
  const [spacePublish, setSpacePublish] = useState<string | null>(null);
  // The content manager (#806): a space's or the whole workspace's.
  const [contentManager, setContentManager] = useState<ContentManagerOpen | null>(null);
  const [onboarding, setOnboarding] = useState(!!initial.onboarding);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep | undefined>(undefined);
  // The code of a setup link opened in this tab (#839), until its dialog closes.
  const [setupCode, setSetupCode] = useState<string | null>(null);
  // The first introduction of a new account (#838: only then "Was
  // brauchst du?"); over once it closed.
  const [firstIntro, setFirstIntro] = useState(!!initial.onboarding);
  // The visit a new account begins with (modules/mobile/ui/app-promo.tsx).
  const [firstSession] = useState(!!initial.onboarding);
  const [find, setFind] = useState({ open: false, key: 0 });
  const [spaceManager, setSpaceManager] = useState<{
    space: Space;
    purge?: boolean;
    // Straight to deleting (a sub-space's "Löschen", #909).
    remove?: boolean;
  } | null>(null);
  const [history, setHistory] = useState(false);
  const [reminderFor, setReminderFor] = useState<PageReminderTarget | null>(null);
  const [comments, setComments] = useState(false);
  // The inbox as a panel beside the sidebar (modules/app-shell/ui/inbox-panel.tsx).
  const [inboxPanel, setInboxPanel] = useState(false);
  // "Mit KI zusammenfassen" of the open page (side panel).
  const [aiSummary, setAiSummary] = useState<AiSummaryTarget | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [iconPicker, setIconPicker] = useState(false);
  const [coverPicker, setCoverPicker] = useState(false);
  const [newWorkspace, setNewWorkspace] = useState(false);
  const [importWizard, setImportWizard] = useState(false);
  const [ankiImport, setAnkiImport] = useState<{ file: File | null; spaceId: string } | null>(null);
  const [newSpace, setNewSpace] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceIcon, setSpaceIcon] = useState("folder");
  const [spaceColor, setSpaceColor] = useState("none");
  const [privateSpace, setPrivateSpace] = useState(false);
  // "Verschlüsselter Bereich": end-to-end encrypted, optionally with titles.
  const [encryptedSpace, setEncryptedSpace] = useState(false);
  const [encryptTitles, setEncryptTitles] = useState(false);
  const [e2eeDialog, setE2eeDialog] = useState<"setup" | "unlock" | null>(null);
  const [spaceKeys, setSpaceKeys] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [move, setMove] = useState(false);
  const [templateName, setTemplateName] = useState(false);
  const [templateTitle, setTemplateTitle] = useState("");
  // The share dialog loads with its first opening and stays mounted.
  if (share && !shareMounted) setShareMounted(true);
  useWindowListener(PAGE_REMINDER_EVENT, (event) => setReminderFor(event.detail));
  const [versionChanges, setVersionChanges] = useState<{
    id: string;
    label: string;
  } | null>(null);
  return { aiCards, setAiCards, studyDeck, setStudyDeck, ask, setAsk, capture, setCapture, customizeHome, setCustomizeHome, toRecord, setToRecord, toRecords, setToRecords, tasksToDatabase, setTasksToDatabase, share, setShare, shareMounted, setShareMounted, pageExport, setPageExport, pageQr, setPageQr, inboxSort, setInboxSort, sourcePage, setSourcePage, spaceExport, setSpaceExport, spacePublish, setSpacePublish, contentManager, setContentManager, onboarding, setOnboarding, onboardingStep, setOnboardingStep, setupCode, setSetupCode, firstSession, firstIntro, setFirstIntro, find, setFind, spaceManager, setSpaceManager, history, setHistory, reminderFor, setReminderFor, comments, setComments, inboxPanel, setInboxPanel, aiSummary, setAiSummary, focusMode, setFocusMode, iconPicker, setIconPicker, coverPicker, setCoverPicker, newWorkspace, setNewWorkspace, importWizard, setImportWizard, ankiImport, setAnkiImport, newSpace, setNewSpace, spaceName, setSpaceName, spaceIcon, setSpaceIcon, spaceColor, setSpaceColor, privateSpace, setPrivateSpace, encryptedSpace, setEncryptedSpace, encryptTitles, setEncryptTitles, e2eeDialog, setE2eeDialog, spaceKeys, setSpaceKeys, epoch, setEpoch, move, setMove, templateName, setTemplateName, templateTitle, setTemplateTitle, versionChanges, setVersionChanges };
}
export type ShellDialogs = ReturnType<typeof useShellDialogs>;

declare global {
  interface WindowEventMap {
    [PAGE_REMINDER_EVENT]: CustomEvent<PageReminderTarget>;
  }
}
