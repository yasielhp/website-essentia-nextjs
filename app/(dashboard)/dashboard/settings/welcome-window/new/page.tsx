import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { PromoEditor } from "../_components/promo-editor";

/**
 * A new welcome window, on a page of its own. Administrators only, decided
 * here on the server (as the Settings page and the coupon pages do) rather
 * than in the browser: a member of staff or a partner who types the address
 * never sees the screen. The actions behind it ask again.
 */
export default async function NewPromoWindowPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <PromoEditor id={null} />
    </div>
  );
}
