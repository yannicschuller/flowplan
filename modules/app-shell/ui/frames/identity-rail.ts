import { desktopApp } from "@/modules/ui/native-app";
export const noIdentityChange = () => () => {};
export const identityRailHere = () => !!desktopApp()?.identity;
