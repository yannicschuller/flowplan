import { tr } from "@/modules/i18n/locale-tag";
import { redactSecrets } from "@/modules/platform/redact";

export class AuthNotice extends Error {}

const requestFailed = () => tr("Anfrage fehlgeschlagen", "Request failed");

export function authMessage(cause: unknown) {
  return cause instanceof AuthNotice && cause.message ? cause.message : requestFailed();
}

const sensitive = new Set(["password", "current", "next", "passphrase", "code", "token", "request", "device", "key", "setup", "invite", "join", "privateKey", "accessKeyId", "secretAccessKey"]);

function echoesSecret<Fields>(message: string, fields: Fields): boolean {
  if (!(fields instanceof Object)) return false;
  return Object.entries(fields).some(([name, value]) => {
    if (name === "confirm" || name === "target") return echoesSecret(message, value);
    return sensitive.has(name) && !!value && message.includes(String(value));
  });
}

export function authRefusal<Fields>(status: number, message?: string, fields?: Fields, secret?: string) {
  if (status < 400 || status >= 500 || !message?.trim() || (secret && message.includes(secret)) || echoesSecret(message, fields)) return requestFailed();
  const detail = message.replaceAll("•••@", "•••");
  if (/https?:\/\/|\S+@\S+|[?&#](?:invite|share|code|token|key)=|(?:password|secret|token|passphrase|code)\s*[:=]|\bbearer\s|fpscim_/i.test(detail)) return requestFailed();
  return redactSecrets(message) === message ? message : requestFailed();
}

export function authAction<Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>, onError: (message: string) => void) {
  return (...args: Args) => {
    try {
      action(...args).catch((cause) => onError(authMessage(cause)));
    } catch (cause) {
      onError(authMessage(cause));
    }
  };
}
