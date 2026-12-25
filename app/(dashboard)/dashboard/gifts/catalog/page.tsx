import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { GiftCatalogEditor } from "../_components/gift-catalog-editor";

/**
 * What can be given as a gift, and which gifts the home page shows.
 * Administrators only, decided on the server before anything is sent; the
 * actions behind it ask again.
 */
export default async function GiftCatalogPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <GiftCatalogEditor />
    </div>
  );
}
