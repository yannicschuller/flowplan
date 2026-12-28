import { z } from "zod"
import { field } from "@/modules/databases/database-schema"
import * as occlusion from "@/modules/document-model/study-occlusion"
import { PAGE_SHARE_ROLES } from "@/modules/document-model/call-view"
import { timelineSchema } from "@/modules/shared/timeline-schema"
import { SCALES } from "@/modules/database-model/timeline-scale"
import { boardItem } from "@/modules/whiteboards/whiteboard-item-schema"
import { cardTypes } from "@/modules/shared/study-schema"
import { parsedJson } from "@/modules/shared/json-value"
import { LANGUAGES, type Locale } from "@/modules/i18n/i18n"

const text = z.string()
const number = z.number()
const flag = z.boolean()
const texts = z.array(text)
const rect = z.object({ x: number, y: number, w: number, h: number })
const page = z.object({ id: text, title: text, kind: text, icon: text.optional() })
const comment = z.object({ id: text, name: text, body: text, resolved: number, created_at: text })
const side = z.union([
  z.object({ html: text }),
  z.object({ text, formatted: flag.optional(), cloze: z.object({ n: number, reveal: flag }).optional() }),
])
const mask = rect.extend({
  id: text, "shape": z.enum(occlusion.OCCLUSION_SHAPES),
  points: z.array(z.tuple([number, number])).optional(), group: text.optional(), label: text.optional(),
})
const card = z.object({
  rowId: text, sub: text, kind: z.enum(cardTypes), front: side, back: side, hint: side.optional(), extra: side.optional(),
  context: side.optional(), note: side.optional(), typed: z.object({ answer: text }).optional(),
  choice: z.object({ options: texts, correct: number }).optional(),
  occlusion: z.object({
    src: text, alt: text, mode: z.enum(occlusion.OCCLUSION_MODES), masks: z.array(mask),
    texts: z.array(z.object({ id: text, x: number, y: number, text, size: number })).optional(),
    target: texts, index: number, total: number,
  }).optional(),
  weights: z.array(number).optional(), group: text.optional(), flag: number.optional(), leech: flag.optional(),
})
export const publicProps = {
  PublicOutline: z.object({}),
  LinkFileIcon: z.object({ href: text, text: text.optional(), link: flag.optional() }),
  CoverView: z.object({
    src: text, view: z.object({ crop: rect.nullable(), rotate: z.literal([0, 90, 180, 270]), flipH: flag, flipV: flag }),
    position: text.optional(), alt: text.optional(), lazy: flag.optional(),
  }),
  ReadOnlyDocument: z.object({
    html: text, className: text.optional(), shareToken: text.optional(), pageId: text.optional(), title: text.optional(),
    captionNumbers: flag.optional(), linkPages: z.array(z.object({ id: text, icon: text, kind: text })).optional(),
    embedDepth: number.optional(), embedChain: texts.optional(), rowId: text.optional(),
  }),
  FeedCompact: z.object({ placeholder: z.union([text, number, flag, z.null()]).optional() }),
  WhiteboardStatic: z.object({
    items: z.array(boardItem.optional().catch(undefined)).transform((items) => items.filter((item) => item !== undefined)),
    pages: z.array(page.extend({ kind: text.optional(), journal_date: text.nullish(), aliases: text.nullish() })),
    height: number.optional(),
  }),
  PublicNotebook: z.object({
    label: text, sheets: z.array(z.object({
      id: text, label: text, width: number, height: number, svg: text.optional(),
      background: z.object({ src: text, page: number }).optional(), ink: text.optional(),
    })),
  }),
  PageIcon: z.object({ name: text, size: number.optional(), emojiSize: number.optional(), className: text.optional() }),
  LocalDay: z.object({ at: number, tag: text, long: flag.optional() }),
  CardCheck: z.object({ name: text, checked: flag, state: text }),
  SharePasswordForm: z.object({ token: text }),
  InlineText: z.object({ value: parsedJson.default(null), links: flag.optional(), oneLine: flag.optional(), spans: flag.optional(), className: text.optional() }),
  PublicationCopy: z.object({ token: text, appHref: text.optional(), autoOpen: flag.optional() }),
  SharedInteractions: z.object({
    draftScope: text, token: text, guestComments: flag.optional(),
    initial: z.object({
      pageId: text, rowId: text.optional(), role: z.enum(PAGE_SHARE_ROLES), locked: flag, title: text,
      html: text, version: text, canEditContent: flag, titleField: text.optional(), fields: z.array(field),
      related: z.record(text, z.array(z.object({ id: text, cells: z.object({ title: text }) }))).optional(),
      files: z.array(z.object({ url: text, name: text, mime: text })).optional(), cells: z.record(text, parsedJson),
      comments: z.array(comment), commentsOff: flag.optional(),
    }),
  }),
  SharedCanvas: z.object({ token: text, pageId: text, kind: z.enum(["whiteboard", "notebook"]), title: text, pages: z.array(page) }),
  PublicThemeToggle: z.object({}),
  PublicSiteNav: z.object({
    title: text, homeHref: text, currentId: text, open: texts, searchUrl: text,
    nodes: z.array(z.object({ id: text, title: text, icon: text, href: text, parentId: text.nullable() })),
  }),
  PublicBackLink: z.object({ href: text, storageKey: text }),
  PublicViewMemory: z.object({ storageKey: text }),
  PublicRecordPeek: z.object({}),
  PublicStudy: z.object({
    token: text, pageId: text, viewId: text.optional(), title: text, cards: z.array(card), total: number, first: number,
    pages: z.object({ previous: text.optional(), next: text.optional() }), memberHref: text.optional(),
  }),
  PublicCalendarGrid: z.object({
    days: texts, month: text, labels: texts, weekends: flag, editable: flag, token: text, pageId: text, startField: text,
    endField: text.optional(), entries: z.array(z.object({ rowId: text, title: text, href: text, start: text, end: text, occurrence: flag })),
  }),
  PublicTimelineGrid: z.object({
    id: text, entries: z.array(z.object({
      id: text, title: text, href: text, start: number.optional(), end: number.optional(), label: text.optional(),
      milestone: flag.optional(), detail: text.optional(), parent: text.optional(), group: text.optional(), color: text.optional(),
    })),
    links: z.array(z.object({ from: text, to: text, shift: number })), critical: texts,
    linkType: timelineSchema.shape.dependencyType.unwrap(), range: z.union([z.literal("fit"), z.object({ from: text, to: text })]).optional(),
    dayWidth: number.optional(), scale: z.enum(SCALES), weekends: flag, today: number, tag: text,
    groups: z.array(z.object({ key: text, label: text })).optional(),
    arrows: z.object({ visibility: timelineSchema.shape.arrowVisibility.unwrap(), overlap: timelineSchema.shape.arrowOverlap.unwrap(), routing: timelineSchema.shape.arrowRouting.unwrap() }).optional(),
    milestoneOnly: flag.optional(), summaryBaseline: flag.optional(),
  }),
  LegalFooter: z.object({ links: z.object({ imprint: text.optional(), privacy: text.optional() }), locale: z.custom<Locale>((value) => text.safeParse(value).success && Object.hasOwn(LANGUAGES, String(value))), report: text.optional(), userContent: flag.optional() }),
  EmbedPolicy: z.object({ google: flag }),
  FileThumb: z.object({
    file: z.object({ name: text, url: text, kind: z.enum(["image", "video", "audio", "pdf", "model", "other"]) }),
    size: number.optional(), compact: flag.optional(),
  }),
  Icon: z.object({ size: number.optional(), "aria-hidden": z.enum(["true"]).optional() }),
}
