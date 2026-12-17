// What an incoming webhook (#1234, modules/chat/chat-webhooks.ts) posts, read from
// Slack's incoming-webhook payload – pure, for the endpoint and the tests.
//
//   text         Slack's "mrkdwn" as the chat's Markdown (modules/chat/chat-slack-format.ts
//                slackToMarkdown): *bold*, _italic_, ~strike~, `code`, ``` blocks,
//                <url|label> and <url> links, :emoji:. People (<@U…>) and
//                @here/@channel/@everyone stay plain words – a webhook never
//                mentions or notifies anyone by name, and never pings a channel.
//   blocks       Block Kit as text only: section (text and fields), header,
//                context, divider, rich_text; when they give text, `text` is
//                only the notification's fallback (as in Slack).
//   attachments  Slack's legacy attachments as cards: pretext, author, title
//                with title_link, text, fields (title/value, short), footer and
//                the colour as a stripe (one of a few named colours – never a
//                style from the payload).
//   username     the name the message shows instead of the webhook's name.
//   icon_emoji   an emoji instead of the webhook's symbol. icon_url is not
//                shown: readers' browsers load no pictures from other servers.
//
// Everything that becomes Markdown passes neutralizeTokens: the chat's own
// references (<@account>, <!channel>, <#page:id>) never come out of a
// payload. Links are kept only to http(s) and mailto – the chat renders
// nothing else as a link (modules/ai/ui/ai-markdown.tsx) and the cards check
// title_link the same way.
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import { cleanName, slackEmoji, slackToMarkdown, type MrkdwnRefs } from "./chat-slack-format";

// Limits of one payload (more is cut off, not refused). text: a chat
// message's limit (modules/chat/chat.ts CHAT_LIMITS.text).
export const WEBHOOK_LIMITS = {
  text: 8000,
  cards: 20,
  fields: 20,
  blocks: 50,
  // Characters of a card's text, a field's value or the pretext.
  cardText: 3000,
  // Characters of a card's title, author, footer or a field's title.
  label: 300,
  name: 80,
} as const;

// The block colours' names (app/globals.css --block-*), shaded by the theme.
export const CARD_COLORS = ["green", "yellow", "orange", "red", "pink", "purple", "blue", "gray"] as const;
export type CardColor = (typeof CARD_COLORS)[number];
export type WebhookField = { title: string; value: string; short: boolean };
export type WebhookCard = {
  color: CardColor | null;
  pretext?: string;
  author?: string;
  title?: string;
  titleLink?: string;
  text?: string;
  fields?: WebhookField[];
  footer?: string;
};
// A card as chat_messages.webhook_cards stores it (storedCards).
const storedField: z.ZodType<WebhookField> = z.object({ title: z.string(), value: z.string(), short: z.boolean() });
const storedCard: z.ZodType<WebhookCard> = z.object({
  color: z.enum(CARD_COLORS).nullable().catch(null),
  pretext: z.string().optional(),
  author: z.string().optional(),
  title: z.string().optional(),
  titleLink: z.string().optional(),
  text: z.string().optional(),
  fields: z.array(storedField).optional(),
  footer: z.string().optional(),
});
export type WebhookPost = {
  // The message's Markdown ("" when only cards carry something).
  text: string;
  cards: WebhookCard[];
  // The name and emoji the payload asks for (null: the webhook's own).
  username: string | null;
  icon: string | null;
  // One plain line for notifications and search.
  summary: string;
};
// Slack's error words, answered as plain text.
export type WebhookPayloadError = "invalid_payload" | "no_text";
export class WebhookPayloadRefused extends Error {
  constructor(readonly code: WebhookPayloadError) {
    super(code);
  }
}

