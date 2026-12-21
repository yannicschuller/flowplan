// What the restore of a backup reports while setting up an instance: the
// summary of a staged backup, the result of a restore and its progress.
// Cut verbatim out of modules/admin/instance-backup.ts (Summary) and
// modules/admin/setup-restore.ts (RestoreResult, RestoreProgress) so the
// restore form on the sign-in page (modules/auth/ui/setup-restore.tsx) names
// them without an upward edge; both files re-export them.
export type Summary = {
  createdAt: string;
  users: number;
  workspaces: number;
  pages: number;
  files: number;
  schema?: number;
  // Only the database was staged; the files stay (#1390).
  databaseOnly?: boolean;
};
export type RestoreResult = Summary & { missingFiles: number; restart: boolean; restartFor?: "litestream" | "processes"; keyHint: boolean };
export type RestoreProgress = {
  source: "upload" | "s3" | "sftp";
  phase: "connect" | "download" | "check" | "files" | "apply" | "done" | "error";
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  startedAt: number;
  error: string | null;
  needsKey: boolean;
  result: RestoreResult | null;
};
