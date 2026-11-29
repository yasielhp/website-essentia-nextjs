import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { PromoEditor } from "../_components/promo-editor";

/**
 * One welcome window: its form, its preview, and the way to delete it.
 * Administrators only, decided here on the server (as the Settings page and
 * the coupon pages do). The id is checked by the read itself: a text that is
 * not a window's id answers "not found", never a crash.
 */
export default async function PromoWindowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  const { id } = await params;
  return (
    <div className="px-6 py-8 lg:px-10">
      <PromoEditor id={id} />
    </div>
  );
}
