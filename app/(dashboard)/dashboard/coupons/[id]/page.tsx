import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { CouponDetail } from "../_components/coupon-detail";

/**
 * One coupon: its form and its uses. Administrators only, decided on the
 * server; the id is checked by the read itself (a text that is not a coupon's
 * id answers "not found", never a crash).
 */
export default async function CouponPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  const { id } = await params;
  return (
    <div className="px-6 py-8 lg:px-10">
      <CouponDetail id={id} />
    </div>
  );
}
