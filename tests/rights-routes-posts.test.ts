import "./rights/routes-content";
import { postRoutes } from "./rights/routes-posts";
import { runRoutes } from "./rights/routes-common";

await runRoutes(postRoutes);
