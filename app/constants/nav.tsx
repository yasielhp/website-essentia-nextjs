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
import { COUPONS_NAV_KEY, COUPONS_PATH } from "@/lib/coupons/routes";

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
  { key: COUPONS_NAV_KEY, href: COUPONS_PATH },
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
};
