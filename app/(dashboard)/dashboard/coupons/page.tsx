import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { CouponList } from "./_components/coupon-list";

/**
 * The coupons of the centre. Administrators only, decided here on the server
 * (as Settings does) rather than in the browser: the session cookie is
 * readable before anything is sent, so a member of staff or a partner who
 * types the address never sees the screen. The actions behind it ask again.
 */
export default async function CouponsPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <CouponList />
    </div>
  );
}
