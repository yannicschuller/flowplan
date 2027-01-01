// The head of a public page (#1127, lib/publication-meta.ts brandHead): the
// logo of the workspace, the host or the instance, without one its name,
// and only an instance that has neither says Flowplan's own.
import { DEFAULT_APP_NAME } from "@/lib/web-manifest";

export type BrandHead = { logo: string | null; name: string };

// The logo or the name alone, for a page with a head of its own (app/not-found.tsx).
export function PublicBrandName({ brand }: { brand: BrandHead }) {
  const name = !brand.name || brand.name === DEFAULT_APP_NAME ? "flowplan" : brand.name;
  // eslint-disable-next-line @next/next/no-img-element
  return brand.logo ? <img className="public-brand-logo" src={brand.logo} alt={name} /> : <>{name}</>;
}

// `place`: what the page is ("Vorlagen"), after the name.
export function PublicBrand({ brand, href = "/", place }: { brand: BrandHead; href?: string; place?: string }) {
  return (
    <a href={href} className={brand.logo ? "public-brand public-logo" : "public-brand"}>
      <PublicBrandName brand={brand} />
      {place && (
        <>
          {" "}
          <span className="muted">/ {place}</span>
        </>
      )}
    </a>
  );
}
