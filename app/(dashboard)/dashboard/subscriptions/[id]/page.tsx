import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { SubscriptionDetailView } from "./subscription-detail";

/**
 * One subscription. Admin and staff, as the list (`memberships`' read policy),
 * decided on the server.
 */
export default async function SubscriptionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { role } = await getSessionUser();
  if (role !== "admin" && role !== "staff") redirect("/dashboard");

  const { id } = await params;
  return (
    <div className="px-6 py-8 lg:px-10">
      <SubscriptionDetailView id={id} />
    </div>
  );
}
