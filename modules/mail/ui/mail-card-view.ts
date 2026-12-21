// The mail card in the editor (docs/specs/mail.md "Mail cards",
// modules/document-model/mail-card.ts): subject, sender, the date in the reader's zone and the
// excerpt the inserting person chose; below, "Mail öffnen" for people who
// have the mailbox (or may, while mail is locked) and otherwise a note that
// the mail is in someone's mailbox. A click hands the card to the mail
// screen (modules/mail/mail-known.ts), which finds the mail in the browser. Plain DOM,
// no part of the mail client is loaded for it.
import { MailCard } from "@/modules/document-model/document-schema";
import { mailCardAttrs } from "@/modules/document-model/mail-card";
import { mailAvailable, mailKnown, requestMailCardOpen, subscribeMailKnown } from "@/modules/mail/mail-known";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

type T = (de: string, en: string) => string;

export const mailCardNode = (t: T) =>
  MailCard.extend({
    addNodeView() {
      return ({ node: first }) => {
        let node = first;
        const dom = document.createElement("div");
        dom.className = "mail-card";
        dom.setAttribute("data-mail-card", "");
        dom.contentEditable = "false";
        const render = () => {
          const card = mailCardAttrs(node.attrs);
          dom.replaceChildren();
          const subject = document.createElement("strong");
          subject.textContent = card?.subject || t("(ohne Betreff)", "(no subject)");
          const meta = document.createElement("span");
          const date = card?.date ? new Date(card.date).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" }) : "";
          meta.textContent = [card?.from ?? "", date].filter(Boolean).join(" · ");
          dom.append(subject, meta);
          if (card?.excerpt) {
            const excerpt = document.createElement("p");
            excerpt.textContent = card.excerpt;
            dom.append(excerpt);
          }
          const known = mailKnown();
          const mine = known.state === "unlocked" ? !!card && known.accounts.has(card.account) : mailAvailable();
          const footer = document.createElement("div");
          footer.className = "mail-card-footer";
          if (card && mine) {
            const open = document.createElement("button");
            open.type = "button";
            open.className = "button compact";
            open.textContent = known.state === "unlocked" ? t("Mail öffnen", "Open mail") : t("Mail öffnen (entsperren)", "Open mail (unlock)");
            open.addEventListener("click", (event) => {
              event.preventDefault();
              requestMailCardOpen({ account: card.account, folder: card.folder, message: card.message, uid: card.uid, date: card.date, subject: card.subject, from: card.from });
              location.hash = "#mail";
            });
            footer.append(open);
          } else {
            const note = document.createElement("span");
            note.className = "mail-card-note";
            note.textContent = t("Diese Mail liegt im Postfach einer Person. Ganz lesen kann sie nur, wer das Postfach hat.", "This mail is in someone's mailbox. Only people who have the mailbox can read all of it.");
            footer.append(note);
          }
          dom.append(footer);
        };
        render();
        const unsubscribe = subscribeMailKnown(render);
        return {
          dom,
          update: (next) => {
            if (next.type !== node.type) return false;
            node = next;
            render();
            return true;
          },
          stopEvent: (event) => event.target instanceof HTMLButtonElement,
          ignoreMutation: () => true,
          destroy: unsubscribe,
        };
      };
    },
  });
