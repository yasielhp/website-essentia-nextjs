import {
  IconGrid,
  IconCalendar,
  IconMembers,
  IconFlag,
  IconBook,
  IconReceipt,
  IconUsers,
  IconBlog,
  IconMail,
  IconTag,
} from "@/components/ui/icons";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import { WhatsAppNavIcon } from "@/(dashboard)/dashboard/whatsapp/_components/nav-icon";
import { INBOX_PATH } from "@/(dashboard)/dashboard/whatsapp/_lib/selection";
import { GiftNavIcon } from "@/(dashboard)/dashboard/gifts/_components/nav-icon";

/**
 * `key` indexes both `navIcons` and the `dashboard.nav.*` messages, so the
 * label can be translated without the icon lookup breaking.
 */
export const navLinks = [
  { key: "overview", href: "/dashboard" },
  { key: "bookings", href: "/dashboard/bookings" },
  { key: "users", href: "/dashboard/users" },
  { key: "subscriptions", href: "/dashboard/subscriptions" },
  { key: "transactions", href: "/dashboard/transactions" },
  { key: "campaigns", href: "/dashboard/campaigns" },
  { key: "coupons", href: COUPONS_PATH },
  // Administrators only: the sidebar shows staff and partners a shorter list.
  { key: "whatsapp", href: INBOX_PATH },
  // Administrators see it here; reception (staff) reaches the same page by its
  // address until the shell hands them this entry too (see the report).
  { key: "gifts", href: "/dashboard/gifts" },
  { key: "races", href: "/dashboard/races" },
  { key: "education", href: "/dashboard/education" },
  { key: "blog", href: "/dashboard/blog" },
];

export const navIcons: Record<string, React.ReactNode> = {
  overview: <IconGrid />,
  bookings: <IconCalendar />,
  users: <IconUsers />,
  subscriptions: <IconMembers />,
  races: <IconFlag />,
  education: <IconBook />,
  blog: <IconBlog />,
  transactions: <IconReceipt />,
  campaigns: <IconMail />,
  coupons: <IconTag />,
  // The icon with the counter of unread messages (and the cue when it rises).
  whatsapp: <WhatsAppNavIcon />,
  gifts: <GiftNavIcon />,
};
