import { redirect } from "next/navigation";
import { welcomeWindowCardHref } from "@/lib/promo/routes";

/**
 * The bare address of the welcome windows. Since there are several of them it
 * is no page: their list is the table in the Settings card, so this sends
 * there (an old bookmark, a crumb typed by hand). The Settings page decides on
 * the server who may see it, so nobody sees more by coming this way.
 */
export default function WelcomeWindowsPage() {
  redirect(welcomeWindowCardHref());
}
