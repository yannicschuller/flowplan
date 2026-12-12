import { publicPaths, siteUrl } from "@/modules/publishing/seo";
import { galleryPaths } from "@/modules/templates/public-templates";

export const dynamic = "force-dynamic";

export default async function sitemap() {
  return [...publicPaths(), ...(await galleryPaths())].map((path) => ({
    url: `${siteUrl()}${path}`,
    changeFrequency: "weekly",
    priority: path.startsWith("/templates/") ? 0.5 : 0.8,
  }));
}
