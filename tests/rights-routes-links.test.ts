import "./rights/routes-content";
import { linkRoutes } from "./rights/routes-links";
import { runRoutes } from "./rights/routes-common";

await runRoutes(linkRoutes);
