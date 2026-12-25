import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { GiftEditor } from "../_components/gift-editor";

/**
 * A gift card paid at the centre, on a page of its own. Administrators and
 * staff, decided on the server as the list is; the action behind it asks
 * again (`asTeam`).
 */
export default async function NewGiftPage() {
  const { role } = await getSessionUser();
  if (role !== "admin" && role !== "staff") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <GiftEditor />
    </div>
  );
}
