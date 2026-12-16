// An e-mail address shown masked, "j•••@example.org": enough to recognise
// one's own address (the reactivation notice, modules/auth/dormant-accounts.ts),
// never the whole of someone else's (given-up e-mails,
// modules/notifications/mail-failures.ts).
export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  const local = email.slice(0, at);
  return `${local.slice(0, local.length > 4 ? 2 : 1)}•••${email.slice(at)}`;
}
