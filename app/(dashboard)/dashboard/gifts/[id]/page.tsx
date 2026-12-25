import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { GiftDetail } from "../_components/gift-detail";

/**
 * One gift card. Administrators and staff, decided on the server as the list
 * is; the id is checked by the read itself (a text that is no card's id answers
 * "not found", never a crash).
 */
export default async function GiftPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { role } = await getSessionUser();
  if (role !== "admin" && role !== "staff") redirect("/dashboard");

  const { id } = await params;
  return (
    <div className="px-6 py-8 lg:px-10">
      <GiftDetail id={id} />
    </div>
  );
}
