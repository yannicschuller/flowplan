import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { UiKitGallery } from "@/components/ui-kit/gallery";

export const dynamic = "force-dynamic";

// The shared UI building blocks side by side (#1354, components/ui-kit) for
// the UI gallery's scene "ui-kit". Signed in only, like the app; not linked
// from anywhere and without data of the workspace.
export default async function UiKitPage() {
  if (!(await currentUser())) redirect("/");
  return <UiKitGallery />;
}
