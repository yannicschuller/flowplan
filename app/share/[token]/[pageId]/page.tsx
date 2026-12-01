import { PublishedPage } from "@/components/public-page";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { publicationMetadata, requestCustomHost } from "@/lib/publication-meta";
export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string; pageId: string }> }) {
  const { token, pageId } = await params;
  return publicationMetadata(token, pageId);
}
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; pageId: string }>;
  searchParams: Promise<{ row?: string; view?: string; month?: string; cards?: string }>;
}) {
  const { token, pageId } = await params;
  const query = await searchParams;
  const { row, view, month, cards } = query;
  const customHost = await requestCustomHost(token);
  return (
    <>
      <PublishedPage
        token={token}
        customHost={customHost}
        pageId={pageId}
        rowId={row}
        viewId={view}
        month={month}
        cards={cards}
        query={query}
      />
      {/* "Inhalt melden" for this page (lib/content-reports.ts). */}
      <PublicLegalFooter report={{ share: token, page: pageId, row: typeof row === "string" ? row : undefined }} customHost={customHost} />
    </>
  );
}
