// What the instance's background workers run from the features above admin:
// the Markdown copy and the Git export of spaces after a backup, and the
// sweeps of custom domains, abandoned imports, print views and spam
// protection of forms. instrumentation.ts passes them to startBackupWorker
// and startOpsWorker (modules/admin), which must not import the features.
import type { OpsSweep } from "@/modules/admin/admin-ops";
import type { BackupFollowUps } from "@/modules/admin/scheduled-backup";
import { runMarkdownExports } from "@/modules/import-export/scheduled-markdown-export-run";
import { runDueSpaceGitExports } from "@/modules/import-export/space-git-export";
import { sweepPendingDomains } from "@/modules/publishing/custom-domains";

export const backupFollowUps: BackupFollowUps = {
  markdownExports: () => runMarkdownExports(),
  spaceGitExports: () => runDueSpaceGitExports(),
};

export const opsSweeps: readonly OpsSweep[] = [
  // The watch's action log (7 days) and voice notes never captured (a day, #1471).
  async (now) => await (await import("@/modules/mobile/watch-audio")).sweepWatch(now),
  // Codes and sealed tokens of displays, tokens unused for 90 days (#1473).
  async (now) => {
    const displays = await import("@/modules/displays/share");
    await displays.sweepDisplays(now);
    await displays.sweepShares(now);
  },
  // Custom domains left unverified for a week (modules/publishing/custom-domains.ts).
  (now) => sweepPendingDomains(now),
  // What imports interrupted by the end of their process made
  // (modules/import-export/importers/batches.ts).
  async (now) => await (await import("@/modules/import-export/importers/batches")).sweepAbandonedImports(now),
  async (now) => await (await import("@/modules/import-export/print-snapshots")).sweepPrintSnapshots(now, { orphans: true }),
  // Spam protection of anonymous forms (#847): used challenges,
  // senders past their ten minutes, counters past their week.
  async (now) => await (await import("@/modules/forms/form-protection")).sweepFormProtection(now),
];
