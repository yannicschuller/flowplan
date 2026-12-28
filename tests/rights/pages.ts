// Pages and what belongs to them; the cases stand in pages-*.ts.
import type { Area } from "./matrix";
import { comments } from "./pages-comments";
import { files } from "./pages-files";
import { notebooks } from "./pages-notebooks";
import { pageCases } from "./pages-pages";
import { sharing } from "./pages-sharing";

export const pages: Area = { ...pageCases, ...comments, ...files, ...notebooks, ...sharing };
