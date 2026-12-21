// The person closed the system's prompt of Face ID / fingerprint in the app:
// nothing to report. Its own file, so modules/auth/ui/app-unlock.tsx throws it
// without importing modules/auth/ui/app-unlock-light.tsx, which loads it lazily
// (no file cycle); both re-export it.
export class AppUnlockCancelled extends Error {}
