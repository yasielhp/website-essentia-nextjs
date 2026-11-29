import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { CouponEditor } from "../_components/coupon-editor";

/** A new coupon, on a page of its own. Administrators only, decided on the server. */
export default async function NewCouponPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <CouponEditor coupon={null} codeLocked={false} />
    </div>
  );
}