// ---- The payload's shape ----
//
// Slack reads what it knows and ignores the rest: a field of another type
// counts as left out, never as an error. A text is a string or a finite
// number (as text), a list anything but a list is none, an object anything
// but an object is an empty one.
const slackString = z.union([z.string(), z.number().transform(String)]).catch("");
const truthy = z.unknown().transform(Boolean).default(false);
const flag = z.boolean().nullable().catch(null);
const list = <Item extends z.ZodType>(item: Item) => z.array(item).catch([]);
const members = <Fields extends Record<string, z.ZodType>>(fields: Fields) => {
  const object = z.object(fields);
  return object.catch(() => object.parse({}));
};

// A text object ({type: "mrkdwn" | "plain_text", text}).
const slackTextObject = members({ type: slackString, text: slackString });
// A rich_text element (text, link, emoji, user, usergroup, channel, broadcast).
const richElementFields = {
  type: slackString,
  text: slackString,
  style: members({ code: truthy, bold: truthy, italic: truthy, strike: truthy }),
  url: slackString,
  name: slackString,
  user_id: slackString,
  usergroup_id: slackString,
  channel_id: slackString,
  range: slackString,
};
const richElement = members(richElementFields);
// An element of a section or quote, or an item of a list (its own elements).
const richPart = members({ ...richElementFields, elements: list(richElement) });
// A block's element: a context's text object or image, a rich_text part.
const blockElement = members({ type: slackString, text: slackString, style: slackString, elements: list(richPart) });
const block = members({ type: slackString, text: slackTextObject, fields: list(slackTextObject), elements: list(blockElement) });
const attachment = members({
  text: slackString,
  blocks: list(block),
  color: slackString,
  pretext: slackString,
  author_name: slackString,
  title: slackString,
  title_link: slackString,
  fields: list(members({ title: slackString, value: slackString, short: flag })),
  footer: slackString,
  fallback: slackString,
});
// The payload itself must be an object (invalid_payload otherwise).
const webhookPayload = z.object({
  text: slackString,
  mrkdwn: flag,
  blocks: list(block),
  attachments: list(attachment),
  username: slackString,
  icon_emoji: slackString,
});
type TextObject = z.output<typeof slackTextObject>;
type RichElement = z.output<typeof richElement>;
type RichPart = z.output<typeof richPart>;
type BlockElement = z.output<typeof blockElement>;
type Block = z.output<typeof block>;
type Attachment = z.output<typeof attachment>;

const CONTROL = /(?![\t\n\r])(?=\p{ASCII})\p{Cc}/gu;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ---- Text ----

// The chat's references (modules/chat/chat.ts textMentions, modules/chat/chat-client.ts
// protectTokens) made harmless: a zero-width space after "<" – the text
// reads the same, but nobody is mentioned and no page is resolved.
const TOKEN = /<(?=@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}>|!channel>|#page:)/gi;
export const neutralizeTokens = (text: string) => text.replace(TOKEN, "<​");

