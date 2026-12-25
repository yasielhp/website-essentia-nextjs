import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { InboxScreen } from "./_components/inbox-screen";
import { ListRowsSkeleton } from "@/components/dashboard/skeletons";

/**
 * The WhatsApp inbox. Administrators only, decided here on the server (as
 * Settings and Coupons do) rather than in the browser: the session cookie is
 * readable before anything is sent, so a member of staff or a partner who types
 * the address never sees the screen, and nothing of it is loaded for them. The
 * routes and the actions behind it ask again.
 *
 * The conversations are what clients wrote to the centre, health matters
 * included, on their own account: this is the one screen where the access is
 * kept to the administrators and nothing is read from the browser's side
 * without the session's token.
 */
export default async function WhatsAppInboxPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <Suspense fallback={<ListRowsSkeleton />}>
      <InboxScreen />
    </Suspense>
  );
}
