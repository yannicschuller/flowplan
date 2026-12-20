// The address of the mail relay (modules/mail/mail-relay.ts): the same as
// MAIL_RELAY_PATH (modules/mail/mail-client-config.ts). A leaf, so the relay
// and its installer (modules/mail/mail-relay-install.ts) both read it
// without importing each other.
export const isMailRelayRequest = (url: string | undefined) => !!url && (url === "/api/mail/relay" || url.startsWith("/api/mail/relay?"));
