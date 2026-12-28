import "./rights/routes-content";
import { appRoutes } from "./rights/routes-apps";
import { runRoutes } from "./rights/routes-common";

await runRoutes(appRoutes);
