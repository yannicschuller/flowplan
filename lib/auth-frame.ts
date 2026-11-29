// What every page before signing in shows around its content
// (components/auth-screen.tsx, #737): the instance's name, its legal links
// and the source of the running code. Server only.
import { legalLinks } from "./legal-links";
import { sourceUrl } from "./about";
import { instanceSettings } from "./instance-settings";

export async function authFrame() {
  return { instanceName: (await instanceSettings()).name, legal: legalLinks(), sourceUrl: sourceUrl() };
}
