import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { GiftList } from "./_components/gift-list";

/**
 * The gift cards of the centre. Administrators and staff (the reception
 * redeems them), decided here on the server rather than in the browser: the
 * session cookie is readable before anything is sent, so a partner or a client
 * who types the address never sees the screen. The actions behind it ask again
 * (`asTeam`), and so does every read.
 *
 * It is NOT behind the on-sale switch: a card paid before the switch went off
 * must still be found, sent and redeemed.
 */
export default async function GiftsPage() {
  const { role } = await getSessionUser();
  if (role !== "admin" && role !== "staff") redirect("/dashboard");

  return (
    <div className="px-6 py-8 lg:px-10">
      <GiftList canChooseCatalog={role === "admin"} />
    </div>
  );
}
