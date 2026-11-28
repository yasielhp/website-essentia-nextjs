import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { PromoEditor } from "./_components/promo-editor";

/**
 * The promotional window (the modal visitors see on entering the website): its
 * switch, its coupon, its texts. Administrators only, decided here on the
 * server (as the coupon pages do) rather than in the browser: a member of staff
 * or a partner who types the address never sees the screen. The actions behind
 * it ask again.
 */
export default async function PromoModalPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <PromoEditor />
    </div>
  );
}
