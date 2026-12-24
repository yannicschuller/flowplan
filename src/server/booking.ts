import { notFound } from "@tanstack/react-router"
import { getRequest } from "@tanstack/react-start/server"
import { requestLocale } from "@/modules/auth/i18n-server"
import { legalLinks } from "@/modules/platform/legal-links"
import { bookingOffer, bookingPage, linkOffer } from "@/modules/appointments/book"
import { readEmbed } from "@/modules/appointments/embed"

// The public booking pages (#1655, modules/appointments/). Only what the
// visitor may see leaves the server; the free times come from
// /api/book/slots once the browser knows the visitor's time zone.
const footer = async () => ({ links: legalLinks(), locale: await requestLocale() })

// Every address where nothing can be booked (#1667): a page that never was,
// one switched off, a one-time link that is used, held, over or withdrawn.
// One answer for all, so none can be told apart.
const nothingToBook = async () => notFound({ data: await footer() })
const embedOfRequest = () => readEmbed(Object.fromEntries(new URL(getRequest().url).searchParams))

export async function loadBookingPage(slug: string) {
  const page = await bookingPage(slug)
  if (!page) throw await nothingToBook()
  return { page, embed: embedOfRequest(), footer: await footer() }
}

export async function loadBookingType({ page, type }: { page: string; type: string }) {
  const offer = await bookingOffer(page, type)
  if (!offer) throw await nothingToBook()
  return { offer, embed: embedOfRequest(), footer: await footer() }
}

export async function loadBookingLink(token: string) {
  const offer = await linkOffer(token)
  if (!offer) throw await nothingToBook()
  return { offer, footer: await footer() }
}

export const loadBookingManage = async () => ({ footer: await footer() })