// Slack's people and channels as plain words.
const PLAIN_REFS: MrkdwnRefs = {
  user: (id, label) => ({ name: cleanName(label || id, 80) || id }),
  channel: () => null,
  plainBroadcast: true,
};
const decode = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// Slack's mrkdwn as the chat's Markdown. A ``` block becomes a fenced block
// of its own (Slack allows text right after the backticks, Markdown not).
export function webhookMarkdown(mrkdwn: string): string {
  const parts = mrkdwn.replace(/\r\n?/g, "\n").replace(CONTROL, "").split(/(```[\s\S]*?```)/g);
  const out = parts
    .map((part, i) => {
      if (i % 2 === 0) return slackToMarkdown(part, PLAIN_REFS);
      const inner = decode(part.slice(3, -3)).replace(/^\n+|\n+$/g, "");
      return `\n\n\`\`\`\n${inner}\n\`\`\`\n\n`;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return neutralizeTokens(out);
}

// Plain text (plain_text objects, "mrkdwn": false) as Markdown that shows
// it as it is.
export const escapeMarkdown = (text: string) => neutralizeTokens(text.replace(CONTROL, "").replace(/([\\`*_~[\]<>#|!])/g, "\\$1"));
// A label shown as React text (title, author, footer, name): one line.
const label = (text: string, max: number = WEBHOOK_LIMITS.label) => cleanName(decode(text), max);

// A Slack text object ({type: "mrkdwn" | "plain_text", text}).
const textObject = (o: TextObject) => {
  if (!o.text) return "";
  return o.type === "plain_text" ? escapeMarkdown(o.text) : webhookMarkdown(o.text);
};

// Links the chat may show (http, https, mailto), or null.
export function safeLink(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// A link's address inside Markdown's (…): brackets and spaces encoded.
const linkTarget = (url: string) => url.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

// ---- Block Kit ----

// A rich_text element's text (the parts of a section, list or quote).
function richText(elements: readonly RichElement[]): string {
  return elements
    .map((e) => {
      switch (e.type) {
        case "text": {
          const style = e.style;
          let text = escapeMarkdown(e.text);
          if (style.code) return `\`${e.text.replace(/`/g, "ˋ")}\``;
          if (style.bold) text = `**${text}**`;
          if (style.italic) text = `_${text}_`;
          if (style.strike) text = `~~${text}~~`;
          return text;
        }
        case "link": {
          const url = safeLink(e.url);
          const shown = e.text;
          return url ? (shown ? `[${escapeMarkdown(shown)}](${linkTarget(url)})` : url) : escapeMarkdown(shown);
        }
        case "emoji":
          return slackEmoji(e.name) ?? `:${escapeMarkdown(e.name)}:`;
        case "user":
          return `@${escapeMarkdown(e.user_id)}`;
        case "usergroup":
          return `@${escapeMarkdown(e.usergroup_id)}`;
        case "channel":
          return `#${escapeMarkdown(e.channel_id)}`;
        case "broadcast":
          return `@${escapeMarkdown(e.range || "channel")}`;
        default:
          return "";
      }
    })
    .join("");
}
function richTextBlock(elements: readonly BlockElement[]): string {
  return elements
    .map((e) => {
      const inner: readonly RichPart[] = e.elements;
      switch (e.type) {
        case "rich_text_section":
          return richText(inner);
        case "rich_text_preformatted":
          return `\`\`\`\n${inner.map((x) => x.text || x.url).join("")}\n\`\`\``;
        case "rich_text_quote":
          return richText(inner)
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n");
        case "rich_text_list": {
          const ordered = e.style === "ordered";
          return inner.map((item, i) => `${ordered ? `${i + 1}.` : "-"} ${richText(item.elements)}`).join("\n");
        }
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n\n");
}
// Block Kit's text, block by block (images, buttons and inputs left out).
export function blocksMarkdown(blocks: readonly Block[]): string {
  return blocks
    .slice(0, WEBHOOK_LIMITS.blocks)
    .map((b) => {
      switch (b.type) {
        case "section":
          return [textObject(b.text), ...b.fields.slice(0, WEBHOOK_LIMITS.fields).map(textObject)].filter(Boolean).join("\n\n");
        case "header": {
          const text = label(b.text.text, 150);
          return text ? `**${escapeMarkdown(text)}**` : "";
        }
        case "context":
          return b.elements
            .map((e) => (e.type === "image" ? "" : textObject(e)))
            .filter(Boolean)
            .join(" · ");
        case "divider":
          return "---";
        case "rich_text":
          return richTextBlock(b.elements);
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

// ---- Colours ----

// Slack's colour (good, warning, danger or #rgb/#rrggbb) as one of the
// chat's named colours – the nearest hue; grey for greys.
export function cardColor(value: string): CardColor | null {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (text === "good") return "green";
  if (text === "warning") return "yellow";
  if (text === "danger") return "red";
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
  if (sat < 0.15 || light < 0.08 || light > 0.95) return "gray";
  const d = max - min;
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return "red";
  if (hue < 40) return "orange";
  if (hue < 70) return "yellow";
  if (hue < 180) return "green";
  if (hue < 255) return "blue";
  if (hue < 290) return "purple";
  return "pink";
}

// ---- The payload ----

function card(a: Attachment): WebhookCard | null {
  const text = webhookMarkdown(a.text) || blocksMarkdown(a.blocks);
  const out: WebhookCard = { color: cardColor(a.color) };
  const pretext = webhookMarkdown(a.pretext);
  if (pretext) out.pretext = cut(pretext, WEBHOOK_LIMITS.cardText);
  const author = label(a.author_name);
  if (author) out.author = author;
  const title = label(a.title);
  if (title) {
    out.title = title;
    const link = safeLink(a.title_link);
    if (link) out.titleLink = link;
  }
  if (text) out.text = cut(text, WEBHOOK_LIMITS.cardText);
  const fields = a.fields
    .slice(0, WEBHOOK_LIMITS.fields)
    .map((field) => ({ title: label(field.title), value: cut(webhookMarkdown(field.value), WEBHOOK_LIMITS.cardText), short: field.short === true }))
    .filter((f) => f.title || f.value);
  if (fields.length) out.fields = fields;
  const footer = label(a.footer);
  if (footer) out.footer = footer;
  // Only the fallback: shown as the card's text.
  if (!out.pretext && !out.author && !out.title && !out.text && !out.fields) {
    const fallback = webhookMarkdown(a.fallback);
    if (!fallback) return null;
    out.text = cut(fallback, WEBHOOK_LIMITS.cardText);
  }
  return out;
}

// One plain line of what the post says.
const plain = (markdown: string) =>
  markdown
    .replace(/​/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[\\*_`~>#|]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// The payload (parsed JSON) as a post, or WebhookPayloadRefused.
export function parseWebhookPayload(payload: JsonValue): WebhookPost {
  const parsed = webhookPayload.safeParse(payload);
  if (!parsed.success) throw new WebhookPayloadRefused("invalid_payload");
  const p = parsed.data;
  const raw = p.text;
  const fromText = p.mrkdwn === false ? escapeMarkdown(raw.replace(/\r\n?/g, "\n").trim()) : webhookMarkdown(raw);
  const fromBlocks = blocksMarkdown(p.blocks);
  const text = cut(fromBlocks || fromText, WEBHOOK_LIMITS.text);
  const cards = p.attachments
    .slice(0, WEBHOOK_LIMITS.cards)
    .map(card)
    .filter((c): c is WebhookCard => !!c);
  if (!text && !cards.length) throw new WebhookPayloadRefused("no_text");
  const username = label(p.username, WEBHOOK_LIMITS.name) || null;
  const emoji = /^:([a-z0-9_+'-]+(?:::skin-tone-[2-6])?):$/i.exec(p.icon_emoji.trim());
  const icon = emoji ? slackEmoji(emoji[1]) : null;
  const first = cards[0];
  const summary = cut(
    plain(fromText || text) || plain(webhookMarkdown(p.attachments[0]?.fallback ?? "")) || plain(first?.pretext || first?.title || first?.text || ""),
    300,
  );
  return { text, cards, username, icon, summary };
}

// A card's text in one plain block (search, exports).
export const cardsPlainText = (cards: readonly WebhookCard[]) =>
  cards
    .map((c) => [c.pretext, c.author, c.title, c.text, ...(c.fields || []).map((f) => `${f.title}: ${f.value}`), c.footer].filter(Boolean).map((v) => plain(v!)).join("\n"))
    .join("\n\n");
// The stored cards (chat_messages.webhook_cards), read back.
export function storedCards(value: string | null | undefined): WebhookCard[] {
  if (!value) return [];
  // Damaged JSON: no cards, as for a message without cards; a damaged card
  // is left out, the others still show.
  try {
    return z
      .array(z.unknown())
      .catch([])
      .parse(JSON.parse(value))
      .flatMap((card) => {
        const parsed = storedCard.safeParse(card);
        return parsed.success ? [parsed.data] : [];
      });
  } catch {
    return [];
  }
}
