import "./rights/routes-content";
import { deviceRoutes } from "./rights/routes-devices";
import { runRoutes } from "./rights/routes-common";

await runRoutes(deviceRoutes);
