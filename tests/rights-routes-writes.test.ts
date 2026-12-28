import "./rights/routes-content";
import { writeRoutes } from "./rights/routes-writes";
import { runRoutes } from "./rights/routes-common";

await runRoutes(writeRoutes);
