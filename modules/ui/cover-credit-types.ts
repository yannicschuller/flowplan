export type CoverProvider = "pexels" | "pixabay" | "openverse";
export type CoverCredit = {
  provider: CoverProvider;
  author: string;
  authorUrl: string;
  sourceUrl: string;
  // Openverse only: the work's title, the licence's name and deed.
  title?: string;
  license?: string;
  licenseUrl?: string;
};
